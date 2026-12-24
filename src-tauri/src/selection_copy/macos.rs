//! macOS selection: AX text first; targeted copy creates a local confirmation draft.
//! Uses 10.13 system APIs; never treats changeCount as a clipboard owner PID.
use super::{is_readable_accessible_text, SelectedClipboard};
use objc2::{
    msg_send,
    rc::autoreleasepool,
    runtime::{AnyClass, AnyObject},
};
use std::{
    ffi::{c_void, CStr, CString},
    ptr,
    time::{Duration, Instant},
};

type Object = *mut AnyObject;
type Cf = *const c_void;
const COMMAND: u64 = 1 << 20;
const MODIFIERS: u64 = COMMAND | (1 << 17) | (1 << 18) | (1 << 19);

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> u8;
    fn AXUIElementCreateApplication(pid: i32) -> Cf;
    fn AXUIElementGetTypeID() -> usize;
    fn AXUIElementCopyAttributeValue(element: Cf, attribute: Cf, result: *mut Cf) -> i32;
    fn AXUIElementGetPid(element: Cf, pid: *mut i32) -> i32;
    fn AXUIElementSetMessagingTimeout(element: Cf, seconds: f32) -> i32;
    fn CGEventSourceCreate(state: i32) -> Cf;
    fn CGEventSourceFlagsState(state: i32) -> u64;
    fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
    fn CGEventCreateKeyboardEvent(source: Cf, key: u16, down: bool) -> Cf;
    fn CGEventSetFlags(event: Cf, flags: u64);
    fn CGEventPostToPid(pid: i32, event: Cf);
}
#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(value: Cf);
    fn CFEqual(a: Cf, b: Cf) -> u8;
    fn CFGetTypeID(value: Cf) -> usize;
    fn CFStringGetTypeID() -> usize;
    fn CFStringCreateWithCString(allocator: Cf, value: *const i8, encoding: u32) -> Cf;
    fn CFStringGetLength(value: Cf) -> isize;
    fn CFStringGetCString(value: Cf, buffer: *mut i8, size: isize, encoding: u32) -> u8;
}
struct OwnedCf(Cf);
impl OwnedCf {
    fn new(value: Cf) -> Result<Self, String> {
        if value.is_null() {
            Err("Mac 系统接口未能返回选区信息".into())
        } else {
            Ok(Self(value))
        }
    }
}
impl Drop for OwnedCf {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) }
    }
}

