use super::{
    geometry::{self, Rect},
    SelectionState,
};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};
pub const TOOLBAR: &str = "selection-toolbar";
pub const CARD: &str = "selection-card";
pub fn error_code(message: &str) -> i32 {
    [
        "选区暂不可用",
        "选区已失效",
        "划词浮窗未准备好",
        "无法读取目标屏幕",
        "无法定位浮窗目标屏幕",
        "浮窗定位失败",
        "屏幕缩放参数无效",
        "窗口状态不可用",
        "屏幕可用区域不足",
        "浮窗尺寸调整失败",
        "浮窗状态调整失败",
        "浮窗句柄不可用",
        "浮窗未能显示",
        "未能激活浮窗",
    ]
    .iter()
    .position(|m| *m == message)
    .map(|n| n as i32 + 1)
    .unwrap_or(0)
}
pub fn create(app: &tauri::AppHandle) -> Result<(), String> {
    for (label, width, height) in [(TOOLBAR, 438.0, 66.0), (CARD, 438.0, 320.0)] {
        if app.get_webview_window(label).is_some() {
            continue;
        }
        WebviewWindowBuilder::new(
            app,
            label,
            WebviewUrl::App(format!("index.html?window={label}").into()),
        )
        .title("PomeTodo")
        .inner_size(width, height)
        .visible(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .drag_and_drop(false)
        .build()
        .map_err(|_| "未能创建划词浮窗")?;
    }
    Ok(())
}
pub fn present(
    app: &tauri::AppHandle,
    label: &str,
    width: f64,
    height: f64,
    activate: bool,
) -> Result<(), String> {
    layout(app, label, width, height, activate, true)
}
pub fn prepare(app: &tauri::AppHandle, label: &str, width: f64, height: f64) -> Result<(), String> {
    layout(app, label, width, height, false, false)
}
fn layout(app: &tauri::AppHandle, label: &str, width: f64, height: f64, activate: bool, show: bool) -> Result<(), String> {
    let state = app.state::<SelectionState>();
    let capture = state
        .capture
        .lock()
        .map_err(|_| "选区暂不可用")?
        .clone()
        .ok_or("选区已失效")?;
    layout_at(app,label,width,height,activate,show,capture.rect,label==CARD)
}
pub fn prepare_speech(app:&tauri::AppHandle,anchor:[i32;4],width:f64,height:f64)->Result<(),String>{layout_at(app,TOOLBAR,width,height,false,false,anchor,true)}
fn layout_at(app:&tauri::AppHandle,label:&str,width:f64,height:f64,activate:bool,show:bool,r:[i32;4],follow_window:bool)->Result<(),String>{
    let state=app.state::<SelectionState>();
    let anchor = Rect {
        left: r[0],
        top: r[1],
        right: r[2],
        bottom: r[3],
    };
    let window = app.get_webview_window(label).ok_or("划词浮窗未准备好")?;
    let visible = window.is_visible().unwrap_or(false);
    let monitor = if visible && follow_window {
        window.current_monitor()
    } else {
        app.monitor_from_point(f64::from(anchor.left), f64::from(anchor.top))
    }
    .map_err(|_| "无法读取目标屏幕")?
    .ok_or("无法定位浮窗目标屏幕")?;
    let area = monitor.work_area();
    let work = Rect {
        left: area.position.x,
        top: area.position.y,
        right: area.position.x.saturating_add(area.size.width as i32),
        bottom: area.position.y.saturating_add(area.size.height as i32),
    };
    if !visible {
        window
            .set_position(PhysicalPosition::new(anchor.left, anchor.top))
            .map_err(|_| "浮窗定位失败")?;
    }
    let scale = monitor.scale_factor();
    if !scale.is_finite() || scale <= 0.0 {
        return Err("屏幕缩放参数无效".into());
    }
    let limit = ((f64::from(work.bottom) - f64::from(work.top)) / scale - 16.0)
        .min(648.0)
        .max(80.0);
    let limit_changed = {
        *state.max_width.lock().map_err(|_| "窗口状态不可用")?=((f64::from(work.right)-f64::from(work.left))/scale).min(620.0).max(64.0);
        let mut current = state.max_height.lock().map_err(|_| "窗口状态不可用")?;
        let changed = (*current - limit).abs() > 0.5;
        *current = limit;
        changed
    };
    let preferred_width = if label == CARD {
        438.0
    } else {
        width.clamp(64.0, 620.0)
    };
    let fit = if label == TOOLBAR { geometry::fit_toolbar } else { geometry::fit };
    let frame = fit(anchor, work, preferred_width, height.min(limit), scale)
        .ok_or("屏幕可用区域不足")?;
    let (x, y) = if visible {
        let current = window.outer_position().map_err(|_| "浮窗定位失败")?;
        let gutter = if label == TOOLBAR { (12.0 * scale).round() as i32 } else { 0 };
        (
            current.x.clamp(work.left - gutter, work.right - frame.width as i32 + gutter),
            current.y.clamp(work.top - gutter, work.bottom - frame.height as i32 + gutter),
        )
    } else {
        (frame.x, frame.y)
    };
    window
        .set_size(PhysicalSize::new(frame.width, frame.height))
        .map_err(|_| "浮窗尺寸调整失败")?;
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|_| "浮窗定位失败")?;
    window
        .set_focusable(activate || label == CARD)
        .map_err(|_| "浮窗状态调整失败")?;
    #[cfg(windows)]
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::*;
        let hwnd = windows::Win32::Foundation::HWND(
            window.hwnd().map_err(|_| "浮窗句柄不可用")?.0 as *mut _,
        );
        let mut style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        style |= WS_EX_TOOLWINDOW.0 as isize;
        if label == TOOLBAR {
            style |= WS_EX_NOACTIVATE.0 as isize;
        } else {
            style &= !(WS_EX_NOACTIVATE.0 as isize);
        }
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style);
        if label == TOOLBAR {
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
    if !visible && show {
        window.show().map_err(|_| "浮窗未能显示")?;
    }
    if activate {
        window.set_focus().map_err(|_| "未能激活浮窗")?;
    }
    if limit_changed {
        super::changed(app);
    }
    Ok(())
}

