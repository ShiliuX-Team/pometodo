//! Installer requests are cooperative; a missing or rejected UI vote never exits.
use serde::Serialize;
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager};

pub const REQUEST_ARG: &str = "--pometodo-safe-exit-v1";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingRequest {
    pub request_id: String,
    pub deadline_ms: u64,
}

fn request_pid(args: &[String]) -> Option<u32> {
    if args.len() != 3 || args[1] != REQUEST_ARG {
        return None;
    }
    args[2].parse::<u32>().ok().filter(|pid| *pid != 0)
}

fn may_commit(request: &PendingRequest, id: &str, now_ms: u64, installer_alive: bool) -> bool {
    request.request_id == id && now_ms < request.deadline_ms && installer_alive
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn same_executable(requested: &Path, running: &Path) -> bool {
    match (requested.canonicalize(), running.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Keep a handle to this exact process; a reused PID cannot authorize a late exit.
struct InstallerLease {
    #[cfg(windows)]
    handle: isize,
}

impl InstallerLease {
    fn open(pid: u32) -> Option<Self> {
        if pid == std::process::id() {
            return None;
        }
        #[cfg(windows)]
        unsafe {
            use windows::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE};
            let handle = OpenProcess(PROCESS_SYNCHRONIZE, false, pid).ok()?;
            let lease = Self {
                handle: handle.0 as isize,
            };
            lease.alive().then_some(lease)
        }
        #[cfg(not(windows))]
        {
            let _ = pid;
            None
        }
    }
    fn alive(&self) -> bool {
        #[cfg(windows)]
        unsafe {
            use windows::Win32::{
                Foundation::{HANDLE, WAIT_TIMEOUT},
                System::Threading::WaitForSingleObject,
            };
            WaitForSingleObject(HANDLE(self.handle as _), 0) == WAIT_TIMEOUT
        }
        #[cfg(not(windows))]
        {
            false
        }
    }
}
impl Drop for InstallerLease {
    fn drop(&mut self) {
        #[cfg(windows)]
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(windows::Win32::Foundation::HANDLE(
                self.handle as _,
            ));
        }
    }
}

struct Request {
    payload: PendingRequest,
    installer: InstallerLease,
}
#[derive(Default)]
pub struct SafeExitState {
    pending: Mutex<Option<Request>>,
    committing: AtomicBool,
}

pub fn is_committing(app: &tauri::AppHandle) -> bool {
    app.try_state::<SafeExitState>()
        .is_some_and(|state| state.committing.load(Ordering::SeqCst))
}

fn selection_allows_exit(app: &tauri::AppHandle) -> bool {
    if crate::floating::task_edit_active(app) {return false;}
    app.try_state::<crate::selection_capture::SelectionState>()
        .is_some_and(|state| {
            !state.busy.load(Ordering::SeqCst)
                && state
                    .mode
                    .lock()
                    .is_ok_and(|mode| matches!(mode.as_str(), "quiet" | "toolbar"))
        })
}

/// Returns true for this protocol even if invalid: never treat it as "open panel".
pub fn handle_instance(app: &tauri::AppHandle, args: &[String]) -> bool {
    if !args.iter().any(|arg| arg == REQUEST_ARG) {
        return false;
    }
    let Some(pid) = request_pid(args) else {
        return true;
    };
    let Ok(exe) = std::env::current_exe() else {
        return true;
    };
    if !same_executable(Path::new(&args[0]), &exe) {
        return true;
    }
    let Some(installer) = InstallerLease::open(pid) else {
        return true;
    };
    let Some(state) = app.try_state::<SafeExitState>() else {
        return true;
    };
    if state.committing.load(Ordering::SeqCst) {
        return true;
    }
    if !selection_allows_exit(app) {
        crate::selection_capture::set_status(
            app,
            "安装或卸载前，请先保存或关闭划词卡片和浮球日期设置，再回到安装窗口点重试",
        );
        let _ = app.emit_to(
            "main",
            "pometodo-system-error",
            "还有划词卡片或浮球日期设置正在编辑或保存，请先处理，再回到安装窗口点重试。内容已保留。",
        );
        crate::show_window(app);
        return true;
    }
    let payload = PendingRequest {
        request_id: uuid::Uuid::new_v4().to_string(),
        deadline_ms: now_ms() + 25_000,
    };
    if let Ok(mut pending) = state.pending.lock() {
        *pending = Some(Request {
            payload: payload.clone(),
            installer,
        });
    } else {
        return true;
    }
    let _ = app.emit_to("main", "pometodo-safe-exit-request", &payload);
    // Missing frontend/installer replies fail closed; never terminate on timeout.
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(250));
        let state = app.state::<SafeExitState>();
        let Ok(mut pending) = state.pending.lock() else {
            return;
        };
        let Some(request) = pending.as_ref() else {
            return;
        };
        if request.payload.request_id != payload.request_id {
            return;
        }
        if !may_commit(
            &request.payload,
            &payload.request_id,
            now_ms(),
            request.installer.alive(),
        ) {
            *pending = None;
            return;
        }
    });
    true
}

