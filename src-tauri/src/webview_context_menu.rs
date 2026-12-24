//! Keep native text editing; application objects own their DOM context menus.

#[derive(Clone, Copy)]
pub enum MenuMode {
    TextOnly,
    Disabled,
}

fn keep_command(editable: bool, selection: bool, name: &str) -> bool {
    if editable {
        matches!(name, "undo" | "redo" | "cut" | "copy" | "paste" | "pasteAndMatchStyle" | "selectAll" | "spellCheck")
    } else {
        selection && name == "copy"
    }
}

fn preserve_native_subtree(editable: bool, name: &str) -> bool {
    // WebView2 names the spelling group, but does not promise names for its suggestions.
    editable && name == "spellCheck"
}

fn separator_removals(separators: &[bool]) -> Vec<usize> {
    let mut seen_command = false;
    let mut pending = None;
    let mut remove = Vec::new();
    for (index, separator) in separators.iter().enumerate() {
        if *separator {
            if !seen_command || pending.is_some() { remove.push(index); }
            else { pending = Some(index); }
        } else {
            seen_command = true;
            pending = None;
        }
    }
    if let Some(index) = pending { remove.push(index); }
    remove.sort_unstable();
    remove
}

/// Install once per WebView, before showing it. Failure must not prevent opening tasks.
pub fn install(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        use tauri::{Emitter, Manager};
        for (label, mode) in [("main", MenuMode::TextOnly), ("floating", MenuMode::Disabled), ("context-menu", MenuMode::Disabled)] {
            let Some(window) = app.get_webview_window(label) else { continue; };
            let handle = app.clone();
            let result = window.with_webview(move |platform| {
                let result = unsafe { platform.controller().CoreWebView2().and_then(|core| attach(&core, mode)) };
                if let Err(error) = result {
                    eprintln!("context menu policy ({label}): {error}");
                    let _ = handle.emit("pometodo-system-error", "右键菜单初始化失败，请重启应用后重试");
                }
            });
            if let Err(error) = result { eprintln!("context menu installation ({label}): {error}"); }
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(windows)]
use webview2_com::{ContextMenuRequestedEventHandler, Microsoft::Web::WebView2::Win32::*};
#[cfg(windows)]
use windows_core_webview2::{Interface, BOOL, PWSTR};

/// Shared with the isolated native probe. WebView owns the handler until destruction.
#[cfg(windows)]
pub unsafe fn attach(core: &ICoreWebView2, mode: MenuMode) -> windows_core_webview2::Result<i64> {
    let core = core.cast::<ICoreWebView2_11>()?;
    let handler = ContextMenuRequestedEventHandler::create(Box::new(move |_sender, args| {
        let Some(args) = args else { return Ok(()); };
        if matches!(mode, MenuMode::Disabled) { return unsafe { args.SetHandled(true) }; }
        // Fail closed for this menu only; do not let a malformed request expose browser actions.
        let result = unsafe { filter_request(&args) };
        if result.is_err() { unsafe { args.SetHandled(true)?; } }
        result
    }));
    let mut token = 0;
    unsafe { core.add_ContextMenuRequested(&handler, &mut token)?; }
    Ok(token)
}

#[cfg(windows)]
unsafe fn filter_request(args: &ICoreWebView2ContextMenuRequestedEventArgs) -> windows_core_webview2::Result<()> {
    let target = unsafe { args.ContextMenuTarget()? };
    let mut editable = BOOL::default();
    let mut selection = BOOL::default();
    unsafe { target.IsEditable(&mut editable)?; target.HasSelection(&mut selection)?; }
    let items = unsafe { args.MenuItems()? };
    let count = unsafe { filter_items(&items, editable.as_bool(), selection.as_bool())? };
    unsafe { args.SetHandled(count == 0) }
}

#[cfg(windows)]
unsafe fn filter_items(items: &ICoreWebView2ContextMenuItemCollection, editable: bool, selection: bool) -> windows_core_webview2::Result<u32> {
    let mut count = 0;
    unsafe { items.Count(&mut count)?; }
    for index in (0..count).rev() {
        let item = unsafe { items.GetValueAtIndex(index)? };
        let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND;
        unsafe { item.Kind(&mut kind)?; }
        if kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR { continue; }
        let mut raw_name = PWSTR::null();
        unsafe { item.Name(&mut raw_name)?; }
        let name = webview2_com::take_pwstr(raw_name);
        let keep = if preserve_native_subtree(editable, &name) {
            true
        } else if kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU {
            let children = unsafe { item.Children()? };
            unsafe { filter_items(&children, editable, selection)? > 0 }
        } else { keep_command(editable, selection, &name) };
        if !keep { unsafe { items.RemoveValueAtIndex(index)?; } }
    }
    unsafe { items.Count(&mut count)?; }
    let mut separators = Vec::with_capacity(count as usize);
    for index in 0..count {
        let item = unsafe { items.GetValueAtIndex(index)? };
        let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND;
        unsafe { item.Kind(&mut kind)?; }
        separators.push(kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR);
    }
    for index in separator_removals(&separators).into_iter().rev() {
        unsafe { items.RemoveValueAtIndex(index as u32)?; }
    }
    unsafe { items.Count(&mut count)?; }
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::{keep_command, preserve_native_subtree, separator_removals};

    #[test]
    fn only_native_spelling_can_preserve_unnamed_children() {
        assert!(preserve_native_subtree(true, "spellCheck"));
        assert!(!preserve_native_subtree(false, "spellCheck"));
        for name in ["other", "moreTools", "custom", ""] {
            assert!(!preserve_native_subtree(true, name));
        }
    }

    #[test]
    fn text_editing_retains_native_commands_without_reimplementing_them() {
        for name in ["undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "selectAll", "spellCheck"] {
            assert!(keep_command(true, false, name), "missing text command: {name}");
        }
    }

    #[test]
    fn selected_noneditable_text_keeps_only_copy() {
        assert!(keep_command(false, true, "copy"));
        for name in ["cut", "paste", "undo", "selectAll", "searchWeb", "copyLink", "copyImage"] {
            assert!(!keep_command(false, true, name), "unexpected command: {name}");
        }
    }

    #[test]
    fn blank_controls_and_images_have_no_native_page_menu() {
        for name in ["copy", "paste", "back", "forward", "reload", "saveAs", "print", "inspect", "copyImage", "extension"] {
            assert!(!keep_command(false, false, name), "unexpected command: {name}");
        }
    }

    #[test]
    fn web_commands_do_not_escape_through_an_editable_target() {
        for name in ["back", "forward", "reload", "saveAs", "print", "inspect", "searchWeb", "copyImage", "extension", "custom"] {
            assert!(!keep_command(true, true, name), "unexpected command: {name}");
        }
    }

    #[test]
    fn removed_commands_leave_no_leading_trailing_or_repeated_separators() {
        assert_eq!(separator_removals(&[]), Vec::<usize>::new());
        assert_eq!(separator_removals(&[true, true]), vec![0, 1]);
        assert_eq!(separator_removals(&[true, false, true, true, false, true, true]), vec![0, 3, 5, 6]);
        assert_eq!(separator_removals(&[false, true, false]), Vec::<usize>::new());
    }
}