/// No geometry changes here: the WebView already painted the measured viewport.
pub fn show_toolbar(app: &tauri::AppHandle) -> Result<bool, String> {
    let window = app.get_webview_window(TOOLBAR).ok_or("划词浮窗未准备好")?;
    if window.is_visible().unwrap_or(false) { return Ok(false); }
    window.show().map_err(|_| "浮窗未能显示")?;
    Ok(true)
}

/// Reuse the non-activating toolbar host for a short bottom-of-screen receipt.
pub fn prepare_receipt(app:&tauri::AppHandle, anchor:[i32;4], width:f64, height:f64)->Result<(),String>{
    let monitor=app.monitor_from_point(anchor[0] as f64,anchor[1] as f64).map_err(|_|"无法读取目标屏幕")?.ok_or("无法定位浮窗目标屏幕")?;
    let area=monitor.work_area();let work=Rect{left:area.position.x,top:area.position.y,right:area.position.x.saturating_add(area.size.width as i32),bottom:area.position.y.saturating_add(area.size.height as i32)};
    let corner=Rect{left:work.right,top:work.bottom,right:work.right,bottom:work.bottom};
    let frame=geometry::fit(corner,work,width.clamp(140.0,438.0),height.clamp(60.0,180.0),monitor.scale_factor()).ok_or("屏幕可用区域不足")?;
    let window=app.get_webview_window(TOOLBAR).ok_or("划词浮窗未准备好")?;
    window.set_size(PhysicalSize::new(frame.width,frame.height)).map_err(|_|"浮窗尺寸调整失败")?;
    window.set_position(PhysicalPosition::new(frame.x,frame.y)).map_err(|_|"浮窗定位失败")?;
    window.set_focusable(false).map_err(|_|"浮窗状态调整失败")?;
    window.set_always_on_top(true).map_err(|_|"浮窗状态调整失败")?;
    Ok(())
}