fn class(name: &'static CStr) -> &'static AnyClass {
    AnyClass::get(name).expect("required macOS AppKit class")
}
unsafe fn pasteboard() -> Object {
    msg_send![class(c"NSPasteboard"), generalPasteboard]
}
fn count() -> isize {
    autoreleasepool(|_| unsafe { msg_send![pasteboard(), changeCount] })
}

pub(crate) fn frontmost_pid() -> Option<u32> {
    autoreleasepool(|_| unsafe {
        let workspace: Object = msg_send![class(c"NSWorkspace"), sharedWorkspace];
        let app: Object = msg_send![workspace, frontmostApplication];
        if app.is_null() {
            return None;
        }
        let pid: i32 = msg_send![app, processIdentifier];
        u32::try_from(pid).ok().filter(|pid| *pid > 0)
    })
}
fn require_target(pid: u32) -> Result<(), String> {
    if pid == 0 || pid == std::process::id() || frontmost_pid() != Some(pid) {
        Err("选区所属程序已切换，请重新选中内容后按快捷键".into())
    } else {
        Ok(())
    }
}
fn attribute(element: Cf, name: &str) -> Result<Option<OwnedCf>, String> {
    let name = CString::new(name).map_err(|_| "选区属性名称无效")?;
    let key =
        OwnedCf::new(unsafe { CFStringCreateWithCString(ptr::null(), name.as_ptr(), 0x08000100) })?;
    let mut value = ptr::null();
    let error = unsafe { AXUIElementCopyAttributeValue(element, key.0, &mut value) };
    if error != 0 {
        if !value.is_null() {
            unsafe { CFRelease(value) };
        }
        return match error {
            -25205 | -25212 => Ok(None), // unsupported attribute / no value
            _ => Err("无法读取当前选区，请重新选择，或先复制内容再粘贴整理".into()),
        };
    }
    OwnedCf::new(value).map(Some)
}
fn cf_text(value: &OwnedCf) -> Result<String, String> {
    if unsafe { CFGetTypeID(value.0) != CFStringGetTypeID() } {
        return Err("当前选区不是可读取的文字".into());
    }
    let length = unsafe { CFStringGetLength(value.0) };
    if !(0..=16_000).contains(&length) {
        return Err("选中文字过长，请缩小选区后重试".into());
    }
    let mut bytes = vec![0i8; length as usize * 4 + 1];
    if unsafe {
        CFStringGetCString(
            value.0,
            bytes.as_mut_ptr(),
            bytes.len() as isize,
            0x08000100,
        )
    } == 0
    {
        return Err("选中文字无法转换".into());
    }
    unsafe { CStr::from_ptr(bytes.as_ptr()) }
        .to_str()
        .map(str::to_owned)
        .map_err(|_| "选中文字编码无效".into())
}
struct Focus {
    app: OwnedCf,
    element: OwnedCf,
    pid: u32,
}
impl Focus {
    fn capture(pid: u32) -> Result<Self, String> {
        require_target(pid)?;
        if unsafe { AXIsProcessTrusted() } == 0 {
            return Err("使用选中内容快捷整理，需要在系统偏好设置 → 安全性与隐私 → 隐私 → 辅助功能中允许 PomeTodo；也可先复制内容再粘贴整理".into());
        }
        let app = OwnedCf::new(unsafe { AXUIElementCreateApplication(pid as i32) })?;
        unsafe { AXUIElementSetMessagingTimeout(app.0, 0.5) };
        let element = attribute(app.0, "AXFocusedUIElement")?
            .ok_or("没有读取到当前选区，请先选中文字或图片")?;
        if unsafe { CFGetTypeID(element.0) != AXUIElementGetTypeID() } {
            return Err("当前选区控件无效".into());
        }
        unsafe { AXUIElementSetMessagingTimeout(element.0, 0.5) };
        let mut owner = 0;
        if unsafe { AXUIElementGetPid(element.0, &mut owner) } != 0 || owner as u32 != pid {
            return Err("选区所属程序发生变化".into());
        }
        if let Some(role) = attribute(element.0, "AXSubrole")? {
            if cf_text(&role)? == "AXSecureTextField" {
                return Err("密码输入框不支持快捷整理".into());
            }
        }
        let focus = Self { app, element, pid };
        focus.validate()?;
        Ok(focus)
    }
    fn validate(&self) -> Result<(), String> {
        require_target(self.pid)?;
        let current =
            attribute(self.app.0, "AXFocusedUIElement")?.ok_or("选区焦点已离开，请重新选择")?;
        if unsafe { CFEqual(current.0, self.element.0) } == 0 {
            return Err("选区焦点已改变，请重新选择后重试".into());
        }
        Ok(())
    }
    fn text(&self) -> Result<Option<String>, String> {
        let value = attribute(self.element.0, "AXSelectedText")?;
        let text = value.as_ref().map(cf_text).transpose()?;
        self.validate()?;
        if text
            .as_ref()
            .is_some_and(|s| !s.trim().is_empty() && !is_readable_accessible_text(s))
        {
            return Err("选中文字过长，请缩小选区后重试".into());
        }
        Ok(text.filter(|s| is_readable_accessible_text(s)))
    }
}

pub(crate) fn trigger_code(code: &str) -> Option<u16> {
    Some(match code {
        "KeyA" => 0,
        "KeyS" => 1,
        "KeyD" => 2,
        "KeyF" => 3,
        "KeyH" => 4,
        "KeyG" => 5,
        "KeyZ" => 6,
        "KeyX" => 7,
        "KeyC" => 8,
        "KeyV" => 9,
        "KeyB" => 11,
        "KeyQ" => 12,
        "KeyW" => 13,
        "KeyE" => 14,
        "KeyR" => 15,
        "KeyY" => 16,
        "KeyT" => 17,
        "Digit1" => 18,
        "Digit2" => 19,
        "Digit3" => 20,
        "Digit4" => 21,
        "Digit6" => 22,
        "Digit5" => 23,
        "Equal" => 24,
        "Digit9" => 25,
        "Digit7" => 26,
        "Minus" => 27,
        "Digit8" => 28,
        "Digit0" => 29,
        "BracketRight" => 30,
        "KeyO" => 31,
        "KeyU" => 32,
        "BracketLeft" => 33,
        "KeyI" => 34,
        "KeyP" => 35,
        "Enter" => 36,
        "KeyL" => 37,
        "KeyJ" => 38,
        "Quote" => 39,
        "KeyK" => 40,
        "Semicolon" => 41,
        "Backslash" => 42,
        "Comma" => 43,
        "Slash" => 44,
        "KeyN" => 45,
        "KeyM" => 46,
        "Period" => 47,
        "Tab" => 48,
        "Space" => 49,
        "Backquote" => 50,
        "Backspace" => 51,
        "Escape" => 53,
        "F1" => 122,
        "F2" => 120,
        "F3" => 99,
        "F4" => 118,
        "F5" => 96,
        "F6" => 97,
        "F7" => 98,
        "F8" => 100,
        "F9" => 101,
        "F10" => 109,
        "F11" => 103,
        "F12" => 111,
        "F13" => 105,
        "F14" => 107,
        "F15" => 113,
        "F16" => 106,
        "F17" => 64,
        "F18" => 79,
        "F19" => 80,
        "F20" => 90,
        "Home" => 115,
        "End" => 119,
        "PageUp" => 116,
        "PageDown" => 121,
        "Delete" => 117,
        "ArrowLeft" => 123,
        "ArrowRight" => 124,
        "ArrowDown" => 125,
        "ArrowUp" => 126,
        _ => return None,
    })
}
fn send_copy(focus: &Focus, trigger: &str, before: isize) -> Result<(), String> {
    let key = trigger_code(trigger).ok_or("该按键暂不支持复制选区，请改用普通字母组合键")?;
    let deadline = Instant::now() + Duration::from_millis(1_200);
    while unsafe { CGEventSourceFlagsState(0) & MODIFIERS != 0 || CGEventSourceKeyState(0, key) } {
        if count() != before {
            return Err("等待松键时剪贴板已更新，已保留新内容，请重新按快捷键".into());
        }
        focus.validate()?;
        if Instant::now() >= deadline {
            return Err("请松开快捷键后重试".into());
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    let source = OwnedCf::new(unsafe { CGEventSourceCreate(-1) })?;
    let events = [
        (55, true, COMMAND),
        (8, true, COMMAND),
        (8, false, COMMAND),
        (55, false, 0),
    ]
    .into_iter()
    .map(|(key, down, flags)| {
        let event = OwnedCf::new(unsafe { CGEventCreateKeyboardEvent(source.0, key, down) })?;
        unsafe { CGEventSetFlags(event.0, flags) };
        Ok(event)
    })
    .collect::<Result<Vec<_>, String>>()?;
    focus.validate()?;
    if count() != before {
        return Err("剪贴板刚刚发生变化，请重新按快捷键".into());
    }
    for event in &events {
        unsafe { CGEventPostToPid(focus.pid as i32, event.0) };
        std::thread::sleep(Duration::from_millis(12));
    }
    Ok(())
}

pub(crate) fn capture<T>(
    pid: u32,
    trigger: &str,
    map_text: impl FnOnce(String) -> T,
    read_copied: impl FnOnce() -> Result<T, String>,
) -> Result<(SelectedClipboard<T>, bool), String> {
    let focus = Focus::capture(pid)?;
    if let Some(text) = focus.text()? {
        return Ok((
            SelectedClipboard {
                value: map_text(text),
                warning: None,
            },
            false,
        ));
    }
    let before = count();
    focus.validate()?;
    if count() != before {
        return Err("剪贴板刚刚发生变化，请重新按快捷键".into());
    }
    send_copy(&focus, trigger, before)?;
    let deadline = Instant::now() + Duration::from_millis(800);
    while count() == before {
        focus.validate()?;
        if Instant::now() >= deadline {
            return Err("没有检测到新复制的内容，请先选中文字或图片".into());
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    focus.validate()?;
    let copied_count = count();
    let copied = read_copied();
    let stable = count() == copied_count;
    if !stable {
        return Err("读取期间剪贴板已更新，为保护新内容已停止整理".into());
    }
    focus.validate()?;
    // macOS has no public pasteboard owner PID. Do not upload or restore unknown provenance.
    copied.map(|value| {
        (
            SelectedClipboard {
                value,
                warning: Some("复制内容需先核对；剪贴板保留本次内容，确认后可手动智能整理".into()),
            },
            true,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn target_validation_rejects_own_and_missing_pid_without_clipboard_access() {
        assert!(require_target(0).is_err());
        assert!(require_target(std::process::id()).is_err());
    }
    #[test]
    fn trigger_mapping_uses_mac_physical_keys() {
        assert_eq!(trigger_code("KeyK"), Some(40));
        assert_eq!(trigger_code("F20"), Some(90));
        assert_eq!(trigger_code("MButton"), None);
    }
    #[test]
    fn invalid_target_does_not_read_or_copy_the_clipboard() {
        assert!(capture(0, "KeyK", |_| (), || panic!("must not read clipboard")).is_err());
    }
    #[test]
    #[ignore = "requires developer synthetic external AX window and explicit PID"]
    fn read_synthetic_selection_without_touching_clipboard() {
        let pid = std::env::var("POMETODO_MAC_PROBE_PID")
            .unwrap()
            .parse()
            .unwrap();
        let before = count();
        let (selected, confirm) =
            capture(pid, "KeyK", |text| text, || panic!("AX text must not copy")).unwrap();
        assert_eq!(selected.value, "Synthetic selected task for Mac shortcut");
        assert!(!confirm);
        assert_eq!(count(), before);
    }
    #[test]
    #[ignore = "requires developer synthetic external window overriding AXSelectedText"]
    fn copied_synthetic_selection_requires_confirmation() {
        let pid = std::env::var("POMETODO_MAC_PROBE_PID")
            .unwrap()
            .parse()
            .unwrap();
        let (selected, confirm) = capture(
            pid,
            "KeyK",
            |_| panic!("AX selected text was disabled by fixture"),
            || {
                arboard::Clipboard::new()
                    .unwrap()
                    .get_text()
                    .map_err(|_| "cannot read synthetic copy".into())
            },
        )
        .unwrap();
        assert_eq!(selected.value, "Synthetic selected task for Mac shortcut");
        assert!(confirm);
        assert!(selected.warning.is_some());
    }
}
