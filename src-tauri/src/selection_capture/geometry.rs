//! 物理屏幕坐标与逻辑内容尺寸只在此处换算。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Frame {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

pub fn fit(anchor: Rect, work: Rect, width: f64, height: f64, scale: f64) -> Option<Frame> {
    if !scale.is_finite()
        || scale <= 0.0
        || !width.is_finite()
        || !height.is_finite()
        || width <= 0.0
        || height <= 0.0
    {
        return None;
    }
    let pad = (8.0 * scale).round() as i64;
    let left = i64::from(work.left) + pad;
    let top = i64::from(work.top) + pad;
    let right = i64::from(work.right) - pad;
    let bottom = i64::from(work.bottom) - pad;
    if right <= left || bottom <= top {
        return None;
    }
    let w = ((width * scale).round() as i64).clamp(1, right - left);
    let h = ((height * scale).round() as i64).clamp(1, bottom - top);
    let x = i64::from(anchor.left).clamp(left, right - w);
    let above = i64::from(anchor.top) - h - pad;
    let below = i64::from(anchor.bottom) + pad;
    let y = if above >= top {
        above
    } else if below + h <= bottom {
        below
    } else {
        above.clamp(top, bottom - h)
    };
    Some(Frame {
        x: x as i32,
        y: y as i32,
        width: w as u32,
        height: h as u32,
    })
}

/// The 12 logical pixel transparent shadow gutter is not part of the visible toolbar.
/// Clamp the visible rectangle first, then restore the surrounding native window.
pub fn fit_toolbar(anchor: Rect, work: Rect, width: f64, height: f64, scale: f64) -> Option<Frame> {
    let mut frame = fit(anchor, work, width - 24.0, height - 24.0, scale)?;
    let inset = (12.0 * scale).round() as i32;
    frame.x -= inset;
    frame.y -= inset;
    frame.width += (inset * 2) as u32;
    frame.height += (inset * 2) as u32;
    Some(frame)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn toolbar_visible_edge_matches_selection_across_dpi_and_negative_monitors() {
        for scale in [1.0, 1.25, 1.75, 2.0] {
            let anchor = Rect { left: -1400, top: 500, right: -1300, bottom: 530 };
            let work = Rect { left: -1920, top: 0, right: 0, bottom: 1040 };
            let f = fit_toolbar(anchor, work, 330.0, 66.0, scale).unwrap();
            let inset = (12.0 * scale).round() as i32;
            assert_eq!(f.x + inset, anchor.left);
            assert_eq!(f.y + f.height as i32 - inset, anchor.top - (8.0 * scale).round() as i32);
        }
    }
    #[test]
    fn toolbar_near_screen_edges_keeps_visible_content_inside_work_area() {
        for scale in [1.0, 1.75, 2.0] {
            for (x,y) in [(0,0),(795,0),(795,550)] {
                let f = fit_toolbar(Rect {left:x,top:y,right:x+5,bottom:y+10}, Rect {left:0,top:0,right:800,bottom:560},330.0,66.0,scale).unwrap();
                let inset = (12.0 * scale).round() as i32;
                assert!(f.x + inset >= 0 && f.y + inset >= 0);
                assert!(f.x + f.width as i32 - inset <= 800);
                assert!(f.y + f.height as i32 - inset <= 560);
            }
        }
    }
    #[test]
    fn small_screens_and_high_dpi_always_keep_actions_in_work_area() {
        for (w, h, scale) in [
            (1366, 728, 1.0),
            (1920, 1040, 1.75),
            (1280, 680, 2.0),
            (800, 560, 1.25),
        ] {
            let frame = fit(
                Rect {
                    left: w - 30,
                    top: h - 25,
                    right: w - 10,
                    bottom: h - 5,
                },
                Rect {
                    left: 0,
                    top: 0,
                    right: w,
                    bottom: h,
                },
                438.0,
                900.0,
                scale,
            )
            .unwrap();
            assert!(frame.x >= 0 && frame.y >= 0);
            assert!(i64::from(frame.x) + i64::from(frame.width) <= i64::from(w));
            assert!(i64::from(frame.y) + i64::from(frame.height) <= i64::from(h));
        }
    }
    #[test]
    fn negative_monitors_and_above_left_preference() {
        let f = fit(
            Rect {
                left: -1400,
                top: 500,
                right: -1300,
                bottom: 530,
            },
            Rect {
                left: -1920,
                top: 0,
                right: 0,
                bottom: 1040,
            },
            438.0,
            230.0,
            1.0,
        )
        .unwrap();
        assert_eq!(f.x, -1400);
        assert_eq!(f.y, 262);
    }
    #[test]
    fn invalid_metrics_are_rejected() {
        assert!(fit(
            Rect {
                left: 0,
                top: 0,
                right: 1,
                bottom: 1
            },
            Rect {
                left: 0,
                top: 0,
                right: 500,
                bottom: 500
            },
            438.0,
            230.0,
            f64::NAN
        )
        .is_none());
    }
}
