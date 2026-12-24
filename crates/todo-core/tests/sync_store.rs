//! 云同步数据层隔离验收：只使用内存库与虚构任务，不接触真实数据目录。

use pometodo_core::models::{SyncTask, TodoStatus};
use pometodo_core::store::TodoRepository;

#[test]
fn sync_watermarks_and_scope_commit_atomically_or_all_rollback() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("synthetic.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    repo.set_sync_markers(&[
        ("sync_last_push_at", "a-time"),
        ("sync_pull_cursor", "a-cursor"),
        ("sync_cursor_scope", "a"),
    ])
    .unwrap();
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch("CREATE TRIGGER reject_scope BEFORE INSERT ON app_preferences WHEN NEW.key='sync_cursor_scope' BEGIN SELECT RAISE(ABORT, 'synthetic scope failure'); END;").unwrap();
    assert!(repo
        .set_sync_markers(&[
            ("sync_last_push_at", "b-time"),
            ("sync_pull_cursor", "b-cursor"),
            ("sync_cursor_scope", "b")
        ])
        .is_err());
    assert_eq!(
        repo.sync_marker("sync_last_push_at").unwrap().as_deref(),
        Some("a-time")
    );
    assert_eq!(
        repo.sync_marker("sync_pull_cursor").unwrap().as_deref(),
        Some("a-cursor")
    );
    assert_eq!(
        repo.sync_marker("sync_cursor_scope").unwrap().as_deref(),
        Some("a")
    );
    assert!(repo
        .set_sync_markers(&[("sync_last_push_at", "b-time"), ("unknown", "bad")])
        .is_err());
    assert_eq!(
        repo.sync_marker("sync_last_push_at").unwrap().as_deref(),
        Some("a-time")
    );
}

#[test]
fn remote_unknown_creation_stays_unknown_and_metadata_fill_preserves_business_revision() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let original = sample_task(
        "b5269017-d0cd-4f84-80cf-08b0194dff51",
        "2026-09-19T02:00:00.000Z",
        3,
    );
    repo.upsert_from_sync(&original).unwrap();
    assert_eq!(repo.list().unwrap()[0].created_at, "");
    assert_eq!(
        serde_json::to_value(repo.get_for_sync(&original.id).unwrap().unwrap()).unwrap()
            ["createdAt"],
        serde_json::Value::Null
    );
    let mut value = serde_json::to_value(&original).unwrap();
    value["createdAt"] = serde_json::json!("2026-09-17T01:00:00.000Z");
    let known: SyncTask = serde_json::from_value(value).unwrap();
    repo.upsert_from_sync(&known).unwrap();
    let saved = repo.get_for_sync(&original.id).unwrap().unwrap();
    assert_eq!(
        serde_json::to_value(&saved).unwrap()["createdAt"],
        "2026-09-17T01:00:00.000Z"
    );
    assert_eq!(saved.updated_at, original.updated_at);
    assert_eq!(saved.version, 3);
    repo.upsert_from_sync(&original).unwrap();
    assert_eq!(
        repo.list().unwrap()[0].created_at,
        "2026-09-17T01:00:00.000Z"
    );
    let mut canonical = serde_json::to_value(&known).unwrap();
    canonical["createdAt"] = serde_json::json!("2026-09-16T01:00:00.000Z");
    repo.upsert_from_sync(&serde_json::from_value(canonical).unwrap())
        .unwrap();
    assert_eq!(
        repo.list().unwrap()[0].created_at,
        "2026-09-16T01:00:00.000Z",
        "云端规范时间收敛旧PC导入的不同日期"
    );
}

#[test]
fn unknown_creation_survives_backup_validation_and_restore() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let mut original = sample_task(
        "b5269017-d0cd-4f84-80cf-08b0194dff51",
        "2026-09-19T02:00:00.000Z",
        3,
    );
    original.attachment_ids.clear();
    repo.upsert_from_sync(&original).unwrap();
    let records = repo.backup_records().unwrap();
    assert_eq!(records[0].created_at, "");
    pometodo_core::store::validate_backup_records(&records).unwrap();
    let mut restored = TodoRepository::open_in_memory().unwrap();
    restored
        .replace_backup_records(&records, &Default::default())
        .unwrap();
    assert_eq!(restored.list().unwrap()[0].created_at, "");
}

fn sample_task(id: &str, updated_at: &str, version: i64) -> SyncTask {
    SyncTask {
        workflow: None,
        repeat: None,
        repeat_completion: None,
        repeat_source_id: None,
        steps: None,
        step_completion: None,
        created_at: None,
        id: id.to_string(),
        customer_name: "客户甲".into(),
        category: "工作".into(),
        title: "交付初稿".into(),
        note: "备注内容".into(),
        status: TodoStatus::Pending,
        received_at: "2026-09-19T01:00:00.000Z".into(),
        start_at: None,
        due_at: Some("2026-09-20T00:00:00.000Z".into()),
        reminder_at: None,
        reminder_revision: 0,
        urgent_at: None,
        waiting_at: None,
        completed_at: None,
        archived_at: None,
        deleted_at: None,
        attachment_ids: vec!["att-1".into()],
        version,
        updated_at: updated_at.into(),
    }
}

