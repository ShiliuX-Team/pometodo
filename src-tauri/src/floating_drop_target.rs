//! 浮球自己的拖放挂号（补框架缺的那一步）。
//!
//! 现象（2026-09-23 作者实机＋本机日志为证）：把图片拖到球上，球一个拖放事件都收不到。
//! 日志显示拖过去时光标底下确实是我们那颗窗口的 WebView2 子窗口
//! （`hit_class=Chrome_RenderWidgetHostHWND`、`ours=true`、`WS_EX_TRANSPARENT` 已摘），
//! 所以不是落点算错、也不是穿透挡路。
//!
//! 根因是框架的时机：wry 建窗时只做一次 `EnumChildWindows`，给"当时存在的"子窗口挂 `IDropTarget`
//! （`wry-0.55.1/src/webview2/drag_drop.rs`），而 WebView2 那个真正接收鼠标的子窗口是之后才生出来的
//! ——链路上谁都没挂号，Windows 就把拖放给了别处。
//!
//! 这里做的事很小：等那个子窗口出现后，在**主线程**（OLE 的回调只在跑消息循环的线程上送进来）
//! 给同一个窗口补挂一次 `IDropTarget`；拿到文件后走原来那条既有链路
//! （落点判定 → 收进附件箱 → `pometodo-floating-dropped`），前端一行都不用改。
//!
//! 挂上之后这个对象终身不摘（一颗球一个落点），所以故意 forget，不追求对称释放。

use std::sync::atomic::AtomicBool;

/// 已经挂上号：之后每 50ms 的轮询只读这一位，什么都不做。
pub static REGISTERED: AtomicBool = AtomicBool::new(false);

