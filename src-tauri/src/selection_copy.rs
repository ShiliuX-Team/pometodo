//! 跨应用快捷整理优先通过 Windows UI Automation 读取选区；不支持时才短暂复制。
//! UI Automation 与 Ctrl+C 回退的核心机制复用作者自有 PomeType：
//! `PomeType/src-tauri/src/editable_selection.rs`。

use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RestoreOutcome {
    Restored,
    SkippedExternalChange,
    Failed,
}

#[derive(Debug)]
pub(crate) struct SelectedClipboard<T> {
    pub value: T,
    pub warning: Option<String>,
}

const MAX_ACCESSIBLE_SELECTION_CHARS: usize = 8_000;

fn is_readable_accessible_text(text: &str) -> bool {
    !text.trim().is_empty() && (1..=MAX_ACCESSIBLE_SELECTION_CHARS).contains(&text.chars().count())
}

fn prefer_accessible_text<T>(
    accessible_text: Option<String>,
    map_accessible_text: impl FnOnce(String) -> T,
    read_clipboard: impl FnOnce() -> Result<SelectedClipboard<T>, String>,
) -> Result<SelectedClipboard<T>, String> {
    match accessible_text.filter(|text| is_readable_accessible_text(text)) {
        Some(text) => Ok(SelectedClipboard {
            value: map_accessible_text(text),
            warning: None,
        }),
        None => read_clipboard(),
    }
}

#[cfg(target_os = "windows")]
fn virtual_key_for_code(code: &str) -> Option<u16> {
    match code.to_ascii_lowercase().as_str() {
        "controlleft" | "ctrlleft" => return Some(0xA2),
        "controlright" | "ctrlright" => return Some(0xA3),
        "shiftleft" => return Some(0xA0),
        "shiftright" => return Some(0xA1),
        "altleft" => return Some(0xA4),
        "right_alt" | "altright" => return Some(0xA5),
        "metaleft" => return Some(0x5B),
        "metaright" => return Some(0x5C),
        "contextmenu" => return Some(0x5D),
        "browserback" => return Some(0xA6),
        "browserforward" => return Some(0xA7),
        "mbutton" | "mouse-middle" => return Some(0x04),
        "xbutton1" | "mouse-1" => return Some(0x05),
        "xbutton2" | "mouse-2" => return Some(0x06),
        _ => {}
    }
    if code
        .get(..3)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("key"))
    {
        let letter = &code[3..];
        if letter.len() == 1 && letter.as_bytes()[0].is_ascii_uppercase() {
            return Some(u16::from(letter.as_bytes()[0]));
        }
    }
    if code
        .get(..5)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("digit"))
    {
        let digit = &code[5..];
        if digit.len() == 1 && digit.as_bytes()[0].is_ascii_digit() {
            return Some(u16::from(digit.as_bytes()[0]));
        }
    }
    if code
        .get(..1)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("f"))
    {
        let function = &code[1..];
        if let Ok(number @ 1..=24) = function.parse::<u16>() {
            return Some(0x70 + number - 1);
        }
    }
    if let Some(digit) = code.strip_prefix("Numpad") {
        if digit.len() == 1 && digit.as_bytes()[0].is_ascii_digit() {
            return Some(0x60 + u16::from(digit.as_bytes()[0] - b'0'));
        }
    }
    Some(match code {
        "Space" => 0x20,
        "Comma" => 0xBC,
        "Period" => 0xBE,
        "Slash" => 0xBF,
        "Backslash" => 0xDC,
        "Semicolon" => 0xBA,
        "Quote" => 0xDE,
        "Backquote" => 0xC0,
        "BracketLeft" => 0xDB,
        "BracketRight" => 0xDD,
        "Minus" => 0xBD,
        "Equal" => 0xBB,
        "Insert" => 0x2D,
        "Delete" => 0x2E,
        "Home" => 0x24,
        "End" => 0x23,
        "PageUp" => 0x21,
        "PageDown" => 0x22,
        "ArrowUp" => 0x26,
        "ArrowDown" => 0x28,
        "ArrowLeft" => 0x25,
        "ArrowRight" => 0x27,
        "NumpadAdd" => 0x6B,
        "NumpadSubtract" => 0x6D,
        "NumpadMultiply" => 0x6A,
        "NumpadDivide" => 0x6F,
        "NumpadDecimal" => 0x6E,
        "NumpadEnter" => 0x0D,
        _ => return None,
    })
}

