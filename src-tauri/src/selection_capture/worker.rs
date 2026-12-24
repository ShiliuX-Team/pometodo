//! 隔离进程仅获取选文；不初始化主程序、数据库、账户或网络。
use super::protocol::{Capture, Control, Event, TraceCode, TraceInfo, VERSION};
use std::{
    io::{BufReader, Write},
    sync::{
        atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering},
        mpsc::{self, SyncSender},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use windows::{
    core::{PCSTR, PCWSTR, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, LRESULT, POINT, WPARAM},
        System::{
            LibraryLoader::{
                GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
                LOAD_LIBRARY_SEARCH_SYSTEM32,
            },
            Threading::{
                GetCurrentProcessId, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
                PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        UI::{
            Input::KeyboardAndMouse::{GetAsyncKeyState, GetDoubleClickTime, VK_CONTROL, VK_MENU},
            WindowsAndMessaging::*,
        },
    },
};

#[repr(C)]
struct NativeResult {
    request_id: u64,
    method: i32,
    pos_level: i32,
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    text_length: i32,
    text: [u16; 16385],
}
type SetGeneration = unsafe extern "C" fn(u64);
static GENERATION_FN: AtomicUsize = AtomicUsize::new(0);
fn publish_generation(value: u64) {
    let pointer = GENERATION_FN.load(Ordering::SeqCst);
    if pointer != 0 {
        unsafe {
            let function: SetGeneration = std::mem::transmute(pointer);
            function(value);
        }
    }
}
fn invalidate(state: &State) -> u64 {
    let id = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    publish_generation(id);
    id
}
type Initialize = unsafe extern "C" fn() -> i32;
type Shutdown = unsafe extern "C" fn();
type CaptureGesture = unsafe extern "C" fn(i64, u64, i32, i32, i32, i32, i32, i32, *mut NativeResult) -> i32;
type GestureAbiVersion = unsafe extern "C" fn() -> u32;
const GESTURE_ABI_VERSION: u32 = 1;
fn gesture_abi_supported(version: u32) -> bool { version == GESTURE_ABI_VERSION }
#[repr(C)]
#[derive(Default)]
struct NativeDiagnostics {
    request_id: u64,
    version: u32,
    struct_size: u32,
    stage: i32,
    reason: i32,
    capture_status: i32,
    method: i32,
    pos_level: i32,
    target_pid: u32,
    foreground_pid: u32,
    focused_pid: u32,
    retrieval_stage: i32,
    last_retrieval_stage: i32,
    attempted_mask: u32,
    hresult: i32,
}
type ReadDiagnostics = unsafe extern "C" fn(*mut NativeDiagnostics) -> i32;
struct State {
    parent: u32,
    epoch: u64,
    paused: AtomicBool,
    stop: AtomicBool,
    generation: AtomicU64,
    excluded: Mutex<Vec<String>>,
}
#[derive(Clone, Copy)]
struct Signal {
    kind: u32,
    point: POINT,
    hwnd: isize,
    id: u64,
    at: Instant,
    cursor: i32,
}
#[derive(Default)]
struct PointerGesture {
    down: Option<Signal>,
    last: Option<Signal>,
}
impl PointerGesture {
    fn update(&mut self, signal: Signal) -> Option<Signal> {
        if signal.kind == OWNED_HIT {
            self.down = None; self.last = None;
            return None;
        }
        if signal.kind == WM_LBUTTONDOWN { self.down = Some(signal); return None; }
        if signal.kind != WM_LBUTTONUP { self.down = None; return None; }
        self.down.take()
    }
}
fn same_gesture(start: &Signal, end: &Signal) -> bool {
    start.hwnd == end.hwnd && start.id == end.id
}
// Only standard system cursors have a known meaning. Custom/failed snapshots
// remain unknown; the native automatic-copy gate must not infer text from them.
unsafe fn cursor_snapshot() -> i32 {
    let mut info = CURSORINFO { cbSize: std::mem::size_of::<CURSORINFO>() as u32, ..Default::default() };
    if GetCursorInfo(&mut info).is_err() || info.flags != CURSOR_SHOWING { return 0; }
    for (resource, kind) in [(IDC_IBEAM, 2), (IDC_ARROW, 1), (IDC_HAND, 3)] {
        if LoadCursorW(None, resource).ok() == Some(info.hCursor) { return kind; }
    }
    0
}
static STATE: OnceLock<Arc<State>> = OnceLock::new();
static SIGNAL: OnceLock<SyncSender<Signal>> = OnceLock::new();
static HOOK_THREAD: AtomicU32 = AtomicU32::new(0);
static OUTPUT: Mutex<()> = Mutex::new(());
const OWNED_HIT: u32 = WM_APP + 42;
fn output(event: Event) {
    if let Ok(_guard) = OUTPUT.lock() {
        if let Ok(text) = serde_json::to_string(&event) {
            let mut out = std::io::stdout().lock();
            let _ = writeln!(out, "{text}");
            let _ = out.flush();
        }
    }
}
fn status(state: &State, code: &str) {
    output(Event::Status {
        version: VERSION,
        epoch: state.epoch,
        code: code.into(),
    });
}
fn trace(state: &State, info: TraceInfo) {
    output(Event::Diagnostic {
        version: VERSION,
        epoch: state.epoch,
        info,
    });
}
unsafe fn owned(hwnd: HWND, state: &State) -> bool {
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    pid == 0 || pid == state.parent || pid == GetCurrentProcessId()
}
unsafe extern "system" fn hook(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code >= 0 {
        if let (Some(state), Some(sender)) = (STATE.get(), SIGNAL.get()) {
            let kind = w.0 as u32;
            if !state.stop.load(Ordering::Relaxed)
                && matches!(
                    kind,
                    WM_LBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONDOWN | WM_MOUSEWHEEL
                )
            {
                let mouse = &*(l.0 as *const MSLLHOOKSTRUCT);
                let target = GetAncestor(WindowFromPoint(mouse.pt), GA_ROOT);
                if !owned(target, state) {
                    let id = if kind != WM_LBUTTONUP {
                        invalidate(state)
                    } else {
                        state.generation.load(Ordering::SeqCst)
                    };
                    let _ = sender.try_send(Signal {
                        kind,
                        point: mouse.pt,
                        hwnd: target.0 as isize,
                        id,
                        at: Instant::now(),
                        cursor: cursor_snapshot(),
                    });
                } else if matches!(kind, WM_LBUTTONDOWN | WM_RBUTTONDOWN) {
                    // Cancel pending automatic work without a host Pointer event:
                    // toolbar clicks must remain usable, but cannot finish an old
                    // external drag or keep its double-click chain alive.
                    invalidate(state);
                    // Diagnose self-window filtering without text or hook-thread I/O.
                    let _ = sender.try_send(Signal {kind:OWNED_HIT,point:POINT::default(),hwnd:target.0 as isize,id:0,at:Instant::now(),cursor:0});
                }
            }
        }
    }
    CallNextHookEx(None, code, w, l)
}
fn software(hwnd: isize) -> String {
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(HWND(hwnd as *mut _), Some(&mut pid));
        if let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            let mut data = [0u16; 32768];
            let mut length = data.len() as u32;
            let result = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(data.as_mut_ptr()),
                &mut length,
            );
            let _ = CloseHandle(handle);
            if result.is_ok() {
                let full = String::from_utf16_lossy(&data[..length as usize]);
                return full
                    .rsplit(['\\', '/'])
                    .next()
                    .unwrap_or("unknown.exe")
                    .to_lowercase();
            }
        }
        "unknown.exe".into()
    }
}
fn capture_loop(state: Arc<State>, rx: mpsc::Receiver<(Signal, Signal)>, dll: std::path::PathBuf) {
    unsafe {
        let path: Vec<u16> = dll
            .as_os_str()
            .to_string_lossy()
            .encode_utf16()
            .chain(Some(0))
            .collect();
        let library = match LoadLibraryExW(
            PCWSTR(path.as_ptr()),
            None,
            LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
        ) {
            Ok(l) => l,
            Err(_) => {
                status(&state, "native_load_failed");
                return;
            }
        };
        let initialize = GetProcAddress(library, PCSTR(b"lab_initialize\0".as_ptr()));
        let shutdown = GetProcAddress(library, PCSTR(b"lab_shutdown\0".as_ptr()));
        let capture = GetProcAddress(library, PCSTR(b"lab_capture_gesture\0".as_ptr()));
        let (Some(initialize), Some(shutdown), Some(capture)) = (initialize, shutdown, capture)
        else {
            status(&state, "native_symbols_missing");
            return;
        };
        let initialize: Initialize = std::mem::transmute(initialize);
        let shutdown: Shutdown = std::mem::transmute(shutdown);
        let capture: CaptureGesture = std::mem::transmute(capture);
        let Some(abi) = GetProcAddress(library, PCSTR(b"lab_gesture_abi_version\0".as_ptr())) else {
            status(&state, "native_symbols_missing"); return;
        };
        let abi: GestureAbiVersion = std::mem::transmute(abi);
        if !gesture_abi_supported(abi()) { status(&state, "native_symbols_missing"); return; }
        let Some(read_diagnostics) =
            GetProcAddress(library, PCSTR(b"lab_get_diagnostics\0".as_ptr()))
        else {
            status(&state, "native_symbols_missing");
            return;
        };
        let read_diagnostics: ReadDiagnostics = std::mem::transmute(read_diagnostics);
        let Some(generation) = GetProcAddress(library, PCSTR(b"lab_set_generation\0".as_ptr()))
        else {
            status(&state, "native_symbols_missing");
            return;
        };
        GENERATION_FN.store(generation as usize, Ordering::SeqCst);
        publish_generation(state.generation.load(Ordering::SeqCst));
        if initialize() <= 0 {
            status(&state, "native_initialize_failed");
            return;
        }
        output(Event::Ready {
            version: VERSION,
            epoch: state.epoch,
        });
        for (start, end) in rx {
            if state.stop.load(Ordering::SeqCst) {
                break;
            }
            std::thread::sleep(Duration::from_millis(65));
            if state.paused.load(Ordering::SeqCst)
                || !same_gesture(&start, &end)
                || end.id != state.generation.load(Ordering::SeqCst)
                || end.at.elapsed() > Duration::from_secs(2)
            {
                trace(
                    &state,
                    TraceInfo::new(
                        if state.paused.load(Ordering::SeqCst) {
                            TraceCode::CapturePaused
                        } else if end.at.elapsed() > Duration::from_secs(2) {
                            TraceCode::CaptureLate
                        } else {
                            TraceCode::CaptureStale
                        },
                        end.id,
                    ),
                );
                continue;
            }
            let app = software(end.hwnd);
            if state
                .excluded
                .lock()
                .ok()
                .is_none_or(|apps| apps.contains(&app))
            {
                let mut info = TraceInfo::new(TraceCode::Excluded, end.id);
                info.app = app;
                trace(&state, info);
                continue;
            }
            // The DLL acquires the shared copy gate only inside clipboard fallback.
            // A slow UIA provider must not hold the main app's clipboard channel.
            let began = Instant::now();
            let mut info = TraceInfo::new(TraceCode::CaptureStarted, end.id);
            info.app = app.clone();
            trace(&state, info);
            let mut result: Box<NativeResult> = Box::new(std::mem::zeroed());
            let rc = capture(
                end.hwnd as i64,
                end.id,
                start.point.x,
                start.point.y,
                end.point.x,
                end.point.y,
                start.cursor,
                end.cursor,
                &mut *result,
            );
            let mut diagnostics = NativeDiagnostics::default();
            let _ = read_diagnostics(&mut diagnostics);
            let mut info = TraceInfo::new(TraceCode::CaptureResult, end.id);
            info.app = app.clone();
            info.elapsed_ms = began.elapsed().as_millis().min(600000) as u64;
            info.result = rc;
            info.reason = diagnostics.reason;
            info.stage = diagnostics.stage;
            trace(&state, info);
            if state.stop.load(Ordering::SeqCst)
                || state.paused.load(Ordering::SeqCst)
                || end.id != state.generation.load(Ordering::SeqCst)
                || began.elapsed() > Duration::from_secs(2)
                || rc != 1
                || result.text_length <= 0
                || result.text_length > 16384
            {
                if rc == 1 {
                    trace(
                        &state,
                        TraceInfo::new(
                            if state.paused.load(Ordering::SeqCst) {
                                TraceCode::CapturePaused
                            } else if began.elapsed() > Duration::from_secs(2) {
                                TraceCode::CaptureLate
                            } else {
                                TraceCode::CaptureStale
                            },
                            end.id,
                        ),
                    );
                }
                continue;
            }
            let text = String::from_utf16_lossy(&result.text[..result.text_length as usize]);
            if text.trim().is_empty() {
                trace(&state, TraceInfo::new(TraceCode::EmptyText, end.id));
                continue;
            }
            let rect = if result.pos_level == 2 {
                if result.right <= result.left || result.bottom <= result.top {
                    trace(&state, TraceInfo::new(TraceCode::InvalidRect, end.id));
                    continue;
                }
                [result.left, result.top, result.right, result.bottom]
            } else {
                let x = start.point.x.min(end.point.x);
                let y = start.point.y.min(end.point.y);
                [
                    x,
                    y,
                    start.point.x.max(end.point.x).max(x.saturating_add(1)),
                    start.point.y.max(end.point.y).max(y.saturating_add(1)),
                ]
            };
            output(Event::Selection {
                version: VERSION,
                epoch: state.epoch,
                capture: Capture {
                    id: end.id,
                    text,
                    app,
                    rect,
                    exact: result.pos_level == 2,
                },
            });
        }
        GENERATION_FN.store(0, Ordering::SeqCst);
        shutdown(); // Keep the module loaded until worker exit; a concurrent atomic-only cancel call may still be returning.
    }
}