#[cfg(windows)]
mod platform {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
    use windows::core::implement;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, POINTL};
    use windows::Win32::Graphics::Gdi::ScreenToClient;
    use windows::Win32::System::Com::{
        IDataObject, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL,
    };
    use windows::Win32::System::Ole::{
        IDropTarget, IDropTarget_Impl, OleInitialize, RegisterDragDrop, ReleaseStgMedium,
        CF_HDROP, DROPEFFECT, DROPEFFECT_COPY,
    };
    use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
    use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
    use windows::Win32::UI::WindowsAndMessaging::{EnumChildWindows, GetClassNameW};

    use super::REGISTERED;

    /// WebView2 真正接收鼠标与落点的那个子窗口类名（本机日志实测到的就是它）。
    const WEBVIEW_CHILD_CLASS: &str = "Chrome_RenderWidgetHostHWND";

    /// 拖拽心跳节流：OLE 每挪几个像素就发一次 DragOver，全转成事件会把前端刷爆。
    /// 300ms 一次足够——前端那条"多久没动静就算走开"的兜底是 1.2 秒。
    const BEAT_MS: u64 = 300;
    static LAST_BEAT_MS: AtomicU64 = AtomicU64::new(0);

    fn now_ms() -> u64 {
        SystemTime::now().duration_since(UNIX_EPOCH).map(|value| value.as_millis() as u64).unwrap_or(0)
    }

    /// 手里是不是"文件列表"。**只问不取**：微软明说在拖拽循环里读数据会卡住系统光标，
    /// 所以这里用 QueryGetData，真正的路径要等 Drop 那一刻才取。
    fn has_files(data: Option<&IDataObject>) -> bool {
        let format = FORMATETC {
            cfFormat: CF_HDROP.0,
            ptd: std::ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
        };
        data.map(|data| unsafe { data.QueryGetData(&format) } == windows::core::HRESULT(0))
            .unwrap_or(false)
    }

    /// 把"正拖着东西经过"告诉前端：球要换脸、要说那句"松手"，还要压掉悬停气泡。
    /// 只发阶段不发数据，也不带位置——落点在不在球上由前端那条 hover 结论判（同一个圈）。
    fn notify(app: &AppHandle, phase: &str) {
        let _ = app.emit_to(
            "floating",
            "pometodo-floating-drag",
            serde_json::json!({ "phase": phase }),
        );
    }

    /// 挂在落点窗口上的接收端。`#[implement]` 要求字段可 Default，所以 AppHandle 包一层 Option：
    /// 注册那条路上一定带着它，万一取不出来就宁可什么都不做。
    #[implement(IDropTarget)]
    #[derive(Default)]
    pub struct BallDropTarget {
        app: Option<AppHandle>,
        /// 这一次拖拽手里到底有没有文件列表（Enter 时问过，Over/Drop 就照它说）。
        carries_files: AtomicBool,
        root: HWND,
    }

    /// 只认"文件列表"这一种拖法：拿不到 HDROP 就什么都不做
    /// （微信／QQ 里直接拽的内存位图正是如此，按约定不截屏兜底）。
    fn paths_of(data: Option<&IDataObject>) -> Vec<PathBuf> {
        let Some(data) = data else { return Vec::new() };
        let format = FORMATETC {
            cfFormat: CF_HDROP.0,
            ptd: std::ptr::null_mut(),
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
        };
        let mut medium = match unsafe { data.GetData(&format) } {
            Ok(medium) => medium,
            Err(_) => return Vec::new(),
        };
        let hdrop = HDROP(unsafe { medium.u.hGlobal.0 });
        let total = unsafe { DragQueryFileW(hdrop, u32::MAX, None) };
        let mut paths = Vec::new();
        for index in 0..total {
            let mut buffer = [0u16; 1024];
            let written = unsafe { DragQueryFileW(hdrop, index, Some(&mut buffer)) };
            if written == 0 || (written as usize) >= buffer.len() {
                continue;
            }
            paths.push(PathBuf::from(String::from_utf16_lossy(
                &buffer[..written as usize],
            )));
        }
        // 这块全局内存是系统给我们复制路径用的，复制完交还，不然一次拖放漏一块。
        unsafe { ReleaseStgMedium(&mut medium) };
        paths
    }

    fn accept(app: &AppHandle, root: HWND, data: Option<&IDataObject>, point: &POINTL) {
        let found = paths_of(data);
        if found.is_empty() {
            return;
        }
        // OLE 给的是屏幕坐标；落点判定要的是"相对本窗口左上角的物理像素"。
        let mut client = POINT { x: point.x, y: point.y };
        if !unsafe { ScreenToClient(root, &mut client) }.as_bool() {
            return;
        }
        crate::floating::take_ball_drop(app, found, client.x as f64, client.y as f64);
    }

    impl IDropTarget_Impl for BallDropTarget_Impl {
        fn DragEnter(
            &self,
            data: Option<&IDataObject>,
            _state: MODIFIERKEYS_FLAGS,
            _point: &POINTL,
            effect: *mut DROPEFFECT,
        ) -> windows::core::Result<()> {
            let files = has_files(data);
            self.carries_files.store(files, Ordering::SeqCst);
            LAST_BEAT_MS.store(now_ms(), Ordering::SeqCst);
            // 手里不是文件列表就别装出"可以放"的样子，也不许球亮起来（否则又是一种假接住）。
            unsafe { *effect = if files { DROPEFFECT_COPY } else { DROPEFFECT(0) }; };
            if files {
                if let Some(app) = self.app.as_ref() {
                    notify(app, "enter");
                }
            }
            Ok(())
        }

        fn DragOver(
            &self,
            _state: MODIFIERKEYS_FLAGS,
            _point: &POINTL,
            effect: *mut DROPEFFECT,
        ) -> windows::core::Result<()> {
            if !self.carries_files.load(Ordering::SeqCst) {
                unsafe { *effect = DROPEFFECT(0) };
                return Ok(());
            }
            unsafe { *effect = DROPEFFECT_COPY };
            // 心跳：给前端那根"多久没动静就算走开了"的弦续命，最多 300ms 一次。
            let now = now_ms();
            let previous = LAST_BEAT_MS.swap(now, Ordering::SeqCst);
            if now.saturating_sub(previous) >= BEAT_MS {
                if let Some(app) = self.app.as_ref() {
                    notify(app, "over");
                }
            }
            Ok(())
        }

        fn DragLeave(&self) -> windows::core::Result<()> {
            if self.carries_files.swap(false, Ordering::SeqCst) {
                if let Some(app) = self.app.as_ref() {
                    notify(app, "leave");
                }
            }
            Ok(())
        }

        fn Drop(
            &self,
            data: Option<&IDataObject>,
            _state: MODIFIERKEYS_FLAGS,
            point: &POINTL,
            effect: *mut DROPEFFECT,
        ) -> windows::core::Result<()> {
            self.carries_files.store(false, Ordering::SeqCst);
            if let Some(app) = self.app.as_ref() {
                notify(app, "drop");
            }
            if let Some(app) = self.app.as_ref() {
                accept(app, self.root, data, point);
            }
            unsafe { *effect = DROPEFFECT_COPY };
            Ok(())
        }
    }

    /// 找出根窗口下面那个 WebView2 子窗口；还没生出来就返回 None，下一轮再找。
    fn find_webview_child(root: HWND) -> Option<HWND> {
        unsafe extern "system" fn each(child: HWND, param: LPARAM) -> BOOL {
            let found = &mut *(param.0 as *mut Option<HWND>);
            if found.is_none() {
                let mut name = [0u16; 128];
                let len = GetClassNameW(child, &mut name).max(0) as usize;
                if String::from_utf16_lossy(&name[..len]) == WEBVIEW_CHILD_CLASS {
                    *found = Some(child);
                }
            }
            true.into()
        }
        let mut found: Option<HWND> = None;
        let _ = unsafe {
            EnumChildWindows(
                root,
                Some(each),
                LPARAM(&mut found as *mut Option<HWND> as isize),
            )
        };
        found
    }

    fn register(app: &AppHandle, root: HWND) {
        // 子窗口还没生出来就什么都不做，下一轮轮询再试（这是启动期的正常等待）。
        let Some(child) = find_webview_child(root) else {
            return;
        };
        let target: IDropTarget = BallDropTarget {
            app: Some(app.clone()),
            carries_files: AtomicBool::new(false),
            root,
        }
        .into();
        // RegisterDragDrop 要求这条线程初始化过 OLE。主线程通常早就被 WebView2 初始化过了，
        // 再调一次是幂等的（返回 S_FALSE），不能省。
        let _ = unsafe { OleInitialize(None) };
        match unsafe { RegisterDragDrop(child, &target) } {
            Ok(()) => {
                REGISTERED.store(true, Ordering::SeqCst);
                // 交给 OLE 长期持有：这颗球的落点对象活到进程结束，不摘也不释放。
                std::mem::forget(target);
            }
            Err(_) => {
                // 多半是"这个窗口已经挂过号"（框架那次其实成功了）：不再重试，
                // 每 50ms 反复 RegisterDragDrop 只会白耗。
                REGISTERED.store(true, Ordering::SeqCst);
            }
        }
    }

    pub fn ensure_registered(app: &AppHandle, window: &WebviewWindow) {
        if REGISTERED.load(Ordering::SeqCst) {
            return;
        }
        let Ok(raw) = window.hwnd() else { return };
        // tauri 自带的 windows 版本可能与本模块用的不是同一份，HWND 类型互换不过去；
        // 两边都只包一个指针，按地址桥接一次。
        let root = HWND(raw.0 as *mut core::ffi::c_void);
        let label = window.label().to_string();
        let Some(win) = app.get_webview_window(&label) else { return };
        let cloned = app.clone();
        // HWND 里是个裸指针，不算 Send；闭包要跨线程只能先把地址折成整数，回到主线程再还原。
        let root_addr = root.0 as isize;
        // 注册与回调都必须在跑消息循环的那条线程上，所以借主线程做这件事。
        let _ = win.run_on_main_thread(move || {
            register(&cloned, HWND(root_addr as *mut core::ffi::c_void));
        });
    }
}

#[cfg(windows)]
pub fn ensure_registered(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    platform::ensure_registered(app, window)
}

#[cfg(not(windows))]
pub fn ensure_registered(_app: &tauri::AppHandle, _window: &tauri::WebviewWindow) {}
