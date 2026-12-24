//! 选中内容快捷整理的本机组合键注册与设置持久化。

use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

const SETTING_FILE: &str = "selection-shortcut.txt";
const REQUEST_EVENT: &str = "pometodo-selection-shortcut-request";
const CAPTURE_EVENT: &str = "pometodo-selection-shortcut-captured";
static CAPTURE_ACTIVE: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ShortcutBackend {
    Global,
    Native,
}

fn is_modifier_token(token: &str) -> bool {
    matches!(
        token.to_ascii_lowercase().as_str(),
        "controlleft"
            | "controlright"
            | "ctrlleft"
            | "ctrlright"
            | "control"
            | "ctrl"
            | "shiftleft"
            | "shiftright"
            | "shift"
            | "altleft"
            | "altright"
            | "alt"
            | "right_alt"
            | "metaleft"
            | "metaright"
            | "super"
            | "win"
    )
}

fn shortcut_backend(shortcut: &str) -> ShortcutBackend {
    let value = shortcut.trim();
    let tokens = value.split('+').map(str::trim).collect::<Vec<_>>();
    if value.eq_ignore_ascii_case("right_alt")
        || tokens.len() == 1
        || tokens.iter().all(|token| is_modifier_token(token))
        || tokens.iter().any(|token| {
            matches!(native_code_index(token), Some(87..=92))
                || (!cfg!(target_os = "macos") && native_code_index(token) == Some(5))
        })
    {
        ShortcutBackend::Native
    } else {
        ShortcutBackend::Global
    }
}

fn is_global_shortcut(shortcut: &str) -> bool {
    shortcut_backend(shortcut) == ShortcutBackend::Global
}

fn global_registration(shortcut: &str) -> String {
    shortcut
        .split('+')
        .map(str::trim)
        .map(|token| match token.to_ascii_lowercase().as_str() {
            "controlleft" | "controlright" | "ctrlleft" | "ctrlright" | "control" | "ctrl" => {
                "control".to_string()
            }
            "shiftleft" | "shiftright" | "shift" => "shift".to_string(),
            "altleft" | "altright" | "alt" => "alt".to_string(),
            "metaleft" | "metaright" | "super" | "win" => "super".to_string(),
            _ => normalize_global_key_token(token),
        })
        .collect::<Vec<_>>()
        .join("+")
}

fn normalize_global_key_token(token: &str) -> String {
    let lower = token.to_ascii_lowercase();
    if let Some(letter) = lower.strip_prefix("key") {
        if letter.len() == 1 && letter.as_bytes()[0].is_ascii_alphabetic() {
            return format!("Key{}", letter.to_ascii_uppercase());
        }
    }
    if let Some(digit) = lower.strip_prefix("digit") {
        if digit.len() == 1 && digit.as_bytes()[0].is_ascii_digit() {
            return format!("Digit{digit}");
        }
    }
    if lower.len() == 1 && lower.as_bytes()[0].is_ascii_alphabetic() {
        return format!("Key{}", lower.to_ascii_uppercase());
    }
    if lower.len() == 1 && lower.as_bytes()[0].is_ascii_digit() {
        return format!("Digit{lower}");
    }
    if let Some(number) = lower.strip_prefix('f') {
        if number
            .parse::<u8>()
            .is_ok_and(|number| (1..=24).contains(&number))
        {
            return format!("F{number}");
        }
    }
    match lower.as_str() {
        "up" => "ArrowUp".to_string(),
        "down" => "ArrowDown".to_string(),
        "left" => "ArrowLeft".to_string(),
        "right" => "ArrowRight".to_string(),
        "space" => "Space".to_string(),
        "esc" | "escape" => "Escape".to_string(),
        "enter" | "return" => "Enter".to_string(),
        "backspace" => "Backspace".to_string(),
        "tab" => "Tab".to_string(),
        "browserback" => "BrowserBack".to_string(),
        "browserforward" => "BrowserForward".to_string(),
        "contextmenu" => "ContextMenu".to_string(),
        "capslock" => "CapsLock".to_string(),
        "numlock" => "NumLock".to_string(),
        "scrolllock" => "ScrollLock".to_string(),
        "pause" | "pausebreak" => "Pause".to_string(),
        "insert" => "Insert".to_string(),
        "delete" => "Delete".to_string(),
        "home" => "Home".to_string(),
        "end" => "End".to_string(),
        "pageup" => "PageUp".to_string(),
        "pagedown" => "PageDown".to_string(),
        "comma" => "Comma".to_string(),
        "period" => "Period".to_string(),
        "slash" => "Slash".to_string(),
        "backslash" => "Backslash".to_string(),
        "semicolon" => "Semicolon".to_string(),
        "quote" => "Quote".to_string(),
        "backquote" => "Backquote".to_string(),
        "bracketleft" => "BracketLeft".to_string(),
        "bracketright" => "BracketRight".to_string(),
        "minus" => "Minus".to_string(),
        "equal" => "Equal".to_string(),
        other => other.to_string(),
    }
}

// PomeType 的 Windows 原生按键索引表：普通组合交给 RegisterHotKey，
// 单键、纯修饰键和鼠标键由同一套低级钩子状态机处理。
fn native_code_index(code: &str) -> Option<u8> {
    let lower = code.to_ascii_lowercase();
    match lower.as_str() {
        "controlleft" | "ctrlleft" | "control" | "ctrl" => Some(0),
        "controlright" | "ctrlright" => Some(1),
        "shiftleft" | "shift" => Some(2),
        "shiftright" => Some(3),
        "altleft" | "alt" => Some(4),
        "altright" | "right_alt" => Some(5),
        "metaleft" | "super" | "win" => Some(6),
        "metaright" => Some(7),
        "space" => Some(8),
        "capslock" => Some(9),
        "pause" | "pausebreak" => Some(10),
        "scrolllock" => Some(11),
        "insert" => Some(12),
        "numlock" => Some(13),
        "arrowleft" | "left" => Some(14),
        "arrowup" | "up" => Some(15),
        "arrowright" | "right" => Some(16),
        "arrowdown" | "down" => Some(17),
        "home" => Some(18),
        "end" => Some(19),
        "pageup" => Some(20),
        "pagedown" => Some(21),
        "delete" => Some(22),
        "escape" | "esc" => Some(23),
        "tab" => Some(24),
        "enter" | "return" => Some(25),
        "backspace" => Some(26),
        "contextmenu" => Some(87),
        "browserback" => Some(88),
        "browserforward" => Some(89),
        "xbutton1" | "mouse-1" => Some(90),
        "xbutton2" | "mouse-2" => Some(91),
        "mbutton" | "mouse-middle" => Some(92),
        _ if lower.starts_with('f') => lower[1..]
            .parse::<u8>()
            .ok()
            .filter(|number| (1..=24).contains(number))
            .map(|number| 26 + number),
        _ if lower.starts_with("key") && lower.len() == 4 => {
            let key = lower.as_bytes()[3];
            key.is_ascii_lowercase().then_some(51 + key - b'a')
        }
        _ if lower.starts_with("digit") && lower.len() == 6 => {
            let digit = lower.as_bytes()[5];
            digit.is_ascii_digit().then_some(77 + digit - b'0')
        }
        _ if lower.len() == 1 && lower.as_bytes()[0].is_ascii_alphabetic() => {
            Some(51 + lower.as_bytes()[0].to_ascii_lowercase() - b'a')
        }
        _ if lower.len() == 1 && lower.as_bytes()[0].is_ascii_digit() => {
            Some(77 + lower.as_bytes()[0] - b'0')
        }
        _ => None,
    }
}

