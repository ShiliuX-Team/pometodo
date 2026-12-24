use pometodo_core::{
    models::{SyncTask, TodoDraft, TodoStatus},
    store::TodoRepository,
};
use serde_json::{json, Value};

fn items() -> Value {
    json!([{"id":"b","text":"设计","completed":true},{"id":"a","text":"制作","completed":false},{"id":"c","text":"安装","completed":false}])
}
fn create(repo: &mut TodoRepository) -> String {
    let draft: TodoDraft = serde_json::from_value(json!({"customerName":"合成客户","title":"步骤同步夹具","note":"","receivedAt":"2026-10-16T01:00:00Z","attachmentPaths":[],"steps":items()})).unwrap();
    repo.create(draft).unwrap().id
}
fn remote(repo: &TodoRepository, id: &str, steps: Value) -> SyncTask {
    let mut value = serde_json::to_value(repo.get_for_sync(id).unwrap().unwrap()).unwrap();
    value["steps"] = steps;
    value["stepCompletion"] = Value::Null;
    value["updatedAt"] = json!("2040-01-01T00:00:00.000Z");
    serde_json::from_value(value).unwrap()
}

#[test]
fn exports_ordered_content_and_checkmarks_in_the_sync_snapshot() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let id = create(&mut repo);
    let payload = serde_json::to_value(repo.get_for_sync(&id).unwrap().unwrap()).unwrap();
    assert_eq!(payload["steps"], items());
}

#[test]
fn two_devices_keep_order_content_and_progress_and_restore_auto_completion() {
    let mut a = TodoRepository::open_in_memory().unwrap();
    let mut b = TodoRepository::open_in_memory().unwrap();
    let id = create(&mut a);
    b.upsert_from_sync(&a.get_for_sync(&id).unwrap().unwrap())
        .unwrap();
    assert_eq!(
        serde_json::to_value(&b.list().unwrap()[0].steps).unwrap(),
        items()
    );
    let changed = json!([{"id":"c","text":"安装并确认","completed":true},{"id":"b","text":"设计","completed":true},{"id":"a","text":"制作","completed":true}]);
    b.set_steps(
        &id,
        serde_json::from_value(changed.clone()).unwrap(),
        Some("a"),
        None,
    )
    .unwrap();
    a.upsert_from_sync(&b.get_for_sync(&id).unwrap().unwrap())
        .unwrap();
    assert_eq!(a.list().unwrap()[0].status, TodoStatus::Completed);
    assert_eq!(
        serde_json::to_value(&a.list().unwrap()[0].steps).unwrap(),
        changed
    );
    let restored = a.set_status(&id, TodoStatus::Pending).unwrap();
    assert_eq!(restored.status, TodoStatus::InProgress);
    assert_eq!(
        restored.steps.iter().filter(|step| step.completed).count(),
        2
    );
    assert!(
        !restored
            .steps
            .iter()
            .find(|step| step.id == "a")
            .unwrap()
            .completed
    );
    b.upsert_from_sync(&a.get_for_sync(&id).unwrap().unwrap())
        .unwrap();
    assert_eq!(b.list().unwrap()[0].steps, restored.steps);
}

#[test]
fn explicit_empty_remote_list_clears_steps_but_omission_preserves_them() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let id = create(&mut repo);
    let mut old = serde_json::to_value(repo.get_for_sync(&id).unwrap().unwrap()).unwrap();
    old.as_object_mut().unwrap().remove("steps");
    old.as_object_mut().unwrap().remove("stepCompletion");
    old["title"] = json!("旧端只改标题");
    repo.upsert_from_sync(&serde_json::from_value(old).unwrap())
        .unwrap();
    assert_eq!(repo.list().unwrap()[0].steps.len(), 3);
    repo.upsert_from_sync(&remote(&repo, &id, json!([])))
        .unwrap();
    assert!(repo.list().unwrap()[0].steps.is_empty());
}

#[test]
fn invalid_remote_steps_cannot_partially_overwrite_task() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let id = create(&mut repo);
    let before = repo.list().unwrap();
    let invalid = remote(
        &repo,
        &id,
        json!([{"id":"same","text":"甲","completed":false},{"id":"same","text":"乙","completed":true}]),
    );
    assert!(repo.upsert_from_sync(&invalid).is_err());
    assert_eq!(repo.list().unwrap(), before);
}

