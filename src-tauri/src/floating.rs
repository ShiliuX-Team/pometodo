use crate::commands::StorageState;
use crate::floating_coordinates::{ContentMapping, FloatingGeometry};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    DragDropEvent, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewEvent, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder,
};

// 成熟桌宠架构（360 式）：浮球窗口常驻覆盖整个工作区、全透明，
// 鼠标不在球上时整窗穿透（不挡桌面）；球/面板/贴边探头都是窗口内的元素。
const FLOATING_FOCUS_GRACE_MS: u64 = 100;
// 视觉球体半径（CSS像素）：SVG 圆实际半径 26.9，含 7 CSS像素容差。
const BALL_VISUAL_RADIUS: f64 = 27.0;
const HIT_TOLERANCE: f64 = 7.0;
// 面板命中区外扩（CSS像素）。
const PANEL_HIT_PAD: f64 = 6.0;
const HIT_POLL_MS: u64 = 50;
// —— 拖放进球（把图片/文件丢到球上）——
// 一次拖进来的最多处理几个，与前端 drop.ts 的 DROP_QUEUE_LIMIT 同一个数。
const DROP_BATCH_LIMIT: usize = 6;
// 大小上限沿用附件箱那两套口径：图片 32 MB，其他格式 64 MB。
const DROP_MAX_IMAGE_BYTES: u64 = 32 * 1024 * 1024;
const DROP_MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
// 与 clipboard.rs::read_clipboard_image_file 同一张图片白名单（第一批只认这几类）。
const DROP_IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "bmp", "gif", "webp"];

#[derive(Default)]
pub struct FloatingState {
    expanded: AtomicBool,
    task_edit_active: AtomicBool,
    ball_focused: AtomicBool,
    // 当前这一块是不是"我们主动要过焦点"弹出来的（用户点球打开的菜单＝是；
    // 到点提醒卡、选时长那一行、贴边悬停带出来的菜单＝否）。只有前者由失焦负责收。
    focus_holds: AtomicBool,
    main_open: Mutex<MainOpenState>,
    // 球心、当前overlay、CSS视口同批保存，不能混用不同帧或窗口DPI。
    geometry: Mutex<Option<FloatingGeometry>>,
    // 上一次穿透判定结果，用于只在变化时切换，减少系统调用。
    ignore: AtomicBool,
    style_repairs: AtomicU64,
    style_failures: AtomicU64,
    last_style_error: Mutex<Option<u32>>,
    hit_pending: AtomicBool,
    pointer: Mutex<PointerPress>,
    hovering: AtomicBool,
    save: Mutex<SaveState>,
}

#[derive(Default)]
struct SaveState {
    path: Option<PathBuf>,
    changed: Option<Instant>,
    running: bool,
}

// 只接受实际送达本窗口的按下，不从旧 hover 猜测按下起点。
#[derive(Default)]
struct PointerPress {
    active: bool,
}

#[derive(Default)]
struct MainOpenState {
    generation: u64,
    phase: MainOpenPhase,
    in_flight: bool,
}

#[derive(Default, PartialEq)]
enum MainOpenPhase {
    #[default]
    Idle,
    Opening,
    Recovering,
}

fn record_floating_focus(state: &FloatingState, focused: bool) -> Option<u64> {
    state.ball_focused.store(focused, Ordering::SeqCst);
    let mut open = state.main_open.lock().ok()?;
    if focused && open.phase == MainOpenPhase::Recovering {
        open.phase = MainOpenPhase::Idle;
        open.generation += 1;
    }
    (!focused && open.phase == MainOpenPhase::Idle).then_some(open.generation)
}

fn collapse_floating_on_blur(state: &FloatingState, generation: u64, collapse: impl FnOnce()) -> bool {
    let Ok(open) = state.main_open.lock() else { return false };
    if open.phase == MainOpenPhase::Idle && open.generation == generation && should_collapse_on_blur(
        state.expanded.load(Ordering::SeqCst),
        state.focus_holds.load(Ordering::SeqCst),
        state.ball_focused.load(Ordering::SeqCst),
    ) {
        // Keep validation and emission in the same lock so a new handoff cannot start between them.
        collapse();
        true
    } else { false }
}

#[cfg(test)]
fn floating_blur_can_collapse(state: &FloatingState, generation: u64) -> bool {
    collapse_floating_on_blur(state, generation, || {})
}

impl PointerPress {
    fn ignore(&mut self, outside: bool, down: bool) -> bool {
        if !down {
            self.active = false;
        }
        outside && !self.active
    }
}

#[cfg(windows)]
fn primary_pointer_down() -> Option<bool> {
    use windows::Win32::UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON},
        WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON},
    };
    // GetAsyncKeyState 读物理按键，需要尊重 Windows 的左右键交换设置。
    let key = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 {
        VK_RBUTTON
    } else {
        VK_LBUTTON
    };
    Some(unsafe { GetAsyncKeyState(key.0 as i32) } < 0)
}

// WebView2 的输入子窗可能属于另一个线程／进程；GetCapture 只看当前线程，不适用。
// 直接读取前台输入队列的捕获窗口，补上 pointerdown IPC 送达之前的时间段。
#[cfg(windows)]
fn owns_pointer_capture(window: &WebviewWindow) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{GetGUIThreadInfo, IsChild, GUITHREADINFO};
    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    let hwnd = windows::Win32::Foundation::HWND(hwnd.0 as _);
    let mut info = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetGUIThreadInfo(0, &mut info) }.is_err() || info.hwndCapture.0.is_null() {
        return false;
    }
    info.hwndCapture == hwnd || unsafe { IsChild(hwnd, info.hwndCapture) }.as_bool()
}

#[cfg(not(windows))]
fn owns_pointer_capture(_window: &WebviewWindow) -> bool {
    false
}

#[cfg(not(windows))]
fn primary_pointer_down() -> Option<bool> {
    None
}

struct CursorEventStyle {
    ignored: bool,
    layered: bool,
}

impl CursorEventStyle {
    fn needs_change(&self, ignore: bool) -> bool {
        self.ignored != ignore || (ignore && !self.layered)
    }
}

fn cursor_event_style(window: &WebviewWindow, fallback: bool) -> CursorEventStyle {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_TRANSPARENT,
        };
        let hwnd = windows::Win32::Foundation::HWND(hwnd.0 as _);
        let style = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
        return CursorEventStyle {
            ignored: style & WS_EX_TRANSPARENT.0 != 0,
            layered: style & WS_EX_LAYERED.0 != 0,
        };
    }
    CursorEventStyle {
        ignored: fallback,
        layered: true,
    }
}

fn cursor_events_ignored(window: &WebviewWindow, fallback: bool) -> bool {
    cursor_event_style(window, fallback).ignored
}

// Tao caches IGNORE_CURSOR_EVENT and skips same-value setters. If a native style write
// was missed, the cache can disagree with the HWND indefinitely. Reconcile only the
// input bits on the owning window thread, after asking Tauri to update its cache.
#[cfg(windows)]
fn repair_cursor_style(hwnd: windows::Win32::Foundation::HWND, ignore: bool) -> Result<bool, u32> {
    use windows::Win32::{
        Foundation::{GetLastError, SetLastError, WIN32_ERROR},
        UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_FRAMECHANGED,
            SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_LAYERED, WS_EX_TRANSPARENT,
        },
    };
    unsafe {
        SetLastError(WIN32_ERROR(0));
        let before = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let read_error = GetLastError().0;
        if before == 0 && read_error != 0 {
            return Err(read_error);
        }
        let transparent = WS_EX_TRANSPARENT.0 as isize;
        let desired = if ignore {
            before | transparent | WS_EX_LAYERED.0 as isize
        } else {
            before & !transparent
        };
        if before == desired {
            return Ok(false);
        }
        // A zero previous value is a valid success; distinguish it using LastError.
        SetLastError(WIN32_ERROR(0));
        let previous = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, desired);
        let write_error = GetLastError().0;
        if previous == 0 && write_error != 0 {
            return Err(write_error);
        }
        // Notify Windows' style cache just as Tao does after a normal style change.
        SetWindowPos(
            hwnd,
            None,
            0,
            0,
            0,
            0,
            SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER,
        )
        .map_err(|error| (error.code().0 as u32) & 0xffff)?;
        SetLastError(WIN32_ERROR(0));
        let after = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let verify_error = GetLastError().0;
        if after == 0 && verify_error != 0 {
            return Err(verify_error);
        }
        if after != desired {
            // ERROR_INVALID_DATA: the window did not retain the requested style.
            return Err(13);
        }
        Ok(true)
    }
}

fn set_cursor_events_ignored(window: &WebviewWindow, ignore: bool) -> Result<bool, Option<u32>> {
    window.set_ignore_cursor_events(ignore).map_err(|_| None)?;
    #[cfg(windows)]
    {
        let hwnd = window.hwnd().map_err(|_| None)?;
        repair_cursor_style(windows::Win32::Foundation::HWND(hwnd.0 as _), ignore).map_err(Some)
    }
    #[cfg(not(windows))]
    {
        Ok(false)
    }
}