trait ClipboardSelectionOps {
    type Snapshot;

    fn sequence(&mut self) -> u32;
    fn snapshot(&mut self, expected_sequence: u32) -> Result<Self::Snapshot, String>;
    fn send_copy(&mut self) -> Result<(), String>;
    fn wait_for_copy(&mut self, before_sequence: u32, timeout: Duration) -> Option<u32>;
    fn clipboard_owner_matches_target(&mut self) -> bool;
    fn restore(&mut self, snapshot: Self::Snapshot, expected_sequence: u32) -> RestoreOutcome;
}

fn expected_target_is_active(
    expected_window: isize,
    expected_process_id: u32,
    foreground_window: isize,
    foreground_process_id: u32,
) -> bool {
    expected_window != 0
        && expected_process_id != 0
        && foreground_window == expected_window
        && foreground_process_id == expected_process_id
}

fn capture_with_ops<T>(
    ops: &mut impl ClipboardSelectionOps,
    read_copied_content: impl FnOnce() -> Result<T, String>,
) -> Result<SelectedClipboard<T>, String> {
    let before_sequence = ops.sequence();
    // 无法备份仍继续整理，但不预先清空：只有目标程序真正复制成功时才替换内容。
    // 没有选区或复制失败时，原剪贴板应原样保留；序号校验避免误读旧内容。
    let snapshot = ops.snapshot(before_sequence).ok();
    if ops.sequence() != before_sequence {
        return Err("剪贴板刚刚发生变化，请重新按快捷键".into());
    }

    if ops.send_copy().is_err() {
        let current_sequence = ops.sequence();
        let restore = if current_sequence != before_sequence && ops.clipboard_owner_matches_target()
        {
            snapshot.map(|snapshot| ops.restore(snapshot, current_sequence))
        } else {
            None
        };
        return Err(match restore {
            Some(RestoreOutcome::Failed) => {
                "未能复制所选内容；原剪贴板恢复失败，请检查当前剪贴板内容".into()
            }
            Some(RestoreOutcome::SkippedExternalChange) => {
                "未能复制所选内容；剪贴板已被其他程序更新，保留了新内容".into()
            }
            Some(RestoreOutcome::Restored) | None => "未能复制所选内容，请重新选择后重试".into(),
        });
    }

    let Some(copy_sequence) = ops.wait_for_copy(before_sequence, Duration::from_millis(800)) else {
        let current_sequence = ops.sequence();
        let restore = if current_sequence != before_sequence && ops.clipboard_owner_matches_target()
        {
            snapshot.map(|snapshot| ops.restore(snapshot, current_sequence))
        } else {
            None
        };
        return Err(match restore {
            Some(RestoreOutcome::Failed) => {
                "没有检测到新复制的内容；原剪贴板恢复失败，请检查当前剪贴板内容".into()
            }
            Some(RestoreOutcome::SkippedExternalChange) => {
                "剪贴板已被其他程序更新，保留了新内容；请先选择文字或图片再重试".into()
            }
            Some(RestoreOutcome::Restored) | None => {
                "没有检测到新复制的内容，请先选中文字或图片".into()
            }
        });
    };

    if ops.sequence() != copy_sequence || !ops.clipboard_owner_matches_target() {
        return Err("剪贴板内容已被其他程序更改，为保护新内容已停止整理".into());
    }

    // 读取成功就继续整理。恢复函数会再次核对序号；若期间有其他程序写入，
    // 它会跳过恢复并保留新内容，不应丢弃已经捕获的选区。
    let copied = read_copied_content();
    let restore = snapshot.map(|snapshot| ops.restore(snapshot, copy_sequence));
    let warning = match restore {
        Some(RestoreOutcome::Restored) => None,
        Some(RestoreOutcome::SkippedExternalChange) => {
            Some("原剪贴板已被其他程序更新，保留了新内容".into())
        }
        Some(RestoreOutcome::Failed) => Some("原剪贴板恢复失败，请检查当前剪贴板内容".into()),
        None => None,
    };
    match copied {
        Ok(value) => Ok(SelectedClipboard { value, warning }),
        Err(error) => match restore {
            Some(RestoreOutcome::Restored) | None => Err(error),
            Some(RestoreOutcome::SkippedExternalChange) => {
                Err(format!("{error}；原剪贴板已被其他程序更新，保留了新内容"))
            }
            Some(RestoreOutcome::Failed) => {
                Err(format!("{error}；原剪贴板恢复失败，请检查当前剪贴板内容"))
            }
        },
    }
}

