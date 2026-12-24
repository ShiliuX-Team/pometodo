//! Prevent a configured pure Alt tap from activating the source application's menu.
//! Mechanism reference: PowerToys Keyboard Manager's dummy key events (MIT).
//! Called in the low-level hook before forwarding Alt keyup; never holds the key-state mutex.

#[cfg(target_os = "windows")]
pub(crate) fn mask_alt_menu() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
        KEYEVENTF_KEYUP, VIRTUAL_KEY,
    };
    // 0xFF is an unassigned virtual key: it marks Alt as used without typing text.
    let inputs = [KEYBD_EVENT_FLAGS(0), KEYEVENTF_KEYUP].map(|flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(0xFF),
                dwFlags: flags,
                dwExtraInfo: 0x504D4D4B,
                ..Default::default()
            },
        },
    });
    unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) == inputs.len() as u32 }
}