pub(crate) fn diagnostic_snapshot(
    app: &tauri::AppHandle,
) -> Option<crate::diagnostics::FloatingDiagnosticSnapshot> {
    let window = app.get_webview_window("floating")?;
    let state = app.state::<FloatingState>();
    let center = state.geometry.lock().ok()?.map(|g| (g.x, g.y)).unwrap_or((0.0, 0.0));
    let origin = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    let cached_ignore = state.ignore.load(Ordering::SeqCst);
    let pointer_active = state.pointer.lock().ok()?.active;
    let last_style_error = *state.last_style_error.lock().ok()?;
    #[cfg(windows)]
    let actual_ignore = window
        .hwnd()
        .ok()
        .map(|_| cursor_events_ignored(&window, cached_ignore));
    #[cfg(not(windows))]
    let actual_ignore = None;
    Some(crate::diagnostics::FloatingDiagnosticSnapshot {
        actual_ignore,
        // Our last observation, not Tao's private cached flags.
        cached_ignore,
        center_x: center.0,
        center_y: center.1,
        scale: window.scale_factor().ok()?,
        origin_x: origin.x as f64,
        origin_y: origin.y as f64,
        width: size.width as f64,
        height: size.height as f64,
        pointer_active,
        expanded: state.expanded.load(Ordering::SeqCst),
        style_repairs: state.style_repairs.load(Ordering::SeqCst),
        style_failures: state.style_failures.load(Ordering::SeqCst),
        last_style_error,
    })
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct BallPosition {
    pub(crate) x: i32,
    pub(crate) y: i32,
}

#[derive(Serialize)]
pub struct RestoredBallCenter {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy)]
pub(crate) struct WorkArea {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) scale: f64,
}

pub(crate) fn work_area(window: &WebviewWindow) -> Result<WorkArea, String> {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
        .ok_or("无法读取显示器工作区")?;
    let area = monitor.work_area();
    Ok(WorkArea {
        x: area.position.x,
        y: area.position.y,
        width: area.size.width,
        height: area.size.height,
        scale: monitor.scale_factor(),
    })
}

// 把浮球窗口重新铺满当前显示器工作区：换显示器或改缩放后必须重铺，
// 否则窗口留在旧尺寸，球会跑到看不见的地方。
fn fit_to_work_area(window: &WebviewWindow) {
    if let Ok(area) = work_area(window) {
        let _ = window.set_size(PhysicalSize::new(area.width, area.height));
        let _ = window.set_position(PhysicalPosition::new(area.x, area.y));
    }
}

// —— 多显示器：拖动中把整张透明窗交接到光标所在的那块屏 ——
// 架构不变（一块屏一张穿透窗）：窗口任何时刻都完整落在一块屏上，WebView 只有一个缩放比例。
// 跨到缩放不同的屏时，tao 处理 WM_DPICHANGED 会按系统建议矩形再改一次窗口大小；
// 所以先移过去、再在新屏上按工作区重设一次——第二次已在同一 DPI 内，不会再被改。
fn place_on_monitor(window: &WebviewWindow, monitor: &tauri::Monitor) {
    let area = monitor.work_area();
    for _ in 0..2 {
        let _ = window.set_position(PhysicalPosition::new(area.position.x, area.position.y));
        let _ = window.set_size(PhysicalSize::new(area.size.width, area.size.height));
    }
}

fn same_monitor(a: &tauri::Monitor, b: &tauri::Monitor) -> bool {
    a.position() == b.position() && a.size() == b.size()
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct ScreenRect {
    x: i64,
    y: i64,
    width: i64,
    height: i64,
}

impl ScreenRect {
    fn of(monitor: &tauri::Monitor) -> Self {
        Self {
            x: monitor.position().x as i64,
            y: monitor.position().y as i64,
            width: monitor.size().width as i64,
            height: monitor.size().height as i64,
        }
    }
}

// 显示器拼接处允许的缝（物理像素）：驱动上报的边界偶尔差一两个像素。
const MONITOR_SEAM_TOLERANCE: i64 = 2;

/// 当前屏左、右两条边上「外侧还挨着别的屏」的纵向区段（物理像素，屏幕绝对坐标）。
/// 用整块屏的矩形判断，不用工作区——任务栏会在屏与屏之间留出假缝。
/// 做法同 Shimeji 的 ComplexArea：某条边外侧另有一块屏的对边贴着它，这一段就是「屏间内边」，不是外缘。
fn neighbor_spans(current: ScreenRect, others: &[ScreenRect]) -> (Vec<(i64, i64)>, Vec<(i64, i64)>) {
    let (mut left, mut right) = (Vec::new(), Vec::new());
    for other in others {
        if *other == current {
            continue;
        }
        let top = current.y.max(other.y);
        let bottom = (current.y + current.height).min(other.y + other.height);
        if bottom <= top {
            continue;
        }
        if (other.x + other.width - current.x).abs() <= MONITOR_SEAM_TOLERANCE {
            left.push((top, bottom));
        }
        if (other.x - (current.x + current.width)).abs() <= MONITOR_SEAM_TOLERANCE {
            right.push((top, bottom));
        }
    }
    (left, right)
}

/// 当前屏上缘「外侧还挨着别的屏」的横向区段（物理像素）：上面摞着一块屏时，那一段不是外缘，不贴顶。
fn neighbor_spans_above(current: ScreenRect, others: &[ScreenRect]) -> Vec<(i64, i64)> {
    others
        .iter()
        .filter(|other| **other != current)
        .filter(|other| (other.y + other.height - current.y).abs() <= MONITOR_SEAM_TOLERANCE)
        .filter_map(|other| {
            let left = current.x.max(other.x);
            let right = (current.x + current.width).min(other.x + other.width);
            (right > left).then_some((left, right))
        })
        .collect()
}

/// 给前端的「屏间内边」：CSS 像素、相对浮球窗口内容区的纵向区段。球在这些区段里贴到左/右缘时，
/// 那一侧外面还有屏——不触发贴边隐藏，而是让球拖得过去。
#[derive(Serialize, Default, Debug, PartialEq)]
pub struct InnerEdges {
    left: Vec<[f64; 2]>,
    right: Vec<[f64; 2]>,
    /// 上缘：横向区段（CSS x）。
    top: Vec<[f64; 2]>,
}

fn inner_edges(app: &tauri::AppHandle, window: &WebviewWindow) -> Option<InnerEdges> {
    let current = window.current_monitor().ok().flatten()?;
    let others: Vec<ScreenRect> = app.available_monitors().ok()?.iter().map(ScreenRect::of).collect();
    let (left, right) = neighbor_spans(ScreenRect::of(&current), &others);
    let above = neighbor_spans_above(ScreenRect::of(&current), &others);
    let origin = window.inner_position().ok()?;
    let scale = window.scale_factor().ok()?;
    let css = |spans: Vec<(i64, i64)>, from: i64| -> Vec<[f64; 2]> {
        spans
            .into_iter()
            .map(|(start, end)| [(start - from) as f64 / scale, (end - from) as f64 / scale])
            .collect()
    };
    Some(InnerEdges {
        left: css(left, origin.y as i64),
        right: css(right, origin.y as i64),
        top: css(above, origin.x as i64),
    })
}

fn monitor_memory_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    let state = app.state::<StorageState>();
    let guard = state.inner.lock().ok()?;
    guard.as_ref().ok().map(|storage| storage.profile_directory.join("floating-monitor.json"))
}

// 记住球最后待在哪块屏（那块屏工作区中心，物理像素）：前端的球位是相对这块屏的 CSS 坐标，
// 下次启动必须先把窗口铺回同一块屏，否则球会被夹到主屏上。
fn remember_monitor(app: &tauri::AppHandle, monitor: &tauri::Monitor) {
    let Some(path) = monitor_memory_path(app) else { return };
    let area = monitor.work_area();
    let center = BallPosition {
        x: area.position.x + area.size.width as i32 / 2,
        y: area.position.y + area.size.height as i32 / 2,
    };
    let _ = write_position(&path, center);
}

// 启动时回到上次那块屏；那块屏已经拔掉就留在系统给的屏上（前端会把球夹回可见区）。
fn restore_monitor(app: &tauri::AppHandle, window: &WebviewWindow) -> bool {
    let Some(saved) = monitor_memory_path(app).as_deref().and_then(read_position) else { return false };
    let Ok(Some(monitor)) = app.monitor_from_point(saved.x as f64, saved.y as f64) else { return false };
    place_on_monitor(window, &monitor);
    true
}

/// 失焦该不该收这一块。规矩（作者 09-27 定）：**只有我们主动要过焦点的那一块，才由失焦负责收**。
/// 以前它不问是谁弹的——到点提醒卡明明没抢焦点，用户在别处随手一点（别的程序抢到焦点）就被打掉，
/// 表现为"卡片一闪就没"。现在这类卡由自己的规矩收（提醒卡 8 秒、选档点档或 ✕）。
fn should_collapse_on_blur(expanded: bool, focus_holds: bool, focused: bool) -> bool {
    expanded && focus_holds && !focused
}

fn collapse_if_unfocused(app: &tauri::AppHandle, generation: u64) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Focus can transfer between the ball and the panel in separate messages.
        std::thread::sleep(Duration::from_millis(FLOATING_FOCUS_GRACE_MS));
        let state = app.state::<FloatingState>();
        collapse_floating_on_blur(&state, generation, || {
            let _ = app.emit("pometodo-floating-collapse", ());
        });
    });
}

