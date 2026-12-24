use std::ffi::OsString;
use std::sync::Mutex;
use tauri::{Emitter, Manager};

fn allowed_for(test_shell: bool, identifier: &str) -> bool {
    test_shell && identifier == "com.pome.todo.official.local-test"
}

fn requested_scene(args: impl IntoIterator<Item = OsString>) -> Option<String> {
    args.into_iter().find_map(|arg| {
        let scene = arg.to_str()?.strip_prefix("--pometodo-reminder-demo=")?;
        matches!(
            scene,
            "due" | "today" | "overdue" | "tomorrow" | "list" | "off"
        )
        .then(|| scene.to_string())
    })
}

#[derive(Default)]
struct PendingDemo {
    ready: bool,
    scene: Option<String>,
}

impl PendingDemo {
    fn enqueue(&mut self, scene: String) -> Option<String> {
        if self.ready {
            Some(scene)
        } else {
            self.scene = Some(scene);
            None
        }
    }

    fn take_ready(&mut self) -> Option<String> {
        self.ready = true;
        self.scene.take()
    }
}

#[derive(Default)]
pub struct ReminderDemoState(Mutex<PendingDemo>);

fn allowed(app: &tauri::AppHandle) -> bool {
    allowed_for(
        crate::runtime_profile::is_test_shell(),
        &app.config().identifier,
    )
}

pub fn initial_scene(app: &tauri::AppHandle) -> Option<String> {
    allowed(app)
        .then(|| requested_scene(std::env::args_os().skip(1)))
        .flatten()
}

pub fn configure(app: &tauri::AppHandle, scene: Option<String>) {
    app.manage(ReminderDemoState(Mutex::new(PendingDemo {
        ready: false,
        scene,
    })));
}

fn show_floating(app: &tauri::AppHandle, scene: &str) {
    if scene != "off" {
        if let Some(window) = app.get_webview_window("floating") {
            // 验收只唤出浮球，不申请键盘焦点，也不改用户的浮球开关。
            let _ = window.show();
        }
    }
}

/// 单实例回调仍由原生负责；只传固定场景名，不读取任务或创建提醒记录。
pub fn dispatch_args(app: &tauri::AppHandle, args: Vec<String>) -> bool {
    if !allowed(app) {
        return false;
    }
    let Some(scene) = requested_scene(args.into_iter().map(OsString::from)) else {
        return false;
    };
    let Some(state) = app.try_state::<ReminderDemoState>() else {
        return true;
    };
    if let Ok(mut pending) = state.0.lock() {
        if let Some(scene) = pending.enqueue(scene) {
            show_floating(app, &scene);
            let _ = app.emit_to("floating", "pometodo-reminder-demo", &scene);
        }
    }
    true
}

/// 前端先完成事件订阅，再取启动请求，避免窗口初始化之前的事件丢失。
#[tauri::command]
pub fn pometodo_take_reminder_demo(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<String>, String> {
    if !allowed(&app) || window.label() != "floating" {
        return Err("虚构提醒验收仅限官方本机体验版浮球".into());
    }
    let state = app.state::<ReminderDemoState>();
    let mut pending = state.0.lock().map_err(|_| "无法读取虚构提醒验收场景")?;
    let scene = pending.take_ready();
    if let Some(scene) = &scene {
        show_floating(&app, scene);
    }
    Ok(scene)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(items: &[&str]) -> Vec<OsString> {
        items.iter().map(OsString::from).collect()
    }

    #[test]
    fn demo_requires_both_test_shell_build_and_official_test_identity() {
        assert!(allowed_for(true, "com.pome.todo.official.local-test"));
        assert!(!allowed_for(false, "com.pome.todo.official.local-test"));
        assert!(!allowed_for(true, "com.pome.todo"));
        assert!(!allowed_for(true, "com.pome.todo.local-test"));
        assert!(!allowed_for(
            true,
            "com.pome.todo.official.local-test.extra"
        ));
    }

    #[test]
    fn accepts_only_the_six_explicit_scene_arguments() {
        for scene in ["due", "today", "overdue", "tomorrow", "list", "off"] {
            assert_eq!(
                requested_scene(args(&[
                    "--autostart",
                    &format!("--pometodo-reminder-demo={scene}")
                ])),
                Some(scene.to_string())
            );
        }
        for argument in [
            "--pometodo-reminder-demo=all",
            "--pometodo-reminder-demo=",
            "--pometodo-reminder-demo=DUE",
            "--pometodo-reminder-demo",
            "=--pometodo-reminder-demo=due",
            "--pometodo-reminder-demo=due ",
        ] {
            assert_eq!(requested_scene(args(&[argument])), None);
        }
        assert_eq!(requested_scene(args(&[])), None);
    }

    #[test]
    fn startup_scene_waits_for_listener_and_is_taken_only_once() {
        let mut pending = PendingDemo {
            ready: false,
            scene: Some("due".into()),
        };
        assert_eq!(pending.take_ready(), Some("due".into()));
        assert_eq!(pending.take_ready(), None);
        assert_eq!(pending.enqueue("today".into()), Some("today".into()));
        assert_eq!(pending.enqueue("today".into()), Some("today".into()));
    }

    #[test]
    fn requests_before_readiness_keep_only_the_latest_scene() {
        let mut pending = PendingDemo::default();
        assert_eq!(pending.enqueue("due".into()), None);
        assert_eq!(pending.enqueue("tomorrow".into()), None);
        assert_eq!(pending.take_ready(), Some("tomorrow".into()));
    }
}