fn native_hotkey_mask(shortcut: &str) -> Option<u128> {
    let mut mask = 0u128;
    for token in shortcut.split('+') {
        let index = native_code_index(token.trim())?;
        mask |= 1u128 << index;
    }
    Some(mask)
}

fn prepare_registration(app: &AppHandle, shortcut: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        validate_macos_shortcut(shortcut)?;
        if !trigger_key_from_shortcut(shortcut)
            .is_some_and(|key| crate::selection_copy::macos::trigger_code(&key).is_some())
        {
            return Err("该按键暂不支持 Mac 快捷整理，请改用普通字母组合键".into());
        }
    }
    #[cfg(target_os = "windows")]
    if global_alt_menu_mask(shortcut).is_some() {
        native_special_keys::install(app)?;
    }
    match shortcut_backend(shortcut) {
        ShortcutBackend::Global => app
            .global_shortcut()
            .register(global_registration(shortcut).as_str())
            .map_err(registration_error),
        ShortcutBackend::Native => {
            if native_hotkey_mask(shortcut).is_none() {
                return Err("这个按键目前不受支持".into());
            }
            native_special_keys::install(app)
        }
    }
}

fn global_alt_menu_mask(shortcut: &str) -> Option<u128> {
    if shortcut_backend(shortcut) != ShortcutBackend::Global { return None; }
    native_hotkey_mask(shortcut).filter(|mask| mask & ((1 << 4) | (1 << 5)) != 0)
}

fn activate_native_shortcut(shortcut: Option<&str>) {
    let mask = shortcut
        .filter(|value| shortcut_backend(value) == ShortcutBackend::Native)
        .and_then(native_hotkey_mask);
    native_special_keys::configure_shortcut(mask, shortcut.and_then(global_alt_menu_mask));
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionShortcutRequest {
    key_code: String,
    target_window: Option<String>,
    target_process_id: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionShortcutSnapshot {
    shortcut: Option<String>,
    active: bool,
    error: Option<String>,
}

#[derive(Default)]
pub struct SelectionShortcutState(Mutex<SelectionShortcutSnapshot>);

impl Default for SelectionShortcutSnapshot {
    fn default() -> Self {
        Self {
            shortcut: None,
            active: false,
            error: None,
        }
    }
}

fn setting_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|path| path.join(SETTING_FILE))
        .map_err(|error| format!("快捷键设置目录不可用：{error}"))
}

fn read_shortcut(app: &AppHandle) -> Result<Option<String>, String> {
    let path = setting_path(app)?;
    match std::fs::read_to_string(path) {
        Ok(value) => {
            let value = value.trim();
            Ok((!value.is_empty()).then(|| value.to_string()))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("读取快捷键设置失败：{error}")),
    }
}

fn write_shortcut(app: &AppHandle, shortcut: Option<&str>) -> Result<(), String> {
    let path = setting_path(app)?;
    let parent = path
        .parent()
        .ok_or_else(|| "快捷键设置目录不可用".to_string())?;
    std::fs::create_dir_all(parent).map_err(|error| format!("创建快捷键设置目录失败：{error}"))?;
    // 空文本表示用户主动清除了快捷键，仍写入配置项便于诊断本机设置状态。
    std::fs::write(path, shortcut.unwrap_or("")).map_err(|error| format!("保存快捷键失败：{error}"))
}

fn registration_error(error: impl std::fmt::Display) -> String {
    format!("快捷键注册失败，可能已被系统或其他程序占用：{error}")
}

pub fn restore(app: &AppHandle) {
    let shortcut = match read_shortcut(app) {
        Ok(shortcut) => shortcut,
        Err(error) => {
            if let Ok(mut state) = app.state::<SelectionShortcutState>().0.lock() {
                *state = SelectionShortcutSnapshot {
                    shortcut: None,
                    active: false,
                    error: Some(error),
                };
            }
            return;
        }
    };
    activate_native_shortcut(None);
    let active = if let Some(value) = shortcut.as_deref() {
        match prepare_registration(app, value) {
            Ok(()) => true,
            Err(error) => {
                if let Ok(mut state) = app.state::<SelectionShortcutState>().0.lock() {
                    *state = SelectionShortcutSnapshot {
                        shortcut,
                        active: false,
                        error: Some(registration_error(error)),
                    };
                }
                return;
            }
        }
    } else {
        false
    };
    activate_native_shortcut(shortcut.as_deref());
    if let Ok(mut state) = app.state::<SelectionShortcutState>().0.lock() {
        *state = SelectionShortcutSnapshot {
            shortcut,
            active,
            error: None,
        };
    }
}

