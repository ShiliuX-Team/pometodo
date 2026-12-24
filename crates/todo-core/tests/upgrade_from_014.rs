//! 0.1.4 真实形态的老库（`user_version = 2`）升到当前 schema 的回归。
//!
//! 线上 0.1.4 的库里就是 v2：主程序二进制里只搜得到 `PRAGMA user_version = 2`。
//! 这条测的是"老用户升级"那一刻，故意补上 `data_reliability.rs` 那条 v2 用例没覆盖的
//! 三样：带附件的任务、删除墓碑、以及 0.1.4 那份完整设置 JSON。

use pometodo_core::{local::LocalStorage, models::TodoStatus};
use rusqlite::Connection;
use std::{fs, path::Path};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nsynthetic-014-attachment";
const ATTACHMENT_ID: &str = "11111111-1111-4111-8111-111111111111";

/// 0.1.4 那份 `AppSettings` 的原样 JSON（camelCase、`deny_unknown_fields`）：
/// 故意不含新版才有的字段，用来证明"缺字段自动补默认"而不是升级报错。
const LEGACY_APP_SETTINGS: &str = concat!(
    r#"{"theme":"dark","startWithWindows":false,"startMinimized":false,"floatingBallEnabled":true,"#,
    r#""closeAction":"tray","dailyReminderEnabled":true,"dailyReminderTime":"09:30","#,
    r#""quickDueOptions":[{"label":"明天","days":1}],"aiProvider":"deepseek"}"#
);

/// 按 0.1.4 的落盘形状造一份 profile：库名、附件目录名、建表语句逐字照抄当时的代码。
fn write_legacy_v2_profile(profile: &Path) {
    let attachments = profile.join("attachments");
    fs::create_dir_all(&attachments).unwrap();
    fs::write(attachments.join(format!("{ATTACHMENT_ID}.png")), PNG).unwrap();

    let sql = "CREATE TABLE todo_tasks (
                id TEXT PRIMARY KEY,
                customer_name TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL CHECK(length(trim(title)) > 0),
                note TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL CHECK(status IN ('pending','in_progress','completed')),
                received_at TEXT NOT NULL, due_at TEXT, urgent_at TEXT, completed_at TEXT,
                attachment_paths TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1
            );
            CREATE INDEX idx_todo_visible ON todo_tasks(deleted_at, status, updated_at);
            CREATE TABLE app_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO todo_tasks(id, customer_name, title, note, status, received_at, due_at, urgent_at, completed_at, attachment_paths, created_at, updated_at, deleted_at, version)
            VALUES
              ('2b1c9d3e-7f64-4a58-9a3d-5e2f8c41d6b0', '旧数据客户', '升级后要还在的活任务', '两行\n备注', 'in_progress',
               '2026-09-01T08:00:00Z', '2026-09-03T18:00:00Z', '2026-09-02T09:00:00Z', NULL,
               '[\"11111111-1111-4111-8111-111111111111\"]',
               '2026-09-01T08:00:00Z', '2026-09-02T09:00:00Z', NULL, 1),
              ('7d0f4a19-3c52-4e77-8b21-9a6d0f2c5e13', '旧数据客户', '升级前就被删掉的任务', '', 'pending',
               '2026-08-20T08:00:00Z', NULL, NULL, NULL, '[]',
               '2026-08-20T08:00:00Z', '2026-08-21T08:00:00Z', '2026-08-21T08:00:00Z', 4);
            INSERT INTO app_preferences(key, value) VALUES ('app_settings', '__LEGACY_SETTINGS__'), ('theme', 'dark');
            PRAGMA user_version = 2;"
        .replace("__LEGACY_SETTINGS__", LEGACY_APP_SETTINGS);

    Connection::open(profile.join("pometodo.sqlite"))
        .unwrap()
        .execute_batch(&sql)
        .unwrap();
}