/// A request started without an existing instance must not start the business app.
pub fn dispatch_helper() -> bool {
    if !std::env::args().any(|arg| arg == REQUEST_ARG) {
        return false;
    }
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    let _ = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            handle_instance(app, &args);
        }))
        .setup(|app| {
            // This helper has no business state. Like the single-instance
            // plugin's secondary process, finish after cleanup instead of
            // waiting for a windowless event loop (which can stall in Session 0).
            app.cleanup_before_exit();
            std::process::exit(0);
        })
        .run(context);
    true
}

#[tauri::command]
pub fn pometodo_safe_exit_pending(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<PendingRequest>, String> {
    if window.label() != "main" {
        return Err("此窗口不能处理程序退出".into());
    }
    let state = app.state::<SafeExitState>();
    let mut pending = state.pending.lock().map_err(|_| "退出状态不可用")?;
    if pending.as_ref().is_some_and(|r| {
        !may_commit(
            &r.payload,
            &r.payload.request_id,
            now_ms(),
            r.installer.alive(),
        )
    }) {
        *pending = None;
    }
    Ok(pending.as_ref().map(|r| r.payload.clone()))
}

#[tauri::command]
pub async fn pometodo_safe_exit_reply(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request_id: String,
    status: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("此窗口不能处理程序退出".into());
    }
    let request = {
        let state = app.state::<SafeExitState>();
        let mut pending = state.pending.lock().map_err(|_| "退出状态不可用")?;
        let request = pending
            .as_ref()
            .ok_or("退出请求已取消，请回到安装窗口重试")?;
        if !may_commit(
            &request.payload,
            &request_id,
            now_ms(),
            request.installer.alive(),
        ) {
            return Err("退出请求已过期，请回到安装窗口重试".into());
        }
        match status.as_str() {
            "busy" => return Ok(()),
            "blocked" => {
                *pending = None;
                crate::show_window(&app);
                return Ok(());
            }
            "ready" => {
                if !selection_allows_exit(&app) {
                    *pending = None;
                    return Err("请先保存或关闭划词卡片和浮球日期设置，再回到安装窗口点重试".into());
                }
                if state.committing.swap(true, Ordering::SeqCst) {
                    return Err("正在准备退出".into());
                }
                pending.take().unwrap()
            }
            _ => return Err("退出回执无效".into()),
        }
    };
    let committing_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        // No new native commands may start while this vote is being committed.
        // Drain the current SQLite operation without blocking the UI thread.
        let storage = committing_app.state::<crate::commands::StorageState>();
        loop {
            if !may_commit(
                &request.payload,
                &request_id,
                now_ms(),
                request.installer.alive(),
            ) {
                return Err("安装窗口已关闭或等待超时，程序已保留，请重新安装".to_string());
            }
            match storage.inner.try_lock() {
                Ok(guard) => {
                    guard.as_ref().map_err(Clone::clone)?;
                    break;
                }
                Err(std::sync::TryLockError::WouldBlock) => {
                    std::thread::sleep(std::time::Duration::from_millis(25))
                }
                Err(_) => return Err("保存状态异常，已停止退出，请先检查数据".into()),
            }
        }
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        let on_ui = committing_app.clone();
        committing_app
            .run_on_main_thread(move || {
                if !may_commit(
                    &request.payload,
                    &request_id,
                    now_ms(),
                    request.installer.alive(),
                ) || !selection_allows_exit(&on_ui)
                {
                    let _ = sender.send(Err(
                        "退出条件已变化，程序已保留，请回到安装窗口重试".to_string()
                    ));
                    return;
                }
                if let Some(window) = on_ui.get_webview_window("main") {
                    let geometry = on_ui
                        .state::<std::sync::Arc<crate::window_geometry::WindowGeometryState>>();
                    crate::window_geometry::flush(&window.as_ref().window(), geometry.inner());
                }
                let diagnostics = on_ui.state::<crate::diagnostics::DiagnosticsState>();
                diagnostics.flush_best_effort();
                if !may_commit(
                    &request.payload,
                    &request_id,
                    now_ms(),
                    request.installer.alive(),
                ) {
                    let _ = sender.send(Err("安装等待已结束，程序已保留，请重试".to_string()));
                    return;
                }
                if sender.send(Ok(())).is_ok() {
                    on_ui.exit(0);
                }
            })
            .map_err(|_| "未能安排安全退出，程序已保留".to_string())?;
        receiver
            // Do not send an early failure vote while a UI callback may still
            // be flushing. A recovered UI checks the lease again before exit.
            .recv()
            .map_err(|_| "未能确认安全退出，程序已保留".to_string())?
    })
    .await
    .map_err(|_| "退出检查未完成，程序已保留".to_string())
    .and_then(|r| r);
    if result.is_err() {
        app.state::<SafeExitState>()
            .committing
            .store(false, Ordering::SeqCst);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_exact_protocol_with_a_valid_installer_pid_is_accepted() {
        let args = |items: &[&str]| items.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            request_pid(&args(&["C:\\app\\pometodo.exe", REQUEST_ARG, "123"])),
            Some(123)
        );
        for tail in [
            vec![],
            vec![REQUEST_ARG],
            vec![REQUEST_ARG, "0"],
            vec![REQUEST_ARG, "x"],
            vec![REQUEST_ARG, "123", "extra"],
            vec!["--other", "123"],
        ] {
            let mut supplied = vec!["C:\\app\\pometodo.exe".to_string()];
            supplied.extend(tail.into_iter().map(String::from));
            assert_eq!(request_pid(&supplied), None);
        }
    }

    #[test]
    fn only_current_unexpired_requests_from_a_live_installer_can_commit() {
        let request = PendingRequest {
            request_id: "new".into(),
            deadline_ms: 100,
        };
        assert!(may_commit(&request, "new", 99, true));
        assert!(!may_commit(&request, "old", 99, true));
        assert!(!may_commit(&request, "new", 100, true));
        assert!(!may_commit(&request, "new", 99, false));
    }

    #[test]
    fn another_installation_with_the_same_filename_is_not_this_application() {
        let root = tempfile::tempdir().unwrap();
        let first = root.path().join("first.exe");
        let other = root.path().join("another-installation");
        std::fs::create_dir(&other).unwrap();
        let second = other.join("first.exe");
        std::fs::write(&first, b"fixture").unwrap();
        std::fs::write(&second, b"fixture").unwrap();
        assert!(same_executable(&first, &first));
        assert!(!same_executable(&first, &second));
        assert!(!same_executable(&first, &root.path().join("missing.exe")));
    }

    #[cfg(windows)]
    #[test]
    fn installer_lease_stops_authorizing_when_the_exact_process_exits() {
        use std::os::windows::process::CommandExt;
        let mut command = std::process::Command::new("powershell.exe");
        command.args(["-NoProfile", "-Command", "Start-Sleep -Milliseconds 220"]);
        command.creation_flags(0x08000000);
        let mut child = command.spawn().unwrap();
        let lease = InstallerLease::open(child.id()).unwrap();
        assert!(lease.alive());
        child.wait().unwrap();
        assert!(!lease.alive());
        assert!(InstallerLease::open(std::process::id()).is_none());
    }
}