fn read_position(path: &std::path::Path) -> Option<BallPosition> {
    let file = fs::File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.take(257).read_to_end(&mut bytes).ok()?;
    if bytes.len() > 256 {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

fn write_position(path: &std::path::Path, position: BallPosition) -> Result<(), String> {
    let bytes = serde_json::to_vec(&position).map_err(|_| "浮球位置未能保存")?;
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, bytes).map_err(|_| "浮球位置未能保存")?;
    fs::rename(&temporary, path).map_err(|_| "浮球位置未能保存".into())
}

fn report(app: &tauri::AppHandle, error: String) {
    let _ = app.emit_to("floating", "pometodo-floating-error", &error);
    let _ = app.emit("pometodo-system-error", error);
}

fn hit_decision(
    cursor: (f64, f64),
    ball_center: (f64, f64),
    scale: f64,
    expanded: bool,
    overlay: Option<(f64, f64, f64, f64)>,
) -> (bool, bool) {
    // 返回 (是否穿透, 鼠标是否在球上)。输入须在同一尺度；生产入口统一为CSS像素、scale1。
    let radius = (BALL_VISUAL_RADIUS + HIT_TOLERANCE) * scale;
    let on_ball = (cursor.0 - ball_center.0).hypot(cursor.1 - ball_center.1) <= radius;
    // 只有"球 + 当前显示的那一块（菜单或气泡）"可交互，其余一律穿透：
    // 菜单开着也能直接点桌面，那一点会落到桌面并让菜单失焦收起。
    let pad = PANEL_HIT_PAD * scale;
    let in_overlay = match overlay {
        Some((x, y, w, h)) => {
            cursor.0 >= x - pad
                && cursor.0 <= x + w + pad
                && cursor.1 >= y - pad
                && cursor.1 <= y + h + pad
        }
        None => false,
    };
    let interactive = on_ball || in_overlay || (expanded && overlay.is_none());
    (!interactive, on_ball)
}

// 当前该不该穿透、鼠标在不在球上；读不到屏幕信息时返回 None（保持现状）。
fn hit_now(
    app: &tauri::AppHandle,
    window: &WebviewWindow,
    state: &FloatingState,
) -> Option<(bool, bool)> {
    let cursor = app.cursor_position().ok()?;
    let geometry = (*state.geometry.lock().ok()?)?;
    let mapping = content_mapping(window, geometry.viewport_width, geometry.viewport_height)?;
    Some(hit_in_content((cursor.x, cursor.y), geometry, mapping, state.expanded.load(Ordering::SeqCst)))
}

fn content_mapping(window: &WebviewWindow, width: f64, height: f64) -> Option<ContentMapping> {
    // WebView铺满无装饰窗口内容区；inner_*排除可能存在的边框／阴影。
    let origin = window.inner_position().ok()?;
    let size = window.inner_size().ok()?;
    ContentMapping::new((origin.x as f64, origin.y as f64), (size.width as f64, size.height as f64), (width, height))
}

fn hit_in_content(cursor: (f64, f64), geometry: FloatingGeometry, mapping: ContentMapping, expanded: bool) -> (bool, bool) {
    hit_decision(mapping.screen_to_css(cursor), (geometry.x, geometry.y), 1.0, expanded,
        geometry.overlay.map(|r| (r.x, r.y, r.width, r.height)))
}

// 只在判定变化时切系统状态并通知前端，避免每 50ms 反复调用。
fn apply_hit_on_main(app: &tauri::AppHandle, window: &WebviewWindow, state: &FloatingState) {
    let Some((ignore, on_ball)) = hit_now(app, window, state) else {
        return;
    };
    let ignore = match state.pointer.lock() {
        Ok(mut press) => match primary_pointer_down() {
            Some(down) => press.ignore(ignore, down) && !(down && owns_pointer_capture(window)),
            None => ignore && !press.active,
        },
        Err(_) => ignore,
    };
    // 读实际窗口样式，不能把“消息已入队”当作系统已执行，也不能信任过期缓存。
    let style = cursor_event_style(window, state.ignore.load(Ordering::SeqCst));
    let actual = style.ignored;
    state.ignore.store(actual, Ordering::SeqCst);
    if style.needs_change(ignore) {
        let outcome = set_cursor_events_ignored(window, ignore);
        state
            .ignore
            .store(cursor_events_ignored(window, actual), Ordering::SeqCst);
        let reason = match outcome {
            Ok(true) => {
                state.style_repairs.fetch_add(1, Ordering::SeqCst);
                Some(crate::diagnostics::FloatDiagnosticReason::StyleCorrected)
            }
            Ok(false) => None,
            Err(error) => {
                state.style_failures.fetch_add(1, Ordering::SeqCst);
                if let Ok(mut last) = state.last_style_error.lock() {
                    *last = error;
                }
                Some(crate::diagnostics::FloatDiagnosticReason::StyleFailed)
            }
        };
        if let Some(reason) = reason {
            if let Some(snapshot) = diagnostic_snapshot(app) {
                crate::diagnostics::record_float(app, reason, snapshot);
            }
        }
    }
    if state.hovering.load(Ordering::SeqCst) != on_ball {
        state.hovering.store(on_ball, Ordering::SeqCst);
        let _ = app.emit_to("floating", "pometodo-floating-hover", on_ball);
    }
}

fn apply_hit(app: &tauri::AppHandle, window: &WebviewWindow) {
    // 采样、决策、系统切换由同一窗口线程顺序执行；繁忙时最多排一项，避免旧决策积压。
    if app
        .state::<FloatingState>()
        .hit_pending
        .swap(true, Ordering::SeqCst)
    {
        return;
    }
    let queued_app = app.clone();
    let queued_window = window.clone();
    if window
        .run_on_main_thread(move || {
            let state = queued_app.state::<FloatingState>();
            apply_hit_on_main(&queued_app, &queued_window, &state);
            state.hit_pending.store(false, Ordering::SeqCst);
        })
        .is_err()
    {
        app.state::<FloatingState>()
            .hit_pending
            .store(false, Ordering::SeqCst);
    }
}

// 成熟桌宠的核心机制：穿透轮询。窗口常驻工作区，鼠标不在球上时整窗穿透，
// 在球上时恢复交互；进出球体各发一次 hover 事件驱动表情与概要气泡。
fn spawn_hit_test(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        loop {
            std::thread::sleep(Duration::from_millis(HIT_POLL_MS));
            let Some(window) = app.get_webview_window("floating") else {
                continue;
            };
            apply_hit(&app, &window);
            // 框架建窗时那次拖放挂号赶不上 WebView2 子窗口的出生，这里在它出现后补挂一次。
            crate::floating_drop_target::ensure_registered(&app, &window);
        }
    });
}

/// 收进附件箱的结果：`stored` 为 "image"（PNG）／"file"（原样落盘），失败只有 `error`。
/// 前端拿到的永远是附件编号，路径本身不进 WebView，也不给页面开"读任意文件"的口子。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DroppedFile {
    path: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    stored: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn dropped_name(path: &Path) -> String {
    path.file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_string()
}

fn dropped_extension(path: &Path) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default()
}

fn dropped_is_image(path: &Path) -> bool {
    DROP_IMAGE_EXTENSIONS.contains(&dropped_extension(path).as_str())
}

/// 大小与形状的拒绝理由；None = 可以收。空文件和超限要在收之前就说清，
/// 别等到界面上写成"已作为附件加入"才发现什么都没存。
fn dropped_reject(path: &Path, is_image: bool) -> Option<&'static str> {
    let Ok(metadata) = fs::metadata(path) else {
        return Some("这个文件已经不在原来的位置了");
    };
    if !metadata.is_file() {
        return Some("文件夹不能收进附件");
    }
    if metadata.len() == 0 {
        return Some("这个文件是空的");
    }
    if metadata.len()
        > if is_image {
            DROP_MAX_IMAGE_BYTES
        } else {
            DROP_MAX_FILE_BYTES
        }
    {
        return Some(if is_image {
            "图片超过 32 MB，请缩小后再拖"
        } else {
            "附件超过 64 MB，请压缩后再拖"
        });
    }
    None
}

/// 把用户拖到球上的那一个文件收进附件箱。
/// 图片统一转成 PNG 再存（缩略图与识别都只认 PNG）；转不动的就按普通文件原样收下并记住原名，
/// 至少用户的文件不丢，球上那句也会照实说这次没送整理。
/// 拖图成待办是小沫的能力：选了经典、或把那个开关关掉，这颗球连文件都不收
/// （不写盘，也就不留没人认领的孤儿附件）；球那侧"不亮、不出声"与这里同一口径。
/// 读不到设置时按默认档放行，与前端"读不到就按默认"的容错保持一致。
fn drop_intake_allowed(app: &tauri::AppHandle) -> bool {
    let state = app.state::<StorageState>();
    state
        .inner
        .lock()
        .ok()
        .and_then(|guard| {
            guard.as_ref().ok().map(|storage| {
                storage
                    .repo
                    .settings()
                    .map(|settings| {
                        settings.floating_ball_skin != "classic" && settings.floating_ball_drop
                    })
                    .unwrap_or(true)
            })
        })
        .unwrap_or(true)
}