#[tauri::command]
pub fn pometodo_selection_shortcut_get(
    state: State<'_, SelectionShortcutState>,
) -> Result<SelectionShortcutSnapshot, String> {
    state
        .0
        .lock()
        .map(|value| value.clone())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn pometodo_selection_shortcut_set(
    app: AppHandle,
    state: State<'_, SelectionShortcutState>,
    shortcut: Option<String>,
) -> Result<SelectionShortcutSnapshot, String> {
    let shortcut = shortcut
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let current = state.0.lock().map_err(|error| error.to_string())?.clone();
    if current.shortcut == shortcut && (shortcut.is_none() || current.active) {
        return Ok(current);
    }

    if let Some(value) = shortcut.as_deref() {
        prepare_registration(&app, value)?;
    }
    if current.active && current.shortcut.as_deref().is_some_and(is_global_shortcut) {
        if let Some(value) = current.shortcut.as_deref() {
            if let Err(error) = app
                .global_shortcut()
                .unregister(global_registration(value).as_str())
            {
                if shortcut.as_deref().is_some_and(is_global_shortcut) {
                    let next = shortcut.as_deref().unwrap_or_default();
                    let _ = app
                        .global_shortcut()
                        .unregister(global_registration(next).as_str());
                }
                return Err(format!("替换旧快捷键失败：{error}"));
            }
        }
    }
    if let Err(error) = write_shortcut(&app, shortcut.as_deref()) {
        if shortcut.as_deref().is_some_and(is_global_shortcut) {
            let next = shortcut.as_deref().unwrap_or_default();
            let _ = app
                .global_shortcut()
                .unregister(global_registration(next).as_str());
        }
        if current.active && current.shortcut.as_deref().is_some_and(is_global_shortcut) {
            if let Some(previous) = current.shortcut.as_deref() {
                let _ = app
                    .global_shortcut()
                    .register(global_registration(previous).as_str());
            }
        }
        return Err(error);
    }
    activate_native_shortcut(shortcut.as_deref());
    let next = SelectionShortcutSnapshot {
        active: shortcut.is_some(),
        shortcut,
        error: None,
    };
    *state.0.lock().map_err(|error| error.to_string())? = next.clone();
    Ok(next)
}

#[tauri::command]
pub fn pometodo_selection_shortcut_capture_set(
    app: AppHandle,
    state: State<'_, SelectionShortcutState>,
    active: bool,
) -> Result<(), String> {
    let current = state.0.lock().map_err(|error| error.to_string())?.clone();
    if CAPTURE_ACTIVE.load(Ordering::SeqCst) == active {
        return Ok(());
    }
    if active {
        // 录制时暂停当前快捷键，并让 PomeType 同款低级钩子转发鼠标、菜单和浏览器键。
        #[cfg(target_os = "windows")]
        native_special_keys::install(&app)?;
        CAPTURE_ACTIVE.store(true, Ordering::SeqCst);
        activate_native_shortcut(None);
        if current.active && current.shortcut.as_deref().is_some_and(is_global_shortcut) {
            if let Some(shortcut) = current.shortcut.as_deref() {
                if let Err(error) = app
                    .global_shortcut()
                    .unregister(global_registration(shortcut).as_str())
                {
                    CAPTURE_ACTIVE.store(false, Ordering::SeqCst);
                    activate_native_shortcut(current.shortcut.as_deref());
                    return Err(format!("快捷键录制暂不可用：{error}"));
                }
            }
        }
        return Ok(());
    }

    CAPTURE_ACTIVE.store(false, Ordering::SeqCst);
    if current.active && current.shortcut.as_deref().is_some_and(is_global_shortcut) {
        if let Some(shortcut) = current.shortcut.as_deref() {
            if let Err(error) = app
                .global_shortcut()
                .register(global_registration(shortcut).as_str())
            {
                activate_native_shortcut(None);
                if let Ok(mut snapshot) = state.0.lock() {
                    snapshot.active = false;
                    snapshot.error = Some(registration_error(error));
                }
                return Err("快捷键恢复失败，请重新设置".into());
            }
        }
    }
    activate_native_shortcut(current.shortcut.as_deref());
    Ok(())
}

pub fn capture_is_active() -> bool {
    CAPTURE_ACTIVE.load(Ordering::SeqCst)
}

fn trigger_key_from_shortcut(shortcut: &str) -> Option<String> {
    let tokens = shortcut.split('+').map(str::trim).collect::<Vec<_>>();
    let primary = tokens
        .iter()
        .rev()
        .find(|token| !is_modifier_token(token))
        .or_else(|| tokens.last())?;
    let lower = primary.to_ascii_lowercase();
    Some(match lower.as_str() {
        "right_alt" | "altright" => "right_alt".to_string(),
        "mouse-middle" | "mbutton" => "MButton".to_string(),
        "mouse-1" | "xbutton1" => "XButton1".to_string(),
        "mouse-2" | "xbutton2" => "XButton2".to_string(),
        _ => normalize_global_key_token(primary),
    })
}

fn emit_selection_request(app: &AppHandle, fallback_key_code: String) {
    let key_code = app
        .state::<SelectionShortcutState>()
        .0
        .lock()
        .ok()
        .and_then(|snapshot| {
            snapshot
                .shortcut
                .as_deref()
                .and_then(trigger_key_from_shortcut)
        })
        .unwrap_or(fallback_key_code);
    let (target_window, target_process_id) = active_target();
    let _ = app.emit(
        REQUEST_EVENT,
        SelectionShortcutRequest {
            key_code,
            target_window,
            target_process_id,
        },
    );
}

pub fn notify_trigger(app: &AppHandle, key_code: String) {
    emit_selection_request(app, key_code);
}

#[cfg(target_os = "windows")]
fn active_target() -> (Option<String>, Option<u32>) {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    let window = unsafe { GetForegroundWindow() };
    if window.is_invalid() {
        return (None, None);
    }
    let mut process_id = 0;
    unsafe { GetWindowThreadProcessId(window, Some(&mut process_id)) };
    if process_id == 0 {
        return (None, None);
    }
    (Some((window.0 as isize).to_string()), Some(process_id))
}

#[cfg(target_os = "macos")]
fn active_target() -> (Option<String>, Option<u32>) {
    (None, crate::selection_copy::macos::frontmost_pid())
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn active_target() -> (Option<String>, Option<u32>) {
    (None, None)
}

// Carbon registers ordinary combinations. Mac has no Windows special-key hook.
fn validate_macos_shortcut(shortcut: &str) -> Result<(), String> {
    let value = global_registration(shortcut);
    let tokens = value.split('+').collect::<Vec<_>>();
    let modifiers = tokens
        .iter()
        .filter(|t| matches!(**t, "control" | "shift" | "alt" | "super"))
        .copied()
        .collect::<Vec<_>>();
    let keys = tokens
        .iter()
        .filter(|t| !matches!(**t, "control" | "shift" | "alt" | "super"))
        .copied()
        .collect::<Vec<_>>();
    if keys.len() != 1
        || !modifiers
            .iter()
            .any(|t| matches!(*t, "control" | "alt" | "super"))
        || keys.iter().any(|t| {
            matches!(
                *t,
                "XButton1"
                    | "XButton2"
                    | "MButton"
                    | "BrowserBack"
                    | "BrowserForward"
                    | "ContextMenu"
                    | "CapsLock"
                    | "NumLock"
                    | "ScrollLock"
                    | "Pause"
                    | "Insert"
            )
        })
    {
        return Err("Mac 请使用 Command、Option 或 Control 搭配一个普通按键".into());
    }
    let key = keys[0];
    if modifiers.contains(&"super")
        && (matches!(key, "Space" | "Tab")
            || (!modifiers.contains(&"alt")
                && !modifiers.contains(&"control")
                && matches!(
                    key,
                    "KeyA" | "KeyC" | "KeyV" | "KeyX" | "KeyZ" | "KeyQ" | "KeyW" | "KeyM" | "KeyH"
                ))
            || (modifiers.contains(&"shift") && matches!(key, "Digit3" | "Digit4" | "Digit5"))
            || (modifiers.contains(&"alt") && key == "Escape"))
    {
        return Err("该快捷键是系统保留组合，无法使用".into());
    }
    Ok(())
}

#[cfg(target_os = "windows")]
mod native_special_keys {
    //! PomeType 的 Windows 低级快捷键机制：独立消息泵钩子、物理键位索引表、
    //! 单键与纯修饰键状态匹配，以及离开钩子回调后再派发 Tauri 事件。
    use super::{AppHandle, CAPTURE_ACTIVE, CAPTURE_EVENT};
    use serde_json::json;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::sync::{mpsc, Mutex, OnceLock};
    use std::time::{Duration, Instant};
    use tauri::Emitter;
    use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetMessageW, SetWindowsHookExW, TranslateMessage,
        UnhookWindowsHookEx, KBDLLHOOKSTRUCT, LLKHF_EXTENDED, LLKHF_INJECTED, MSG, MSLLHOOKSTRUCT,
        WH_KEYBOARD_LL, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_RBUTTONDOWN, WM_RBUTTONUP,
        WM_MBUTTONDOWN, WM_MBUTTONUP, WM_XBUTTONDOWN, WM_XBUTTONUP,
    };

    const NATIVE_MODIFIER_MASK: u128 = (1u128 << 8) - 1;
    const MODIFIER_TAP_MAX_DURATION: Duration = Duration::from_millis(500);
    const HOOK_INSTALL_BACKOFF_MS: [u64; 3] = [50, 200, 1_000];
    const WM_KEYDOWN_VALUE: u32 = 0x0100;
    const WM_KEYUP_VALUE: u32 = 0x0101;
    const WM_SYSKEYDOWN_VALUE: u32 = 0x0104;
    const WM_SYSKEYUP_VALUE: u32 = 0x0105;

    static INSTALL_MUTEX: Mutex<()> = Mutex::new(());
    static INSTALLED: AtomicBool = AtomicBool::new(false);
    static CAPTURE_SWALLOW_KEY_VK: AtomicU32 = AtomicU32::new(0);
    static CAPTURE_SWALLOW_MOUSE_VK: AtomicU32 = AtomicU32::new(0);
    static NATIVE_STATE: Mutex<NativeHotkeyState> = Mutex::new(NativeHotkeyState {
        required_mask: 0,
        global_menu_mask: 0,
        pressed_mask: 0,
        pressed_modifier_mask: 0,
        swallowed_mask: 0,
        triggered: false,
        tap_matched: false,
        tap_cancelled: false,
        tap_started: None,
        tap_releasing: false,
    });
    static EVENT_SENDER: OnceLock<mpsc::Sender<NativeEvent>> = OnceLock::new();

    #[derive(Debug, Default)]
    struct NativeHotkeyState {
        required_mask: u128,
        global_menu_mask: u128,
        pressed_mask: u128,
        pressed_modifier_mask: u128,
        swallowed_mask: u128,
        triggered: bool,
        tap_matched: bool,
        tap_cancelled: bool,
        tap_started: Option<Instant>,
        tap_releasing: bool,
    }

    #[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
    struct NativeKeyDecision {
        trigger: bool,
        swallow: bool,
        mask_menu: bool,
    }

    enum NativeEvent {
        Capture(&'static str),
        Trigger(&'static str),
    }

    pub(super) fn configure_shortcut(mask: Option<u128>, global_menu_mask: Option<u128>) {
        if let Ok(mut state) = NATIVE_STATE.lock() {
            *state = NativeHotkeyState { required_mask: mask.unwrap_or_default(),
                global_menu_mask: global_menu_mask.unwrap_or_default(), ..Default::default() };
        }
    }

    #[cfg(test)]
    fn set_shortcut(mask: Option<u128>) { configure_shortcut(mask, None); }

    fn reset_pressed_state(state: &mut NativeHotkeyState) {
        *state = NativeHotkeyState { required_mask: state.required_mask,
            global_menu_mask: state.global_menu_mask, ..Default::default() };
    }

    fn generic_modifiers(mask: u128) -> u128 {
        [0, 2, 4, 6].into_iter().fold(0, |result, index| {
            result | if mask & (3 << index) != 0 { 1 << index } else { 0 }
        })
    }

    fn handle_native_key_event(
        state: &mut NativeHotkeyState,
        index: u8,
        is_down: bool,
        injected: bool,
    ) -> NativeKeyDecision {
        let bit = 1u128 << index;
        if state.global_menu_mask != 0 {
            if injected { return NativeKeyDecision::default(); }
            if index < 8 {
                if is_down { state.pressed_modifier_mask |= bit; }
                else { state.pressed_modifier_mask &= !bit; }
            }
            let was_pressed = state.pressed_mask & bit != 0;
            if is_down { state.pressed_mask |= bit; } else { state.pressed_mask &= !bit; }
            // RegisterHotKey owns dispatch and consumes the primary key. The hook
            // only masks the otherwise lone Alt, before either key can be released.
            let mask_menu = index >= 8 && is_down && !was_pressed
                && state.global_menu_mask & bit != 0
                && generic_modifiers(state.pressed_modifier_mask)
                    == generic_modifiers(state.global_menu_mask & NATIVE_MODIFIER_MASK);
            return NativeKeyDecision { mask_menu, ..Default::default() };
        }
        if state.required_mask == 0 || (injected && !matches!(index, 88 | 89)) {
            return NativeKeyDecision::default();
        }
        // 纯修饰键始终透传：所有键松开后才能确认它没有组成复制、切窗等操作。
        if state.required_mask & !NATIVE_MODIFIER_MASK == 0 {
            if is_down {
                if state.pressed_mask == 0 {
                    state.tap_matched = false;
                    state.tap_cancelled = false;
                    state.tap_started = Some(Instant::now());
                    state.tap_releasing = false;
                }
                if state.pressed_mask & bit != 0 || state.required_mask & bit == 0 || state.tap_releasing {
                    state.tap_cancelled = true;
                }
                state.pressed_mask |= bit;
                state.tap_matched |= state.pressed_mask == state.required_mask;
                return NativeKeyDecision::default();
            }
            let was_pressed = state.pressed_mask & bit != 0;
            state.pressed_mask &= !bit;
            state.tap_releasing |= was_pressed;
            let trigger = was_pressed && state.pressed_mask == 0
                && state.tap_matched && !state.tap_cancelled
                && state.tap_started.is_some_and(|start| start.elapsed() <= MODIFIER_TAP_MAX_DURATION);
            if state.pressed_mask == 0 {
                reset_pressed_state(state);
            }
            let mask_menu = trigger && matches!(index, 4 | 5) && state.required_mask == bit;
            return NativeKeyDecision { trigger, swallow: false, mask_menu };
        }
        if index < 8 {
            if is_down {
                state.pressed_modifier_mask |= bit;
            } else {
                state.pressed_modifier_mask &= !bit;
            }
        }
        if state.required_mask & bit == 0 {
            return NativeKeyDecision::default();
        }
        let required_modifiers = state.required_mask & NATIVE_MODIFIER_MASK;
        if is_down {
            state.pressed_mask |= bit;
            if state.triggered {
                state.swallowed_mask |= bit;
                return NativeKeyDecision { trigger: false, swallow: true, mask_menu: false };
            }
            if state.pressed_mask == state.required_mask
                && state.pressed_modifier_mask == required_modifiers
            {
                state.triggered = true;
                state.swallowed_mask |= bit;
                // The source sees Alt but not the consumed primary key; prevent its
                // eventual Alt keyup from activating a menu before we send Ctrl+C.
                let mask_menu = index >= 8 && required_modifiers & ((1 << 4) | (1 << 5)) != 0;
                return NativeKeyDecision { trigger: true, swallow: true, mask_menu };
            }
            NativeKeyDecision::default()
        } else {
            let swallowed = state.swallowed_mask & bit != 0;
            state.swallowed_mask &= !bit;
            state.pressed_mask &= !bit;
            if state.triggered {
                state.triggered = false;
            }
            NativeKeyDecision { trigger: false, swallow: swallowed, mask_menu: false }
        }
    }

    fn ensure_event_worker(app: &AppHandle) -> Result<(), String> {
        if EVENT_SENDER.get().is_some() {
            return Ok(());
        }
        let (sender, receiver) = mpsc::channel::<NativeEvent>();
        let worker_app = app.clone();
        std::thread::Builder::new()
            .name("pometodo-selection-shortcut-events".into())
            .spawn(move || {
                while let Ok(event) = receiver.recv() {
                    match event {
                        NativeEvent::Capture(code) => {
                            let _ = worker_app.emit(CAPTURE_EVENT, json!({ "code": code }));
                        }
                        NativeEvent::Trigger(code) => {
                            super::emit_selection_request(&worker_app, code.to_string());
                        }
                    }
                }
            })
            .map_err(|error| format!("无法启动快捷键事件工作线程：{error}"))?;
        EVENT_SENDER
            .set(sender)
            .map_err(|_| "快捷键事件工作线程重复启动".to_string())
    }

    pub(super) fn install(app: &AppHandle) -> Result<(), String> {
        let _serialized = INSTALL_MUTEX
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if INSTALLED.load(Ordering::SeqCst) {
            return Ok(());
        }
        ensure_event_worker(app)?;
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        std::thread::Builder::new()
            .name("pometodo-selection-shortcut-hook".to_string())
            .spawn(move || unsafe {
                let mut keyboard_hook = None;
                let mut mouse_hook = None;
                let mut last_error = String::new();
                for attempt in 0..=HOOK_INSTALL_BACKOFF_MS.len() {
                    match SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_hook_callback), None, 0) {
                        Ok(hook) => {
                            keyboard_hook = Some(hook);
                            match SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook_callback), None, 0)
                            {
                                Ok(hook) => {
                                    mouse_hook = Some(hook);
                                    break;
                                }
                                Err(error) => {
                                    last_error = format!("鼠标快捷键钩子安装失败：{error}");
                                    let _ = UnhookWindowsHookEx(keyboard_hook.take().unwrap());
                                }
                            }
                        }
                        Err(error) => last_error = format!("键盘快捷键钩子安装失败：{error}"),
                    }
                    if let Some(backoff) = HOOK_INSTALL_BACKOFF_MS.get(attempt) {
                        std::thread::sleep(Duration::from_millis(*backoff));
                    }
                }
                let (Some(keyboard_hook), Some(mouse_hook)) = (keyboard_hook, mouse_hook) else {
                    let _ = ready_tx.send(Err(last_error));
                    return;
                };
                let _ = ready_tx.send(Ok(()));
                let mut message = MSG::default();
                while GetMessageW(&mut message, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
                let _ = UnhookWindowsHookEx(keyboard_hook);
                let _ = UnhookWindowsHookEx(mouse_hook);
                INSTALLED.store(false, Ordering::SeqCst);
            })
            .map_err(|error| format!("无法启动快捷键钩子线程：{error}"))?;
        match ready_rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(())) => {
                INSTALLED.store(true, Ordering::SeqCst);
                Ok(())
            }
            Ok(Err(error)) => Err(error),
            Err(error) => Err(format!("快捷键钩子安装未完成：{error}")),
        }
    }

    fn post(event: NativeEvent) {
        if let Some(sender) = EVENT_SENDER.get() {
            let _ = sender.send(event);
        }
    }

    fn native_event_code_index_values(vk: u32, scan_code: u32, extended: bool) -> Option<u8> {
        match vk {
            0xA2 => Some(0),
            0xA3 => Some(1),
            0x11 => Some(if extended { 1 } else { 0 }),
            0xA0 => Some(2),
            0xA1 => Some(3),
            0x10 => Some(if scan_code == 0x36 { 3 } else { 2 }),
            0xA4 => Some(4),
            0xA5 => Some(5),
            0x12 => Some(if extended { 5 } else { 4 }),
            0x5B => Some(6),
            0x5C => Some(7),
            0x20 => Some(8),
            0x14 => Some(9),
            0x13 => Some(10),
            0x91 => Some(11),
            0x90 => Some(13),
            0x25 => Some(14),
            0x26 => Some(15),
            0x27 => Some(16),
            0x28 => Some(17),
            0x24 => Some(18),
            0x23 => Some(19),
            0x21 => Some(20),
            0x22 => Some(21),
            0x2D => Some(12),
            0x2E => Some(22),
            0x1B => Some(23),
            0x09 => Some(24),
            0x0D => Some(25),
            0x08 => Some(26),
            0x70..=0x87 => Some(27 + (vk - 0x70) as u8),
            0x41..=0x5A => Some(51 + (vk - 0x41) as u8),
            0x30..=0x39 => Some(77 + (vk - 0x30) as u8),
            0x5D => Some(87),
            0xA6 => Some(88),
            0xA7 => Some(89),
            _ => None,
        }
    }

    fn native_event_code_index(keyboard: &KBDLLHOOKSTRUCT) -> Option<u8> {
        native_event_code_index_values(
            keyboard.vkCode,
            keyboard.scanCode,
            keyboard.flags.contains(LLKHF_EXTENDED),
        )
    }

    fn native_mouse_code_index(vk: u32) -> Option<u8> {
        match vk {
            0x01 => Some(93),
            0x02 => Some(94),
            0x05 => Some(90),
            0x06 => Some(91),
            0x04 => Some(92),
            _ => None,
        }
    }

    fn native_code_label(index: u8) -> &'static str {
        match index {
            0 => "ControlLeft",
            1 => "ControlRight",
            2 => "ShiftLeft",
            3 => "ShiftRight",
            4 => "AltLeft",
            5 => "right_alt",
            6 => "MetaLeft",
            7 => "MetaRight",
            8 => "Space",
            9 => "CapsLock",
            10 => "Pause",
            11 => "ScrollLock",
            12 => "Insert",
            13 => "NumLock",
            14 => "ArrowLeft",
            15 => "ArrowUp",
            16 => "ArrowRight",
            17 => "ArrowDown",
            18 => "Home",
            19 => "End",
            20 => "PageUp",
            21 => "PageDown",
            22 => "Delete",
            23 => "Escape",
            24 => "Tab",
            25 => "Enter",
            26 => "Backspace",
            87 => "ContextMenu",
            88 => "BrowserBack",
            89 => "BrowserForward",
            90 => "XButton1",
            91 => "XButton2",
            92 => "MButton",
            27..=50 => match index - 26 {
                1 => "F1", 2 => "F2", 3 => "F3", 4 => "F4", 5 => "F5", 6 => "F6",
                7 => "F7", 8 => "F8", 9 => "F9", 10 => "F10", 11 => "F11", 12 => "F12",
                13 => "F13", 14 => "F14", 15 => "F15", 16 => "F16", 17 => "F17", 18 => "F18",
                19 => "F19", 20 => "F20", 21 => "F21", 22 => "F22", 23 => "F23", _ => "F24",
            },
            51..=76 => match index - 51 {
                0 => "KeyA", 1 => "KeyB", 2 => "KeyC", 3 => "KeyD", 4 => "KeyE", 5 => "KeyF",
                6 => "KeyG", 7 => "KeyH", 8 => "KeyI", 9 => "KeyJ", 10 => "KeyK", 11 => "KeyL",
                12 => "KeyM", 13 => "KeyN", 14 => "KeyO", 15 => "KeyP", 16 => "KeyQ", 17 => "KeyR",
                18 => "KeyS", 19 => "KeyT", 20 => "KeyU", 21 => "KeyV", 22 => "KeyW", 23 => "KeyX",
                24 => "KeyY", _ => "KeyZ",
            },
            77..=86 => match index - 77 {
                0 => "Digit0", 1 => "Digit1", 2 => "Digit2", 3 => "Digit3", 4 => "Digit4",
                5 => "Digit5", 6 => "Digit6", 7 => "Digit7", 8 => "Digit8", _ => "Digit9",
            },
            _ => "Unknown",
        }
    }

    fn keyboard_capture_code(vk: u32) -> Option<&'static str> {
        match vk {
            0x5D => Some("ContextMenu"),
            0xA6 => Some("BrowserBack"),
            0xA7 => Some("BrowserForward"),
            _ => None,
        }
    }

    fn capture_keyboard_special(vk: u32, is_down: bool, is_up: bool) -> bool {
        let Some(code) = keyboard_capture_code(vk) else {
            return false;
        };
        let pending = CAPTURE_SWALLOW_KEY_VK.load(Ordering::SeqCst);
        if pending == vk {
            if is_up {
                let _ = CAPTURE_SWALLOW_KEY_VK.compare_exchange(
                    vk, 0, Ordering::SeqCst, Ordering::SeqCst,
                );
            }
            return true;
        }
        if !CAPTURE_ACTIVE.load(Ordering::SeqCst) {
            return false;
        }
        if is_down
            && CAPTURE_SWALLOW_KEY_VK
                .compare_exchange(0, vk, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
        {
            post(NativeEvent::Capture(code));
        }
        true
    }

    unsafe extern "system" fn keyboard_hook_callback(
        n_code: i32,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        if n_code < 0 || l_param.0 == 0 {
            return CallNextHookEx(None, n_code, w_param, l_param);
        }
        let keyboard = &*(l_param.0 as *const KBDLLHOOKSTRUCT);
        let message = w_param.0 as u32;
        let is_down = matches!(message, WM_KEYDOWN_VALUE | WM_SYSKEYDOWN_VALUE);
        let is_up = matches!(message, WM_KEYUP_VALUE | WM_SYSKEYUP_VALUE);
        if !is_down && !is_up {
            return CallNextHookEx(None, n_code, w_param, l_param);
        }
        if capture_keyboard_special(keyboard.vkCode, is_down, is_up) {
            return LRESULT(1);
        }
        if CAPTURE_ACTIVE.load(Ordering::SeqCst) {
            if let Ok(mut state) = NATIVE_STATE.lock() {
                reset_pressed_state(&mut state);
            }
            return CallNextHookEx(None, n_code, w_param, l_param);
        }
        // 未映射的 OEM/媒体键也属于一次组合操作，不能让它们漏过 tap 取消。
        let index = native_event_code_index(keyboard).unwrap_or(127);
        let injected = keyboard.flags.contains(LLKHF_INJECTED);
        let decision = NATIVE_STATE
            .lock()
            .map(|mut state| handle_native_key_event(&mut state, index, is_down, injected))
            .unwrap_or_default();
        // The mutex is released before SendInput: injected events may re-enter this hook.
        // Mask the Alt menu before passing through the real keyup, keeping Alt+Tab intact.
        if decision.mask_menu {
            crate::selection_menu_mask::mask_alt_menu();
        }
        if decision.trigger {
            post(NativeEvent::Trigger(native_code_label(index)));
        }
        if decision.swallow {
            LRESULT(1)
        } else {
            CallNextHookEx(None, n_code, w_param, l_param)
        }
    }

    fn mouse_capture_code(vk: u32) -> Option<&'static str> {
        match vk {
            0x04 => Some("MButton"),
            0x05 => Some("XButton1"),
            0x06 => Some("XButton2"),
            _ => None,
        }
    }

    fn capture_mouse_special(vk: u32, is_down: bool, is_up: bool) -> bool {
        let Some(code) = mouse_capture_code(vk) else {
            return false;
        };
        let pending = CAPTURE_SWALLOW_MOUSE_VK.load(Ordering::SeqCst);
        if pending == vk {
            if is_up {
                let _ = CAPTURE_SWALLOW_MOUSE_VK.compare_exchange(
                    vk, 0, Ordering::SeqCst, Ordering::SeqCst,
                );
            }
            return true;
        }
        if !CAPTURE_ACTIVE.load(Ordering::SeqCst) {
            return false;
        }
        if is_down
            && CAPTURE_SWALLOW_MOUSE_VK
                .compare_exchange(0, vk, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
        {
            post(NativeEvent::Capture(code));
        }
        true
    }

    unsafe extern "system" fn mouse_hook_callback(
        n_code: i32,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        const LLMHF_INJECTED: u32 = 0x00000001;
        if n_code < 0 || l_param.0 == 0 {
            return CallNextHookEx(None, n_code, w_param, l_param);
        }
        let message = w_param.0 as u32;
        let mouse = &*(l_param.0 as *const MSLLHOOKSTRUCT);
        if mouse.flags & LLMHF_INJECTED != 0 {
            return CallNextHookEx(None, n_code, w_param, l_param);
        }
        if let Ok(mut state) = NATIVE_STATE.lock() {
            if CAPTURE_ACTIVE.load(Ordering::SeqCst) {
                reset_pressed_state(&mut state);
            } else if state.pressed_mask != 0 {
                // 包括移动、左右键和滚轮；不改变这些事件自身的传递方式。
                state.tap_cancelled = true;
            }
        }
        let (vk, is_down, is_up) = match message {
            WM_LBUTTONDOWN => (0x01, true, false),
            WM_LBUTTONUP => (0x01, false, true),
            WM_RBUTTONDOWN => (0x02, true, false),
            WM_RBUTTONUP => (0x02, false, true),
            WM_MBUTTONDOWN => (0x04, true, false),
            WM_MBUTTONUP => (0x04, false, true),
            WM_XBUTTONDOWN | WM_XBUTTONUP => {
                let mouse = &*(l_param.0 as *const MSLLHOOKSTRUCT);
                let vk = match (mouse.mouseData >> 16) & 0xFFFF {
                    1 => 0x05,
                    2 => 0x06,
                    _ => return CallNextHookEx(None, n_code, w_param, l_param),
                };
                (vk, message == WM_XBUTTONDOWN, message == WM_XBUTTONUP)
            }
            _ => return CallNextHookEx(None, n_code, w_param, l_param),
        };
        if capture_mouse_special(vk, is_down, is_up) {
            return LRESULT(1);
        }
        if CAPTURE_ACTIVE.load(Ordering::SeqCst) {
            return CallNextHookEx(None, n_code, w_param, l_param);
        }
        let Some(index) = native_mouse_code_index(vk) else {
            return CallNextHookEx(None, n_code, w_param, l_param);
        };
        let decision = NATIVE_STATE
            .lock()
            .map(|mut state| handle_native_key_event(&mut state, index, is_down, false))
            .unwrap_or_default();
        // As with the keyboard callback, inject only after releasing the state lock.
        if decision.mask_menu {
            crate::selection_menu_mask::mask_alt_menu();
        }
        if decision.trigger {
            post(NativeEvent::Trigger(native_code_label(index)));
        }
        if decision.swallow {
            LRESULT(1)
        } else {
            CallNextHookEx(None, n_code, w_param, l_param)
        }
    }

    #[cfg(test)]
    mod tests {
        use super::{handle_native_key_event, NativeHotkeyState};

        #[test]
        fn global_alt_x_masks_before_register_hotkey_without_consuming_or_dispatching() {
            for alt in [4, 5] {
                for release_alt_first in [false, true] {
                    let mut state = NativeHotkeyState { global_menu_mask: (1 << 4) | (1 << 74), ..Default::default() };
                    let down = handle_native_key_event(&mut state, alt, true, false);
                    assert!(!down.trigger && !down.swallow && !down.mask_menu);
                    let x = handle_native_key_event(&mut state, 74, true, false);
                    assert!(!x.trigger && !x.swallow, "RegisterHotKey remains the only trigger owner");
                    assert!(x.mask_menu, "Global Alt+X must mask menus before either release order");
                    assert!(!handle_native_key_event(&mut state, 74, true, false).mask_menu);
                    let releases = if release_alt_first { [alt, 74] } else { [74, alt] };
                    for key in releases {
                        let up = handle_native_key_event(&mut state, key, false, false);
                        assert!(!up.trigger && !up.swallow && !up.mask_menu);
                    }
                }
            }
        }

        #[test]
        fn global_alt_mask_ignores_injected_and_unregistered_combinations() {
            for keys in [vec![(4,true),(24,true),(24,false),(4,false)],
                vec![(4,true),(0,true),(74,true),(74,false),(0,false),(4,false)],
                vec![(74,true),(74,false)]] {
                let mut state = NativeHotkeyState { global_menu_mask:(1<<4)|(1<<74), ..Default::default() };
                for (key, down) in keys {
                    let decision=handle_native_key_event(&mut state,key,down,false);
                    assert!(!decision.trigger && !decision.swallow && !decision.mask_menu);
                }
            }
            let mut state=NativeHotkeyState { global_menu_mask:(1<<4)|(1<<74), ..Default::default() };
            handle_native_key_event(&mut state,4,true,false);
            let injected=handle_native_key_event(&mut state,74,true,true);
            assert!(!injected.trigger && !injected.swallow && !injected.mask_menu);
            assert!(handle_native_key_event(&mut state,74,true,false).mask_menu);
        }

        #[test]
        fn consumed_alt_chord_masks_menu_before_primary_key_is_swallowed() {
            for alt in [4, 5] {
                for primary in [34, 90, 91, 92] {
                    for release_alt_first in [false, true] {
                        let mut state = NativeHotkeyState {
                            required_mask: (1u128 << alt) | (1u128 << primary),
                            ..Default::default()
                        };
                        let alt_down = handle_native_key_event(&mut state, alt, true, false);
                        assert!(!alt_down.trigger && !alt_down.swallow && !alt_down.mask_menu);
                        let primary_down = handle_native_key_event(&mut state, primary, true, false);
                        assert!(primary_down.trigger && primary_down.swallow);
                        assert!(primary_down.mask_menu, "Alt chord {alt}/{primary} must not leave a lone Alt in the source app");
                        let releases = if release_alt_first { [alt, primary] } else { [primary, alt] };
                        for index in releases {
                            let up = handle_native_key_event(&mut state, index, false, false);
                            assert!(!up.trigger && !up.mask_menu);
                            assert_eq!(up.swallow, index == primary);
                        }
                    }
                }
            }
        }

        #[test]
        fn unrelated_keys_and_chords_without_alt_do_not_mask_source_menu() {
            let mut state = NativeHotkeyState { required_mask: (1 << 4) | (1 << 92), ..Default::default() };
            for (index, down) in [(4, true), (24, true), (24, false), (4, false)] {
                let decision = handle_native_key_event(&mut state, index, down, false);
                assert!(!decision.trigger && !decision.swallow && !decision.mask_menu);
            }
            for modifier in [0, 2, 6] {
                let mut state = NativeHotkeyState { required_mask: (1u128 << modifier) | (1 << 92), ..Default::default() };
                handle_native_key_event(&mut state, modifier, true, false);
                let primary = handle_native_key_event(&mut state, 92, true, false);
                assert!(primary.trigger && primary.swallow && !primary.mask_menu);
            }
        }

        #[test]
        fn pure_alt_tap_masks_menu_before_releasing_without_swallowing_keyup() {
            for index in [4, 5] {
                let mut state = NativeHotkeyState { required_mask: 1u128 << index, ..Default::default() };
                assert!(!handle_native_key_event(&mut state, index, true, false).mask_menu);
                let up = handle_native_key_event(&mut state, index, false, false);
                assert!(up.trigger);
                assert!(!up.swallow);
                assert!(up.mask_menu, "Alt keyup must not activate the source menu");
                assert!(!handle_native_key_event(&mut state, index, false, false).mask_menu);
            }
        }

        #[test]
        fn alt_combinations_and_other_modifier_taps_do_not_mask_menu() {
            for alt in [4, 5] {
                for other in [0, 2, 6, 9, 79, 127] {
                    let mut state = NativeHotkeyState { required_mask: 1u128 << alt, ..Default::default() };
                    for (index, down) in [(alt, true), (other, true), (other, false), (alt, false)] {
                        let decision = handle_native_key_event(&mut state, index, down, false);
                        assert!(!decision.mask_menu);
                        assert!(!decision.trigger);
                        assert!(!decision.swallow);
                    }
                }
            }
            for index in [0, 1, 2, 3, 6, 7] {
                let mut state = NativeHotkeyState { required_mask: 1u128 << index, ..Default::default() };
                handle_native_key_event(&mut state, index, true, false);
                assert!(!handle_native_key_event(&mut state, index, false, false).mask_menu);
            }
        }

        #[test]
        fn modifier_tap_fires_only_on_release_without_swallowing() {
            for index in 0..8 {
                let mut state = NativeHotkeyState { required_mask: 1u128 << index, ..Default::default() };
                let down = handle_native_key_event(&mut state, index, true, false);
                assert!(!down.trigger && !down.swallow, "modifier {index} down");
                let up = handle_native_key_event(&mut state, index, false, false);
                assert!(up.trigger && !up.swallow, "modifier {index} up");
                assert!(!handle_native_key_event(&mut state, index, false, false).trigger);
            }
        }

        #[test]
        fn modifier_tap_does_not_intercept_copy_paste_or_alt_tab() {
            for (modifier, key) in [(0, 53), (0, 72), (4, 24)] {
                let mut state = NativeHotkeyState { required_mask: 1u128 << modifier, ..Default::default() };
                for (index, down) in [(modifier, true), (key, true), (key, false), (modifier, false)] {
                    let decision = handle_native_key_event(&mut state, index, down, false);
                    assert!(!decision.trigger && !decision.swallow);
                }
            }
        }

        #[test]
        fn modifier_chord_waits_for_all_releases_in_either_order() {
            for order in [[0, 4], [4, 0]] {
                let mut state = NativeHotkeyState { required_mask: (1 << 0) | (1 << 4), ..Default::default() };
                for (index, down) in [(0, true), (4, true), (order[0], false)] {
                    let decision = handle_native_key_event(&mut state, index, down, false);
                    assert!(!decision.trigger && !decision.swallow);
                }
                let last = handle_native_key_event(&mut state, order[1], false, false);
                assert!(last.trigger && !last.swallow);
            }
        }

        #[test]
        fn modifier_tap_is_cancelled_by_extra_keys_or_repeat() {
            // 左右修饰键、普通键、未映射键、鼠标以及本键自动重复。
            for extra in [1, 2, 4, 53, 92, 127, 0] {
                let mut state = NativeHotkeyState { required_mask: 1, ..Default::default() };
                handle_native_key_event(&mut state, 0, true, false);
                handle_native_key_event(&mut state, extra, true, false);
                assert!(!handle_native_key_event(&mut state, extra, false, false).trigger);
                assert!(!handle_native_key_event(&mut state, 0, false, false).trigger);
            }
        }

        #[test]
        fn modifier_tap_cannot_start_inside_an_existing_key_press() {
            for extra in [1, 53, 127] {
                let mut state = NativeHotkeyState { required_mask: 1, ..Default::default() };
                handle_native_key_event(&mut state, extra, true, false);
                handle_native_key_event(&mut state, 0, true, false);
                handle_native_key_event(&mut state, extra, false, false);
                assert!(!handle_native_key_event(&mut state, 0, false, false).trigger);
                assert!(!handle_native_key_event(&mut state, 0, true, false).trigger);
                assert!(handle_native_key_event(&mut state, 0, false, false).trigger);
            }
        }

        #[test]
        fn modifier_hold_is_not_a_short_tap() {
            let mut state = NativeHotkeyState { required_mask: 1, ..Default::default() };
            handle_native_key_event(&mut state, 0, true, false);
            std::thread::sleep(std::time::Duration::from_millis(600));
            assert!(!handle_native_key_event(&mut state, 0, false, false).trigger);
        }

        #[test]
        fn modifier_chord_repress_before_full_release_cancels_tap() {
            let mut state = NativeHotkeyState { required_mask: 1 | (1 << 4), ..Default::default() };
            for (index, down) in [(0, true), (4, true), (4, false), (4, true), (4, false), (0, false)] {
                let decision = handle_native_key_event(&mut state, index, down, false);
                assert!(!decision.trigger && !decision.swallow);
            }
        }

        // 直接给回调虚构事件，不安装钩子、不发送按键、不访问用户输入。
        // 涉及模块静态状态的检查集中在这一项，避免并行测试互相影响。
        #[test]
        fn hook_routing_cancels_tap_for_mouse_unknown_keys_and_recording() {
            use super::*;
            use windows::Win32::UI::WindowsAndMessaging::{WM_MOUSEMOVE, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_MOUSEWHEEL, WM_MOUSEHWHEEL};

            for message in [WM_MOUSEMOVE, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_RBUTTONDOWN, WM_RBUTTONUP,
                WM_MOUSEWHEEL, WM_MOUSEHWHEEL, WM_MBUTTONDOWN, WM_MBUTTONUP, WM_XBUTTONDOWN, WM_XBUTTONUP] {
                set_shortcut(Some(1));
                handle_native_key_event(&mut NATIVE_STATE.lock().unwrap(), 0, true, false);
                let mouse = MSLLHOOKSTRUCT { mouseData: 1 << 16, ..Default::default() };
                unsafe { mouse_hook_callback(0, WPARAM(message as usize), LPARAM(&mouse as *const _ as isize)); }
                assert!(!handle_native_key_event(&mut NATIVE_STATE.lock().unwrap(), 0, false, false).trigger,
                    "mouse message {message:x} must cancel tap");
            }

            set_shortcut(Some(1));
            handle_native_key_event(&mut NATIVE_STATE.lock().unwrap(), 0, true, false);
            let key = KBDLLHOOKSTRUCT { vkCode: 0xBA, ..Default::default() }; // OEM 分号，不在原映射表
            unsafe { keyboard_hook_callback(0, WPARAM(WM_KEYDOWN_VALUE as usize), LPARAM(&key as *const _ as isize)); }
            assert!(!handle_native_key_event(&mut NATIVE_STATE.lock().unwrap(), 0, false, false).trigger);

            set_shortcut(Some(1));
            handle_native_key_event(&mut NATIVE_STATE.lock().unwrap(), 0, true, false);
            CAPTURE_ACTIVE.store(true, Ordering::SeqCst);
            unsafe { keyboard_hook_callback(0, WPARAM(WM_KEYDOWN_VALUE as usize), LPARAM(&key as *const _ as isize)); }
            CAPTURE_ACTIVE.store(false, Ordering::SeqCst);
            assert!(!handle_native_key_event(&mut NATIVE_STATE.lock().unwrap(), 0, false, false).trigger);
            assert!(!NATIVE_STATE.lock().unwrap().tap_matched);

            set_shortcut(Some(1));
            handle_native_key_event(&mut NATIVE_STATE.lock().unwrap(), 0, true, false);
            set_shortcut(None);
            set_shortcut(Some(1));
            assert!(!handle_native_key_event(&mut NATIVE_STATE.lock().unwrap(), 0, false, false).trigger);
            set_shortcut(None);
        }

        #[test]
        fn native_single_key_is_consumed_and_triggers_once() {
            let mut state = NativeHotkeyState { required_mask: 1u128 << 92, ..Default::default() };
            let down = handle_native_key_event(&mut state, 92, true, false);
            assert!(down.trigger && down.swallow);
            let repeat = handle_native_key_event(&mut state, 92, true, false);
            assert!(!repeat.trigger && repeat.swallow);
            let up = handle_native_key_event(&mut state, 92, false, false);
            assert!(!up.trigger && up.swallow);
        }

        #[test]
        fn native_modifier_combo_requires_the_exact_physical_modifier_set() {
            let mask = (1u128 << 1) | (1u128 << 5) | (1u128 << 79);
            let mut state = NativeHotkeyState { required_mask: mask, ..Default::default() };
            assert!(!handle_native_key_event(&mut state, 1, true, false).trigger);
            assert!(!handle_native_key_event(&mut state, 5, true, false).trigger);
            let main = handle_native_key_event(&mut state, 79, true, false);
            assert!(main.trigger && main.swallow);

            let mut extra = NativeHotkeyState { required_mask: mask, ..Default::default() };
            handle_native_key_event(&mut extra, 0, true, false);
            handle_native_key_event(&mut extra, 1, true, false);
            handle_native_key_event(&mut extra, 5, true, false);
            assert!(!handle_native_key_event(&mut extra, 79, true, false).trigger);
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod native_special_keys {
    use super::AppHandle;

    pub(super) fn configure_shortcut(_mask: Option<u128>, _global_menu_mask: Option<u128>) {}

    pub(super) fn install(_app: &AppHandle) -> Result<(), String> {
        Err("单键、纯修饰键和鼠标快捷键仅支持 Windows".into())
    }
}
#[cfg(test)]
mod tests {
    use super::{is_global_shortcut, shortcut_backend, ShortcutBackend};

    #[test]
    fn mac_policy_accepts_command_option_but_rejects_special_and_reserved_keys() {
        assert!(super::validate_macos_shortcut("MetaLeft+AltRight+KeyK").is_ok());
        for shortcut in [
            "right_alt",
            "MetaLeft",
            "shift+KeyK",
            "MButton",
            "control+BrowserBack",
            "super+KeyC",
            "super+Space",
            "super+shift+Digit4",
            "super+alt+Escape",
        ] {
            assert!(
                super::validate_macos_shortcut(shortcut).is_err(),
                "{shortcut}"
            );
        }
        assert_eq!(
            super::trigger_key_from_shortcut("alt+Comma"),
            Some("Comma".into())
        );
    }

    #[test]
    fn right_alt_and_mouse_buttons_use_the_pometype_native_hook_path() {
        assert_eq!(shortcut_backend("right_alt"), ShortcutBackend::Native);
        assert_eq!(shortcut_backend("MButton"), ShortcutBackend::Native);
        assert_eq!(shortcut_backend("XButton1"), ShortcutBackend::Native);
        assert_eq!(shortcut_backend("XButton2"), ShortcutBackend::Native);
        assert_eq!(shortcut_backend("KeyG"), ShortcutBackend::Native);
        assert!(!is_global_shortcut("right_alt"));
        assert!(!is_global_shortcut("mbutton"));
        assert_eq!(shortcut_backend("ctrl+shift+a"), ShortcutBackend::Global);
        assert!(is_global_shortcut("ctrl+shift+a"));
    }
}