#[test]
fn upsert_inserts_new_task_visible_in_normal_list() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = sample_task("t1", "2026-09-19T02:00:00.000Z", 3);
    repo.upsert_from_sync(&task).unwrap();

    let listed = repo.list().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, "t1");
    assert_eq!(listed[0].title, "交付初稿");
    assert_eq!(listed[0].category, "工作");
    assert_eq!(listed[0].attachment_paths, vec!["att-1".to_string()]);

    let synced = repo.get_for_sync("t1").unwrap().unwrap();
    assert_eq!(synced.version, 3);
    assert_eq!(synced.updated_at, "2026-09-19T02:00:00.000Z");
}

#[test]
fn upsert_update_keeps_remote_version_without_local_increment() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    repo.upsert_from_sync(&sample_task("t1", "2026-09-19T02:00:00.000Z", 3))
        .unwrap();
    repo.upsert_from_sync(&sample_task("t1", "2026-09-19T05:00:00.000Z", 7))
        .unwrap();

    let synced = repo.get_for_sync("t1").unwrap().unwrap();
    // 同步写入不叠加本地 version+1 规则，保持远端值。
    assert_eq!(synced.version, 7);
    assert_eq!(synced.updated_at, "2026-09-19T05:00:00.000Z");
}

#[test]
fn tombstoned_task_hidden_from_list_but_kept_for_sync() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let mut deleted = sample_task("t1", "2026-09-19T06:00:00.000Z", 4);
    deleted.deleted_at = Some("2026-09-19T06:00:00.000Z".into());
    repo.upsert_from_sync(&deleted).unwrap();

    assert!(repo.list().unwrap().is_empty());
    assert!(repo.list_all().unwrap().is_empty());
    let synced = repo.get_for_sync("t1").unwrap().unwrap();
    assert!(synced.deleted_at.is_some());
    assert_eq!(synced.version, 4);
}

#[test]
fn list_for_sync_filters_by_changed_since_including_tombstones() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    repo.upsert_from_sync(&sample_task("t-old", "2026-09-18T00:00:00.000Z", 1))
        .unwrap();
    repo.upsert_from_sync(&sample_task("t-new", "2026-09-19T08:00:00.000Z", 2))
        .unwrap();
    let mut deleted = sample_task("t-del", "2026-09-19T09:00:00.000Z", 2);
    deleted.deleted_at = Some("2026-09-19T09:00:00.000Z".into());
    repo.upsert_from_sync(&deleted).unwrap();

    // 首次开启：无游标时全量（含删除墓碑）。
    let all = repo.list_for_sync(None).unwrap();
    assert_eq!(all.len(), 3);

    // 增量：只取该时刻之后修改的任务，按修改时间排序。
    let since = repo
        .list_for_sync(Some("2026-09-19T00:00:00.000Z"))
        .unwrap();
    let ids: Vec<&str> = since.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, vec!["t-new", "t-del"]);
}

#[test]
fn local_write_after_sync_still_increments_version() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    repo.upsert_from_sync(&sample_task("t1", "2026-09-19T02:00:00.000Z", 3))
        .unwrap();
    let task = repo.list().unwrap().remove(0);
    let draft = pometodo_core::models::TodoDraft {
        repeat: None,
        steps: None,
        completed_step_id: None,
        customer_name: task.customer_name.clone(),
        category: task.category.clone(),
        title: "改过的标题".into(),
        note: task.note.clone(),
        received_at: task.received_at.clone(),
        start_at: None,
        due_at: task.due_at.clone(),
        reminder_at: None,
        attachment_paths: task.attachment_paths.clone(),
    };
    let updated = repo.update("t1", draft).unwrap();
    let synced = repo.get_for_sync("t1").unwrap().unwrap();
    assert_eq!(
        synced.version, 4,
        "同步写入后的本地编辑仍走本地版本递增规则"
    );
    // 本地编辑刷新时间戳（不与固定值比较：真实时钟可能早于测试夹具的虚构时间）。
    assert_ne!(synced.updated_at, "2026-09-19T02:00:00.000Z");
    assert_eq!(updated.title, "改过的标题");
}

#[test]
fn sync_markers_round_trip_and_reject_unknown_keys() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    assert_eq!(repo.sync_marker("sync_last_push_at").unwrap(), None);
    repo.set_sync_marker("sync_last_push_at", Some("2026-09-19T02:00:00.000Z"))
        .unwrap();
    assert_eq!(
        repo.sync_marker("sync_last_push_at").unwrap().as_deref(),
        Some("2026-09-19T02:00:00.000Z")
    );
    repo.set_sync_marker("sync_pull_cursor", Some("42"))
        .unwrap();
    repo.set_sync_marker("sync_pull_cursor", None).unwrap();
    assert_eq!(repo.sync_marker("sync_pull_cursor").unwrap(), None);
    assert!(repo.sync_marker("evil_key").is_err());
    assert!(repo.set_sync_marker("evil_key", Some("x")).is_err());
}