fn stash_dropped(app: &tauri::AppHandle, path: &Path) -> DroppedFile {
    let name = dropped_name(path);
    let is_image = dropped_is_image(path);
    let reject = dropped_reject(path, is_image)
        .or_else(|| (!drop_intake_allowed(app)).then_some("这一档的球不接收文件"));
    let base = DroppedFile {
        path: path.to_string_lossy().to_string(),
        name,
        stored: None,
        id: None,
        error: reject.map(|reason| reason.to_string()),
    };
    if reject.is_some() {
        return base;
    }
    let stored = match fs::read(path) {
        Ok(bytes) => {
            // 解码必须在锁之前做完：`image_bytes_to_png` 不碰资料库，锁里只做落盘。
            let png = if is_image {
                crate::clipboard::image_bytes_to_png(&bytes).ok()
            } else {
                None
            };
            let result = app
                .state::<StorageState>()
                .inner
                .lock()
                .ok()
                .and_then(|guard| {
                    let storage = match guard.as_ref() {
                        Ok(storage) => storage,
                        Err(_) => return Some(Err("暂时读不到本地资料".to_string())),
                    };
                    let store = match storage.attachment_store() {
                        Ok(store) => store,
                        Err(error) => return Some(Err(error)),
                    };
                    Some(match png.as_ref() {
                        Some(png) => store.save_png(png),
                        None => store.save_file_with_meta(&bytes, &base.name),
                    })
                });
            match result {
                Some(Ok(id)) => Ok((id, if png.is_some() { "image" } else { "file" })),
                Some(Err(error)) => Err(error),
                None => Err("暂时读不到本地资料".to_string()),
            }
        }
        Err(_) => Err("这个文件读不到，可能被其他程序占用了".to_string()),
    };
    match stored {
        Ok((id, kind)) => DroppedFile {
            stored: Some(kind.to_string()),
            id: Some(id),
            ..base
        },
        Err(error) => DroppedFile {
            error: Some(error),
            ..base
        },
    }
}

/// 落点判定：拖放要落在球的判定圈里才算"交给小沫"。
/// 半径与 hit_decision 同一个口径（视觉 27 + 容差 7），但这是拖放自己的闸门，
/// 不改穿透判定的任何语义：圈外的落点（比如丢在展开的菜单上）连文件都不收，
/// 免得附件箱里多出没人引用的孤儿文件。
/// 输入已统一为内容区CSS像素，与鼠标命中使用同一个球圈。
fn drop_on_ball(position: (f64, f64), ball_center: (f64, f64)) -> bool {
    hit_decision(position, ball_center, 1.0, false, None).1
}

/// 一次拖进来超过上限的那几个：不回收、不处理，但要把"少接了几个"报给球，
/// 否则用户拖 8 张、球只念"收到 6 张"，剩下两张就静默消失了。
fn drop_batch_extra(dragged: usize) -> usize {
    dragged.saturating_sub(DROP_BATCH_LIMIT)
}

/// 临时诊断（作者实机验一次拖图用，确认之后整段删掉，不留在产品里）。

/// 只登记拖放状态并把文件收进附件箱，判定与说话全在前端（drop.ts）。
/// 穿透判定、hit_decision 与 50ms 轮询一行都不改：这条监听读的是 Tauri 本来就在发的拖放事件。
fn spawn_drop_receiver(window: &WebviewWindow, app: &tauri::AppHandle) {
    let app = app.clone();
    window.on_webview_event(move |event| {
        let WebviewEvent::DragDrop(drag) = event else {
            return;
        };
        let app = app.clone();
        match drag {
            DragDropEvent::Enter { .. } => {}
            DragDropEvent::Over { .. } => {}
            DragDropEvent::Leave => {}
            DragDropEvent::Drop { paths, position } => {
                // 裁到几个、留下几个统一在 take_ball_drop 里算，两条来源共用一套口径。
                take_ball_drop(
                    &app,
                    paths.clone(),
                    f64::from(position.x),
                    f64::from(position.y),
                );
            }
            // DragDropEvent 是 non-exhaustive 枚举：以后多出新变体也别让这里编译不过。
            _ => {}
        }
    });
}

/// 收到一次落放（框架那条路，或我们自己挂的落点接收端）之后的统一处理。
/// 读文件与落盘都不留在调用线程里：那里可能正压在 OLE 的拖拽循环上。
pub(crate) fn take_ball_drop(app: &tauri::AppHandle, paths: Vec<PathBuf>, x: f64, y: f64) {
    if paths.is_empty() {
        return;
    }
    // 落下当时判定，不等文件处理队列启动后再读取可能已移动的球。
    let Some(window) = app.get_webview_window("floating") else { return };
    let Some(geometry) = app.state::<FloatingState>().geometry.lock().ok().and_then(|g| *g) else { return };
    let Some(mapping) = content_mapping(&window, geometry.viewport_width, geometry.viewport_height) else { return };
    if !drop_on_ball(mapping.client_to_css((x, y)), (geometry.x, geometry.y)) { return; }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // 一次拖进来的总数先记下：超过上限被留下的那几个要在球上说出口，不能默默少接。
        let dragged_total = paths.len();
        let paths = paths
            .into_iter()
            .take(DROP_BATCH_LIMIT)
            .collect::<Vec<PathBuf>>();
        let files = paths
            .iter()
            .map(|path| stash_dropped(&app, path))
            .collect::<Vec<_>>();
        let _ = app.emit_to(
            "floating",
            "pometodo-floating-dropped",
            serde_json::json!({ "files": files, "extra": drop_batch_extra(dragged_total) }),
        );
    });
}

// macOS 10.13's WebKit does not disable its default white page background
// during creation. Calling the runtime setter after the WKWebView exists also
// reaches the old WebKit KVC path, while remaining a no-op on other targets.
#[cfg(target_os = "macos")]
fn clear_legacy_webview_background(window: &WebviewWindow) -> tauri::Result<()> {
    window.set_background_color(Some((0, 0, 0, 0).into()))
}
#[cfg(not(target_os = "macos"))]
fn clear_legacy_webview_background(_window: &WebviewWindow) -> tauri::Result<()> {
    Ok(())
}

pub fn create(app: &tauri::AppHandle) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(
        app,
        "floating",
        WebviewUrl::App("index.html?window=floating".into()),
    )
    .title("PomeTodo 浮球")
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .visible(false)
    .focused(false)
    .accept_first_mouse(true)
    .shadow(false)
    .on_page_load(|window,payload|{
        if payload.event()==tauri::webview::PageLoadEvent::Started {
            window.app_handle().state::<FloatingState>().task_edit_active.store(false,Ordering::SeqCst);
        }
    })
    .build()?;
    clear_legacy_webview_background(&window)?;
    // 全屏穿透架构：窗口常驻铺满当前显示器工作区、永不变形，球和浮球菜单都是窗口内的元素；
    // 鼠标不在"球或菜单"上时整窗穿透。球位由前端持久化（localStorage），
    // 旧版位置记忆通过 pometodo_float_position_get 单独读取一次做迁移。
    if !restore_monitor(app, &window) {
        fit_to_work_area(&window);
    }
    // 首批DOM几何到达前不阻挡桌面，也不猜测球位。
    set_cursor_events_ignored(&window, true).map_err(|_| std::io::Error::other("浮球穿透初始化失败"))?;
    app.state::<FloatingState>().ignore.store(true, Ordering::SeqCst);
    let events_app = app.clone();
    window.on_window_event(move |event| match event {
        tauri::WindowEvent::Destroyed=>{
            events_app.state::<FloatingState>().task_edit_active.store(false,Ordering::SeqCst);
        }
        tauri::WindowEvent::Focused(focused) => {
            if let Some(generation) = record_floating_focus(&events_app.state::<FloatingState>(), *focused) {
                collapse_if_unfocused(&events_app, generation);
            }
        }
        tauri::WindowEvent::ScaleFactorChanged { .. } => {
            // 拖动中的跨屏交接自己负责铺窗口；这里再收面板、再重铺会和交接打架，球会被夹回去。
            let dragging = events_app
                .state::<FloatingState>()
                .pointer
                .lock()
                .map(|press| press.active)
                .unwrap_or(false);
            if dragging {
                return;
            }
            let _ = events_app.emit("pometodo-floating-collapse", ());
            if let Some(ball) = events_app.get_webview_window("floating") {
                // 换显示器或改缩放：窗口按新工作区重铺，穿透判定缓存作废重来；
                // 前端收到窗口 resize 后会把球夹回可见区。
                fit_to_work_area(&ball);
                apply_hit(&events_app, &ball);
            }
        }
        _ => {}
    });
    spawn_hit_test(app);
    // 拖放：这颗球是 WebviewWindowBuilder 建出来的，不读 tauri.conf.json 里那几个
    // dragDropEnabled: false（那是 main 窗口的 per-window 配置，主窗口还要靠它用 HTML5 拖放收附件），
    // 所以 wry 默认就把落点目标注册在 WebView2 子窗上——实测那条路才收得到 DragEnter→Drop。
    spawn_drop_receiver(&window, app);
    Ok(())
}

pub fn is_enabled(app: &tauri::AppHandle) -> Result<bool, String> {
    let state = app.state::<StorageState>();
    let guard = state.inner.lock().map_err(|_| "浮球无法读取设置")?;
    Ok(guard
        .as_ref()
        .map_err(Clone::clone)?
        .repo
        .settings()?
        .floating_ball_enabled)
}

pub fn set_enabled(app: &tauri::AppHandle, enabled: bool) -> Result<(), String> {
    if !enabled && task_edit_active(app) {
        return Err("请先保存或关闭浮球日期设置，再关闭浮球".into());
    }
    {
        let state = app.state::<StorageState>();
        let mut guard = state.inner.lock().map_err(|_| "浮球无法保存设置")?;
        guard
            .as_mut()
            .map_err(|e| e.clone())?
            .repo
            .update_settings(serde_json::json!({ "floatingBallEnabled": enabled }))?;
    }
    // Let the tray and settings host refresh their switch from the persisted value.
    let _ = app.emit("pometodo-data-changed", ());
    let _ = app.emit("pometodo-floating-enabled", enabled);
    refresh(app)
}

