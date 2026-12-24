use super::{
    protocol::{self, Event},
    SelectionState,
};
use std::{
    io::{BufReader, Write},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::Manager;

pub struct WorkerHandle {
    pub child: Mutex<Child>,
    pub input: Mutex<Option<ChildStdin>>,
    pub stopping: AtomicBool,
    pub paused: AtomicBool,
    pub excluded: Mutex<Vec<String>>,
}
impl WorkerHandle {
    pub fn pause(&self, paused: bool) {
        self.paused.store(paused, Ordering::SeqCst);
        let excluded_apps = self.excluded.lock().map(|g| g.clone()).unwrap_or_default();
        self.send(super::protocol::Control {
            paused,
            excluded_apps,
        });
    }
    fn send(&self, control: super::protocol::Control) {
        if let Ok(mut guard) = self.input.lock() {
            if let Some(stdin) = guard.as_mut() {
                if let Ok(line) = serde_json::to_string(&control) {
                    let _ = writeln!(stdin, "{line}");
                    let _ = stdin.flush();
                }
            }
        }
    }
    pub fn configure(&self, excluded: &[String]) {
        if let Ok(mut g) = self.excluded.lock() {
            *g = excluded.to_vec();
        }
        self.pause(self.paused.load(Ordering::SeqCst));
    }
    pub fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        if let Ok(mut input) = self.input.lock() {
            input.take();
        }
    }
    pub fn exited(&self) -> bool {
        self.child
            .lock()
            .ok()
            .and_then(|mut c| c.try_wait().ok())
            .flatten()
            .is_some()
    }
}
#[cfg(windows)]
pub fn embedded_dll() -> &'static [u8] {
    include_bytes!(env!("POMETODO_SELECTION_DLL"))
}
#[cfg(windows)]
fn prepare_dll(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    use sha2::{Digest, Sha256};
    let bytes = embedded_dll();
    let hash = format!("{:x}", Sha256::digest(bytes));
    let directory = app
        .path()
        .app_cache_dir()
        .map_err(|_| "无法定位划词组件目录")?
        .join("selection-native")
        .join(hash);
    std::fs::create_dir_all(&directory).map_err(|_| "无法准备划词组件目录")?;
    let path = directory.join("selection_core.dll");
    if std::fs::read(&path).ok().as_deref() != Some(bytes) {
        std::fs::write(&path, bytes).map_err(|_| "无法准备划词组件")?;
    }
    if std::fs::read(&path).ok().as_deref() != Some(bytes) {
        return Err("划词组件校验失败".into());
    }
    Ok(path)
}
#[cfg(windows)]
pub fn start(app: &tauri::AppHandle, epoch: u64) -> Result<Arc<WorkerHandle>, String> {
    super::journal::record(
        app,
        protocol::TraceInfo::new(protocol::TraceCode::Starting, 0),
    );
    use std::os::windows::process::CommandExt;
    let dll = prepare_dll(app)?;
    let exe = std::env::current_exe().map_err(|_| "无法定位划词组件")?;
    let mut child = Command::new(exe)
        .arg("--selection-worker")
        .arg(dll)
        .arg(std::process::id().to_string())
        .arg(epoch.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x08000000)
        .spawn()
        .map_err(|_| "无法启动划词组件")?;
    let stdout = child.stdout.take().ok_or("划词组件通信不可用")?;
    let input = child.stdin.take();
    let handle = Arc::new(WorkerHandle {
        child: Mutex::new(child),
        input: Mutex::new(input),
        stopping: AtomicBool::new(false),
        paused: AtomicBool::new(true),
        excluded: Mutex::new(Vec::new()),
    });
    let app = app.clone();
    let tracked = handle.clone();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        while let Ok(Some(line)) = protocol::read_line(&mut reader) {
            let Ok(event) = serde_json::from_str::<Event>(&line) else {
                super::journal::record(
                    &app,
                    protocol::TraceInfo::new(protocol::TraceCode::ProtocolRejected, 0),
                );
                break;
            };
            if !event.valid(epoch) {
                super::journal::record(
                    &app,
                    protocol::TraceInfo::new(protocol::TraceCode::ProtocolRejected, 0),
                );
                break;
            }
            if app.state::<SelectionState>().epoch.load(Ordering::SeqCst) != epoch {
                break;
            }
            let failed = matches!(event, Event::Status { .. });
            super::worker_event(&app, epoch, event);
            if failed {
                tracked.stop();
                return;
            }
        }
        tracked.stop();
        super::journal::record(
            &app,
            protocol::TraceInfo::new(protocol::TraceCode::Stopped, 0),
        );
        let state = app.state::<SelectionState>();
        if state.epoch.load(Ordering::SeqCst) == epoch {
            super::set_status(&app, "划词组件已停止，可在设置中重新开启");
        }
    });
    Ok(handle)
}
#[cfg(not(windows))]
pub fn start(_app: &tauri::AppHandle, _epoch: u64) -> Result<Arc<WorkerHandle>, String> {
    Err("当前系统尚未提供划词按钮".into())
}

/// 在Tauri及单实例插件之前进入，仅工作进程加载C++组件。
pub fn dispatch() -> bool {
    let args: Vec<_> = std::env::args_os().collect();
    if args.get(1).is_none_or(|v| v != "--selection-worker") {
        return false;
    }
    #[cfg(windows)]
    {
        use sha2::{Digest, Sha256};
        if args.len() != 5 {
            return true;
        }
        let path = std::path::PathBuf::from(&args[2]);
        let parent = args[3].to_string_lossy().parse::<u32>();
        let epoch = args[4].to_string_lossy().parse::<u64>();
        if let (Ok(parent), Ok(epoch), Ok(bytes)) = (parent, epoch, std::fs::read(&path)) {
            if path.is_absolute()
                && Sha256::digest(&bytes) == Sha256::digest(embedded_dll())
                && parent != 0
            {
                super::worker::run(path, parent, epoch);
            }
        }
    }
    true
}
