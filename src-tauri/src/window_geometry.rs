//! 主窗口几何：启动时恢复保存值，重新打开时仅找回当前不可操作的离屏窗口。
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{Emitter, Manager};

// 原生硬下限允许 50% 界面；前端再按当前比例设置实际可拖动下限。
const MAIN_MIN_WIDTH: u32 = 200;
const MAIN_MIN_HEIGHT: u32 = 240;
const MAIN_DEFAULT_WIDTH: u32 = 460;
#[cfg(target_os = "macos")]
const MAIN_DEFAULT_HEIGHT: u32 = 680;
#[cfg(not(target_os = "macos"))]
const MAIN_DEFAULT_HEIGHT: u32 = 800;
#[cfg(target_os = "macos")]
const MAIN_MAX_HEIGHT: u32 = 720;
#[cfg(not(target_os = "macos"))]
const MAIN_MAX_HEIGHT: u32 = u32::MAX;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WindowGeometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

#[derive(Clone, Copy, Debug)]
struct MonitorWorkArea {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale_factor: f64,
}

/// 全部输入均为物理像素；顶部 32 DIP 拖动带至少露出 64×16 DIP 才保持原位。
fn reopen_position(window: WindowGeometry, areas: &[MonitorWorkArea]) -> Option<(i32, i32)> {
    if window.width == 0 || window.height == 0 || areas.is_empty() {
        return None;
    }
    // 不完整的显示器枚举不能证明窗口离屏，宁可不猜测它应当搬去哪块屏幕。
    if areas.iter().any(|area| {
        area.width == 0
            || area.height == 0
            || !area.scale_factor.is_finite()
            || area.scale_factor <= 0.0
    }) {
        return None;
    }
    let x = i64::from(window.x);
    let y = i64::from(window.y);
    let width = i64::from(window.width);
    let height = i64::from(window.height);
    if areas.iter().any(|area| {
        let drag_width = ((64.0 * area.scale_factor).ceil() as i64).min(width);
        let drag_height = ((32.0 * area.scale_factor).ceil() as i64).min(height);
        let minimum_visible_height = ((16.0 * area.scale_factor).ceil() as i64).min(height);
        let visible_width =
            (x + width).min(i64::from(area.x) + i64::from(area.width)) - x.max(i64::from(area.x));
        let visible_top = (y + drag_height).min(i64::from(area.y) + i64::from(area.height))
            - y.max(i64::from(area.y));
        visible_width >= drag_width && visible_top >= minimum_visible_height
    }) {
        return None;
    }
    // 尽可能完整放入最近的工作区。超大窗口不缩小，仍让顶部操作区域露出来。
    areas
        .iter()
        .map(|area| {
            let left = i64::from(area.x);
            let top = i64::from(area.y);
            let corrected_x = x.clamp(left, left + (i64::from(area.width) - width).max(0));
            let corrected_y = y.clamp(top, top + (i64::from(area.height) - height).max(0));
            let dx = i128::from(corrected_x - x);
            let dy = i128::from(corrected_y - y);
            (dx * dx + dy * dy, corrected_x, corrected_y)
        })
        .min_by_key(|&(distance, _, _)| distance)
        .and_then(|(_, x, y)| Some((i32::try_from(x).ok()?, i32::try_from(y).ok()?)))
}

/// 共用开窗流程；在 UI 线程依次恢复、读取实际位置、必要时移回，再显示聚焦。
/// 不能在工作线程 unminimize 后立即读取位置：Tao 会把恢复异步排到 UI 线程，
/// 此时 GetWindowRect 仍可能返回最小化占位坐标 (-32000, -32000)。
pub fn show_main_window(app: &tauri::AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("待办窗口不可用")?;
    let queued = window.clone();
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    window
        .run_on_main_thread(move || {
            let result = show_main_window_on_main(&queued).map_err(|error| error.to_string());
            let _ = send.send(result);
        })
        .map_err(|error| error.to_string())?;
    receive.recv().map_err(|error| error.to_string())?
}

