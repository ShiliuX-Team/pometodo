//! 跨软件划词：worker只取词，主进程管理内存会话、窗口和既有业务接口。
pub(crate) mod clipboard_gate;
mod commands;
#[cfg(windows)]
mod dpi;
pub mod geometry;
#[cfg(windows)]
mod instance;
mod journal;
mod receipt;
mod speech;
mod protocol;
mod windows;
#[cfg(windows)]
mod worker;
mod worker_host;
pub use commands::*;
use pometodo_core::selection_capture::{SelectionAction, SelectionCapturePreferences};
use protocol::{Capture, Event};
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
};
use tauri::{Emitter, Manager};
pub use worker_host::dispatch as dispatch_worker;

pub struct SelectionState {
    pub epoch: AtomicU64,
    pub capture: Mutex<Option<Capture>>,
    pub mode: Mutex<String>,
    pub preferences: Mutex<SelectionCapturePreferences>,
    pub status: Mutex<String>,
    pub worker: Mutex<Option<Arc<worker_host::WorkerHandle>>>,
    pub pinned: AtomicBool,
    pub busy: AtomicBool,
    pub last_id: AtomicU64,
    pub measured_id: AtomicU64,
    pub max_height: Mutex<f64>,
    pub max_width: Mutex<f64>,
    pub restart_pending: AtomicBool,
    pub journal: Mutex<journal::Journal>,
    pub receipts: Mutex<receipt::Receipts>,
    pub speeches: Mutex<speech::Speeches>,
}
impl Default for SelectionState {
    fn default() -> Self {
        Self {
            epoch: AtomicU64::new(0),
            capture: Mutex::new(None),
            mode: Mutex::new("quiet".into()),
            preferences: Mutex::new(Default::default()),
            status: Mutex::new(String::new()),
            worker: Mutex::new(None),
            pinned: AtomicBool::new(false),
            busy: AtomicBool::new(false),
            last_id: AtomicU64::new(0),
            measured_id: AtomicU64::new(0),
            restart_pending: AtomicBool::new(false),
            journal: Mutex::new(journal::Journal::default()),
            receipts: Mutex::new(receipt::Receipts::default()),
            speeches: Mutex::new(speech::Speeches::default()),
            max_height: Mutex::new(624.0),
            max_width: Mutex::new(620.0),
        }
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub epoch: u64,
    pub capture: Option<Capture>,
    pub mode: String,
    pub pinned: bool,
    pub preferences: SelectionCapturePreferences,
    pub status: String,
    pub max_height: f64,
    pub max_width: f64,
    pub theme: String,
    pub receipt: Option<receipt::Receipt>,
    pub speech: Option<speech::Speech>,
}
pub fn snapshot(app: &tauri::AppHandle) -> Result<Snapshot, String> {
    let state = app.state::<SelectionState>();
    let theme = app
        .state::<crate::commands::StorageState>()
        .inner
        .lock()
        .ok()
        .and_then(|g| g.as_ref().ok().and_then(|s| s.repo.settings().ok()))
        .map(|s| s.theme)
        .unwrap_or_else(|| "system".into());
    let result = Ok(Snapshot {
        epoch: state.epoch.load(Ordering::SeqCst),
        capture: state.capture.lock().map_err(|_| "划词状态不可用")?.clone(),
        mode: state.mode.lock().map_err(|_| "划词状态不可用")?.clone(),
        pinned: state.pinned.load(Ordering::SeqCst),
        preferences: state
            .preferences
            .lock()
            .map_err(|_| "划词设置不可用")?
            .clone(),
        status: state.status.lock().map_err(|_| "划词状态不可用")?.clone(),
        max_height: *state.max_height.lock().map_err(|_| "窗口状态不可用")?,
        max_width: *state.max_width.lock().map_err(|_| "窗口状态不可用")?,
        theme,
        receipt: state.receipts.lock().map_err(|_| "划词状态不可用")?.snapshot(),
        speech: state.speeches.lock().map_err(|_| "朗读状态不可用")?.active.clone(),
    });
    result
}
pub fn changed(app: &tauri::AppHandle) {
    use protocol::{TraceCode, TraceInfo};
    match snapshot(app) {
        Ok(value) => {
            let id = value.capture.as_ref().map(|c|c.id).unwrap_or(0);
            let code = if app.emit("pometodo-selection-state", value).is_ok() { TraceCode::StateEmitted } else { TraceCode::StateEmitFailed };
            journal::record(app, TraceInfo::new(code, id));
        }
        Err(_) => journal::record(app, TraceInfo::new(TraceCode::StateSnapshotFailed, 0)),
    }
}
pub fn set_status(app: &tauri::AppHandle, message: &str) {
    if let Ok(mut status) = app.state::<SelectionState>().status.lock() {
        *status = message.into();
    }
    changed(app);
}
fn refresh_preferences(
    storage: &pometodo_core::local::LocalStorage,
) -> Result<(SelectionCapturePreferences, bool), String> {
    let preferences = storage.repo.selection_capture_preferences()?;
    let enabled = preferences.enabled;
    Ok((preferences, enabled))
}

pub fn refresh(app: &tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<SelectionState>();
    // Always read the latest persisted settings while holding the lifecycle slot.
    // Callers release StorageState before refresh; no reverse lock order exists.
    let mut worker_slot = state.worker.lock().map_err(|_| "划词组件不可用")?;
    let (preferences, enabled) = {
        let storage = app.state::<crate::commands::StorageState>();
        let guard = storage.inner.lock().map_err(|_| "无法读取划词设置")?;
        let s = guard.as_ref().map_err(Clone::clone)?;
        refresh_preferences(s)?
    };
    *state.preferences.lock().map_err(|_| "划词设置不可用")? = preferences.clone();
    if !enabled {
        let epoch={let mut speeches=state.speeches.lock().map_err(|_|"朗读状态不可用")?;let epoch=state.epoch.fetch_add(1,Ordering::SeqCst)+1;speeches.reset();epoch};
        if let Some(worker) = worker_slot.as_ref() {
            worker.stop();
        }
        drop(worker_slot);
        invalidate(app,epoch);
        return Ok(());
    }
    let existing = worker_slot.clone();
    if let Some(worker) = existing {
        if !worker.exited() {
            worker.configure(&preferences.excluded_apps);
            drop(worker_slot);
            if worker.stopping.load(Ordering::SeqCst) {
                set_status(app, "正在等待上一次取词正常结束…");
                if !state.restart_pending.swap(true, Ordering::SeqCst) {
                    let app = app.clone();
                    std::thread::spawn(move || {
                        for _ in 0..1000 {
                            if worker.exited() {
                                break;
                            }
                            std::thread::sleep(std::time::Duration::from_millis(30));
                        }
                        app.state::<SelectionState>()
                            .restart_pending
                            .store(false, Ordering::SeqCst);
                        if worker.exited() {
                            let _ = refresh(&app);
                        } else {
                            set_status(&app, "取词组件仍在结束中，主程序可继续使用");
                        }
                    });
                }
            } else {
                changed(app);
            }
            return Ok(());
        }
    }
    let epoch = state.epoch.fetch_add(1, Ordering::SeqCst) + 1;
    // Reserve the epoch before slow window/process creation, without holding a UI lock.
    worker_slot.take();
    drop(worker_slot);
    if let Err(error) = windows::create(app) {
        set_status(app, &error);
        return Ok(());
    }
    state.last_id.store(0, Ordering::SeqCst);
    set_status(app, "正在启动划词按钮…");
    let mut slot = state.worker.lock().map_err(|_| "划词组件不可用")?;
    if state.epoch.load(Ordering::SeqCst) != epoch {
        return Ok(());
    }
    // Process creation and handle handoff share stop's lock; the UI work above does not.
    match worker_host::start(app, epoch) {
        Ok(worker) => {
            // It stays paused until ownership is committed and exclusions are sent.
            *slot = Some(worker.clone());
            worker.configure(&preferences.excluded_apps);
            worker.pause(false);
        }
        Err(error) if state.epoch.load(Ordering::SeqCst) == epoch => set_status(app, &error),
        Err(_) => {}
    }
    Ok(())
}
pub fn stop(app: &tauri::AppHandle) {
    let state = app.state::<SelectionState>();
    let epoch=if let Ok(worker) = state.worker.lock() {
        let epoch=if let Ok(mut speeches)=state.speeches.lock(){let epoch=state.epoch.fetch_add(1,Ordering::SeqCst)+1;speeches.reset();epoch}else{return;};
        if let Some(worker) = worker.as_ref() {
            worker.stop();
        }
        epoch
    }else{return;};
    invalidate(app,epoch);
}
fn invalidate(app:&tauri::AppHandle,epoch:u64){let _=commands::on_ui(app,move|app|{if app.state::<SelectionState>().epoch.load(Ordering::SeqCst)==epoch{clear_ui(&app);}Ok(())});}
pub fn clear(app: &tauri::AppHandle) {
    let _=commands::on_ui(app,|app|{clear_ui(&app);Ok(())});
}
fn clear_ui(app:&tauri::AppHandle){
    let state = app.state::<SelectionState>();
    if let Ok(mut s)=state.speeches.lock(){s.translation=None;}
    if let Ok(mut receipts)=state.receipts.lock(){receipts.clear();}
    if let Ok(mut c) = state.capture.lock() {
        c.take();
    }
    if let Ok(mut mode) = state.mode.lock() {
        *mode = "quiet".into();
    }
    state.pinned.store(false, Ordering::SeqCst);
    for label in [windows::TOOLBAR, windows::CARD] {
        if let Some(w) = app.get_webview_window(label) {
            if label == windows::CARD {
                let _ = w.set_always_on_top(false);
            }
            let _ = w.hide();
        }
    }
    pause(app, false);
    changed(app);
}
pub fn pause(app: &tauri::AppHandle, paused: bool) {
    if let Ok(worker) = app.state::<SelectionState>().worker.lock() {
        if let Some(worker) = worker.as_ref() {
            worker.pause(paused);
        }
    }
}
fn worker_event(app: &tauri::AppHandle, epoch:u64, event: Event) {
    if matches!(&event,Event::Pointer{..}|Event::Selection{..}){
        let _=commands::on_ui(app,move|app|{if app.state::<SelectionState>().epoch.load(Ordering::SeqCst)==epoch{apply_event(&app,event);}Ok(())});
    }else{apply_event(app,event);}
}
fn apply_event(app:&tauri::AppHandle,event:Event){
    use protocol::{TraceCode, TraceInfo};
    let state = app.state::<SelectionState>();
    match event {
        Event::Diagnostic { info, .. } => journal::record(app, info),
        Event::Ready { .. } => {
            journal::record(app, TraceInfo::new(TraceCode::Ready, 0));
            set_status(app, "划词按钮已开启");
        }
        Event::Pointer { id, .. } => {
            let had_receipt=state.receipts.lock().ok().is_some_and(|mut r|{let had=r.snapshot().is_some();r.clear();had});
            if had_receipt{if let Some(w)=app.get_webview_window(windows::TOOLBAR){let _=w.hide();}changed(app);}
            journal::record(app, TraceInfo::new(TraceCode::Pointer, id));
            state.last_id.store(id, Ordering::SeqCst);
            let mode = state
                .mode
                .lock()
                .ok()
                .map(|m| m.clone())
                .unwrap_or_default();
            if mode == "toolbar" {
                if let Some(w) = app.get_webview_window(windows::TOOLBAR) {
                    let _ = w.hide();
                }
                if let Ok(mut c) = state.capture.lock() {
                    c.take();
                }
                if let Ok(mut mode)=state.mode.lock(){*mode="quiet".into();}
                changed(app);
            } else if mode != "quiet"
                && !state.pinned.load(Ordering::SeqCst)
                && !state.busy.load(Ordering::SeqCst)
            {
                clear(app);
            }
        }
        Event::Selection { capture, .. } => {
            if state.busy.load(Ordering::SeqCst)
                || state.last_id.load(Ordering::SeqCst) != capture.id
            {
                journal::record(
                    app,
                    TraceInfo::new(
                        if state.busy.load(Ordering::SeqCst) {
                            TraceCode::HostBusy
                        } else {
                            TraceCode::HostStale
                        },
                        capture.id,
                    ),
                );
                return;
            }
            let mode = state
                .mode
                .lock()
                .ok()
                .map(|m| m.clone())
                .unwrap_or_default();
            if mode != "quiet" && mode != "toolbar" {
                journal::record(app, TraceInfo::new(TraceCode::HostMode, capture.id));
                return;
            }
            if state
                .preferences
                .lock()
                .ok()
                .is_none_or(|p| !p.enabled || p.excluded_apps.contains(&capture.app))
            {
                journal::record(app, TraceInfo::new(TraceCode::HostExcluded, capture.id));
                return;
            }
            let capture_id = capture.id;
            if let Ok(mut receipts)=state.receipts.lock(){receipts.clear();}
            if let Ok(mut c) = state.capture.lock() {
                *c = Some(capture);
            }
            if let Ok(mut m) = state.mode.lock() {
                *m = "toolbar".into();
            }
            journal::record(app, TraceInfo::new(TraceCode::WindowAttempt, capture_id));
            state.measured_id.store(0, Ordering::SeqCst);
            if let Some(window) = app.get_webview_window(windows::TOOLBAR) { let _ = window.hide(); }
            if let Err(error) = windows::prepare(app, windows::TOOLBAR, 620.0, 66.0) {
                let mut info = TraceInfo::new(TraceCode::WindowFailed, capture_id);
                info.stage = windows::error_code(&error);
                journal::record(app, info);
                set_status(app, &error);
            }
            changed(app);
        }
        Event::Status { code, .. } => {
            let mut info = TraceInfo::new(TraceCode::Status, 0);
            info.reason = match code.as_str() {
                "listener_conflict" => 1,
                "hook_failed" => 2,
                "native_load_failed" => 3,
                "native_symbols_missing" => 4,
                "native_initialize_failed" => 5,
                "dpi_initialize_failed" => 6,
                _ => 0,
            };
            journal::record(app, info);
            set_status(
                app,
                match code.as_str() {
                    "listener_conflict" => "另一个划词测试版正在监听，请先退出旧测试版",
                    "hook_failed" => "系统未能开启划词监听",
                    "dpi_initialize_failed" => "系统未能初始化划词屏幕坐标",
                    _ => "划词组件未能启动，可关闭后重新开启",
                },
            );
        }
        Event::Stopped { .. } => set_status(app, "划词按钮已停止"),
    }
}
fn require_session(app: &tauri::AppHandle, epoch: u64, id: u64) -> Result<Capture, String> {
    let state = app.state::<SelectionState>();
    if state.epoch.load(Ordering::SeqCst) != epoch {
        return Err("选区已失效，请重新划选".into());
    }
    let result = state
        .capture
        .lock()
        .map_err(|_| "选区暂不可用")?
        .clone()
        .filter(|c| c.id == id)
        .ok_or_else(|| "选区已失效，请重新划选".into());
    result
}
fn allowed_action(app: &tauri::AppHandle, action: SelectionAction) -> bool {
    app.state::<SelectionState>()
        .preferences
        .lock()
        .ok()
        .is_some_and(|p| p.actions.iter().any(|a| a.id == action && a.visible))
}

#[cfg(test)]
mod tests {
    use super::*;
    use pometodo_core::{
        local::LocalStorage,
        smart_arrange::{SmartArrangePreferences, SmartArrangeSource},
    };

