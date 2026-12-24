//! System double-click settings, mapped through the floating window's content coordinates.
use crate::floating_coordinates::ContentMapping;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FloatingClickSettings {
    interval_ms: u32,
    width: f64,
    height: f64,
}

fn mapped_settings(interval_ms: u32, rect: (i32, i32), physical: (f64, f64), viewport: (f64, f64)) -> Result<FloatingClickSettings, String> {
    if !(1..=5000).contains(&interval_ms) || rect.0 <= 0 || rect.1 <= 0 {
        return Err("系统双击设置无效".into());
    }
    let mapping = ContentMapping::new((0.0, 0.0), physical, viewport).ok_or("浮球视口无效")?;
    let (width, height) = mapping.client_to_css((f64::from(rect.0), f64::from(rect.1)));
    Ok(FloatingClickSettings { interval_ms, width, height })
}

#[tauri::command]
pub fn pometodo_float_click_settings(window: tauri::WebviewWindow, viewport_width: f64, viewport_height: f64) -> Result<FloatingClickSettings, String> {
    if window.label() != "floating" {
        return Err("仅浮球可读取点击设置".into());
    }
    #[cfg(windows)]
    {
        use windows::Win32::UI::{
            Input::KeyboardAndMouse::GetDoubleClickTime,
            WindowsAndMessaging::{GetSystemMetrics, SM_CXDOUBLECLK, SM_CYDOUBLECLK},
        };
        let size = window.inner_size().map_err(|_| "无法读取浮球内容区")?;
        let (interval, rect) = unsafe { (GetDoubleClickTime(), (GetSystemMetrics(SM_CXDOUBLECLK), GetSystemMetrics(SM_CYDOUBLECLK))) };
        mapped_settings(interval, rect, (f64::from(size.width), f64::from(size.height)), (viewport_width, viewport_height))
    }
    #[cfg(not(windows))]
    {
        let _ = (viewport_width, viewport_height);
        Ok(FloatingClickSettings { interval_ms: 500, width: 4.0, height: 4.0 })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_system_interval_and_actual_content_scale() {
        let input = mapped_settings(900, (4, 6), (1400.0, 1750.0), (800.0, 1000.0)).unwrap();
        assert_eq!(input.interval_ms, 900);
        assert!((input.width - 4.0 / 1.75).abs() < 1e-8);
        assert!((input.height - 6.0 / 1.75).abs() < 1e-8);
    }

    #[test]
    fn maps_each_axis_and_preserves_long_accessibility_interval() {
        let input = mapped_settings(5000, (4, 4), (1000.0, 1392.0), (800.0, 1114.0)).unwrap();
        assert_eq!(input.interval_ms, 5000);
        assert_eq!(input.width, 3.2);
        assert!((input.height - 4.0 * 1114.0 / 1392.0).abs() < 1e-8);
    }

    #[test]
    fn rejects_invalid_viewport_and_system_values() {
        for viewport in [(0.0, 800.0), (f64::NAN, 800.0), (800.0, -1.0)] {
            assert!(mapped_settings(500, (4, 4), (1400.0, 1750.0), viewport).is_err());
        }
        for (interval, rect) in [(0, (4, 4)), (5001, (4, 4)), (500, (0, 4)), (500, (4, -1))] {
            assert!(mapped_settings(interval, rect, (1400.0, 1750.0), (800.0, 1000.0)).is_err());
        }
    }
}