fn show_main_window_on_main(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    window.unminimize()?;
    // 最大化窗口的外框会伸到工作区外，不拿它的负边框当作离屏窗口移动。
    if !window.is_maximized()? {
        let position = window.outer_position()?;
        let size = window.outer_size()?;
        let monitors = match window.available_monitors() {
            Ok(monitors) => monitors,
            Err(error) => {
                // 枚举异常不能证明离屏；保留旧的正常开窗能力，并留下可见错误。
                eprintln!("重新打开面板时未能读取显示器工作区，保持当前位置: {error}");
                Vec::new()
            }
        };
        let areas = monitors
            .into_iter()
            .map(|monitor| {
                let area = monitor.work_area();
                MonitorWorkArea {
                    x: area.position.x,
                    y: area.position.y,
                    width: area.size.width,
                    height: area.size.height,
                    scale_factor: monitor.scale_factor(),
                }
            })
            .collect::<Vec<_>>();
        if let Some((x, y)) = reopen_position(
            WindowGeometry {
                x: position.x,
                y: position.y,
                width: size.width,
                height: size.height,
            },
            &areas,
        ) {
            window.set_position(tauri::PhysicalPosition::new(x, y))?;
        }
    }
    window.show()?;
    #[cfg(target_os = "windows")]
    if !window.is_visible()? {
        // Windows can hide a window without changing Tao's cached VISIBLE flag.
        // A repeated show() then has an empty flag diff and does not call ShowWindow.
        // Reconcile the actual window here; SW_SHOW preserves maximized/restore bounds.
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOW};
        let raw = window.hwnd()?;
        unsafe {
            let _ = ShowWindow(windows::Win32::Foundation::HWND(raw.0), SW_SHOW);
        }
        if !window.is_visible()? {
            return Err(std::io::Error::other("待办窗口未能显示").into());
        }
    }
    window.set_focus()?;
    // 所有开窗入口使用同一份可见状态，保留同步和浮球开合的现有约定。
    window.app_handle().emit("pometodo-main-visibility", true)?;
    Ok(())
}

#[derive(Default)]
pub struct WindowGeometryState {
    last: Mutex<Option<WindowGeometry>>,
    pending: AtomicBool,
    path: Mutex<Option<PathBuf>>,
}

fn restored_size(saved: WindowGeometry, available_width: u32, available_height: u32) -> (u32, u32) {
    restored_size_with_limit(saved, available_width, available_height, MAIN_MAX_HEIGHT)
}

fn restored_size_with_limit(
    saved: WindowGeometry,
    available_width: u32,
    available_height: u32,
    max_height: u32,
) -> (u32, u32) {
    let width = if saved.width < MAIN_MIN_WIDTH {
        MAIN_DEFAULT_WIDTH
    } else {
        saved.width
    }
    .min(available_width.max(1));
    let height = if saved.height < MAIN_MIN_HEIGHT {
        MAIN_DEFAULT_HEIGHT
    } else {
        saved.height
    }
    .min(available_height.max(1));
    let height = height.min(max_height.max(1));
    (width, height)
}

fn geometry_file(state: &WindowGeometryState) -> Option<PathBuf> {
    state.path.lock().ok().and_then(|p| p.clone())
}

fn persist(state: &WindowGeometryState) {
    let Some(path) = geometry_file(state) else {
        return;
    };
    let Ok(geometry) = state.last.lock() else {
        return;
    };
    let Some(geometry) = *geometry else { return };
    if let Ok(bytes) = serde_json::to_vec(&geometry) {
        let _ = std::fs::write(path, bytes);
    }
}

pub fn configure(state: &WindowGeometryState, data_dir: &Path) {
    if let Ok(mut path) = state.path.lock() {
        *path = Some(data_dir.join("window-geometry.json"));
    }
}

fn is_persistable_geometry(geometry: WindowGeometry) -> bool {
    geometry.width >= MAIN_MIN_WIDTH && geometry.height >= MAIN_MIN_HEIGHT
}

fn capture_geometry(window: &tauri::Window) -> Option<WindowGeometry> {
    if window.is_minimized().unwrap_or(false) {
        return None;
    }
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    let geometry = WindowGeometry {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    };
    is_persistable_geometry(geometry).then_some(geometry)
}

/// 记录当前几何并安排一次防抖写盘；由窗口事件调用。
pub fn remember(window: &tauri::Window, state: &Arc<WindowGeometryState>) {
    let Some(geometry) = capture_geometry(window) else {
        return;
    };
    if let Ok(mut last) = state.last.lock() {
        if *last == Some(geometry) {
            return;
        }
        *last = Some(geometry);
    }
    if state.pending.swap(true, Ordering::SeqCst) {
        return;
    }
    let state = Arc::clone(state);
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(400));
        persist(&state);
        state.pending.store(false, Ordering::SeqCst);
    });
}

