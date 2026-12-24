//! Exercises the production single-instance receiver, native votes and SQLite
//! drain using fictional data and its own identifier. No global input or network.
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    process::{Child, Command},
    sync::{atomic::{AtomicBool, AtomicUsize, Ordering}, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

const DRAFT: &str = "虚构未保存草稿：仅用于安全退出隔离验证";
const IDENTIFIER: &str = "com.pome.todo.diagnostic.safe-exit-v1";

struct Fixture {
    output: PathBuf,
    mode: String,
    ready: AtomicBool,
    cleanup: AtomicBool,
    callbacks: AtomicUsize,
    reports: Mutex<Vec<Value>>,
}

#[tauri::command]
fn probe_record(app: tauri::AppHandle, report: Value) {
    let state = app.state::<Fixture>();
    if report["phase"] == "loaded" {
        state.ready.store(true, Ordering::SeqCst);
        std::fs::write(state.output.join("ready.txt"), "ready").unwrap();
    }
    state.reports.lock().unwrap().push(report);
}

fn draft() -> pometodo_core::models::TodoDraft {
    serde_json::from_value(json!({
        "customerName":"隔离夹具", "category":"", "title":DRAFT, "note":"",
        "receivedAt":"2026-10-19T00:00:00Z", "dueAt":null, "attachmentPaths":[]
    })).unwrap()
}

#[tauri::command]
async fn probe_save(app: tauri::AppHandle) -> Result<(), String> {
    crate::commands::with_storage(app, |storage| storage.repo.create(draft()).map(|_| ())).await
}

fn context() -> tauri::Context<tauri::Wry> {
    let mut context = tauri::generate_context!("safe-exit-probe.conf.json");
    context.config_mut().app.windows.clear();
    context.config_mut().identifier = IDENTIFIER.into();
    context
}

fn child(args: &[String]) -> Child {
    child_at(std::env::current_exe().unwrap(), args)
}

fn child_at(exe: PathBuf, args: &[String]) -> Child {
    let mut command = Command::new(exe);
    command.args(args);
    #[cfg(windows)] {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW, only this fixture
    }
    command.spawn().unwrap()
}

fn html(mode: &str) -> String {
    let script = r#"
const invoke=window.__TAURI_INTERNALS__.invoke;
const mode=MODE;
const field=document.querySelector('textarea');
async function report(phase,extra={}) { await invoke('probe_record',{report:{phase,draft:field.value,...extra}}); }
report('loaded');
let handled=false;
setInterval(async()=>{
  if(handled)return;
  let pending;
  try{pending=await invoke('pometodo_safe_exit_pending');}catch(error){report('pending-error',{error:String(error)});return;}
  if(!pending)return;
  handled=true;
  await report('received');
  if(mode==='no-response')return;
  if(mode==='parent-dies')await new Promise(resolve=>setTimeout(resolve,2200));
  const status=mode==='blocked'?'blocked':mode==='busy'?'busy':'ready';
  if(mode==='ready'||mode==='external-ready')await invoke('probe_save');
  await report('vote',{status});
  try { await invoke('pometodo_safe_exit_reply',{requestId:pending.requestId,status});await report('replied',{status}); }
  catch(error) { await report('reply-error',{error:String(error)}); }
},80);
window.probeFinal=async()=>report('final',{pending:await invoke('pometodo_safe_exit_pending').catch(String)});
"#;
    format!("<!doctype html><meta charset='utf-8'><title>独立安全退出验证</title><textarea>{DRAFT}</textarea><script>{}</script>", script.replace("MODE", &serde_json::to_string(mode).unwrap()))
}

