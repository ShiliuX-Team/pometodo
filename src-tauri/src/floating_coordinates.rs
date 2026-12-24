//! 浮球唯一坐标契约：DOM使用CSS像素，原生输入使用内容区物理像素。
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PanelRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FloatingGeometry {
    pub x: f64,
    pub y: f64,
    pub viewport_width: f64,
    pub viewport_height: f64,
    pub overlay: Option<PanelRect>,
}

impl FloatingGeometry {
    pub fn valid(&self) -> bool {
        let coordinate = |n: f64| n.is_finite() && n.abs() <= 250_000.0;
        let extent = |n: f64| n.is_finite() && n > 0.0 && n <= 100_000.0;
        coordinate(self.x) && coordinate(self.y)
            && extent(self.viewport_width) && extent(self.viewport_height)
            && self.overlay.is_none_or(|r| coordinate(r.x) && coordinate(r.y)
                && r.width.is_finite() && (0.0..=100_000.0).contains(&r.width)
                && r.height.is_finite() && (0.0..=100_000.0).contains(&r.height))
    }
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentMapping {
    pub origin_x: f64,
    pub origin_y: f64,
    pub scale_x: f64,
    pub scale_y: f64,
}

impl ContentMapping {
    pub fn new(origin: (f64, f64), size: (f64, f64), viewport: (f64, f64)) -> Option<Self> {
        if ![origin.0, origin.1, size.0, size.1, viewport.0, viewport.1].iter().all(|n| n.is_finite())
            || viewport.0 <= 0.0 || viewport.1 <= 0.0 { return None; }
        let scale_x = size.0 / viewport.0;
        let scale_y = size.1 / viewport.1;
        if !(0.1..=16.0).contains(&scale_x) || !(0.1..=16.0).contains(&scale_y) { return None; }
        Some(Self { origin_x: origin.0, origin_y: origin.1, scale_x, scale_y })
    }

    pub fn client_to_css(self, point: (f64, f64)) -> (f64, f64) {
        (point.0 / self.scale_x, point.1 / self.scale_y)
    }

    pub fn screen_to_css(self, point: (f64, f64)) -> (f64, f64) {
        self.client_to_css((point.0 - self.origin_x, point.1 - self.origin_y))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn close(a: (f64, f64), b: (f64, f64)) {
        assert!((a.0 - b.0).abs() < 0.00001 && (a.1 - b.1).abs() < 0.00001, "{a:?} != {b:?}");
    }
    #[test]
    fn webview_scale_is_derived_from_content_not_window_dpi() {
        // 正式反馈：窗口DPI1，内容2560×1392，网页2048×1114。
        let map = ContentMapping::new((0.0, 0.0), (2560.0, 1392.0), (2048.0, 1114.0)).unwrap();
        close(map.screen_to_css((2450.0, 128.0 * map.scale_y)), (1960.0, 128.0));
        assert_eq!(map.scale_x, 1.25);
    }
    #[test]
    fn screen_and_client_inputs_agree_on_negative_monitor() {
        let map = ContentMapping::new((-2560.0, -160.0), (2560.0, 1400.0), (2048.0, 1120.0)).unwrap();
        close(map.screen_to_css((-1310.0, 340.0)), (1000.0, 400.0));
        close(map.client_to_css((1250.0, 500.0)), (1000.0, 400.0));
        // 旧floating-position.json是屏幕物理球心，和屏幕输入走同一转换。
        close(map.screen_to_css((-1310.0, 340.0)), map.client_to_css((1250.0, 500.0)));
    }
    #[test]
    fn every_common_scale_and_axis_rounding_preserves_geometry() {
        for scale in [1.0, 1.25, 1.5, 1.75, 2.0] {
            let map = ContentMapping::new((120.0, 72.0), (2048.0 * scale, 1114.0 * scale + 0.5), (2048.0, 1114.0)).unwrap();
            close(map.screen_to_css((120.0 + 900.0 * map.scale_x, 72.0 + 128.0 * map.scale_y)), (900.0, 128.0));
        }
    }
    #[test]
    fn negative_docked_centers_are_valid_but_nonfinite_geometry_is_not() {
        let mut g = FloatingGeometry { x: -6.0, y: 100.0, viewport_width: 2048.0, viewport_height: 1114.0, overlay: None };
        assert!(g.valid());
        g.viewport_width = 0.0; assert!(!g.valid());
        g.viewport_width = 2048.0; g.x = f64::NAN; assert!(!g.valid());
        g.x = 26.0; g.overlay = Some(PanelRect { x: -10.0, y: 100.0, width: 200.0, height: 40.0 }); assert!(g.valid());
        g.overlay.as_mut().unwrap().width = -1.0; assert!(!g.valid());
    }
    #[test]
    fn unknown_geometry_does_not_invent_a_scale() {
        for (size, viewport) in [((2560.0, 1400.0), (0.0, 100.0)), ((0.0, 1400.0), (2048.0, 1114.0)), ((f64::NAN, 1400.0), (2048.0, 1114.0))] {
            assert!(ContentMapping::new((0.0, 0.0), size, viewport).is_none());
        }
    }
}