/// 退出/隐藏前立即把最近一次几何写盘。
pub fn flush(window: &tauri::Window, state: &WindowGeometryState) {
    let Some(geometry) = capture_geometry(window) else {
        return;
    };
    if let Ok(mut last) = state.last.lock() {
        *last = Some(geometry);
    }
    persist(state);
}

/// 恢复：将保存的几何校准到主显示器工作区内（防屏幕变化后窗口不可见）。
pub fn restore(app: &tauri::AppHandle, data_dir: &Path) {
    let path = data_dir.join("window-geometry.json");
    let Ok(text) = std::fs::read_to_string(path) else {
        return;
    };
    let Ok(saved) = serde_json::from_str::<WindowGeometry>(&text) else {
        return;
    };
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Some(monitor) = app
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| {
            window
                .available_monitors()
                .ok()
                .and_then(|mut monitors| monitors.pop())
        })
    else {
        return;
    };
    let area = monitor.work_area();
    let (width, height) = restored_size(saved, area.size.width, area.size.height);
    let max_x = area.position.x + area.size.width as i32 - width as i32;
    let max_y = area.position.y + area.size.height as i32 - height as i32;
    let x = saved.x.clamp(area.position.x, max_x);
    let y = saved.y.clamp(area.position.y, max_y);
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    let _ = window.set_size(tauri::PhysicalSize::new(width, height));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn window(x: i32, y: i32) -> WindowGeometry {
        WindowGeometry {
            x,
            y,
            width: 920,
            height: 1300,
        }
    }

    fn area(x: i32, y: i32, width: u32, height: u32, scale_factor: f64) -> MonitorWorkArea {
        MonitorWorkArea {
            x,
            y,
            width,
            height,
            scale_factor,
        }
    }

    #[test]
    fn reopen_recovers_offscreen_to_nearest_work_area() {
        let areas = [area(0, 0, 1920, 1040, 1.5), area(1920, 0, 2560, 1400, 2.0)];
        assert_eq!(
            reopen_position(window(6000, 500), &areas),
            Some((3560, 100))
        );
        assert_eq!(reopen_position(window(-3000, 500), &areas), Some((0, 0)));
    }

    #[test]
    fn reopen_preserves_normal_secondary_negative_and_spanning_positions() {
        let areas = [
            area(-2560, -200, 2560, 1400, 2.0),
            area(0, 0, 1920, 1040, 1.5),
        ];
        for (x, y) in [(-2000, 0), (100, 100), (-400, 100), (-2640, 100)] {
            assert_eq!(reopen_position(window(x, y), &areas), None, "{x},{y}");
        }
    }

    #[test]
    fn reopen_checks_usable_titlebar_not_just_any_intersection() {
        let areas = [area(0, 0, 1920, 1040, 2.0)];
        assert_eq!(reopen_position(window(1900, 100), &areas), Some((1000, 0)));
        assert_eq!(reopen_position(window(100, -1000), &areas), Some((100, 0)));
        assert_eq!(reopen_position(window(100, 1020), &areas), Some((100, 0)));
        // Exactly 64 DIP in width remains reachable; one physical pixel less is corrected.
        assert_eq!(reopen_position(window(1792, 976), &areas), None);
        assert_eq!(reopen_position(window(1793, 976), &areas), Some((1000, 0)));
    }

    #[test]
    fn reopen_preserves_slightly_clipped_titlebars_and_top_taskbar_positions() {
        let areas = [area(0, 0, 1920, 1080, 2.0)];
        assert_eq!(reopen_position(window(100, -1), &areas), None);
        assert_eq!(reopen_position(window(100, -32), &areas), None);
        assert_eq!(reopen_position(window(100, -33), &areas), Some((100, 0)));
        let top_taskbar = [area(0, 40, 1920, 1040, 2.0)];
        assert_eq!(reopen_position(window(100, 39), &top_taskbar), None);
        assert_eq!(reopen_position(window(100, 8), &top_taskbar), None);
        assert_eq!(
            reopen_position(window(100, 7), &top_taskbar),
            Some((100, 40))
        );
        assert_eq!(
            reopen_position(window(100, -1000), &top_taskbar),
            Some((100, 40))
        );
    }

    #[test]
    fn reopen_handles_removed_monitor_gaps_and_oversized_windows_without_resizing() {
        let areas = [area(0, 0, 1920, 1040, 1.0), area(3000, 0, 1920, 1040, 1.0)];
        assert_eq!(reopen_position(window(2400, 1200), &areas), Some((3000, 0)));
        let huge = WindowGeometry {
            x: 6000,
            y: -3000,
            width: 5000,
            height: 3000,
        };
        assert_eq!(reopen_position(huge, &areas), Some((3000, 0)));
        assert_eq!(
            reopen_position(window(3000, 100), &areas[..1]),
            Some((1000, 0))
        );
    }

    #[test]
    fn reopen_does_not_guess_when_monitor_information_is_unavailable() {
        let offscreen = window(8000, 500);
        assert_eq!(reopen_position(offscreen, &[]), None);
        assert_eq!(
            reopen_position(offscreen, &[area(0, 0, 0, 1080, 1.0)]),
            None
        );
        assert_eq!(
            reopen_position(offscreen, &[area(0, 0, 1920, 1080, f64::NAN)]),
            None
        );
        assert_eq!(
            reopen_position(offscreen, &[area(0, 0, 1920, 1080, 0.0)]),
            None
        );
        assert_eq!(
            reopen_position(
                offscreen,
                &[area(0, 0, 1920, 1080, 1.0), area(1920, 0, 0, 1080, 1.0)]
            ),
            None
        );
    }

    #[test]
    fn reopen_uses_each_monitors_scale_for_physical_titlebar_threshold() {
        let areas = [area(0, 0, 1920, 1080, 1.5), area(1920, 0, 2560, 1440, 2.0)];
        // 96px on 150%, 128px on 200%; normal physical coordinates never get rescaled.
        assert_eq!(reopen_position(window(1824, 100), &areas[..1]), None);
        assert_eq!(
            reopen_position(window(1825, 100), &areas[..1]),
            Some((1000, 0))
        );
        assert_eq!(reopen_position(window(4352, 100), &areas), None);
        assert_eq!(
            reopen_position(window(4353, 100), &areas),
            Some((3560, 100))
        );
    }

    #[test]
    fn reopen_does_not_overflow_for_extreme_os_coordinates() {
        let huge = WindowGeometry {
            x: i32::MAX,
            y: i32::MIN,
            width: u32::MAX,
            height: u32::MAX,
        };
        assert_eq!(
            reopen_position(huge, &[area(-1920, 0, 1920, 1080, 1.0)]),
            Some((-1920, 0))
        );
    }

    #[test]
    fn geometry_serde_roundtrip() {
        let geometry = WindowGeometry {
            x: 120,
            y: 80,
            width: 900,
            height: 700,
        };
        let text = serde_json::to_string(&geometry).unwrap();
        assert_eq!(
            serde_json::from_str::<WindowGeometry>(&text).unwrap(),
            geometry
        );
    }

    #[test]
    fn restored_size_rejects_legacy_tiny_window_bounds() {
        let saved = WindowGeometry {
            x: 0,
            y: 0,
            width: 199,
            height: 239,
        };

        assert_eq!(restored_size(saved, 1920, 1080), (460, 800));
    }

    #[test]
    fn restored_size_preserves_half_scale_window_bounds() {
        let saved = WindowGeometry {
            x: 40,
            y: 50,
            width: 200,
            height: 240,
        };

        assert_eq!(restored_size(saved, 1920, 1080), (200, 240));
    }

    #[test]
    fn geometry_persistence_accepts_half_scale_but_rejects_smaller_bounds() {
        let half_scale = WindowGeometry {
            x: 40,
            y: 50,
            width: 200,
            height: 240,
        };

        assert!(is_persistable_geometry(half_scale));
        assert!(!is_persistable_geometry(WindowGeometry {
            width: 199,
            ..half_scale
        }));
        assert!(!is_persistable_geometry(WindowGeometry {
            height: 239,
            ..half_scale
        }));
    }

    #[test]
    fn restored_size_can_cap_a_saved_full_height_for_small_mac_screens() {
        let saved = WindowGeometry {
            x: 0,
            y: 0,
            width: 460,
            height: 800,
        };

        assert_eq!(restored_size_with_limit(saved, 1920, 900, 720), (460, 720));
    }

    #[test]
    fn geometry_persistence_rejects_a_minimized_window_snapshot() {
        let minimized = WindowGeometry {
            x: -32000,
            y: -32000,
            width: 252,
            height: 31,
        };

        assert!(!is_persistable_geometry(minimized));
    }

    #[test]
    fn geometry_persistence_accepts_a_normal_window_snapshot() {
        let normal = WindowGeometry {
            x: 2441,
            y: 503,
            width: 914,
            height: 1309,
        };

        assert!(is_persistable_geometry(normal));
    }
}