pub fn refresh(app: &tauri::AppHandle) -> Result<(), String> {
    let should_show = {
        let state = app.state::<StorageState>();
        let guard = state.inner.lock().map_err(|_| "浮球无法读取任务")?;
        let repo = &guard.as_ref().map_err(Clone::clone)?.repo;
        // 只看开关，不再要求"至少有一条未完成任务"：没任务时球也要在，
        // 否则用户开了却看不到，只会以为开关坏了。
        repo.settings()?.floating_ball_enabled
    };
    if let Some(window) = app.get_webview_window("floating") {
        if should_show {
            if !window.is_visible().map_err(|_| "无法读取浮球显示状态")? {
                window.show().map_err(|_| "浮球未能显示")?;
            }
            app.emit_to("floating", "pometodo-floating-refresh", ())
                .map_err(|_| "浮球未能刷新")?;
            let _ = app.emit_to("floating-preview", "pometodo-floating-refresh", ());
        } else if !task_edit_active(app) {
            let _ = app.emit("pometodo-floating-collapse", ());
            window.hide().map_err(|_| "浮球未能收起")?;
        }
    }
    Ok(())
}

// 显示／焦点意图和DOM几何分开；矩形只由pometodo_float_geometry同批更新。
// focus=false 用于到点提醒小卡：显示出来但不抢走用户正在用的程序的键盘焦点。
#[tauri::command]
pub fn pometodo_float_set_expanded(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    expanded: bool,
    focus: Option<bool>,
    task_edit_active: Option<bool>,
) -> Result<(), String> {
    let state = app.state::<FloatingState>();
    if let Some(active)=task_edit_active {
        update_task_edit_activity(&state,window.label(),active,crate::safe_exit::is_committing(&app))?;
        if active&&crate::safe_exit::is_committing(&app) {
            state.task_edit_active.store(false,Ordering::SeqCst);
            return Err("正在准备退出，请稍后重试".into());
        }
    }
    update_panel_state(&state, expanded, focus);
    if let Some(window) = app.get_webview_window("floating") {
        // 几何上报不申请焦点；只有明确的用户展开动作可以申请。
        if expanded && focus == Some(true) {
            let _ = window.set_focus();
        }
        apply_hit(&app, &window);
    }
    if task_edit_active==Some(false) {refresh(&app)?;}
    Ok(())
}

pub fn task_edit_active(app:&tauri::AppHandle)->bool {
    app.try_state::<FloatingState>().is_some_and(|state|state.task_edit_active.load(Ordering::SeqCst))
}

fn update_task_edit_activity(state:&FloatingState,label:&str,active:bool,committing:bool)->Result<(),String> {
    if label!="floating" {return Err("此窗口不能设置浮球编辑状态".into());}
    if active&&committing {return Err("正在准备退出，请稍后重试".into());}
    state.task_edit_active.store(active,Ordering::SeqCst);
    Ok(())
}

fn update_panel_state(
    state: &FloatingState,
    expanded: bool,
    focus: Option<bool>,
) {
    state.expanded.store(expanded, Ordering::SeqCst);
    // None 表示只更新尺寸，不改变最初展开时的焦点意图。
    if !expanded {
        state.focus_holds.store(false, Ordering::SeqCst);
    } else if let Some(focus) = focus {
        state.focus_holds.store(focus, Ordering::SeqCst);
    }
}

#[tauri::command]
pub fn pometodo_float_pointer(
    app: tauri::AppHandle,
    window: WebviewWindow,
    active: bool,
) -> Result<(), String> {
    if window.label() != "floating" {
        return Err("仅浮球窗口可以管理自己的指针".into());
    }
    app.state::<FloatingState>()
        .pointer
        .lock()
        .map_err(|_| "指针状态不可用")?
        .active = active;
    apply_hit(&app, &window);
    Ok(())
}

/// 拖动中光标离开了浮球窗口：光标落在另一块屏上，就把整张窗交接过去。
/// 返回新屏的屏间内边；光标仍在本屏（或屏幕信息读不到）返回 None，前端什么都不用改。
#[tauri::command]
pub fn pometodo_float_handoff(app: tauri::AppHandle, window: WebviewWindow) -> Result<Option<InnerEdges>, String> {
    if window.label() != "floating" {
        return Err("仅浮球窗口可以跨屏".into());
    }
    let cursor = app.cursor_position().map_err(|error| error.to_string())?;
    let Some(target) = app.monitor_from_point(cursor.x, cursor.y).map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    if let Ok(Some(current)) = window.current_monitor() {
        if same_monitor(&current, &target) {
            return Ok(None);
        }
    }
    place_on_monitor(&window, &target);
    remember_monitor(&app, &target);
    apply_hit(&app, &window);
    Ok(inner_edges(&app, &window))
}

/// 当前这块屏的屏间内边（启动、窗口重铺后前端来取）。
#[tauri::command]
pub fn pometodo_float_inner_edges(app: tauri::AppHandle, window: WebviewWindow) -> Result<InnerEdges, String> {
    Ok(inner_edges(&app, &window).unwrap_or_default())
}

#[tauri::command]
pub fn pometodo_float_geometry(app: tauri::AppHandle, window: WebviewWindow, geometry: FloatingGeometry) -> Result<(), String> {
    if window.label() != "floating" { return Err("仅浮球窗口可以管理自己的几何".into()); }
    if !geometry.valid() { return Err("浮球几何无效".into()); }
    *app.state::<FloatingState>().geometry.lock().map_err(|_| "浮球几何不可用")? = Some(geometry);
    apply_hit(&app, &window);
    Ok(())
}

#[tauri::command]
pub fn pometodo_float_position_get(app: tauri::AppHandle, viewport_width: f64, viewport_height: f64) -> Result<Option<RestoredBallCenter>, String> {
    // 旧版位置记忆迁移：只读一次，新的球位由前端持久化。
    let state = app.state::<StorageState>();
    let path = state.inner.lock().ok().and_then(|guard| {
        guard
            .as_ref()
            .ok()
            .map(|storage| storage.profile_directory.join("floating-position.json"))
    });
    let Some(saved) = path.as_deref().and_then(read_position) else { return Ok(None) };
    let window = app.get_webview_window("floating").ok_or("浮球窗口不可用")?;
    let mapping = content_mapping(&window, viewport_width, viewport_height).ok_or("浮球视口不可用")?;
    // 旧写入实现保存屏幕物理球心，并非DIP；已有CSS localStorage保持原格式。
    let (x, y) = mapping.screen_to_css((saved.x as f64, saved.y as f64));
    Ok(Some(RestoredBallCenter { x, y }))
}

// 临时跨屏诊断探针：返回浮球窗口与工作区的真实坐标，验收后随命令一起删除。
#[tauri::command]
pub fn pometodo_float_diag(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let ball = app.get_webview_window("floating").ok_or("浮球不可用")?;
    let area = work_area(&ball)?;
    let state = app.state::<FloatingState>();
    let geometry = state.geometry.lock().ok().and_then(|g| *g);
    let (cx, cy) = geometry.map(|g| (g.x, g.y)).unwrap_or((0.0, 0.0));
    let mon = ball
        .monitor_from_point(
            ball.outer_position().map_err(|_| "无法读取浮球位置")?.x as f64,
            ball.outer_position().map_err(|_| "无法读取浮球位置")?.y as f64,
        )
        .ok()
        .flatten();
    Ok(serde_json::json!({
        "center": { "x": cx, "y": cy },
        "overlay": geometry.and_then(|g| g.overlay).map(|r| serde_json::json!({
            "x": r.x, "y": r.y, "width": r.width, "height": r.height
        })),
        // 仅本地调试命令，不加入反馈v1严格白名单。
        "geometry": geometry,
        "contentMapping": geometry.and_then(|g| content_mapping(&ball, g.viewport_width, g.viewport_height)),
        "expanded": state.expanded.load(Ordering::SeqCst),
        "ignoring": state.ignore.load(Ordering::SeqCst),
        "hovering": state.hovering.load(Ordering::SeqCst),
        "area": { "x": area.x, "y": area.y, "w": area.width, "h": area.height, "scale": area.scale },
        "monitor": mon.map(|m| serde_json::json!({
            "name": m.name(),
            "x": m.position().x,
            "y": m.position().y,
            "w": m.size().width,
            "h": m.size().height,
            "scale": m.scale_factor()
        }))
    }))
}