    #[test]
    fn persisted_switches_are_independent_when_refreshing_selection() {
        let dir = tempfile::tempdir().unwrap();
        let mut storage = LocalStorage::open(dir.path()).unwrap();
        let mut selection = SelectionCapturePreferences {
            enabled: true,
            excluded_apps: vec!["fixture-editor.exe".into()],
            ..Default::default()
        };
        selection.actions.swap(0, 3);
        selection.actions[1].visible = false;
        for selection_enabled in [true, false] {
            let smart_before = storage.repo.smart_arrange_preferences().unwrap();
            selection.enabled = selection_enabled;
            storage.repo.set_selection_capture_preferences(selection.clone()).unwrap();
            assert_eq!(storage.repo.smart_arrange_preferences().unwrap(), smart_before);
            for smart_enabled in [false, true] {
                let smart = SmartArrangePreferences {
                    enabled: smart_enabled,
                    source: SmartArrangeSource::Byok,
                };
                storage.repo.set_smart_arrange_preferences(smart.clone()).unwrap();
                let (actual, listening) = refresh_preferences(&storage).unwrap();
                assert_eq!(actual, selection, "读取监听设置不能改写按钮顺序、显隐或排除项");
                assert_eq!(listening, selection_enabled, "智能整理开关不能停止划词监听");
                assert_eq!(storage.repo.smart_arrange_preferences().unwrap(), smart);
                assert_eq!(storage.repo.selection_capture_preferences().unwrap(), selection);
            }
        }
        drop(storage);
        let storage = LocalStorage::open(dir.path()).unwrap();
        assert_eq!(refresh_preferences(&storage).unwrap(), (selection, false));
        assert!(storage.repo.smart_arrange_preferences().unwrap().enabled);
    }
}
