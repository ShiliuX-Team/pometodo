mod ai_extract;
mod ai_http;
mod autobackup;
mod clipboard;
#[cfg(target_os = "windows")]
mod clipboard_snapshot;
mod commands;
mod context_menu;
mod webview_context_menu;
mod diagnostics;
mod distribution;
#[cfg(feature = "official-services")]
mod feedback;
#[cfg(feature = "official-services")]
mod feedback_monitor;
mod file_commands;
mod floating;
mod floating_click;
mod floating_coordinates;
mod floating_drop_target;
mod local_extract;
#[cfg(feature = "official-services")]
mod navigation_sync;
mod ocr;
#[cfg(feature = "official-services")]
mod official;
mod reminder_demo;
mod reminders;
mod runtime_profile;
mod safe_exit;
#[cfg(debug_assertions)]
mod safe_exit_probe;
mod secrets;
mod selection_copy;
mod selection_capture;
mod selection_menu_mask;
mod selection_shortcut;
#[cfg(feature = "semantic-lab")]
pub mod semantic;
#[cfg(feature = "semantic-lab")]
mod semantic_assets;
mod semantic_unavailable;
mod service_extension;
mod settings_commands;
mod smart_arrange;
#[cfg(feature = "official-services")]
mod sync_client;
mod install_layout;
mod startup_visibility;
mod updates;
mod webview_runtime;
mod window_geometry;
mod window_transparency;

use commands::StorageState;
use std::sync::Arc;
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};

pub fn selection_worker_entry()->bool{selection_capture::dispatch_worker()}
#[cfg(debug_assertions)]
pub fn run_safe_exit_probe() { safe_exit_probe::run(); }

fn show_window(app: &tauri::AppHandle) {
    if let Err(error) = window_geometry::show_main_window(app) {
        eprintln!("未能打开待办窗口: {error}");
    }
}

fn tray_should_show_main(
    button: MouseButton,
    button_state: Option<MouseButtonState>,
    double_click: bool,
) -> bool {
    button == MouseButton::Left && (double_click || button_state == Some(MouseButtonState::Up))
}

fn embedded_icon(bytes: &[u8], description: &str) -> tauri::image::Image<'static> {
    let image = image::load_from_memory(bytes)
        .expect(description)
        .into_rgba8();
    let (width, height) = image.dimensions();
    tauri::image::Image::new_owned(image.into_raw(), width, height)
}

fn app_icon() -> tauri::image::Image<'static> {
    embedded_icon(
        include_bytes!("../icons/icon.png"),
        "embedded app logo must be a valid PNG",
    )
}

fn tray_icon() -> tauri::image::Image<'static> {
    embedded_icon(
        include_bytes!("../icons/tray-icon.png"),
        "embedded tray logo must be a valid PNG",
    )
}