pub fn run() {
    let args = std::env::args().collect::<Vec<_>>();
    if args.get(1).map(String::as_str) == Some("--probe-lease-v1") {
        thread::sleep(Duration::from_millis(1500));
        return;
    }
    if args.iter().any(|arg| arg == crate::safe_exit::REQUEST_ARG) {
        // Same identifier/plugin as the primary fixture, no business state/UI.
        tauri::Builder::default()
            .plugin(tauri_plugin_single_instance::init(|app, args, _| { crate::safe_exit::handle_instance(app, &args); }))
            .setup(|app| {
                let no_storage = app.try_state::<crate::commands::StorageState>().is_none();
                let no_windows = app.webview_windows().is_empty();
                if let Some(path) = std::env::var_os("POMETODO_SAFE_EXIT_PROBE_COLD_RESULT") {
                    std::fs::write(path, json!({"noStorageState":no_storage,"noWindows":no_windows}).to_string())?;
                }
                assert!(no_storage && no_windows);
                app.handle().exit(0);
                Ok(())
            })
            .run(context()).unwrap();
        return;
    }
    let output = PathBuf::from(args.get(1).expect("fresh isolated output directory required"));
    let mode = args.get(2).expect("fixture scenario required").clone();
    let installer_pid: u32 = args.get(3).expect("live fixture runner PID required").parse().unwrap();
    assert!(output.is_absolute() && !output.exists());
    assert!(matches!(mode.as_str(), "ready" | "storage-busy" | "blocked" | "busy" | "no-response" | "parent-dies" | "selection-busy" | "other-path" | "storage-busy-parent-dies" | "storage-busy-expired" | "external-ready"));
    std::fs::create_dir_all(&output).unwrap();
    let data = std::env::var_os("POMETODO_SAFE_EXIT_PROBE_BUSINESS_DATA").map(PathBuf::from).unwrap_or_else(||output.join("fictional-data"));
    let storage = crate::commands::StorageState::open(data.clone());
    assert!(storage.inner.lock().unwrap().is_ok());
    let selection = crate::selection_capture::SelectionState::default();
    if mode == "selection-busy" { selection.busy.store(true, Ordering::SeqCst); }
    let geometry = Arc::new(crate::window_geometry::WindowGeometryState::default());
    crate::window_geometry::configure(&geometry, &output);
    let body = html(&mode);
    tauri::Builder::default()
        .manage(storage)
        .manage(selection)
        .manage(geometry)
        .manage(crate::diagnostics::DiagnosticsState::default())
        .manage(crate::safe_exit::SafeExitState::default())
        .manage(Fixture { output, mode, ready: AtomicBool::new(false), cleanup: AtomicBool::new(false), callbacks: AtomicUsize::new(0), reports: Mutex::new(vec![]) })
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if crate::safe_exit::handle_instance(app, &args) {
                app.state::<Fixture>().callbacks.fetch_add(1, Ordering::SeqCst);
            }
        }))
        .register_uri_scheme_protocol("probe", move |_, _| tauri::http::Response::builder()
            .header("Content-Type", "text/html; charset=utf-8").body(body.as_bytes().to_vec()).unwrap())
        .invoke_handler(tauri::generate_handler![probe_record, probe_save,
            crate::safe_exit::pometodo_safe_exit_pending, crate::safe_exit::pometodo_safe_exit_reply])
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External("probe://localhost/".parse().unwrap()))
                .title("PomeTodo 独立安全退出验证").inner_size(460.0, 260.0).visible(false).build()?;
            let app = app.handle().clone();
            thread::spawn(move || {
                let began = Instant::now();
                while !app.state::<Fixture>().ready.load(Ordering::SeqCst) && began.elapsed() < Duration::from_secs(8) { thread::sleep(Duration::from_millis(50)); }
                let mode = app.state::<Fixture>().mode.clone();
                if mode == "external-ready" {
                    // The real NSIS guard will launch the protocol helper. The
                    // fixture only supplies a bounded normal-cleanup watchdog.
                    thread::sleep(Duration::from_secs(15));
                    if let Some(window) = app.get_webview_window("main") { let _ = window.eval("window.probeFinal()"); }
                    thread::sleep(Duration::from_millis(250));
                    app.state::<Fixture>().cleanup.store(true, Ordering::SeqCst);
                    app.exit(0);
                    return;
                }
                let mut lease = if matches!(mode.as_str(), "parent-dies" | "storage-busy-parent-dies") { Some(child(&["--probe-lease-v1".into()])) } else { None };
                let pid = lease.as_ref().map(Child::id).unwrap_or(installer_pid);
                if mode.starts_with("storage-busy") {
                    let locked_app = app.clone();
                    let (sent, received) = std::sync::mpsc::channel();
                    let delay = if mode == "storage-busy-parent-dies" { 2800 } else if mode == "storage-busy-expired" { 26_000 } else { 900 };
                    thread::spawn(move || {
                        let state = locked_app.state::<crate::commands::StorageState>();
                        let mut guard = state.inner.lock().unwrap();
                        sent.send(()).unwrap();
                        thread::sleep(Duration::from_millis(delay));
                        guard.as_mut().unwrap().repo.create(draft()).unwrap();
                    });
                    received.recv_timeout(Duration::from_secs(2)).unwrap();
                }
                let helper_args = [crate::safe_exit::REQUEST_ARG.into(), pid.to_string()];
                let mut request = if mode == "other-path" {
                    let other_dir = app.state::<Fixture>().output.join("other-installation");
                    std::fs::create_dir(&other_dir).unwrap();
                    let other_exe = other_dir.join("safe_exit_probe.exe");
                    std::fs::copy(std::env::current_exe().unwrap(), &other_exe).unwrap();
                    child_at(other_exe, &helper_args)
                } else { child(&helper_args) };
                let _ = request.wait();
                // Successful votes terminate through production code first. All
                // remaining scenarios are sampled before this fixture cleans up.
                let wait = match mode.as_str() {
                    "parent-dies" | "storage-busy-parent-dies" => 3400,
                    "no-response" | "storage-busy-expired" => 27_000,
                    _ => 1700,
                };
                thread::sleep(Duration::from_millis(wait));
                if let Some(lease) = lease.as_mut() { let _ = lease.wait(); }
                if let Some(window) = app.get_webview_window("main") { let _ = window.eval("window.probeFinal()"); }
                thread::sleep(Duration::from_millis(250));
                app.state::<Fixture>().cleanup.store(true, Ordering::SeqCst);
                app.exit(0);
            });
            Ok(())
        })
        .build(context()).unwrap()
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                let fixture = app.state::<Fixture>();
                let protocol_exit = crate::safe_exit::is_committing(app) && !fixture.cleanup.load(Ordering::SeqCst);
                let expected_exit = matches!(fixture.mode.as_str(), "ready" | "storage-busy" | "external-ready");
                let reports = fixture.reports.lock().unwrap().clone();
                let draft_preserved = !reports.is_empty() && reports.iter().all(|r| r["draft"] == DRAFT);
                let saved = app.state::<crate::commands::StorageState>().inner.lock().unwrap().as_ref().unwrap().repo.list().unwrap();
                let expected_saved = if expected_exit || fixture.mode.starts_with("storage-busy") { 1 } else { 0 };
                let received = reports.iter().any(|r| r["phase"] == "received");
                let failed_commit = matches!(fixture.mode.as_str(), "parent-dies" | "storage-busy-parent-dies" | "storage-busy-expired");
                let parent_rejected = !failed_commit || reports.iter().any(|r| r["phase"] == "reply-error");
                let expired_cleared = fixture.mode != "no-response" || reports.iter().any(|r| r["phase"] == "final" && r["pending"].is_null());
                let passed = protocol_exit == expected_exit && draft_preserved && saved.len() == expected_saved
                    && fixture.callbacks.load(Ordering::SeqCst) == 1
                    && (received || matches!(fixture.mode.as_str(), "selection-busy" | "other-path")) && parent_rejected && expired_cleared;
                std::fs::write(fixture.output.join("result.json"), serde_json::to_vec_pretty(&json!({
                    "passed":passed,"mode":fixture.mode,"protocolExit":protocol_exit,"cleanupExit":fixture.cleanup.load(Ordering::SeqCst),
                    "draftPreserved":draft_preserved,"savedTasks":saved.len(),"instanceCallbacks":fixture.callbacks.load(Ordering::SeqCst),
                    "fictionalOnly":true,"inputSynthesized":false,"reports":reports
                })).unwrap()).unwrap();
            }
        });
}