#[cfg(target_os = "windows")]
pub(crate) fn capture_selected_clipboard<T>(
    owner_window: isize,
    target_window: isize,
    target_process_id: u32,
    trigger_key: &str,
    map_accessible_text: impl FnOnce(String) -> T,
    read_copied_content: impl FnOnce() -> Result<T, String>,
) -> Result<SelectedClipboard<T>, String> {
    let _gate=crate::selection_capture::clipboard_gate::acquire()?;
    let accessible_text = windows_uia::capture_selection_text(target_window, target_process_id);
    prefer_accessible_text(accessible_text, map_accessible_text, || {
        let mut ops = windows_ops::WindowsClipboardSelection::new(
            owner_window,
            target_window,
            target_process_id,
            trigger_key,
        )?;
        capture_with_ops(&mut ops, read_copied_content)
    })
}

#[cfg(target_os = "macos")]
pub(crate) mod macos;

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub(crate) fn capture_selected_clipboard<T>(
    _owner_window: isize,
    _target_window: isize,
    _target_process_id: u32,
    _trigger_key: &str,
    _map_accessible_text: impl FnOnce(String) -> T,
    _read_copied_content: impl FnOnce() -> Result<T, String>,
) -> Result<SelectedClipboard<T>, String> {
    Err("选中内容快捷整理目前只支持 Windows 桌面版".into())
}

#[cfg(target_os = "windows")]
mod windows_uia {
    use super::is_readable_accessible_text;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationTextPattern,
        IUIAutomationTextPattern2, UIA_TextPattern2Id, UIA_TextPatternId,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    struct ComInitialization(bool);

    impl ComInitialization {
        fn for_current_thread() -> Self {
            Self(unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok())
        }
    }

    impl Drop for ComInitialization {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    pub(super) fn capture_selection_text(
        target_window: isize,
        target_process_id: u32,
    ) -> Option<String> {
        let target = HWND(target_window as *mut core::ffi::c_void);
        if !target_is_active(target, target_process_id) {
            return None;
        }

        let _com = ComInitialization::for_current_thread();
        let automation: IUIAutomation =
            unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()? };
        let focused = unsafe { automation.GetFocusedElement().ok()? };
        if unsafe { focused.CurrentProcessId().ok()? } as u32 != target_process_id {
            return None;
        }

        let (_, pattern) = nearest_text_pattern(&automation, focused)?;
        let ranges = unsafe { pattern.GetSelection().ok()? };
        if unsafe { ranges.Length().ok()? } != 1 {
            return None;
        }
        let range = unsafe { ranges.GetElement(0).ok()? };
        let text = unsafe {
            range
                .GetText((super::MAX_ACCESSIBLE_SELECTION_CHARS + 1) as i32)
                .ok()?
                .to_string()
        };

        (target_is_active(target, target_process_id) && is_readable_accessible_text(&text))
            .then_some(text)
    }

    fn nearest_text_pattern(
        automation: &IUIAutomation,
        focused: IUIAutomationElement,
    ) -> Option<(IUIAutomationElement, IUIAutomationTextPattern)> {
        let walker = unsafe { automation.ControlViewWalker().ok()? };
        let mut current = focused;
        for _ in 0..32 {
            if unsafe { current.CurrentIsPassword().ok() }
                .map(|value| value.as_bool())
                .unwrap_or(false)
            {
                return None;
            }
            let pattern = unsafe {
                current
                    .GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId)
                    .ok()
                    .or_else(|| {
                        current
                            .GetCurrentPatternAs::<IUIAutomationTextPattern2>(UIA_TextPattern2Id)
                            .ok()
                            .map(|pattern| (*pattern).clone())
                    })
            };
            if let Some(pattern) = pattern {
                return Some((current, pattern));
            }
            current = unsafe { walker.GetParentElement(&current).ok()? };
        }
        None
    }

    fn target_is_active(target: HWND, target_process_id: u32) -> bool {
        if target.is_invalid()
            || target_process_id == 0
            || unsafe { GetForegroundWindow() } != target
        {
            return false;
        }
        let mut foreground_process_id = 0;
        (unsafe { GetWindowThreadProcessId(target, Some(&mut foreground_process_id)) }) != 0
            && foreground_process_id == target_process_id
    }
}