#[test]
fn legacy_014_profile_upgrades_without_losing_attachments_tombstones_or_settings() {
    let temp = tempfile::tempdir().unwrap();
    let profile = temp.path().join("profile");
    write_legacy_v2_profile(&profile);

    let mut storage = LocalStorage::open(&profile).unwrap();

    // 活任务原样还在，字段与附件引用都没变；库里存的是附件文件名，字节仍在附件目录。
    let live = storage.repo.list().unwrap();
    assert_eq!(live.len(), 1, "升级后列表里只应有那条活任务");
    assert_eq!(live[0].id, "2b1c9d3e-7f64-4a58-9a3d-5e2f8c41d6b0");
    assert_eq!(live[0].title, "升级后要还在的活任务");
    assert_eq!(live[0].customer_name, "旧数据客户");
    assert_eq!(live[0].note, "两行\n备注");
    assert_eq!(live[0].attachment_paths, vec![ATTACHMENT_ID.to_string()]);
    assert_eq!(
        fs::read(
            profile
                .join("attachments")
                .join(format!("{ATTACHMENT_ID}.png"))
        )
        .unwrap(),
        PNG,
        "升级不该动附件目录里的字节"
    );

    // 新加的列全是"没启用"语义：没归档、没排提醒、没分类、没开始时间、没待回复。
    assert_eq!(live[0].archived_at, None);
    assert_eq!(live[0].reminder_at, None);
    assert_eq!(live[0].reminder_revision, 0);
    assert_eq!(live[0].category, "");
    assert_eq!(live[0].start_at, None);
    assert_eq!(live[0].waiting_at, None);

    // 墓碑没被清掉、也没复活成正常任务。日常列表本来就不含已删（list_all 的口径是
    // "含归档、不含已删"），所以要看备份视图与同步视图这两个"全量"入口。
    assert_eq!(
        storage.repo.list_all().unwrap().len(),
        1,
        "已删任务不该出现在日常列表"
    );
    let tombstone = storage
        .repo
        .backup_records()
        .unwrap()
        .into_iter()
        .find(|record| record.task.id == "7d0f4a19-3c52-4e77-8b21-9a6d0f2c5e13")
        .expect("删除墓碑必须留在库里，等备份与同步带走");
    assert!(tombstone.deleted_at.is_some());
    assert_eq!(tombstone.version, 4);
    let synced = storage.repo.list_for_sync(None).unwrap();
    assert!(
        synced
            .iter()
            .any(|task| task.id == "7d0f4a19-3c52-4e77-8b21-9a6d0f2c5e13"),
        "增量同步首轮要能把墓碑一起带上去，否则另一台机器会把它复活"
    );

    // 0.1.4 那份设置 JSON 读得通，缺的新字段按默认补上。
    let settings = storage.repo.settings().unwrap();
    assert_eq!(settings.theme, "dark");
    assert!(!settings.start_with_windows);
    assert_eq!(settings.close_action, "tray");
    assert_eq!(settings.daily_reminder_time, "09:30");
    assert_eq!(settings.quick_due_options.len(), 1);
    assert_eq!(settings.ai_provider, "deepseek");
    assert_eq!(settings.customer_label, "客户");
    assert!(
        settings.floating_ball_edge_hide,
        "老配置缺这项时应默认开＝与升级前行为一致"
    );

    // 升级后正常写一次：版本号照常递增，说明老行没被当成"来自更新版本"卡住。
    let before_version = storage
        .repo
        .get_for_sync("2b1c9d3e-7f64-4a58-9a3d-5e2f8c41d6b0")
        .unwrap()
        .unwrap()
        .version;
    let done = storage
        .repo
        .set_status(
            "2b1c9d3e-7f64-4a58-9a3d-5e2f8c41d6b0",
            TodoStatus::Completed,
        )
        .unwrap();
    assert!(done.completed_at.is_some());
    assert_eq!(
        storage
            .repo
            .get_for_sync("2b1c9d3e-7f64-4a58-9a3d-5e2f8c41d6b0")
            .unwrap()
            .unwrap()
            .version,
        before_version + 1
    );

    drop(storage);
    let version: i64 = Connection::open(profile.join("pometodo.sqlite"))
        .unwrap()
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    // v8 追加语义向量边表（todo_tasks 一列未动），老库升级后版本顺延到 8。
    assert_eq!(version, 14);

    // 重开一次：仍是同一份数据，且不会被"数据来自较新版本"挡在门外。
    let reopened = LocalStorage::open(&profile).unwrap();
    assert_eq!(reopened.repo.list().unwrap().len(), 1);
    assert_eq!(
        reopened.repo.backup_records().unwrap().len(),
        2,
        "重开后墓碑仍在"
    );
}
