use pometodo_core::{
    backup::{export_backup, import_backup, prepare_backup},
    local::LocalStorage,
    models::{TodoDraft, TodoStatus},
    store::BackupRecord,
};
use std::{collections::BTreeMap, fs, io::Write, path::Path, process::Command};

const PNG_ONE: &[u8] = b"\x89PNG\r\n\x1a\nsynthetic-first-attachment";
const PNG_TWO: &[u8] = b"\x89PNG\r\n\x1a\nsynthetic-second-attachment";

fn draft(title: &str, attachment_paths: Vec<String>) -> TodoDraft {
    TodoDraft {
        repeat: None,
        steps: None,
        completed_step_id: None,
        category: String::new(),
        start_at: None,
        customer_name: "隔离验收客户".into(),
        title: title.into(),
        note: "虚构内容\n第二行与 emoji 🍊".into(),
        received_at: "2026-09-06T09:30:00+08:00".into(),
        due_at: Some("2026-09-08T18:00:00+08:00".into()),
        reminder_at: None,
        attachment_paths,
    }
}

fn records(storage: &LocalStorage) -> serde_json::Value {
    serde_json::to_value(storage.repo.backup_records().unwrap()).unwrap()
}

fn normalize_timestamp_fields(value: &mut serde_json::Value) {
    const TIMESTAMP_FIELDS: &[&str] = &[
        "createdAt",
        "receivedAt",
        "dueAt",
        "updatedAt",
        "urgentAt",
        "completedAt",
        "startedAt",
        "deletedAt",
    ];

    match value {
        serde_json::Value::Object(object) => {
            for (key, child) in object.iter_mut() {
                if TIMESTAMP_FIELDS.contains(&key.as_str()) {
                    if let Some(timestamp) = child.as_str() {
                        let millis = chrono::DateTime::parse_from_rfc3339(timestamp)
                            .unwrap()
                            .timestamp_millis();
                        *child = serde_json::json!(millis);
                    }
                }
                normalize_timestamp_fields(child);
            }
        }
        serde_json::Value::Array(array) => {
            for child in array {
                normalize_timestamp_fields(child);
            }
        }
        _ => {}
    }
}