#[tauri::command]
pub fn pometodo_float_menu(app: tauri::AppHandle, pomodoro_active: bool) -> Result<(), String> {
    let window = app.get_webview_window("floating").ok_or("浮球窗口不可用")?;
    let position = window.cursor_position().map_err(|_| "无法读取菜单位置")?;
    crate::context_menu::open(&app, true, position, pomodoro_active)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenRequest {
    task_id: Option<String>,
    intent: Option<String>,
    settings: bool,
    pending: bool,
    /// 双击浮球打开：回到上次收起时那一页（由前端按形态记下），不再一律跳「未开始」。
    restore: bool,
    request_id: u64,
}

#[tauri::command]
pub fn pometodo_reveal_main(app: tauri::AppHandle) -> Result<(), String> {
    crate::window_geometry::show_main_window(&app)
}

#[tauri::command]
pub fn pometodo_open_main(
    app: tauri::AppHandle,
    task_id: Option<String>,
    settings: Option<bool>,
    intent: Option<String>,
) -> Result<(), String> {
    validate_open_intent(intent.as_deref())?;
    open_main_with(app, task_id, settings.unwrap_or(false), false, intent)
}

fn validate_open_intent(intent: Option<&str>) -> Result<(), String> {
    if intent.is_some_and(|value| !matches!(value, "edit" | "steps" | "due" | "reminder")) {
        return Err("无法识别的任务操作".into());
    }
    Ok(())
}

fn open_main_with(
    app: tauri::AppHandle,
    task_id: Option<String>,
    settings: bool,
    restore: bool,
    intent: Option<String>,
) -> Result<(), String> {
    let pending = task_id.is_none() && !settings && !restore;
    let request_id = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "系统时间异常")?
        .as_millis() as u64;
    finish_main_open(
        &app.state::<FloatingState>(),
        || crate::window_geometry::show_main_window(&app).map_err(|error| format!("未能打开待办窗口: {error}")),
        || app.emit_to(
            "main",
            "pometodo-open",
            OpenRequest {
                task_id,
                intent,
                settings,
                pending,
                restore,
                request_id,
            },
        ).map_err(|_| "窗口未能定位任务".into()),
        || { let _ = app.emit("pometodo-floating-collapse", ()); },
        || {
            if let Some(window) = app.get_webview_window("floating") {
                let _ = window.show();
                let _ = window.set_focus();
                // An early show failure can leave this window focused already, without a new event.
                if window.is_focused().unwrap_or(false) {
                    record_floating_focus(&app.state::<FloatingState>(), true);
                }
            }
        },
    )
}

fn finish_main_open(
    state: &FloatingState,
    show: impl FnOnce() -> Result<(), String>,
    deliver: impl FnOnce() -> Result<(), String>,
    collapse: impl FnOnce(),
    restore: impl FnOnce(),
) -> Result<(), String> {
    let restore_floating = state.expanded.load(Ordering::SeqCst) && state.focus_holds.load(Ordering::SeqCst);
    {
        let mut open = state.main_open.lock().map_err(|_| "窗口交接状态不可用")?;
        if open.in_flight { return Err("正在打开待办，请稍后重试".into()); }
        open.in_flight = true;
        open.phase = MainOpenPhase::Opening;
        open.generation += 1;
    }
    let result = show().and_then(|_| deliver());
    {
        let mut open = state.main_open.lock().map_err(|_| "窗口交接状态不可用")?;
        open.generation += 1;
        open.phase = if result.is_err() && restore_floating { MainOpenPhase::Recovering } else { MainOpenPhase::Idle };
    }
    if result.is_ok() {
        // The frontend still owns its fade, only after a successful handoff.
        collapse();
    } else if restore_floating {
        // Keep blur protected until the real Focused(true) event, including a failed focus restore.
        restore();
    }
    if let Ok(mut open) = state.main_open.lock() { open.in_flight = false; }
    result
}