pub fn run() {
    if safe_exit::dispatch_helper() { return; }
    webview_runtime::ensure_available();
    tauri::Builder::default()
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name(runtime_profile::autostart_name())
                .arg("--autostart")
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if safe_exit::handle_instance(app, &args) { return; }
            if !reminder_demo::dispatch_args(app, args) {
                show_window(app);
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed
                        && !safe_exit::is_committing(app)
                        && !selection_shortcut::capture_is_active()
                    {
                        selection_shortcut::notify_trigger(app, shortcut.key.to_string());
                    }
                })
                .build(),
        )
        .setup(|app| {
            let reminder_demo_scene = reminder_demo::initial_scene(app.handle());
            let reminder_demo_requested = reminder_demo_scene.is_some();
            reminder_demo::configure(app.handle(), reminder_demo_scene);
            let base = app.path().app_local_data_dir()?;
            let data_dir = base.join(runtime_profile::data_leaf());
            app.manage(StorageState::open(data_dir.clone()));
            app.manage(safe_exit::SafeExitState::default());
            app.manage(selection_capture::SelectionState::default());
            app.manage(diagnostics::DiagnosticsState::default());
            diagnostics::install(app.handle());
            app.manage(selection_shortcut::SelectionShortcutState::default());
            selection_shortcut::restore(app.handle());
            app.manage(file_commands::PendingFiles::default());
            app.manage(floating::FloatingState::default());
            let window_geometry = Arc::new(window_geometry::WindowGeometryState::default());
            window_geometry::configure(&window_geometry, &data_dir);
            app.manage(window_geometry);
            app.manage(context_menu::ContextMenuState::default());
            floating::create(app.handle())?;
            if let Some(snapshot) = floating::diagnostic_snapshot(app.handle()) {
                diagnostics::record_float(
                    app.handle(),
                    diagnostics::FloatDiagnosticReason::Startup,
                    snapshot,
                );
            }
            context_menu::create(app.handle())?;
            if let Err(error)=selection_capture::refresh(app.handle()){selection_capture::set_status(app.handle(),&error);}
            webview_context_menu::install(app.handle());
            // 主窗口要能透光，必须补这一步（Windows 11 上只配 transparent 不生效）。
            // 启动后 tao 还会异步重写窗口样式，所以这里只是设初值，另有复核循环兜着。
            window_transparency::set_panel_opacity(app.handle(), 100);
            window_transparency::start_keeper(app.handle());
            let start_minimized = {
                let state = app.state::<StorageState>();
                let guard = state.inner.lock().map_err(|_| "无法读取启动设置")?;
                guard
                    .as_ref()
                    .ok()
                    .and_then(|storage| storage.repo.settings().ok())
                    .is_some_and(|settings| settings.start_minimized)
            };
            let isolation_smoke =
                runtime_profile::isolation_smoke_requested(std::env::args_os().skip(1));
            TrayIconBuilder::new()
                .icon(tray_icon())
                .tooltip("PomeTodo Community Preview")
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Right,
                        button_state: MouseButtonState::Up,
                        position,
                        ..
                    } = event
                    {
                        if let Err(error) =
                            context_menu::open(tray.app_handle(), false, position, false)
                        {
                            let _ = tray.app_handle().emit("pometodo-system-error", error);
                        }
                        return;
                    }
                    let should_show_main = match event {
                        TrayIconEvent::Click {
                            button,
                            button_state,
                            ..
                        } => tray_should_show_main(button, Some(button_state), false),
                        TrayIconEvent::DoubleClick { button, .. } => {
                            tray_should_show_main(button, None, true)
                        }
                        _ => false,
                    };
                    if should_show_main {
                        show_window(tray.app_handle());
                    }
                })
                .build(app)?;
            if let Some(window) = app.get_webview_window("main") {
                window_geometry::restore(app.handle(), &data_dir);
                let _ = window.set_icon(app_icon());
                if !isolation_smoke
                    && !reminder_demo_requested
                    && startup_visibility::should_show_on_start(start_minimized, std::env::args_os().skip(1))
                {
                    window.show()?;
                    let _ = window.set_focus();
                }
            }
            reminders::start(app.handle().clone());
            autobackup::start(app.handle().clone());
            #[cfg(feature = "official-services")]
            if !isolation_smoke && !reminder_demo_requested {
                feedback_monitor::start(app.handle().clone());
            }
            let _ = floating::refresh(app.handle());
            if isolation_smoke {
                let app = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1200));
                    app.exit(0);
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)
                )
            {
                let app = window.app_handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let _ = floating::refresh(&app);
                });
            }
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)
                )
            {
                let state = window
                    .app_handle()
                    .state::<Arc<window_geometry::WindowGeometryState>>();
                window_geometry::remember(&window, state.inner());
            }
            if window.label() == "main"
                && matches!(event, tauri::WindowEvent::CloseRequested { .. })
            {
                let state = window
                    .app_handle()
                    .state::<Arc<window_geometry::WindowGeometryState>>();
                window_geometry::flush(&window, state.inner());
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label()=="floating"&&floating::task_edit_active(window.app_handle()) {
                    api.prevent_close();
                    let _=window.app_handle().emit_to("floating","pometodo-floating-collapse",());
                    return;
                }
                if matches!(window.label(),"selection-toolbar"|"selection-card"){
                    api.prevent_close();
                    if !window.app_handle().state::<selection_capture::SelectionState>().busy.load(std::sync::atomic::Ordering::SeqCst){selection_capture::clear(window.app_handle());}
                    return;
                }
                let should_exit = {
                    let state = window.app_handle().state::<StorageState>();
                    state
                        .inner
                        .lock()
                        .ok()
                        .and_then(|guard| {
                            guard
                                .as_ref()
                                .ok()
                                .and_then(|storage| storage.repo.settings().ok())
                        })
                        .is_some_and(|settings| settings.close_action == "exit")
                };
                if window.label() == "main" && should_exit {
                    window.app_handle().exit(0);
                    return;
                }
                api.prevent_close();
                let _ = window.hide();
                if window.label() == "main" {
                    let _ = window.app_handle().emit("pometodo-main-visibility", false);
                    let _ = floating::refresh(window.app_handle());
                }
            }
        })
        .invoke_handler({
            let shared: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                safe_exit::pometodo_safe_exit_pending,
                safe_exit::pometodo_safe_exit_reply,
                updates::pometodo_check_update,
                updates::pometodo_download_update,
                updates::pometodo_install_update,
                commands::pometodo_app_info,
                diagnostics::pometodo_diagnostics_record_client,
                diagnostics::pometodo_diagnostics_export,
                commands::pometodo_main_visible,
                commands::pometodo_open_public_repo,
                settings_commands::pometodo_settings_load,
                settings_commands::pometodo_settings_update,
                settings_commands::pometodo_customer_rename,
                settings_commands::pometodo_customer_hide,
                settings_commands::pometodo_category_rename,
                settings_commands::pometodo_category_hide,
                settings_commands::pometodo_category_color,
                settings_commands::pometodo_category_reorder,
                settings_commands::pometodo_category_add,
                settings_commands::pometodo_category_delete,
                settings_commands::pometodo_key_save,
                settings_commands::pometodo_key_clear,
                file_commands::pometodo_choose_directory,
                file_commands::pometodo_apply_directory,
                file_commands::pometodo_export_backup,
                file_commands::pometodo_export_markdown,
                file_commands::pometodo_choose_backup_import,
                file_commands::pometodo_import_backup,
                autobackup::pometodo_backup_now,
                autobackup::pometodo_reveal_folder,
                floating::pometodo_float_set_expanded,
                floating::pometodo_float_geometry,
                floating::pometodo_float_pointer,
                floating_click::pometodo_float_click_settings,
                floating::pometodo_float_handoff,
                floating::pometodo_float_inner_edges,
                floating::pometodo_float_position_get,
                floating::pometodo_float_menu,
                floating::pometodo_float_diag,
                floating::pometodo_reveal_main,
                floating::pometodo_open_main,
                floating::pometodo_float_toggle_main,
                reminders::pometodo_list_reminders,
                reminders::pometodo_handle_reminder,
                reminder_demo::pometodo_take_reminder_demo,
                context_menu::pometodo_menu_snapshot,
                context_menu::pometodo_menu_present,
                context_menu::pometodo_menu_action,
                window_transparency::pometodo_refresh_window_transparency,
                window_transparency::pometodo_set_window_flags,
                commands::pometodo_set_theme,
                commands::pometodo_list_tasks,
                commands::pometodo_list_archived,
                commands::pometodo_archive_task,
                commands::pometodo_restore_task,
                commands::pometodo_create_task,
                commands::pometodo_update_task,
                commands::pometodo_append_attachments,
                commands::pometodo_set_status,
                commands::pometodo_get_workflow,
                commands::pometodo_set_workflow,
                commands::pometodo_advance_task,
                commands::pometodo_undo_task,
                commands::pometodo_move_task_stage,
                commands::pometodo_set_steps,
                commands::pometodo_set_urgent,
                commands::pometodo_set_waiting,
                commands::pometodo_delete_task,
                commands::pometodo_attachment_data_url,
                commands::pometodo_import_attachment_file,
                commands::pometodo_attachment_meta,
                commands::pometodo_open_attachment,
                clipboard::pometodo_recognize_clipboard,
                clipboard::pometodo_recognize_attachment,
                clipboard::pometodo_recognize_selection,
                selection_capture::pometodo_selection_snapshot,
                selection_capture::pometodo_selection_preferences,
                selection_capture::pometodo_selection_open,
                selection_capture::pometodo_selection_copy,
                selection_capture::pometodo_selection_dismiss,
                selection_capture::pometodo_selection_pin,
                selection_capture::pometodo_selection_resize,
                selection_capture::pometodo_selection_present,
                selection_capture::pometodo_selection_receipt_present,
                selection_capture::pometodo_selection_receipt_dismiss,
                selection_capture::pometodo_selection_exclude,
                selection_capture::pometodo_selection_settings,
                selection_capture::pometodo_selection_recognize,
                selection_capture::pometodo_selection_save,
                selection_capture::pometodo_selection_append,
                selection_capture::pometodo_selection_translate,
                selection_capture::pometodo_selection_speech,
                selection_capture::pometodo_selection_speech_start,
                selection_capture::pometodo_selection_speech_control,
                selection_capture::pometodo_selection_speech_status,
                selection_capture::pometodo_selection_speech_present,
                selection_shortcut::pometodo_selection_shortcut_get,
                selection_shortcut::pometodo_selection_shortcut_set,
                selection_shortcut::pometodo_selection_shortcut_capture_set,
                smart_arrange::pometodo_smart_arrange_state,
                smart_arrange::pometodo_set_smart_arrange,
                semantic_unavailable::pometodo_semantic_search,
                semantic_unavailable::pometodo_semantic_status,
                semantic_unavailable::pometodo_semantic_prepare,
                clipboard::pometodo_save_clipboard_attachment,
                clipboard::pometodo_import_attachment,
            ];
            move |request: tauri::ipc::Invoke<tauri::Wry>| {
                if safe_exit::is_committing(request.message.webview().app_handle())
                    && !request.message.command().starts_with("pometodo_safe_exit_") {
                    request.resolver.reject("正在安全退出，请稍候");
                    return true;
                }
                #[cfg(feature = "official-services")]
                if request.message.command().starts_with("pometodo_feedback_") {
                    return feedback::handle(request);
                }
                #[cfg(feature = "official-services")]
                if request.message.command().starts_with("pometodo_official_") {
                    return official::handle(request);
                }
                #[cfg(feature = "official-services")]
                if request.message.command().starts_with("pometodo_sync_") {
                    return sync_client::handle(request);
                }
                shared(request)
            }
        })
        .build(tauri::generate_context!())
        .expect("PomeTodo 无法启动")
        .run(|app,event|{
            if let tauri::RunEvent::ExitRequested { api,.. }=&event {
                if floating::task_edit_active(app) {
                    api.prevent_exit();
                    if let Some(window)=app.get_webview_window("floating") {let _=window.show();let _=window.set_focus();}
                    return;
                }
            }
            if matches!(event,tauri::RunEvent::Exit){selection_capture::stop(app);}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_left_double_click_opens_main_but_right_click_does_not() {
        assert!(tray_should_show_main(MouseButton::Left, None, true));
        assert!(tray_should_show_main(
            MouseButton::Left,
            Some(MouseButtonState::Up),
            false
        ));
        assert!(!tray_should_show_main(
            MouseButton::Right,
            Some(MouseButtonState::Up),
            false
        ));
        assert!(!tray_should_show_main(MouseButton::Right, None, true));
    }
}