#[cfg(target_os = "windows")]
mod windows_ops {
    use super::{
        expected_target_is_active, virtual_key_for_code, ClipboardSelectionOps, RestoreOutcome,
    };
    use crate::clipboard_snapshot::{
        capture_restorable_clipboard_snapshot, restore_restorable_clipboard_snapshot_if_sequence,
        RestorableClipboardSnapshot,
    };
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{CloseHandle, HWND};
    use windows::Win32::System::DataExchange::{
        GetClipboardOwner, GetClipboardSequenceNumber,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
        KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN,
        VK_MENU, VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    const COPY_MODIFIER_RELEASE_TIMEOUT: Duration = Duration::from_millis(400);
    const COPY_POLL_INTERVAL: Duration = Duration::from_millis(10);
    const COPY_RESULT_TIMEOUT: Duration = Duration::from_millis(800);

    pub(super) struct WindowsClipboardSelection {
        clipboard_owner_window: HWND,
        primary_key: VIRTUAL_KEY,
        target: HWND,
        target_process_id: u32,
        target_process_path: Option<String>,
    }

    impl WindowsClipboardSelection {
        pub(super) fn new(
            owner_window: isize,
            target_window: isize,
            expected_process_id: u32,
            trigger_key: &str,
        ) -> Result<Self, String> {
            let clipboard_owner_window = HWND(owner_window as *mut core::ffi::c_void);
            if clipboard_owner_window.is_invalid() {
                return Err("剪贴板恢复窗口不可用".into());
            }
            let primary_key = virtual_key_for_code(trigger_key)
                .map(VIRTUAL_KEY)
                .ok_or_else(|| "快捷键按键无法识别，请重新设置快捷键".to_string())?;
            let target = HWND(target_window as *mut core::ffi::c_void);
            if target.is_invalid() || expected_process_id == 0 {
                return Err("没有记录到按下快捷键时的选区窗口，请重新选择后重试".into());
            }
            let mut target_process_id = 0;
            unsafe { GetWindowThreadProcessId(target, Some(&mut target_process_id)) };
            if target_process_id == 0 || target_process_id != expected_process_id {
                return Err("选区所在程序已关闭或发生变化，请重新选择后重试".into());
            }
            if target_process_id == std::process::id() {
                return Err("请先切换到要整理内容的程序，再按快捷键".into());
            }
            if unsafe { GetForegroundWindow() } != target {
                return Err("按下快捷键后当前程序已切换，未复制内容，请重新选择后重试".into());
            }
            let target_process_path = process_image_path(target_process_id);
            Ok(Self {
                clipboard_owner_window,
                primary_key,
                target,
                target_process_id,
                target_process_path,
            })
        }

        fn target_is_active(&self) -> bool {
            let foreground = unsafe { GetForegroundWindow() };
            let mut process_id = 0;
            unsafe { GetWindowThreadProcessId(self.target, Some(&mut process_id)) };
            expected_target_is_active(
                self.target.0 as isize,
                self.target_process_id,
                foreground.0 as isize,
                process_id,
            )
        }

        fn modifiers_released(&self) -> bool {
            [
                VK_CONTROL,
                VK_LCONTROL,
                VK_RCONTROL,
                VK_SHIFT,
                VK_LSHIFT,
                VK_RSHIFT,
                VK_MENU,
                VK_LMENU,
                VK_RMENU,
                VK_LWIN,
                VK_RWIN,
            ]
            .into_iter()
            .all(|key| unsafe { GetAsyncKeyState(key.0 as i32) as u16 & 0x8000 == 0 })
                && unsafe { GetAsyncKeyState(self.primary_key.0 as i32) as u16 & 0x8000 == 0 }
                && unsafe { GetAsyncKeyState(b'C' as i32) as u16 & 0x8000 == 0 }
        }

        fn send_copy_shortcut(&self) -> Result<(), String> {
            let deadline = Instant::now() + COPY_MODIFIER_RELEASE_TIMEOUT;
            loop {
                if self.modifiers_released() {
                    break;
                }
                if Instant::now() >= deadline || !self.target_is_active() {
                    return Err("请松开快捷键后重试".into());
                }
                std::thread::sleep(Duration::from_millis(8));
            }
            if !self.target_is_active() {
                return Err("当前程序已切换，未复制内容".into());
            }

            let copy_key = VIRTUAL_KEY(b'C' as u16);
            let inputs = [
                key_input(VK_CONTROL, KEYBD_EVENT_FLAGS(0)),
                key_input(copy_key, KEYBD_EVENT_FLAGS(0)),
                key_input(copy_key, KEYEVENTF_KEYUP),
                key_input(VK_CONTROL, KEYEVENTF_KEYUP),
            ];
            let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
            if sent == inputs.len() as u32 {
                return Ok(());
            }
            release_partial_copy_keys(sent, copy_key);
            Err("系统没有接受复制按键".into())
        }
    }

    impl ClipboardSelectionOps for WindowsClipboardSelection {
        type Snapshot = RestorableClipboardSnapshot;

        fn sequence(&mut self) -> u32 {
            unsafe { GetClipboardSequenceNumber() }
        }

        fn snapshot(&mut self, expected_sequence: u32) -> Result<Self::Snapshot, String> {
            capture_restorable_clipboard_snapshot(expected_sequence, self.clipboard_owner_window)
        }

        fn send_copy(&mut self) -> Result<(), String> {
            self.send_copy_shortcut()
        }

        fn wait_for_copy(&mut self, before_sequence: u32, timeout: Duration) -> Option<u32> {
            let deadline = Instant::now() + timeout.min(COPY_RESULT_TIMEOUT);
            loop {
                if !self.target_is_active() {
                    return None;
                }
                let current = self.sequence();
                if current != before_sequence {
                    return Some(current);
                }
                if Instant::now() >= deadline {
                    return None;
                }
                std::thread::sleep(COPY_POLL_INTERVAL);
            }
        }

        fn clipboard_owner_matches_target(&mut self) -> bool {
            let Some(owner) = (unsafe { GetClipboardOwner().ok() }) else {
                return false;
            };
            let mut owner_process_id = 0;
            unsafe { GetWindowThreadProcessId(owner, Some(&mut owner_process_id)) };
            owner_process_id == self.target_process_id
                || self
                    .target_process_path
                    .as_ref()
                    .zip(process_image_path(owner_process_id).as_ref())
                    .is_some_and(|(target, owner)| target.eq_ignore_ascii_case(owner))
        }

        fn restore(&mut self, snapshot: Self::Snapshot, expected_sequence: u32) -> RestoreOutcome {
            match restore_restorable_clipboard_snapshot_if_sequence(
                snapshot,
                expected_sequence,
                self.clipboard_owner_window,
            ) {
                crate::clipboard_snapshot::FullClipboardRestoreOutcome::Restored => {
                    RestoreOutcome::Restored
                }
                crate::clipboard_snapshot::FullClipboardRestoreOutcome::SkippedExternalChange => {
                    RestoreOutcome::SkippedExternalChange
                }
                crate::clipboard_snapshot::FullClipboardRestoreOutcome::Failed => {
                    RestoreOutcome::Failed
                }
            }
        }
    }

    fn key_input(key: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: key,
                    wScan: 0,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn process_image_path(process_id: u32) -> Option<String> {
        let process =
            unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process_id).ok()? };
        if process.is_invalid() {
            return None;
        }
        let mut buffer = vec![0u16; 32_768];
        let mut length = buffer.len() as u32;
        let result = unsafe {
            QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                windows::core::PWSTR(buffer.as_mut_ptr()),
                &mut length,
            )
        };
        let _ = unsafe { CloseHandle(process) };
        result.ok()?;
        (length > 0).then(|| String::from_utf16_lossy(&buffer[..length as usize]))
    }

    fn release_partial_copy_keys(sent: u32, copy_key: VIRTUAL_KEY) {
        if (2..3).contains(&sent) {
            release_key_with_retry(copy_key);
        }
        if (1..4).contains(&sent) {
            release_key_with_retry(VK_CONTROL);
        }
    }

    fn release_key_with_retry(key: VIRTUAL_KEY) {
        for _ in 0..3 {
            let input = [key_input(key, KEYEVENTF_KEYUP)];
            let sent = unsafe { SendInput(&input, std::mem::size_of::<INPUT>() as i32) };
            if sent == 1 && unsafe { GetAsyncKeyState(key.0 as i32) as u16 & 0x8000 == 0 } {
                return;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        capture_with_ops, expected_target_is_active, prefer_accessible_text, ClipboardSelectionOps,
        RestoreOutcome,
    };
    use std::cell::Cell;
    use std::rc::Rc;
    use std::time::Duration;

    struct FakeClipboard {
        sequence: Rc<Cell<u32>>,
        owner_matches: bool,
        copy_sequence: Option<u32>,
        snapshot_fails: bool,
        restore: RestoreOutcome,
        restored: bool,
    }

    impl ClipboardSelectionOps for FakeClipboard {
        type Snapshot = u32;
        fn sequence(&mut self) -> u32 {
            self.sequence.get()
        }
        fn snapshot(&mut self, expected: u32) -> Result<u32, String> {
            if self.snapshot_fails {
                return Err("unsupported clipboard format".into());
            }
            if self.sequence.get() != expected {
                return Err("changed".into());
            }
            Ok(self.sequence.get())
        }
        fn send_copy(&mut self) -> Result<(), String> {
            Ok(())
        }
        fn wait_for_copy(&mut self, _before: u32, _timeout: Duration) -> Option<u32> {
            let sequence = self.copy_sequence?;
            self.sequence.set(sequence);
            Some(sequence)
        }
        fn clipboard_owner_matches_target(&mut self) -> bool {
            self.owner_matches
        }
        fn restore(&mut self, _snapshot: u32, expected: u32) -> RestoreOutcome {
            if self.sequence.get() != expected {
                return RestoreOutcome::SkippedExternalChange;
            }
            self.restored = true;
            self.restore
        }
    }

    #[test]
    fn reads_only_a_new_copy_and_restores_the_original_sequence() {
        let mut clipboard = FakeClipboard {
            sequence: Rc::new(Cell::new(12)),
            owner_matches: true,
            copy_sequence: Some(13),
            snapshot_fails: false,
            restore: RestoreOutcome::Restored,
            restored: false,
        };
        let result = capture_with_ops(&mut clipboard, || Ok("selection")).unwrap();
        assert_eq!(result.value, "selection");
        assert_eq!(result.warning, None);
        assert!(clipboard.restored);
    }

    #[test]
    fn does_not_treat_the_previous_clipboard_as_a_selection() {
        let mut clipboard = FakeClipboard {
            sequence: Rc::new(Cell::new(12)),
            owner_matches: true,
            copy_sequence: None,
            snapshot_fails: false,
            restore: RestoreOutcome::Restored,
            restored: false,
        };
        let mut read = false;
        let result = capture_with_ops(&mut clipboard, || {
            read = true;
            Ok("old clipboard")
        });
        assert!(result.is_err());
        assert!(!read);
        assert!(!clipboard.restored);
    }

    #[test]
    fn leaves_a_new_external_clipboard_value_untouched() {
        let mut clipboard = FakeClipboard {
            sequence: Rc::new(Cell::new(12)),
            owner_matches: false,
            copy_sequence: Some(13),
            snapshot_fails: false,
            restore: RestoreOutcome::Restored,
            restored: false,
        };
        let mut read = false;
        let result = capture_with_ops(&mut clipboard, || {
            read = true;
            Ok(1)
        });
        assert!(result.is_err());
        assert!(!read);
        assert!(!clipboard.restored);
    }

    #[test]
    fn still_restores_the_clipboard_when_reading_the_copy_fails() {
        let mut clipboard = FakeClipboard {
            sequence: Rc::new(Cell::new(12)),
            owner_matches: true,
            copy_sequence: Some(13),
            snapshot_fails: false,
            restore: RestoreOutcome::Restored,
            restored: false,
        };
        let result = capture_with_ops(&mut clipboard, || Err::<(), _>("read failed".into()));
        assert_eq!(result.unwrap_err(), "read failed");
        assert!(clipboard.restored);
    }

    #[test]
    fn keeps_a_successful_capture_when_the_clipboard_changes_during_read() {
        let mut clipboard = FakeClipboard {
            sequence: Rc::new(Cell::new(12)),
            owner_matches: true,
            copy_sequence: Some(13),
            snapshot_fails: false,
            restore: RestoreOutcome::Restored,
            restored: false,
        };
        let sequence = clipboard.sequence.clone();
        let result = capture_with_ops(&mut clipboard, || {
            sequence.set(14);
            Ok("copied text")
        })
        .expect("已经读到的选区应继续整理");
        assert_eq!(result.value, "copied text");
        assert!(result.warning.is_some());
        assert!(!clipboard.restored);
    }

    #[test]
    fn prefers_accessibility_selection_without_reading_the_clipboard() {
        let fallback_called = Cell::new(false);
        let result = prefer_accessible_text(
            Some("企业微信选中文字".to_string()),
            |text| text,
            || {
                fallback_called.set(true);
                Err("不应走剪贴板".into())
            },
        )
        .unwrap();

        assert_eq!(result.value, "企业微信选中文字");
        assert_eq!(result.warning, None);
        assert!(!fallback_called.get());
    }

    #[test]
    fn falls_back_to_clipboard_when_accessibility_has_no_selection() {
        let result = prefer_accessible_text(
            None,
            |text| text,
            || {
                Ok(super::SelectedClipboard {
                    value: "clipboard selection".to_string(),
                    warning: None,
                })
            },
        )
        .unwrap();

        assert_eq!(result.value, "clipboard selection");
    }

    #[test]
    fn ignores_blank_or_oversized_accessible_text() {
        let oversized = "字".repeat(super::MAX_ACCESSIBLE_SELECTION_CHARS + 1);
        for text in ["  \n".to_string(), oversized] {
            let result = prefer_accessible_text(
                Some(text),
                |text| text,
                || {
                    Ok(super::SelectedClipboard {
                        value: "clipboard fallback".to_string(),
                        warning: None,
                    })
                },
            )
            .unwrap();
            assert_eq!(result.value, "clipboard fallback");
        }
    }

    #[test]
    fn reports_clipboard_restore_failure_when_copy_read_also_fails() {
        let mut clipboard = FakeClipboard {
            sequence: Rc::new(Cell::new(12)),
            owner_matches: true,
            copy_sequence: Some(13),
            snapshot_fails: false,
            restore: RestoreOutcome::Failed,
            restored: false,
        };
        let error =
            capture_with_ops(&mut clipboard, || Err::<(), _>("图片读取失败".into())).unwrap_err();
        assert!(error.contains("图片读取失败"));
        assert!(error.contains("原剪贴板恢复失败"));
        assert!(clipboard.restored);
    }

    #[test]
    fn continues_copy_when_the_previous_clipboard_cannot_be_restored() {
        let mut clipboard = FakeClipboard {
            sequence: Rc::new(Cell::new(12)),
            owner_matches: true,
            copy_sequence: Some(14),
            snapshot_fails: true,
            restore: RestoreOutcome::Restored,
            restored: false,
        };
        let result = capture_with_ops(&mut clipboard, || Ok("selected text"));
        assert_eq!(result.unwrap().value, "selected text");
        assert!(!clipboard.restored);
    }

    #[test]
    fn failed_copy_without_a_snapshot_leaves_the_previous_clipboard_untouched() {
        let mut clipboard = FakeClipboard {
            sequence: Rc::new(Cell::new(12)),
            owner_matches: true,
            copy_sequence: None,
            snapshot_fails: true,
            restore: RestoreOutcome::Restored,
            restored: false,
        };
        let result = capture_with_ops(&mut clipboard, || Ok("stale clipboard"));
        assert!(result.is_err());
        assert_eq!(clipboard.sequence.get(), 12);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn maps_registered_keyboard_codes_to_the_key_checked_before_copy() {
        assert_eq!(super::virtual_key_for_code("KeyA"), Some(b'A' as u16));
        assert_eq!(super::virtual_key_for_code("Digit7"), Some(b'7' as u16));
        assert_eq!(super::virtual_key_for_code("F24"), Some(0x87));
        assert_eq!(super::virtual_key_for_code("NumpadSubtract"), Some(0x6D));
        assert_eq!(super::virtual_key_for_code("ArrowLeft"), Some(0x25));
        assert_eq!(super::virtual_key_for_code("right_alt"), Some(0xA5));
        assert_eq!(super::virtual_key_for_code("MButton"), Some(0x04));
        assert_eq!(super::virtual_key_for_code("XButton1"), Some(0x05));
        assert_eq!(super::virtual_key_for_code("XButton2"), Some(0x06));
        assert_eq!(super::virtual_key_for_code("Escape"), None);
    }

    #[test]
    fn refuses_to_copy_if_the_foreground_window_or_its_process_changed() {
        assert!(expected_target_is_active(101, 7, 101, 7));
        assert!(!expected_target_is_active(101, 7, 202, 8));
        // 即使系统把已关闭窗口的句柄重新分配给另一进程，也不能误复制新窗口。
        assert!(!expected_target_is_active(101, 7, 101, 9));
        assert!(!expected_target_is_active(0, 7, 0, 7));
    }
}