/// 双击浮球＝开合面板（主窗口）：开着就收回托盘，没开就打开。
///
/// 判定只做一次、就在这条命令里，用的是 `pometodo_main_visible` 那个现成口径（可见且未最小化），
/// 不再抄第三份。球那边不问当前可见性就分流——它手里那个值是 30 秒轮询才回正的旧值。
/// 收起**永远只是隐藏**：既不是退出程序（从浮球没有关软件的入口，作者 2026-09-26 定的死规定，
/// 所以这里不看 `close_action`），也不碰编辑现场（hide 不重载页面，输入到一半的草稿原样留着）。
#[tauri::command]
pub fn pometodo_float_toggle_main(app: tauri::AppHandle) -> Result<(), String> {
    if crate::commands::pometodo_main_visible(app.clone())? {
        let main = app.get_webview_window("main").ok_or("待办窗口不可用")?;
        main.hide().map_err(|_| "面板未能收起")?;
        let _ = app.emit("pometodo-main-visibility", false);
        return Ok(());
    }
    // 打开走那条已经验收的现成路子（含折叠浮球菜单、把窗口带到前台），不另写一套；
    // 只把「跳未开始」换成「回到上次那一页」。
    open_main_with(app, None, false, true, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn main_open_focus_transfer_protects_pending_blur_and_recovers_failed_delivery() {
        let state = FloatingState::default();
        update_panel_state(&state, true, Some(true));
        record_floating_focus(&state, true);
        let queued_before = record_floating_focus(&state, false).unwrap();
        record_floating_focus(&state, true);
        let result = finish_main_open(
            &state,
            || {
                // show_main_window.set_focus produces the real floating Focused(false) path.
                let during_show = record_floating_focus(&state, false);
                assert!(during_show.is_none(), "opening must not schedule another blur collapse");
                assert!(!floating_blur_can_collapse(&state, queued_before), "previously queued blur must be invalidated");
                Ok(())
            },
            || Err("delivery failed".into()),
            || panic!("failed delivery cannot collapse"),
            || {
                assert!(record_floating_focus(&state, false).is_none(), "late focus loss before restore remains protected");
                record_floating_focus(&state, true);
            },
        );
        assert_eq!(result.unwrap_err(), "delivery failed");
        assert!(state.expanded.load(Ordering::SeqCst));
        assert!(!floating_blur_can_collapse(&state, queued_before));
        // A later ordinary click away gets a new valid generation, preserving normal blur.
        let ordinary = record_floating_focus(&state, false).unwrap();
        assert!(floating_blur_can_collapse(&state, ordinary));
        assert!(!floating_blur_can_collapse(&state, queued_before));
    }

    #[test]
    fn main_open_failed_refocus_waits_for_actual_focus_then_restores_ordinary_blur() {
        let state = FloatingState::default();
        update_panel_state(&state, true, Some(true));
        record_floating_focus(&state, true);
        let result = finish_main_open(
            &state,
            || { assert!(record_floating_focus(&state, false).is_none()); Ok(()) },
            || Err("delivery failed".into()),
            || panic!("failed delivery cannot collapse"),
            || {}, // set_focus can fail; do not pretend the window has regained focus.
        );
        assert!(result.is_err());
        assert!(record_floating_focus(&state, false).is_none());
        assert!(state.expanded.load(Ordering::SeqCst));
        record_floating_focus(&state, true); // The user clicks the still visible floating panel.
        let ordinary = record_floating_focus(&state, false).unwrap();
        assert!(floating_blur_can_collapse(&state, ordinary));
    }

    #[test]
    fn main_open_early_show_failure_can_confirm_already_focused_floating_window() {
        let state = FloatingState::default();
        update_panel_state(&state, true, Some(true));
        record_floating_focus(&state, true);
        let result = finish_main_open(
            &state,
            || Err("show failed".into()),
            || panic!("failed show cannot deliver"),
            || panic!("failed show cannot collapse"),
            || { record_floating_focus(&state, true); }, // is_focused confirmed, no fresh OS event required.
        );
        assert_eq!(result.unwrap_err(), "show failed");
        let ordinary = record_floating_focus(&state, false).unwrap();
        assert!(floating_blur_can_collapse(&state, ordinary));
    }

    #[test]
    fn main_open_success_closes_after_focus_transfer_and_rejects_overlapping_handoffs() {
        let state = FloatingState::default();
        update_panel_state(&state, true, Some(true));
        record_floating_focus(&state, true);
        let queued_before = record_floating_focus(&state, false).unwrap();
        record_floating_focus(&state, true);
        let result = finish_main_open(
            &state,
            || {
                assert!(record_floating_focus(&state, false).is_none());
                let overlapping = finish_main_open(&state, || panic!("overlap cannot show"), || Ok(()), || {}, || {});
                assert!(overlapping.is_err());
                Ok(())
            },
            || Ok(()),
            || { update_panel_state(&state, false, None); },
            || panic!("successful handoff cannot restore floating focus"),
        );
        assert!(result.is_ok());
        assert!(!state.expanded.load(Ordering::SeqCst));
        assert!(!floating_blur_can_collapse(&state, queued_before));
        update_panel_state(&state, true, Some(true));
        record_floating_focus(&state, true);
        let ordinary = record_floating_focus(&state, false).unwrap();
        assert!(floating_blur_can_collapse(&state, ordinary));
    }

    #[test]
    fn main_open_collapses_only_after_window_and_request_succeed() {
        use std::cell::RefCell;
        for failure in [None, Some("show"), Some("deliver")] {
            let calls = RefCell::new(Vec::new());
            let result = finish_main_open(
                &FloatingState::default(),
                || { calls.borrow_mut().push("show"); if failure == Some("show") { Err("show failed".into()) } else { Ok(()) } },
                || { calls.borrow_mut().push("deliver"); if failure == Some("deliver") { Err("delivery failed".into()) } else { Ok(()) } },
                || { calls.borrow_mut().push("collapse"); },
                || {},
            );
            let expected = match failure { Some("show") => vec!["show"], Some("deliver") => vec!["show", "deliver"], _ => vec!["show", "deliver", "collapse"] };
            assert_eq!(*calls.borrow(), expected);
            assert_eq!(result.is_err(), failure.is_some());
        }
    }

    #[test]
    fn open_task_intent_accepts_date_quick_edit_and_rejects_unknown_actions() {
        for intent in [None, Some("edit"), Some("steps"), Some("due"), Some("reminder")] {
            assert!(validate_open_intent(intent).is_ok(), "{intent:?}");
        }
        for intent in [Some(""), Some("delete"), Some("Due")] {
            assert_eq!(validate_open_intent(intent).unwrap_err(), "无法识别的任务操作");
        }
        for intent in ["due", "reminder"] {
            let value = serde_json::to_value(OpenRequest { task_id: Some("synthetic-task".into()), intent: Some(intent.into()), settings: false, pending: false, restore: false, request_id: 42 }).unwrap();
            assert_eq!(value["taskId"], "synthetic-task");
            assert_eq!(value["intent"], intent);
            assert_eq!(value["requestId"], 42);
        }
    }

    #[test]
    fn task_edit_lease_requires_own_window_and_rejects_exit_commit() {
        let state=FloatingState::default();
        assert!(update_task_edit_activity(&state,"main",true,false).is_err());
        assert!(!state.task_edit_active.load(Ordering::SeqCst));
        assert!(update_task_edit_activity(&state,"floating",true,false).is_ok());
        assert!(state.task_edit_active.load(Ordering::SeqCst));
        assert!(update_task_edit_activity(&state,"floating",false,false).is_ok());
        assert!(!state.task_edit_active.load(Ordering::SeqCst));
        assert!(update_task_edit_activity(&state,"floating",true,true).is_err());
        assert!(!state.task_edit_active.load(Ordering::SeqCst));
    }

    #[test]
    fn open_request_carries_restore_flag_in_camel_case() {
        let value = serde_json::to_value(OpenRequest { task_id: None, intent: None, settings: false, pending: false, restore: true, request_id: 1 }).unwrap();
        assert_eq!(value["restore"], serde_json::Value::Bool(true));
        assert_eq!(value["pending"], serde_json::Value::Bool(false));
        assert_eq!(value["requestId"], serde_json::json!(1));
    }

    #[test]
    fn screen_edges_between_monitors_are_inner_and_outer_edges_stay_dockable() {
        let main = ScreenRect { x: 0, y: 0, width: 1920, height: 1080 };
        // 右边一块竖屏，只挨着主屏上半段往下的一部分；左边一块负坐标屏，差 1 像素的缝也算挨着。
        let right = ScreenRect { x: 1920, y: -200, width: 1080, height: 900 };
        let left = ScreenRect { x: -2561, y: 0, width: 2560, height: 1440 };
        let (l, r) = neighbor_spans(main, &[main, right, left]);
        assert_eq!(r, vec![(0, 700)]);
        assert_eq!(l, vec![(0, 1080)]);
        // 只有一块屏：两边都是外缘。
        assert_eq!(neighbor_spans(main, &[main]), (vec![], vec![]));
        // 上下摞着的屏不影响左右贴边；斜角相邻（纵向没有重叠）也不算。
        let above = ScreenRect { x: 0, y: -1080, width: 1920, height: 1080 };
        let corner = ScreenRect { x: 1920, y: 1080, width: 1920, height: 1080 };
        assert_eq!(neighbor_spans(main, &[above, corner]), (vec![], vec![]));
        // 上缘：上面摞着的屏只盖住左半段时，只有那一段是内边；斜角不算。
        let half_above = ScreenRect { x: -500, y: -1080, width: 1400, height: 1081 };
        assert_eq!(neighbor_spans_above(main, &[main, half_above, corner]), vec![(0, 900)]);
        assert_eq!(neighbor_spans_above(main, &[main, right]), vec![]);
    }

    #[test]
    fn enabled_passthrough_also_requires_the_layered_style() {
        let style = CursorEventStyle {
            ignored: true,
            layered: false,
        };
        assert!(style.needs_change(true));
        assert!(style.needs_change(false));
        let style = CursorEventStyle {
            ignored: false,
            layered: false,
        };
        assert!(!style.needs_change(false));
    }

    #[cfg(windows)]
    #[test]
    fn native_cursor_style_recovers_desync_preserves_flags_and_can_toggle_again() {
        use windows::{
            core::w,
            Win32::UI::WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE,
                WS_EX_LAYERED, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT, WS_POPUP,
            },
        };
        unsafe {
            // A hidden native window only: no WebView, account, storage or app identity.
            let hwnd = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TOOLWINDOW,
                w!("STATIC"),
                None,
                WS_POPUP,
                0,
                0,
                16,
                16,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let original = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, original | WS_EX_TRANSPARENT.0 as isize);
            assert_eq!(repair_cursor_style(hwnd, false), Ok(true));
            assert_eq!(GetWindowLongPtrW(hwnd, GWL_EXSTYLE), original);
            assert_eq!(repair_cursor_style(hwnd, false), Ok(false));
            assert_eq!(repair_cursor_style(hwnd, true), Ok(true));
            assert_eq!(
                GetWindowLongPtrW(hwnd, GWL_EXSTYLE),
                original | WS_EX_LAYERED.0 as isize | WS_EX_TRANSPARENT.0 as isize
            );
            assert_eq!(repair_cursor_style(hwnd, true), Ok(false));
            assert_eq!(repair_cursor_style(hwnd, false), Ok(true));
            assert_eq!(GetWindowLongPtrW(hwnd, GWL_EXSTYLE), original);
            DestroyWindow(hwnd).unwrap();
        }
    }

    #[cfg(windows)]
    #[test]
    fn native_cursor_style_reports_invalid_window_instead_of_success() {
        assert_eq!(
            repair_cursor_style(windows::Win32::Foundation::HWND::default(), false),
            Err(1400) // ERROR_INVALID_WINDOW_HANDLE
        );
    }

    #[cfg(windows)]
    #[test]
    fn native_cursor_style_accepts_a_successful_zero_previous_style() {
        use windows::{
            core::w,
            Win32::UI::WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, GetWindowLongPtrW, GWL_EXSTYLE, WINDOW_EX_STYLE,
                WS_EX_LAYERED, WS_EX_TRANSPARENT, WS_POPUP,
            },
        };
        unsafe {
            let hwnd = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("STATIC"),
                None,
                WS_POPUP,
                0,
                0,
                16,
                16,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            assert_eq!(GetWindowLongPtrW(hwnd, GWL_EXSTYLE), 0);
            assert_eq!(repair_cursor_style(hwnd, true), Ok(true));
            assert_eq!(
                GetWindowLongPtrW(hwnd, GWL_EXSTYLE),
                (WS_EX_LAYERED.0 | WS_EX_TRANSPARENT.0) as isize
            );
            DestroyWindow(hwnd).unwrap();
        }
    }

    #[test]
    fn held_pointer_keeps_control_when_cursor_outpaces_ball_center() {
        let mut press = PointerPress::default();
        assert!(!press.ignore(false, false)); // hover
        press.active = true; // actual pointerdown, not the previous hover
        assert!(!press.ignore(true, true)); // press + fast move before center IPC
        assert!(!press.ignore(true, true)); // still held, still outside old circle
        assert!(press.ignore(true, false)); // released: desktop receives input again
    }

    #[test]
    fn external_file_drag_does_not_capture_the_whole_desktop() {
        let mut press = PointerPress::default();
        assert!(press.ignore(true, false));
        assert!(press.ignore(true, true)); // drag began on desktop
        assert!(!press.ignore(false, true)); // file passes over ball
        assert!(press.ignore(true, true)); // can leave ball and drop elsewhere
    }

    #[test]
    fn stale_ball_hover_does_not_claim_a_new_desktop_press() {
        let mut press = PointerPress::default();
        assert!(!press.ignore(false, false));
        // 上一帧在球上；下一帧已在桌面按下，不能因旧 hover 抢占整张桌面。
        assert!(press.ignore(true, true));
    }

    #[test]
    fn confirmed_frontend_press_survives_a_stale_native_hover_sample() {
        let mut press = PointerPress::default();
        assert!(press.ignore(true, false));
        press.active = true; // a real pointerdown was delivered to our WebView
        assert!(!press.ignore(true, true));
        assert!(press.ignore(true, false));
    }

    #[test]
    fn reminder_geometry_report_preserves_its_no_focus_intent() {
        let state = FloatingState::default();
        update_panel_state(&state, true, Some(false));
        *state.geometry.lock().unwrap() = Some(FloatingGeometry { x: 100.0, y: 100.0, viewport_width: 650.0, viewport_height: 800.0,
            overlay: Some(crate::floating_coordinates::PanelRect { x: 100.0, y: 200.0, width: 220.0, height: 90.0 }) });
        update_panel_state(&state, true, None);
        assert!(!state.focus_holds.load(Ordering::SeqCst));
        assert!(!should_collapse_on_blur(
            true,
            state.focus_holds.load(Ordering::SeqCst),
            false
        ));
        update_panel_state(&state, true, Some(true));
        update_panel_state(&state, true, None);
        assert!(state.focus_holds.load(Ordering::SeqCst));
        update_panel_state(&state, false, None);
        assert!(!state.focus_holds.load(Ordering::SeqCst));
    }

    #[test]
    fn blur_only_closes_the_panel_that_asked_for_focus() {
        // 用户点开的菜单：失焦就收（保持原行为）
        assert!(should_collapse_on_blur(true, true, false));
        // 到点提醒卡／选时长那一行：没要过焦点 → 别人抢走焦点也不许把它打掉
        assert!(!should_collapse_on_blur(true, false, false));
        // 还拿着焦点时本来就不该收
        assert!(!should_collapse_on_blur(true, true, true));
        // 已经收着的不再重复发
        assert!(!should_collapse_on_blur(false, true, false));
    }

    #[test]
    fn cursor_over_ball_disables_ignore_even_when_collapsed() {
        let (ignore, inside) = hit_decision((3276.0, 927.0), (3276.0, 927.0), 1.75, false, None);
        assert!(!ignore);
        assert!(inside);
    }

    #[test]
    fn mismatched_window_dpi_hits_visible_ball_and_releases_old_wrong_location() {
        let geometry = FloatingGeometry { x: 1960.0, y: 128.0, viewport_width: 2048.0, viewport_height: 1114.0, overlay: None };
        let map = ContentMapping::new((0.0, 0.0), (2560.0, 1392.0), (2048.0, 1114.0)).unwrap();
        let visible = (geometry.x * map.scale_x, geometry.y * map.scale_y);
        assert_eq!(hit_in_content(visible, geometry, map, false), (false, true));
        assert_eq!(hit_in_content((1960.0, 128.0), geometry, map, false), (true, false));
        assert!(drop_on_ball(map.client_to_css(visible), (geometry.x, geometry.y)));
    }

    #[test]
    fn negative_monitor_docked_ball_and_bubble_share_the_same_mapping() {
        let geometry = FloatingGeometry { x: 26.0, y: 132.0, viewport_width: 2048.0, viewport_height: 1114.0,
            overlay: Some(crate::floating_coordinates::PanelRect { x: 8.0, y: 180.0, width: 220.0, height: 40.0 }) };
        let map = ContentMapping::new((-2560.0, -160.0), (2560.0, 1392.0), (2048.0, 1114.0)).unwrap();
        let screen = |x: f64, y: f64| (-2560.0 + x * map.scale_x, -160.0 + y * map.scale_y);
        assert_eq!(hit_in_content(screen(26.0, 132.0), geometry, map, false), (false, true));
        // 气泡四角、6px外扩边界，圈外气泡不接收文件。
        for (x, y) in [(2.0, 174.0), (234.0, 174.0), (2.0, 226.0), (234.0, 226.0), (100.0, 200.0)] {
            assert_eq!(hit_in_content(screen(x, y), geometry, map, false), (false, false));
        }
        assert_eq!(hit_in_content(screen(235.0, 200.0), geometry, map, false), (true, false));
        assert!(!drop_on_ball((100.0, 200.0), (geometry.x, geometry.y)));
    }

    #[test]
    fn physical_input_keeps_css_hit_radius_at_all_common_scales() {
        let geometry = FloatingGeometry { x: 900.0, y: 400.0, viewport_width: 2048.0, viewport_height: 1114.0, overlay: None };
        for scale in [1.0, 1.25, 1.5, 1.75, 2.0] {
            let map = ContentMapping::new((120.0, 72.0), (2048.0 * scale, 1114.0 * scale + 0.5), (2048.0, 1114.0)).unwrap();
            for (css, inside) in [((900.0, 400.0), true), ((933.0, 400.0), true), ((935.0, 400.0), false)] {
                let client = (css.0 * map.scale_x, css.1 * map.scale_y);
                assert_eq!(hit_in_content((120.0 + client.0, 72.0 + client.1), geometry, map, false).1, inside);
                assert_eq!(drop_on_ball(map.client_to_css(client), (geometry.x, geometry.y)), inside);
            }
        }
    }

    #[test]
    fn cursor_outside_ball_enables_desktop_passthrough() {
        let (ignore, inside) = hit_decision((3476.0, 927.0), (3276.0, 927.0), 1.75, false, None);
        assert!(ignore);
        assert!(!inside);
    }

    #[test]
    fn expanded_menu_keeps_only_ball_and_menu_clickable() {
        // 菜单矩形（物理像素，屏幕绝对值）：菜单内可点，菜单外继续穿透。
        let menu = (2900.0, 990.0, 595.0, 665.0);
        let (ignore, inside) =
            hit_decision((3100.0, 1200.0), (3276.0, 927.0), 1.75, true, Some(menu));
        assert!(!ignore);
        assert!(!inside);
        let (ignore, _) = hit_decision((600.0, 1200.0), (3276.0, 927.0), 1.75, true, Some(menu));
        assert!(ignore);
    }

    #[test]
    fn hover_bubble_stays_clickable_even_when_collapsed() {
        // 悬停气泡在球上方：鼠标从球移进气泡仍算交互区，不会被穿透关掉。
        let bubble = (3180.0, 820.0, 200.0, 40.0);
        let (ignore, _) = hit_decision((3220.0, 838.0), (3276.0, 927.0), 1.75, false, Some(bubble));
        assert!(!ignore);
    }

    #[test]
    fn expanded_before_panel_size_arrives_stays_fully_interactive() {
        let (ignore, inside) = hit_decision((100.0, 100.0), (3276.0, 927.0), 1.75, true, None);
        assert!(!ignore);
        assert!(!inside);
    }

    #[test]
    fn position_file_survives_overwrite_and_accepts_negative_coordinates() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("floating-position.json");
        write_position(&path, BallPosition { x: 100, y: 50 }).unwrap();
        let expected = BallPosition { x: -1200, y: -80 };
        write_position(&path, expected).unwrap();
        assert_eq!(read_position(&path), Some(expected));
        fs::write(&path, vec![b' '; 257]).unwrap();
        assert_eq!(read_position(&path), None);
    }

    #[test]
    fn dropped_files_are_classified_by_extension() {
        assert!(dropped_is_image(Path::new(
            "C:\\Users\\me\\Desktop\\截图.png"
        )));
        assert!(dropped_is_image(Path::new("D:/share/照片.JPG")));
        assert!(!dropped_is_image(Path::new("C:\\a\\合同.pdf")));
        assert!(!dropped_is_image(Path::new("C:\\a\\包.zip")));
        assert!(!dropped_is_image(Path::new("C:\\a\\没有扩展名")));
        assert_eq!(dropped_name(Path::new("C:\\a\\截图.png")), "截图.png");
        assert_eq!(dropped_name(Path::new("D:/a/b/合同.pdf")), "合同.pdf");
        // 取不到文件名时也别 panic：前端只靠 path 配对。
        assert_eq!(dropped_name(Path::new("C:\\a\\..\\b\\..")), "");
    }

    #[test]
    fn unusable_drops_are_refused_before_they_are_stored() {
        // 不存在：收之前就拒掉，界面上不能出现"已作为附件加入"这种空话。
        assert!(dropped_reject(Path::new("C:\\pometodo-不存在的目录\\图.png"), true).is_some());
        let temp = tempfile::tempdir().unwrap();
        // 目录不是文件。
        assert!(dropped_reject(temp.path(), false).is_some());
        let empty = temp.path().join("空.png");
        fs::write(&empty, []).unwrap();
        assert_eq!(dropped_reject(&empty, true), Some("这个文件是空的"));
        let small = temp.path().join("小.png");
        fs::write(&small, [0u8; 16]).unwrap();
        assert_eq!(dropped_reject(&small, true), None);
    }

    #[test]
    fn every_whitelisted_image_format_actually_decodes_to_png() {
        // 白名单里承诺几种，`image` 就得真开几种解码特性：只写扩展名不开特性，
        // 用户拖 jpg 进来会被当成普通文件（作者 2026-09-23 拍板要都能整理）。
        for format in [
            image::ImageFormat::Png,
            image::ImageFormat::Jpeg,
            image::ImageFormat::Gif,
            image::ImageFormat::WebP,
            image::ImageFormat::Bmp,
        ] {
            let mut bytes = Vec::new();
            image::DynamicImage::new_rgb8(8, 8)
                .write_to(&mut std::io::Cursor::new(&mut bytes), format)
                .unwrap_or_else(|error| panic!("{format:?} 编码失败：{error}"));
            let png = crate::clipboard::image_bytes_to_png(&bytes)
                .unwrap_or_else(|error| panic!("{format:?} 转 PNG 失败：{error}"));
            assert!(
                png.starts_with(&[0x89, b'P', b'N', b'G']),
                "{format:?} 转出来的不是 PNG"
            );
        }
        // 白名单外的扩展名不该被当图片：拖 PDF 只落附件，不送整理。
        assert!(!dropped_is_image(Path::new("C:\\a\\合同.pdf")));
    }

    #[test]
    fn only_drops_inside_the_ball_circle_are_taken() {
        // 落点与球心已经统一为CSS像素，不能再次乘窗口DPI。
        let center = (1000.0, 400.0);
        assert!(drop_on_ball((1000.0, 400.0), center));
        assert!(drop_on_ball((1000.0, 433.0), center));
        assert!(!drop_on_ball((1000.0, 435.0), center));
        // 丢在展开的菜单上（球下方几十 DIP 之外）：整批不收。
        assert!(!drop_on_ball((1000.0, 500.0), center));
    }

    #[test]
    fn drops_beyond_the_batch_limit_are_counted_not_swallowed() {
        // 一次拖 6 个：正好接满，没有留下的；拖 8 个：那 2 个必须报出来，不能静默消失。
        assert_eq!(drop_batch_extra(0), 0);
        assert_eq!(drop_batch_extra(DROP_BATCH_LIMIT), 0);
        assert_eq!(drop_batch_extra(DROP_BATCH_LIMIT + 2), 2);
    }
}
