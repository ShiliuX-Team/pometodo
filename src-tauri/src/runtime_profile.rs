/// This checkout is not a production variant. Keep all official mutation routes off by default.
pub const COMMUNITY_PREVIEW: bool = true;

pub fn is_test_shell() -> bool {
    option_env!("POMETODO_TEST_SHELL") == Some("1")
}

fn data_leaf_for(test_shell: bool, debug: bool) -> &'static str {
    if test_shell {
        "data"
    } else if debug {
        "development"
    } else {
        "data"
    }
}

pub fn data_leaf() -> &'static str {
    if COMMUNITY_PREVIEW { "community-preview-data" } else { data_leaf_for(is_test_shell(), cfg!(debug_assertions)) }
}

pub fn autostart_name() -> &'static str { if COMMUNITY_PREVIEW { return "PomeTodo Community Preview"; }
    if is_test_shell() {
        "PomeTodo Local Test"
    } else if cfg!(debug_assertions) {
        "PomeTodo Development"
    } else {
        "PomeTodo"
    }
}

fn allow_autostart_for(test_shell: bool, requested: bool) -> Result<(), String> {
    if test_shell && requested {
        // 说清为什么拦：验收壳每轮都会被新候选覆盖，注册开机项会指到一个已被替换的文件。
        Err(
            "体验版不加入开机启动：这个程序每轮验收都会被替换，开机项会指到一个已被换掉的文件。"
                .into(),
        )
    } else {
        Ok(())
    }
}

pub fn allow_autostart(requested: bool) -> Result<(), String> {
    if COMMUNITY_PREVIEW && requested { return Err("开源预审版不加入开机启动".into()); }
    allow_autostart_for(is_test_shell(), requested)
}

fn require_updates_for(test_shell: bool) -> Result<(), String> {
    if test_shell {
        Err("本地测试版不连接正式更新渠道".into())
    } else {
        Ok(())
    }
}

pub fn require_updates() -> Result<(), String> {
    if COMMUNITY_PREVIEW { return Err("开源预审版不连接官方自动更新，请手动下载适用的版本".into()); }
    require_updates_for(is_test_shell())
}

fn isolation_smoke_requested_for(
    test_shell: bool,
    args: impl IntoIterator<Item = std::ffi::OsString>,
) -> bool {
    test_shell
        && args
            .into_iter()
            .any(|arg| arg == "--pometodo-isolation-smoke")
}

pub fn isolation_smoke_requested(args: impl IntoIterator<Item = std::ffi::OsString>) -> bool {
    isolation_smoke_requested_for(is_test_shell(), args)
}

#[cfg(test)]
mod tests {
    use super::*;
    use pometodo_core::{local::LocalStorage, models::TodoDraft};

    #[test]
    fn community_preview_has_distinct_identity_and_allows_no_production_updates() {
        let config = include_str!("../tauri.conf.json");
        assert!(config.contains("com.pome.todo.community-preview"));
        assert!(!config.contains("\"com.pome.todo\""));
        assert_eq!(data_leaf(), "community-preview-data");
        assert_eq!(autostart_name(), "PomeTodo Community Preview");
        assert!(allow_autostart(true).is_err());
        assert!(allow_autostart(false).is_ok());
        assert!(require_updates().is_err());
    }

    #[test]
    fn test_shell_always_uses_its_identity_data_leaf() {
        assert_eq!(data_leaf_for(true, false), "data");
        assert_eq!(data_leaf_for(true, true), "data");
        assert_eq!(data_leaf_for(false, true), "development");
        assert_eq!(data_leaf_for(false, false), "data");
    }

    #[test]
    fn test_shell_blocks_autostart_and_production_updates() {
        assert!(allow_autostart_for(true, true).is_err());
        assert!(allow_autostart_for(true, false).is_ok());
        assert!(allow_autostart_for(false, true).is_ok());
        assert!(require_updates_for(true).is_err());
        assert!(require_updates_for(false).is_ok());
    }

    #[test]
    fn isolation_smoke_argument_requires_the_test_shell_build() {
        let args = |items: &[&str]| {
            items
                .iter()
                .map(std::ffi::OsString::from)
                .collect::<Vec<_>>()
        };
        assert!(isolation_smoke_requested_for(
            true,
            args(&["--pometodo-isolation-smoke"])
        ));
        assert!(!isolation_smoke_requested_for(
            false,
            args(&["--pometodo-isolation-smoke"])
        ));
        assert!(!isolation_smoke_requested_for(true, args(&["--autostart"])));
    }

    #[test]
    fn synthetic_test_task_never_changes_the_production_profile() {
        let root = tempfile::tempdir().unwrap();
        let production = root.path().join("com.pome.todo").join("data");
        let test_shell = root
            .path()
            .join("com.pome.todo.local-test")
            .join(data_leaf_for(true, false));
        std::fs::create_dir_all(&production).unwrap();
        let sentinel = production.join("formal-profile-sentinel.txt");
        std::fs::write(&sentinel, b"formal-unchanged").unwrap();

        let mut storage = LocalStorage::open(&test_shell).unwrap();
        storage
            .repo
            .create(TodoDraft {
                repeat: None,
                steps: None,
                completed_step_id: None,
                customer_name: "虚构客户".into(),
                category: String::new(),
                title: "B 批隔离任务".into(),
                note: "只存在于临时测试身份".into(),
                received_at: "2026-09-16T00:00:00Z".into(),
                start_at: None,
                due_at: Some("2026-09-17T00:00:00Z".into()),
                reminder_at: None,
                attachment_paths: vec![],
            })
            .unwrap();

        assert_eq!(storage.repo.list().unwrap()[0].title, "B 批隔离任务");
        assert_eq!(std::fs::read(&sentinel).unwrap(), b"formal-unchanged");
        assert_eq!(std::fs::read_dir(&production).unwrap().count(), 1);
        assert!(test_shell.join("pometodo.sqlite").exists());
    }
}