#[test]
#[ignore = "requires an explicitly authorized formal-profile path"]
fn e2_readonly_formal_snapshot_exports_and_imports_in_isolation() {
    use rusqlite::{backup::Backup, Connection, OpenFlags};
    use std::{collections::BTreeSet, time::Duration};

    let formal_profile = std::env::var_os("POMETODO_E2_PROFILE")
        .map(std::path::PathBuf::from)
        .expect("POMETODO_E2_PROFILE is required");
    assert!(formal_profile.is_absolute());
    let source_db = formal_profile.join("pometodo.sqlite");
    assert!(source_db.is_file());

    let temporary = tempfile::tempdir().unwrap();
    let snapshot_profile = temporary.path().join("readonly-snapshot");
    let snapshot_attachments = snapshot_profile.join("attachments");
    fs::create_dir_all(&snapshot_attachments).unwrap();

    let source = Connection::open_with_flags(
        &source_db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .unwrap();
    assert!(source.is_readonly(rusqlite::DatabaseName::Main).unwrap());
    let snapshot_db = snapshot_profile.join("pometodo.sqlite");
    let mut destination = Connection::open(&snapshot_db).unwrap();
    Backup::new(&source, &mut destination)
        .unwrap()
        .run_to_completion(32, Duration::from_millis(10), None)
        .unwrap();
    drop(destination);
    drop(source);

    let snapshot_read = Connection::open_with_flags(
        &snapshot_db,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .unwrap();
    let mut statement = snapshot_read
        .prepare("SELECT attachment_paths FROM todo_tasks")
        .unwrap();
    let rows = statement
        .query_map([], |row| row.get::<_, String>(0))
        .unwrap();
    let mut attachment_ids = BTreeSet::new();
    for row in rows {
        for id in serde_json::from_str::<Vec<String>>(&row.unwrap()).unwrap() {
            let stem = id.strip_suffix(".png").expect("managed attachment suffix");
            assert!(!id.contains(['/', '\\', ':']));
            uuid::Uuid::parse_str(stem).expect("managed attachment id");
            attachment_ids.insert(id);
        }
    }
    drop(statement);
    drop(snapshot_read);
    for id in &attachment_ids {
        fs::copy(
            formal_profile.join("attachments").join(id),
            snapshot_attachments.join(id),
        )
        .unwrap();
    }

    // All migrations and exports happen against the disposable SQLite backup.
    let snapshot = LocalStorage::open(&snapshot_profile).unwrap();
    let expected = snapshot.repo.backup_records().unwrap();
    let expected_live = expected
        .iter()
        .filter(|record| record.deleted_at.is_none())
        .count();
    let archive = temporary.path().join("formal-export.zip");
    export_backup(&snapshot, &archive).unwrap();
    let prepared = prepare_backup(&archive).unwrap();
    assert_eq!(prepared.task_count(), expected_live);
    assert_eq!(prepared.attachment_count(), attachment_ids.len());

    let mut zip = zip::ZipArchive::new(fs::File::open(&archive).unwrap()).unwrap();
    let names = (0..zip.len())
        .map(|index| zip.by_index(index).unwrap().name().to_string())
        .collect::<Vec<_>>();
    assert!(names
        .iter()
        .all(|name| { name == "tasks.json" || name.starts_with("screenshots/") }));
    assert!(!names.iter().any(|name| {
        name.contains("secret") || name.contains("setting") || name.contains("location")
    }));
    drop(zip);

    let restored_profile = temporary.path().join("fresh-import");
    let mut restored = LocalStorage::open(&restored_profile).unwrap();
    import_backup(&mut restored, prepared).unwrap();
    drop(restored);
    let restored = LocalStorage::open(&restored_profile).unwrap();
    let actual = restored.repo.backup_records().unwrap();
    assert_eq!(actual.len(), expected.len());

    let mut mapped = BTreeMap::new();
    for original in &expected {
        let imported = actual
            .iter()
            .find(|record| record.task.id == original.task.id)
            .expect("every task must survive import");
        assert_eq!(
            imported.task.attachment_paths.len(),
            original.task.attachment_paths.len()
        );
        let mut normalized = imported.clone();
        for (old_id, new_id) in original
            .task
            .attachment_paths
            .iter()
            .zip(&imported.task.attachment_paths)
        {
            if let Some(previous) = mapped.insert(old_id.clone(), new_id.clone()) {
                assert_eq!(previous, *new_id);
            }
            assert_eq!(
                restored
                    .attachment_store()
                    .unwrap()
                    .read_png(new_id)
                    .unwrap(),
                snapshot
                    .attachment_store()
                    .unwrap()
                    .read_png(old_id)
                    .unwrap()
            );
        }
        normalized.task.attachment_paths = original.task.attachment_paths.clone();
        let mut imported_value = serde_json::to_value(normalized).unwrap();
        let mut original_value = serde_json::to_value(original).unwrap();
        normalize_timestamp_fields(&mut imported_value);
        normalize_timestamp_fields(&mut original_value);
        assert_eq!(imported_value, original_value);
    }
    assert_eq!(mapped.len(), attachment_ids.len());

    let pending = actual
        .iter()
        .filter(|record| record.task.status == TodoStatus::Pending)
        .count();
    let active = actual
        .iter()
        .filter(|record| record.task.status == TodoStatus::InProgress)
        .count();
    let completed = actual
        .iter()
        .filter(|record| record.task.status == TodoStatus::Completed)
        .count();
    println!(
        "E2_OK tasks={} attachments={} pending={} active={} completed={}",
        actual.len(),
        attachment_ids.len(),
        pending,
        active,
        completed
    );
}

fn write_zip(path: &Path, files: &[(&str, &[u8])]) {
    let mut zip = zip::ZipWriter::new(fs::File::create(path).unwrap());
    for (name, bytes) in files {
        zip.start_file(*name, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap();
}

#[test]
fn restore_preserves_all_fields_shared_images_and_deleted_metadata_after_reopen() {
    let tmp = tempfile::tempdir().unwrap();
    let source_profile = tmp.path().join("source");
    let target_profile = tmp.path().join("target");
    let mut source = LocalStorage::open(&source_profile).unwrap();
    let one = source
        .attachment_store()
        .unwrap()
        .save_png(PNG_ONE)
        .unwrap();
    let two = source
        .attachment_store()
        .unwrap()
        .save_png(PNG_TWO)
        .unwrap();
    let pending = source
        .repo
        .create(draft("待处理", vec![one.clone(), two.clone(), one.clone()]))
        .unwrap();
    source.repo.set_urgent(&pending.id, true).unwrap();
    let active = source
        .repo
        .create(draft("进行中", vec![two.clone()]))
        .unwrap();
    source
        .repo
        .set_status(&active.id, TodoStatus::InProgress)
        .unwrap();
    let done = source
        .repo
        .create(draft("已完成", vec![one.clone()]))
        .unwrap();
    source
        .repo
        .set_status(&done.id, TodoStatus::Completed)
        .unwrap();
    let mut no_due = draft("已删除且无交付日期", vec![two.clone()]);
    no_due.due_at = None;
    let deleted = source.repo.create(no_due).unwrap();
    source.repo.delete(&deleted.id).unwrap();
    let expected = source.repo.backup_records().unwrap();
    let archive = tmp.path().join("roundtrip.zip");
    export_backup(&source, &archive).unwrap();
    let prepared = prepare_backup(&archive).unwrap();
    assert_eq!(prepared.task_count(), 3);
    assert_eq!(prepared.attachment_count(), 2);

    let mut target = LocalStorage::open(&target_profile).unwrap();
    target.repo.create(draft("恢复前原任务", vec![])).unwrap();
    target.repo.set_theme("dark").unwrap();
    let before = records(&target);
    let safety = import_backup(&mut target, prepared).unwrap();
    drop(target);
    let target = LocalStorage::open(&target_profile).unwrap();
    assert_eq!(target.repo.theme().unwrap(), "dark");
    let restored = target.repo.backup_records().unwrap();
    assert_eq!(restored.len(), expected.len());
    assert_eq!(target.repo.list().unwrap().len(), 3);
    let mut mapped = BTreeMap::new();
    for original in expected {
        let actual = restored
            .iter()
            .find(|r| r.task.id == original.task.id)
            .unwrap();
        assert_eq!(
            actual.task.attachment_paths.len(),
            original.task.attachment_paths.len()
        );
        let mut normalized: BackupRecord = actual.clone();
        for (old_id, new_id) in original
            .task
            .attachment_paths
            .iter()
            .zip(&actual.task.attachment_paths)
        {
            assert_ne!(old_id, new_id);
            if let Some(previous) = mapped.insert(old_id.clone(), new_id.clone()) {
                assert_eq!(previous, *new_id, "共享附件必须映射到同一新文件");
            }
            let original_bytes = source.attachment_store().unwrap().read_png(old_id).unwrap();
            assert_eq!(
                target.attachment_store().unwrap().read_png(new_id).unwrap(),
                original_bytes
            );
        }
        normalized.task.attachment_paths = original.task.attachment_paths.clone();
        let mut actual_value = serde_json::to_value(normalized).unwrap();
        let mut original_value = serde_json::to_value(original).unwrap();
        normalize_timestamp_fields(&mut actual_value);
        normalize_timestamp_fields(&mut original_value);
        assert_eq!(actual_value, original_value);
    }
    assert_eq!(mapped.len(), 2);
    assert_ne!(mapped[&one], mapped[&two]);
    // 导入前副本不仅存在，还能实际恢复到另一份隔离存储。
    let mut recovery = LocalStorage::open(&tmp.path().join("recovery")).unwrap();
    import_backup(&mut recovery, prepare_backup(&safety).unwrap()).unwrap();
    let mut recovery_records = records(&recovery);
    let mut before_records = before;
    normalize_timestamp_fields(&mut recovery_records);
    normalize_timestamp_fields(&mut before_records);
    assert_eq!(recovery_records, before_records);
}

#[test]
fn missing_or_corrupt_backup_images_are_rejected_without_changing_current_records() {
    let tmp = tempfile::tempdir().unwrap();
    let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
    let id = storage
        .attachment_store()
        .unwrap()
        .save_png(PNG_ONE)
        .unwrap();
    storage
        .repo
        .create(draft("原任务", vec![id.clone()]))
        .unwrap();
    let before = records(&storage);
    let mut legacy_records=storage.repo.backup_records().unwrap();
    for record in &mut legacy_records {record.task.workflow=None;}
    let manifest = serde_json::to_vec(&serde_json::json!({
        "format": "pometodo-backup", "version": 1,
        "tasks": legacy_records
    }))
    .unwrap();
    let missing = tmp.path().join("missing.zip");
    write_zip(&missing, &[("tasks.json", &manifest)]);
    let error = prepare_backup(&missing).err().unwrap();
    assert!(error.contains("缺少任务引用的截图"), "{error}");
    let corrupt = tmp.path().join("corrupt.zip");
    let image_name = format!("screenshots/{id}");
    write_zip(
        &corrupt,
        &[("tasks.json", &manifest), (&image_name, b"not-png")],
    );
    assert!(prepare_backup(&corrupt).is_err());
    assert_eq!(records(&storage), before);
    assert_eq!(
        storage.attachment_store().unwrap().read_png(&id).unwrap(),
        PNG_ONE
    );
    assert!(!storage.profile_directory.join("backups").exists());
}

#[test]
fn missing_source_image_is_explicitly_reported_and_preserved_on_restore() {
    use std::io::Read;
    let tmp = tempfile::tempdir().unwrap();
    let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
    let missing = format!("{}.png", uuid::Uuid::new_v4());
    // 直接种入引用来模拟保存后截图被外部移动；没有读取真实文件。
    storage
        .repo
        .create(draft("缺失截图", vec![missing.clone()]))
        .unwrap();
    let before = records(&storage);
    let destination = tmp.path().join("export.zip");
    let report = export_backup(&storage, &destination).unwrap();
    assert_eq!(report.missing_attachment_count, 1);
    assert_eq!(report.attachment_count, 0);
    assert!(destination.exists());
    assert_eq!(records(&storage), before);
    let mut archive = zip::ZipArchive::new(fs::File::open(&destination).unwrap()).unwrap();
    let mut list = String::new();
    archive
        .by_name("缺失附件清单.txt")
        .unwrap()
        .read_to_string(&mut list)
        .unwrap();
    assert!(list.contains(&missing));
    let prepared = prepare_backup(&destination).unwrap();
    assert_eq!(prepared.missing_attachment_count(), 1);
    let mut restored = LocalStorage::open(&tmp.path().join("restored")).unwrap();
    import_backup(&mut restored, prepared).unwrap();
    let task = restored.repo.list().unwrap().remove(0);
    assert_eq!(task.attachment_paths.len(), 1);
    assert_ne!(task.attachment_paths[0], missing);
    assert!(restored
        .attachment_store()
        .unwrap()
        .path_for(&task.attachment_paths[0])
        .is_err());
}

#[test]
fn legacy_wpf_json_and_zip_are_rejected_without_modifying_the_source_or_current_data() {
    let tmp = tempfile::tempdir().unwrap();
    let mut storage = LocalStorage::open(&tmp.path().join("profile")).unwrap();
    storage.repo.create(draft("现有任务", vec![])).unwrap();
    let before = records(&storage);
    // 按只读 TodoSnapshot/TodoItem 源码构造的虚构旧格式，不加载旧数据库。
    let json = serde_json::to_vec(&serde_json::json!({
        "schema_version": 2,
        "Tasks": [{
            "Uuid": "e0c07480-f26f-4f7b-8264-64951b57c1dc",
            "Id": "f951350a-3086-44f9-b095-2b88d198bcf3",
            "CustomerName": "虚构旧客户", "Title": "旧格式任务", "Note": "旧备注",
            "Status": "InProgress", "ReceivedAt": "2026-09-06T09:00:00+08:00",
            "DueAt": null, "CreatedAt": "2026-09-06T09:00:00+08:00",
            "UpdatedAt": "2026-09-06T10:00:00+08:00", "CompletedAt": null,
            "DeletedAt": null, "Version": 2, "ReminderAt": null,
            "NeedsReview": false, "Source": "Screenshot", "Confidence": 0.95,
            "AttachmentPaths": ["C:\\fictional-old\\shot.png"]
        }], "Customers": []
    }))
    .unwrap();
    let json_path = tmp.path().join("todos.json");
    fs::write(&json_path, &json).unwrap();
    assert!(prepare_backup(&json_path).is_err());
    let archive = tmp.path().join("legacy.zip");
    write_zip(
        &archive,
        &[("todos.json", &json), ("screenshots/shot.png", PNG_ONE)],
    );
    let archive_bytes = fs::read(&archive).unwrap();
    let error = prepare_backup(&archive).err().unwrap();
    assert!(error.contains("尚不支持旧 WPF"), "{error}");
    assert_eq!(fs::read(&json_path).unwrap(), json);
    assert_eq!(fs::read(&archive).unwrap(), archive_bytes);
    assert_eq!(records(&storage), before);
}

#[test]
fn committed_data_survives_process_exit_without_dropping_storage() {
    const CHILD_PROFILE: &str = "POMETODO_RELIABILITY_CHILD_PROFILE";
    if let Some(profile) = std::env::var_os(CHILD_PROFILE) {
        let profile = Path::new(&profile);
        let mut storage = LocalStorage::open(profile).unwrap();
        let id = storage
            .attachment_store()
            .unwrap()
            .save_png(PNG_TWO)
            .unwrap();
        let mut input = draft("子进程写入", vec![id]);
        input.due_at = None;
        let task = storage.repo.create(input).unwrap();
        storage
            .repo
            .set_status(&task.id, TodoStatus::InProgress)
            .unwrap();
        storage.repo.set_urgent(&task.id, true).unwrap();
        storage.repo.set_theme("dark").unwrap();
        fs::write(
            profile.join("expected.json"),
            serde_json::to_vec(&records(&storage)).unwrap(),
        )
        .unwrap();
        // 跳过 LocalStorage/SQLite 析构，检验已提交 WAL 的跨进程恢复。
        std::process::exit(0);
    }
    let tmp = tempfile::tempdir().unwrap();
    let profile = tmp.path().join("child-profile");
    let output = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "committed_data_survives_process_exit_without_dropping_storage",
            "--nocapture",
        ])
        .env(CHILD_PROFILE, &profile)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "子进程失败：{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let expected: serde_json::Value =
        serde_json::from_slice(&fs::read(profile.join("expected.json")).unwrap()).unwrap();
    let reopened = LocalStorage::open(&profile).unwrap();
    assert_eq!(records(&reopened), expected);
    assert_eq!(reopened.repo.theme().unwrap(), "dark");
    let current = reopened.repo.list().unwrap();
    assert_eq!(current.len(), 1);
    assert_eq!(current[0].due_at, None);
    assert_eq!(
        reopened
            .attachment_store()
            .unwrap()
            .read_png(&current[0].attachment_paths[0])
            .unwrap(),
        PNG_TWO
    );
}

#[test]
fn sqlite_write_failure_keeps_saved_records_and_caller_draft_recoverable_after_reopen() {
    let tmp = tempfile::tempdir().unwrap();
    let profile = tmp.path().join("profile");
    let mut storage = LocalStorage::open(&profile).unwrap();
    let id = storage
        .attachment_store()
        .unwrap()
        .save_png(PNG_ONE)
        .unwrap();
    let saved = storage
        .repo
        .create(draft("已保存原任务", vec![id.clone()]))
        .unwrap();
    let before = records(&storage);
    let conn = rusqlite::Connection::open(profile.join("pometodo.sqlite")).unwrap();
    conn.execute_batch(
        "CREATE TRIGGER reject_insert BEFORE INSERT ON todo_tasks BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END;
         CREATE TRIGGER reject_update BEFORE UPDATE ON todo_tasks BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END;",
    ).unwrap();
    let retry_input = draft("尚未保存输入", vec![id.clone()]);
    let create_error = storage.repo.create(retry_input.clone()).unwrap_err();
    let edit_error = storage
        .repo
        .update(&saved.id, retry_input.clone())
        .unwrap_err();
    assert!(create_error.contains("本地数据操作失败"), "{create_error}");
    assert!(edit_error.contains("本地数据操作失败"), "{edit_error}");
    assert!(storage
        .repo
        .set_status(&saved.id, TodoStatus::Completed)
        .is_err());
    assert!(storage.repo.set_urgent(&saved.id, true).is_err());
    assert!(storage.repo.delete(&saved.id).is_err());
    assert_eq!(records(&storage), before);
    drop(storage);
    let mut reopened = LocalStorage::open(&profile).unwrap();
    assert_eq!(records(&reopened), before);
    assert_eq!(
        reopened.attachment_store().unwrap().read_png(&id).unwrap(),
        PNG_ONE
    );
    conn.execute_batch("DROP TRIGGER reject_insert; DROP TRIGGER reject_update;")
        .unwrap();
    let retried = reopened.repo.create(retry_input).unwrap();
    assert_eq!(retried.title, "尚未保存输入");
    assert_eq!(retried.attachment_paths, vec![id]);
    assert_eq!(reopened.repo.list().unwrap().len(), 2);
}

/// v2 旧库升级到当前 schema：数据保留、提醒默认关闭、可归档、可恢复。
#[test]
fn v2_database_upgrades_in_place_with_archived_and_reminder_schema() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("legacy.sqlite");
    let conn = rusqlite::Connection::open(&db).unwrap();
    conn.execute_batch(
        "CREATE TABLE todo_tasks (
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
        VALUES ('v2-task-1', '旧数据客户', '旧库任务', '保留备注', 'in_progress', '2026-09-01T08:00:00Z', '2026-09-03T08:00:00Z', NULL, NULL, '[]', '2026-09-01T08:00:00Z', '2026-09-02T08:00:00Z', NULL, 1);
        INSERT INTO app_preferences(key, value) VALUES ('theme', 'dark');
        PRAGMA user_version = 2;",
    )
    .unwrap();
    drop(conn);

    let mut repo = pometodo_core::store::TodoRepository::open(&db).unwrap();
    let tasks = repo.list().unwrap();
    assert_eq!(tasks.len(), 1);
    assert_eq!(tasks[0].id, "v2-task-1");
    assert_eq!(tasks[0].title, "旧库任务");
    assert_eq!(tasks[0].archived_at, None);
    assert_eq!(tasks[0].reminder_at, None);
    assert_eq!(tasks[0].reminder_revision, 0);
    assert_eq!(repo.theme().unwrap(), "dark");
    assert!(repo.archive("v2-task-1").is_ok());
    let archived = repo.list_archived().unwrap();
    assert_eq!(archived.len(), 1);
    assert!(archived[0].archived_at.is_some());
    assert!(repo.list().unwrap().is_empty());
    assert!(repo.restore("v2-task-1").is_ok());
    let restored = repo.list().unwrap();
    assert_eq!(restored.len(), 1);
    assert_eq!(
        restored[0].status,
        pometodo_core::models::TodoStatus::Pending
    );
    assert_eq!(restored[0].customer_name, "旧数据客户");
    drop(repo);

    // 重新打开仍是同一份数据，版本已升级且不会被当成较新数据库拒绝。
    let reopened = pometodo_core::store::TodoRepository::open(&db).unwrap();
    assert_eq!(reopened.list().unwrap().len(), 1);
    let version: i64 = rusqlite::Connection::open(&db)
        .unwrap()
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    // v5 增加任务分类列、v6 增加开始时间列、v7 增加待回复标记列、v8 建语义向量边表；旧库升级后版本顺延。
    assert_eq!(version, 14);
}

#[test]
fn synthetic_profiles_from_empty_to_one_thousand_tasks_survive_reopen_and_backup() {
    let tmp = tempfile::tempdir().unwrap();
    for count in [0usize, 30, 300, 1000] {
        let profile = tmp.path().join(format!("scale-{count}"));
        {
            let mut storage = LocalStorage::open(&profile).unwrap();
            for index in 0..count {
                let mut input = draft(&format!("虚构任务 {index}"), vec![]);
                input.due_at = (index % 4 != 0)
                    .then(|| format!("2026-10-{:02}T18:00:00+08:00", index % 28 + 1));
                input.reminder_at =
                    (index % 20 == 0).then(|| "2030-01-01T09:00:00+08:00".to_string());
                let task = storage.repo.create(input).unwrap();
                if index % 5 == 0 {
                    storage
                        .repo
                        .set_status(&task.id, TodoStatus::InProgress)
                        .unwrap();
                } else if index % 7 == 0 {
                    storage
                        .repo
                        .set_status(&task.id, TodoStatus::Completed)
                        .unwrap();
                }
            }
        }

        let reopened = LocalStorage::open(&profile).unwrap();
        let tasks = reopened.repo.list().unwrap();
        assert_eq!(tasks.len(), count);
        assert_eq!(
            tasks
                .iter()
                .filter(|task| task.reminder_at.is_some())
                .count(),
            count.div_ceil(20)
        );

        if count == 1000 {
            let archive = tmp.path().join("scale-1000.zip");
            export_backup(&reopened, &archive).unwrap();
            let prepared = prepare_backup(&archive).unwrap();
            assert_eq!(prepared.task_count(), count);
            let mut restored = LocalStorage::open(&tmp.path().join("scale-restored")).unwrap();
            import_backup(&mut restored, prepared).unwrap();
            drop(restored);
            let restored = LocalStorage::open(&tmp.path().join("scale-restored")).unwrap();
            assert_eq!(restored.repo.list().unwrap().len(), count);
            assert_eq!(
                restored
                    .repo
                    .list()
                    .unwrap()
                    .iter()
                    .filter(|task| task.reminder_at.is_some())
                    .count(),
                count.div_ceil(20)
            );
        }
    }
}