pub fn run(dll: std::path::PathBuf, parent: u32, epoch: u64) {
    let state = Arc::new(State {
        parent,
        epoch,
        paused: AtomicBool::new(true),
        stop: AtomicBool::new(false),
        generation: AtomicU64::new(0),
        excluded: Mutex::new(Vec::new()),
    });
    // Before any hook/capture thread or native DLL initialization: all coordinates
    // (MSLLHOOKSTRUCT, hit-testing, UIA and native rects) must be physical pixels.
    if super::dpi::initialize().is_err() {
        status(&state, "dpi_initialize_failed");
        return;
    }
    let _listener = match super::instance::enter("*") {
        Ok(guard) => guard,
        Err(_) => {
            status(&state, "listener_conflict");
            return;
        }
    };
    let (tx, rx) = mpsc::sync_channel(64);
    let _ = SIGNAL.set(tx.clone());
    let _ = STATE.set(state.clone());
    let (capture_tx, capture_rx) = mpsc::sync_channel(1);
    let capture_state = state.clone();
    let capture_thread = std::thread::spawn(move || capture_loop(capture_state, capture_rx, dll));
    let hook_state = state.clone();
    let hook_thread = std::thread::spawn(move || unsafe {
        let mut msg = MSG::default();
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
        HOOK_THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
        match SetWindowsHookExW(WH_MOUSE_LL, Some(hook), None, 0) {
            Ok(handle) => {
                trace(&hook_state, TraceInfo::new(TraceCode::HookInstalled, 0));
                while !hook_state.stop.load(Ordering::SeqCst)
                    && GetMessageW(&mut msg, None, 0, 0).as_bool()
                {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                let _ = UnhookWindowsHookEx(handle);
            }
            Err(_) => status(&hook_state, "hook_failed"),
        };
    });
    let input_state = state.clone();
    std::thread::spawn(move || {
        let mut input = BufReader::new(std::io::stdin());
        while let Ok(Some(line)) = super::protocol::read_line(&mut input) {
            match serde_json::from_str::<Control>(&line) {
                Ok(control) => {
                    let mut invalidates = true;
                    if let Ok(mut excluded) = input_state.excluded.lock() {
                        invalidates = control.invalidates_capture(&excluded);
                        *excluded = control.excluded_apps;
                    }
                    input_state.paused.store(control.paused, Ordering::SeqCst);
                    if invalidates {
                        invalidate(&input_state);
                    }
                    trace(
                        &input_state,
                        TraceInfo::new(
                            if control.paused {
                                TraceCode::Paused
                            } else {
                                TraceCode::Resumed
                            },
                            input_state.generation.load(Ordering::SeqCst),
                        ),
                    );
                }
                Err(_) => break,
            }
        }
        input_state.stop.store(true, Ordering::SeqCst);
        invalidate(&input_state);
        unsafe {
            let _ = PostThreadMessageW(
                HOOK_THREAD.load(Ordering::SeqCst),
                WM_QUIT,
                WPARAM(0),
                LPARAM(0),
            );
        }
        let _ = tx.send(Signal {
            kind: WM_QUIT,
            point: POINT::default(),
            hwnd: 0,
            id: 0,
            at: Instant::now(),
            cursor: 0,
        });
    });
    let mut gesture = PointerGesture::default();
    while let Ok(signal) = rx.recv() {
        if signal.kind == WM_QUIT {
            break;
        }
        if signal.kind == OWNED_HIT {
            gesture.update(signal);
            let mut info = TraceInfo::new(TraceCode::OwnedHit, 0);
            info.reason = if signal.hwnd == 0 {1} else {0};
            let style = unsafe {GetWindowLongPtrW(HWND(signal.hwnd as *mut _), GWL_EXSTYLE)};
            info.stage = (if style & WS_EX_TRANSPARENT.0 as isize != 0 {1} else {0}) | (if style & WS_EX_LAYERED.0 as isize != 0 {2} else {0});
            trace(&state, info);
            continue;
        }
        if signal.kind != WM_LBUTTONUP {
            output(Event::Pointer {
                version: VERSION,
                epoch,
                id: signal.id,
            });
        }
        let Some(start) = gesture.update(signal) else {
            continue;
        };
        if !same_gesture(&start, &signal) || state.paused.load(Ordering::SeqCst) {
            continue;
        }
        let dragged = unsafe {
            (start.point.x - signal.point.x).abs() >= GetSystemMetrics(SM_CXDRAG)
                || (start.point.y - signal.point.y).abs() >= GetSystemMetrics(SM_CYDRAG)
        };
        let double = gesture.last.is_some_and(|p| unsafe {
            p.hwnd == signal.hwnd
                && signal.at.duration_since(p.at).as_millis() <= GetDoubleClickTime() as u128
                && (p.point.x - signal.point.x).abs() < GetSystemMetrics(SM_CXDOUBLECLK)
                && (p.point.y - signal.point.y).abs() < GetSystemMetrics(SM_CYDOUBLECLK)
        });
        gesture.last = Some(signal);
        if (dragged || double)
            && unsafe { GetAsyncKeyState(VK_CONTROL.0 as i32) } >= 0
            && unsafe { GetAsyncKeyState(VK_MENU.0 as i32) } >= 0
        {
            trace(&state, TraceInfo::new(TraceCode::GestureQueued, signal.id));
            if capture_tx.try_send((start, signal)).is_err() {
                trace(&state, TraceInfo::new(TraceCode::QueueBusy, signal.id));
            }
        }
    }
    state.stop.store(true, Ordering::SeqCst);
    drop(capture_tx);
    let _ = hook_thread.join();
    let _ = capture_thread.join();
    output(Event::Stopped {
        version: VERSION,
        epoch,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn owned_pointer_cannot_reuse_an_old_external_down_or_double_click() {
        let down = Signal { kind: WM_LBUTTONDOWN, point: POINT::default(), hwnd: 9, id: 7, at: Instant::now(), cursor: 2 };
        let mut gesture = PointerGesture::default();
        gesture.update(down);
        gesture.last = Some(Signal { kind: WM_LBUTTONUP, ..down });
        // The preceding mouse-up landed in a Pome window and was filtered.
        gesture.update(Signal { kind: OWNED_HIT, hwnd: 20, ..down });
        assert!(gesture.down.is_none(), "owned down must cancel the pending external drag");
        assert!(gesture.last.is_none(), "owned down must cancel an external double-click chain");
        assert!(gesture.update(Signal { kind: WM_LBUTTONUP, ..down }).is_none());
    }
    #[test]
    fn gesture_abi_requires_the_exact_new_contract() {
        assert!(gesture_abi_supported(1));
        for version in [0, 2, u32::MAX] { assert!(!gesture_abi_supported(version)); }
    }
    #[test]
    fn cursor_evidence_cannot_cross_gestures_or_windows() {
        let start = Signal { kind: WM_LBUTTONDOWN, point: POINT { x: 10, y: 20 }, hwnd: 1, id: 7, at: Instant::now(), cursor: 2 };
        let mut end = Signal { kind: WM_LBUTTONUP, point: POINT { x: 30, y: 20 }, ..start };
        assert!(same_gesture(&start, &end));
        end.id = 8;
        assert!(!same_gesture(&start, &end));
        end.id = 7; end.hwnd = 2;
        assert!(!same_gesture(&start, &end));
    }
    #[test]
    fn diagnostics_abi_matches_native() {
        assert_eq!(std::mem::size_of::<super::NativeDiagnostics>(), 64);
    }
}
