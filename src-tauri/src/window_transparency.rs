//! 主窗口样式看门狗：透光、置顶、鼠标穿透这三件事都得"按住"框架不放。
//!
//! 为什么需要一个循环反复确认，而不是设置一次就完事：tao 改窗口样式是**排队到窗口线程**
//! 去执行的（`tao-0.35.3/src/platform_impl/windows/window.rs:1068` 的 `set_undecorated_shadow`），
//! 我们同步写完，它随后按自己的标记重写扩展样式，把 `WS_EX_LAYERED` 抹掉
//! （本机实测：启动后主窗口 exstyle 从 0xC0110 退回 0x40110，查不到分层属性）。
//! 所以：改动时把"补样式"排到窗口线程，保证排在 tao 那次重写之后；
//! 另外起一个复核循环，任何一次框架重写后最多一个心跳就回到该有的样子。
//!
//! 三件事各自的口径：
//! - **透光**：Windows 11 上只配 `transparent: true` 并不会真的透（tao 走的是已被系统冷落的
//!   `DwmEnableBlurBehindWindow(空区域)`），要补 `WS_EX_LAYERED` ＋ `SetLayeredWindowAttributes`。
//!   alpha 恒为 255——淡多少由网页层"整块内容统一变淡"决定（见 workspace-extra.css 末尾），
//!   这里只管"能不能透光"。窗口投影一律保持开着：关掉会连带丢掉 Win11 的圆角。
//! - **置顶**：作者实机测过，抗 Win+D 只有"置顶"这一条路成立（沉到桌面层的四种做法全部失败，
//!   见 外观方案.md §4）。
//! - **鼠标穿透**：锁定态整块穿透（面板只是看，要动手得先解锁）。「按住 Ctrl 临时可点」
//!   是主解除出口，所以锁定期间心跳缩到 60ms，松手立刻恢复穿透。

use std::sync::atomic::{AtomicU8, Ordering};

// 必须是 static：`const` 会在每个使用点重新生成一份，写进去的值当场就丢，
// 复核循环会永远读到初始值，反而把分层样式反向摘掉（本机实测踩过）。
/// 面板不透明度（50–100）。0＝前端还没报过，按不透明处理。
static PANEL_OPACITY: AtomicU8 = AtomicU8::new(0);
/// bit0＝贴在桌面上，bit1＝层级为"浮在最前"。
static WINDOW_FLAGS: AtomicU8 = AtomicU8::new(0);

const FLAG_PINNED: u8 = 1;
const FLAG_TOPMOST: u8 = 2;

/// 记录面板不透明度并立刻确认一次样式。
pub fn set_panel_opacity(app: &tauri::AppHandle, opacity: u8) {
    PANEL_OPACITY.store(opacity.clamp(50, 100), Ordering::Relaxed);
    apply(app);
}

/// 记录「贴在桌面上」与层级，并立刻确认一次样式。
pub fn set_window_flags(app: &tauri::AppHandle, pinned: bool, topmost: bool) {
    let mut flags = WINDOW_FLAGS.load(Ordering::Relaxed) & !(FLAG_PINNED | FLAG_TOPMOST);
    if pinned {
        flags |= FLAG_PINNED;
    }
    if topmost {
        flags |= FLAG_TOPMOST;
    }
    WINDOW_FLAGS.store(flags, Ordering::Relaxed);
    apply(app);
}

/// 起复核循环：框架什么时候偷偷重写了样式，下一个心跳就补回来。
/// 锁定态要跟着"是否按住 Ctrl"实时切穿透，所以那一档跑得密。
pub fn start_keeper(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        let app = app.clone();
        std::thread::spawn(move || loop {
            let pinned = WINDOW_FLAGS.load(Ordering::Relaxed) & FLAG_PINNED != 0;
            std::thread::sleep(std::time::Duration::from_millis(if pinned { 60 } else { 400 }));
            apply(&app);
        });
    }
    #[cfg(not(windows))]
    let _ = app;
}