#[test]
fn a_legacy_download_is_unknown_until_steps_are_explicitly_set_or_received() {
    let mut a = TodoRepository::open_in_memory().unwrap();
    let mut b = TodoRepository::open_in_memory().unwrap();
    let id = create(&mut a);
    let mut old = serde_json::to_value(a.get_for_sync(&id).unwrap().unwrap()).unwrap();
    old.as_object_mut().unwrap().remove("steps");
    old.as_object_mut().unwrap().remove("stepCompletion");
    b.upsert_from_sync(&serde_json::from_value(old).unwrap())
        .unwrap();
    assert!(
        b.get_for_sync(&id).unwrap().unwrap().steps.is_none(),
        "默认空列表不能当作用户清空上传"
    );
    b.upsert_from_sync(&a.get_for_sync(&id).unwrap().unwrap())
        .unwrap();
    assert!(b.get_for_sync(&id).unwrap().unwrap().steps.is_some());
    b.set_steps(&id, vec![], None, None).unwrap();
    assert_eq!(b.get_for_sync(&id).unwrap().unwrap().steps, Some(vec![]));
}

#[test]
fn v10_upgrade_preserves_known_nonempty_steps_and_leaves_legacy_empty_unknown() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v10.sqlite");
    let (known, unknown) = {
        let mut repo = TodoRepository::open(&path).unwrap();
        let known = create(&mut repo);
        let mut task = serde_json::to_value(repo.get_for_sync(&known).unwrap().unwrap()).unwrap();
        task["id"] = json!("unknown");
        task.as_object_mut().unwrap().remove("steps");
        task.as_object_mut().unwrap().remove("stepCompletion");
        repo.upsert_from_sync(&serde_json::from_value(task).unwrap())
            .unwrap();
        (known, "unknown")
    };
    let conn = rusqlite::Connection::open(&path).unwrap();
    let has_known: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('todo_tasks') WHERE name='steps_known')",
            [],
            |row| row.get(0),
        )
        .unwrap();
    if has_known {
        conn.execute_batch("ALTER TABLE todo_tasks DROP COLUMN steps_known;")
            .unwrap();
    }
    conn.execute_batch("PRAGMA user_version=10;").unwrap();
    drop(conn);
    let repo = TodoRepository::open(&path).unwrap();
    assert!(repo.get_for_sync(&known).unwrap().unwrap().steps.is_some());
    assert!(repo.get_for_sync(unknown).unwrap().unwrap().steps.is_none());
    assert!(std::fs::read_dir(dir.path())
        .unwrap()
        .flatten()
        .any(|entry| entry
            .file_name()
            .to_string_lossy()
            .starts_with("pometodo-before-steps-sync-v11-")));
}

#[test]
fn explicit_clear_and_unknown_provenance_survive_backup_restore() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let id = create(&mut repo);
    repo.set_steps(&id, vec![], None, None).unwrap();
    let records = repo.backup_records().unwrap();
    assert_eq!(records[0].steps_known, Some(true));
    let mut restored = TodoRepository::open_in_memory().unwrap();
    restored
        .replace_backup_records(&records, &Default::default())
        .unwrap();
    assert_eq!(
        restored.get_for_sync(&id).unwrap().unwrap().steps,
        Some(vec![])
    );
    let mut old = serde_json::to_value(&records).unwrap();
    old[0].as_object_mut().unwrap().remove("stepsKnown");
    restored
        .replace_backup_records(
            &serde_json::from_value::<Vec<_>>(old).unwrap(),
            &Default::default(),
        )
        .unwrap();
    assert!(restored.get_for_sync(&id).unwrap().unwrap().steps.is_none());
}

#[test]
fn zip_v4_restores_the_explicit_empty_sync_state() {
    use std::io::Read;
    let dir = tempfile::tempdir().unwrap();
    let target = tempfile::tempdir().unwrap();
    let mut storage = pometodo_core::local::LocalStorage::open(dir.path()).unwrap();
    let id = create(&mut storage.repo);
    storage.repo.set_steps(&id, vec![], None, None).unwrap();
    let archive = dir.path().join("clear.zip");
    pometodo_core::backup::export_backup(&storage, &archive).unwrap();
    let mut zip = zip::ZipArchive::new(std::fs::File::open(&archive).unwrap()).unwrap();
    let mut raw = String::new();
    zip.by_name("tasks.json")
        .unwrap()
        .read_to_string(&mut raw)
        .unwrap();
    assert_eq!(serde_json::from_str::<Value>(&raw).unwrap()["version"], 7);
    let prepared = pometodo_core::backup::prepare_backup(&archive).unwrap();
    let mut restored = pometodo_core::local::LocalStorage::open(target.path()).unwrap();
    pometodo_core::backup::import_backup(&mut restored, prepared).unwrap();
    assert_eq!(
        restored.repo.get_for_sync(&id).unwrap().unwrap().steps,
        Some(vec![])
    );
}