/// 我们期望窗口呈现的样子。
#[cfg(windows)]
#[derive(Clone, Copy)]
struct Desired {
    /// 面板底色要透出来。
    translucent: bool,
    /// 鼠标穿透（只在锁定态）。
    click_through: bool,
    topmost: bool,
    /// 锁定态：改用"不占任务栏标记"躲开 Win+D 扫描（见 adjust 里那段说明）。
    locked: bool,
}

impl Desired {
    /// `WS_EX_LAYERED` 是这两件事共同的前提：没有它穿透根本不生效，
    /// 所以只要有一项成立就得挂着，不能只看透明度。
    fn layered(&self) -> bool {
        self.translucent || self.click_through
    }
}

fn apply(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        use tauri::Manager;

        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let flags = WINDOW_FLAGS.load(Ordering::Relaxed);
        let pinned = flags & FLAG_PINNED != 0;
        let opacity = PANEL_OPACITY.load(Ordering::Relaxed);
        let want = Desired {
            translucent: opacity != 0 && opacity < 100,
            // 按住 Ctrl 时临时把鼠标放行，让作者能点面板上的按钮和标题栏。
            click_through: pinned && !control_held(),
            topmost: pinned || flags & FLAG_TOPMOST != 0,
            locked: pinned,
        };
        let Ok(raw) = window.hwnd() else { return };
        let pointer = raw.0 as isize;
        let _ = window.run_on_main_thread(move || adjust(pointer, want));
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(windows)]
fn control_held() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL};

    unsafe { GetAsyncKeyState(VK_CONTROL.0 as i32) < 0 }
}

/// 把窗口样式对齐到期望状态，只在窗口线程执行。
#[cfg(windows)]
fn adjust(pointer: isize, want: Desired) {
    use std::ffi::c_void;
    use windows::Win32::Foundation::{COLORREF, HWND};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetLayeredWindowAttributes, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE,
        HWND_NOTOPMOST, HWND_TOPMOST, LWA_ALPHA, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    };

    let hwnd = HWND(pointer as *mut c_void);
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let mut next = ex;
        for (bit, on) in [
            (WS_EX_LAYERED.0, want.layered()),
            (WS_EX_TRANSPARENT.0, want.click_through),
            // Win+D（显示桌面）只扫"挂在任务栏／Alt+Tab 上"的顶层窗口：同一套配置实测，
            // 带 WS_EX_APPWINDOW 的立刻被最小化，清掉它、改挂 WS_EX_TOOLWINDOW 的一次都没被收起
            // （探针 I／J 的 A/B，见 外观方案.md §4）。这条路只动扩展样式、不碰非客户区，
            // 所以不会出现"改成无边框样式后顶部残留一条系统标题栏"那种白带。
            // 代价：锁定期间面板没有任务栏按钮、也不在 Alt+Tab 里；解锁就还回来。
            (WS_EX_APPWINDOW.0, !want.locked),
            (WS_EX_TOOLWINDOW.0, want.locked),
        ] {
            if (ex & bit != 0) != on {
                next = if on { next | bit } else { next & !bit };
            }
        }
        if next != ex {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next as isize);
        }
        if want.layered() {
            // alpha 255：不整体压淡，只为分层窗口准备好可透的画布。
            let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA);
        }
        if (ex & WS_EX_TOPMOST.0 != 0) != want.topmost {
            // 只调层级：不动位置尺寸，也不抢焦点。
            let _ = SetWindowPos(
                hwnd,
                if want.topmost { HWND_TOPMOST } else { HWND_NOTOPMOST },
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
            );
        }
    }
}

/// 前端随时可以再补一次：窗口刚就绪、透明度改动之后都要调。
#[tauri::command]
pub fn pometodo_refresh_window_transparency(app: tauri::AppHandle, opacity: u8) {
    set_panel_opacity(&app, opacity);
}

/// 前端把「贴在桌面上」和层级的最终结果报过来，由这里统一按住窗口样式。
#[tauri::command]
pub fn pometodo_set_window_flags(app: tauri::AppHandle, pinned: bool, topmost: bool) {
    set_window_flags(&app, pinned, topmost);
}
