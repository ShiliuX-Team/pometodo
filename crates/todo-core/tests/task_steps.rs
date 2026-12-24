use pometodo_core::{
    models::{TodoDraft, TodoStatus},
    store::TodoRepository,
};
use serde_json::{json, Value};
use std::io::Read;

fn steps(done: usize) -> Value {
    json!((0..3)
        .map(|i| json!({"id":format!("s{}",i+1),"text":format!("步骤{}",i+1),"completed":i<done}))
        .collect::<Vec<_>>())
}
fn draft(items: Value, trigger: Option<&str>) -> TodoDraft {
    serde_json::from_value(
        json!({"customerName":"虚构客户","title":"三步交付","note":"",
        "receivedAt":"2026-10-15T01:00:00Z","dueAt":null,"attachmentPaths":[],
        "steps":items,"completedStepId":trigger}),
    )
    .unwrap()
}

#[test]
fn checked_steps_start_tasks_in_every_step_save_path() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let created = repo.create(draft(steps(1), None)).unwrap();
    assert_eq!(created.status, TodoStatus::InProgress);
    let edited = repo.create(draft(steps(0), None)).unwrap();
    assert_eq!(edited.status, TodoStatus::Pending);
    let edited = repo
        .update(&edited.id, draft(steps(1), Some("s1")))
        .unwrap();
    assert_eq!(edited.status, TodoStatus::InProgress);
    let checked = repo.create(draft(steps(0), None)).unwrap();
    let checked = repo
        .set_steps(
            &checked.id,
            serde_json::from_value(steps(1)).unwrap(),
            Some("s1"),
            None,
        )
        .unwrap();
    assert_eq!(checked.status, TodoStatus::InProgress);
    assert!(checked.completed_at.is_none());
    let unchecked = repo
        .set_steps(
            &checked.id,
            serde_json::from_value(steps(0)).unwrap(),
            None,
            None,
        )
        .unwrap();
    assert_eq!(
        unchecked.status,
        TodoStatus::InProgress,
        "取消勾选不自动倒退任务状态"
    );
}

#[test]
fn step_start_failure_rolls_back_the_check() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let task = repo.create(draft(steps(0), None)).unwrap();
    rusqlite::Connection::open(&path).unwrap().execute_batch("CREATE TRIGGER reject_start BEFORE UPDATE OF status ON todo_tasks WHEN NEW.status='in_progress' BEGIN SELECT RAISE(ABORT,'synthetic start failure'); END;").unwrap();
    assert!(repo
        .set_steps(
            &task.id,
            serde_json::from_value(steps(1)).unwrap(),
            Some("s1"),
            None
        )
        .is_err());
    assert_eq!(repo.list().unwrap()[0], task);
}

#[test]
fn upgrading_v9_repairs_only_active_started_tasks_and_preserves_a_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let partial = repo.create(draft(steps(1), None)).unwrap();
    let all_checked = repo.create(draft(steps(3), None)).unwrap();
    let untouched = repo.create(draft(steps(0), None)).unwrap();
    let completed = repo.create(draft(steps(1), None)).unwrap();
    repo.set_status(&completed.id, TodoStatus::Completed)
        .unwrap();
    let archived = repo.create(draft(steps(1), None)).unwrap();
    repo.archive(&archived.id).unwrap();
    let deleted = repo.create(draft(steps(1), None)).unwrap();
    repo.delete(&deleted.id).unwrap();
    let blank = repo.create(draft(steps(0), None)).unwrap();
    drop(repo);
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute("UPDATE todo_tasks SET status='pending',updated_at='2026-10-15T00:00:00Z' WHERE id IN (?1,?2,?3,?4)", [&partial.id,&all_checked.id,&archived.id,&deleted.id]).unwrap();
    db.execute("UPDATE todo_tasks SET steps='[{\"id\":\"blank\",\"text\":\"  \",\"completed\":true}]' WHERE id=?1", [&blank.id]).unwrap();
    db.execute_batch("ALTER TABLE todo_tasks DROP COLUMN steps_known;PRAGMA user_version=9;")
        .unwrap();
    let before: Vec<(String, String, i64)> = db
        .prepare("SELECT id,updated_at,version FROM todo_tasks ORDER BY id")
        .unwrap()
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    drop(db);
    let mut repo = TodoRepository::open(&path).unwrap();
    let tasks = repo.list().unwrap();
    for id in [&partial.id, &all_checked.id] {
        let saved = tasks.iter().find(|task| &task.id == id).unwrap();
        assert_eq!(saved.status, TodoStatus::InProgress);
        assert_ne!(saved.updated_at, "2026-10-15T00:00:00Z");
    }
    assert_eq!(
        tasks
            .iter()
            .find(|task| task.id == partial.id)
            .unwrap()
            .steps,
        partial.steps
    );
    assert_eq!(
        tasks
            .iter()
            .find(|task| task.id == untouched.id)
            .unwrap()
            .status,
        TodoStatus::Pending
    );
    assert_eq!(
        tasks
            .iter()
            .find(|task| task.id == completed.id)
            .unwrap()
            .status,
        TodoStatus::Completed
    );
    assert_eq!(
        tasks
            .iter()
            .find(|task| task.id == blank.id)
            .unwrap()
            .status,
        TodoStatus::Pending
    );
    assert_eq!(repo.list_archived().unwrap()[0].status, TodoStatus::Pending);
    let backups: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("pometodo-before-steps-start-v10-")
        })
        .collect();
    assert_eq!(backups.len(), 1);
    let snapshot = rusqlite::Connection::open(backups[0].path()).unwrap();
    assert_eq!(
        snapshot
            .pragma_query_value::<i64, _>(None, "user_version", |row| row.get(0))
            .unwrap(),
        9
    );
    assert_eq!(
        snapshot
            .query_row::<String, _, _>(
                "SELECT status FROM todo_tasks WHERE id=?1",
                [&partial.id],
                |row| row.get(0)
            )
            .unwrap(),
        "pending"
    );
    let db = rusqlite::Connection::open(&path).unwrap();
    for (id, updated_at, version) in before {
        let after: (String, i64) = db
            .query_row(
                "SELECT updated_at,version FROM todo_tasks WHERE id=?1",
                [&id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        if id == partial.id || id == all_checked.id {
            assert_eq!(after.1, version + 1);
        } else {
            assert_eq!(after, (updated_at, version));
        }
    }
    // 升级只做一次，不覆盖之后用户明确的“撤回到未开始”。
    repo.set_status(&partial.id, TodoStatus::Pending).unwrap();
    drop(repo);
    assert_eq!(
        TodoRepository::open(&path)
            .unwrap()
            .list()
            .unwrap()
            .iter()
            .find(|task| task.id == partial.id)
            .unwrap()
            .status,
        TodoStatus::Pending
    );
}

#[test]
fn v9_start_repair_failure_keeps_original_records_and_schema() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let task = repo.create(draft(steps(1), None)).unwrap();
    drop(repo);
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("UPDATE todo_tasks SET status='pending';PRAGMA user_version=9;CREATE TRIGGER reject_start BEFORE UPDATE OF status ON todo_tasks WHEN NEW.status='in_progress' BEGIN SELECT RAISE(ABORT,'synthetic upgrade failure');END;").unwrap();
    assert!(TodoRepository::open(&path).is_err());
    assert_eq!(
        db.pragma_query_value::<i64, _>(None, "user_version", |row| row.get(0))
            .unwrap(),
        9
    );
    assert_eq!(
        db.query_row::<String, _, _>(
            "SELECT status FROM todo_tasks WHERE id=?1",
            [task.id],
            |row| row.get(0)
        )
        .unwrap(),
        "pending"
    );
}

#[test]
fn stores_steps_and_reads_them_after_reopening() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let task = repo.create(draft(steps(1), None)).unwrap();
    assert_eq!(serde_json::to_value(&task).unwrap()["steps"], steps(1));
    drop(repo);
    assert_eq!(
        serde_json::to_value(TodoRepository::open(&path).unwrap().list().unwrap()[0].clone())
            .unwrap()["steps"],
        steps(1)
    );
}

#[test]
fn last_checked_step_completes_and_reopen_retains_progress_and_prior_status() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = repo.create(draft(steps(2), None)).unwrap();
    repo.set_status(&task.id, TodoStatus::InProgress).unwrap();
    let completed = repo.update(&task.id, draft(steps(3), Some("s3"))).unwrap();
    assert_eq!(completed.status, TodoStatus::Completed);
    assert!(completed.completed_at.is_some());
    let restored = repo.set_status(&task.id, TodoStatus::Pending).unwrap();
    assert_eq!(restored.status, TodoStatus::InProgress);
    assert_eq!(serde_json::to_value(restored).unwrap()["steps"], steps(2));
}

#[test]
fn deleting_unfinished_step_does_not_complete_task() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = repo.create(draft(steps(2), None)).unwrap();
    let mut remaining = steps(2).as_array().unwrap().clone();
    remaining.pop();
    let saved = repo
        .update(&task.id, draft(json!(remaining), None))
        .unwrap();
    assert_eq!(saved.status, TodoStatus::InProgress);
    assert_eq!(
        serde_json::to_value(saved).unwrap()["steps"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn old_edit_payload_preserves_steps_and_old_task_defaults_to_empty() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = repo.create(draft(steps(1), None)).unwrap();
    let mut old = serde_json::to_value(draft(steps(0), None)).unwrap();
    old.as_object_mut().unwrap().remove("steps");
    old["title"] = json!("只编辑标题");
    let saved = repo
        .update(&task.id, serde_json::from_value(old.clone()).unwrap())
        .unwrap();
    assert_eq!(serde_json::to_value(saved).unwrap()["steps"], steps(1));
    let created = repo.create(serde_json::from_value(old).unwrap()).unwrap();
    assert_eq!(serde_json::to_value(created).unwrap()["steps"], json!([]));
}

#[test]
fn backup_restore_keeps_auto_completion_and_can_undo_it() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = repo.create(draft(steps(3), Some("s3"))).unwrap();
    let records = repo.backup_records().unwrap();
    let mut restored = TodoRepository::open_in_memory().unwrap();
    restored
        .replace_backup_records(&records, &Default::default())
        .unwrap();
    let task = restored.set_status(&task.id, TodoStatus::Pending).unwrap();
    assert_eq!(serde_json::to_value(task).unwrap()["steps"], steps(2));
}

#[test]
fn old_remote_edits_keep_local_steps_and_remote_reopen_clears_completion_record() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = repo.create(draft(steps(1), None)).unwrap();
    let mut remote = repo.get_for_sync(&task.id).unwrap().unwrap();
    remote.workflow = None;
    remote.title = "来自旧端的新标题".into();
    remote.steps = None;
    remote.step_completion = None;
    repo.upsert_from_sync(&remote).unwrap();
    assert_eq!(
        serde_json::to_value(repo.list().unwrap()[0].clone()).unwrap()["steps"],
        steps(1)
    );
    repo.update(&task.id, draft(steps(3), Some("s3"))).unwrap();
    remote.status = TodoStatus::Pending;
    remote.completed_at = None;
    repo.upsert_from_sync(&remote).unwrap();
    assert_eq!(
        serde_json::to_value(repo.list().unwrap()[0].clone()).unwrap()["steps"],
        steps(2)
    );
    repo.backup_records().unwrap();
}

#[test]
fn stale_or_invalid_step_write_does_not_change_task() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = repo.create(draft(steps(2), None)).unwrap();
    let invalid = serde_json::from_value(
        json!([{"id":"s1","text":"甲","completed":true},{"id":"s1","text":"乙","completed":true}]),
    )
    .unwrap();
    assert!(repo.set_steps(&task.id, invalid, Some("s1"), None).is_err());
    let next = serde_json::from_value(steps(3)).unwrap();
    assert!(repo
        .set_steps(&task.id, next, Some("s3"), Some("stale"))
        .is_err());
    assert_eq!(repo.list().unwrap()[0], task);
}

#[test]
fn completion_failure_rolls_back_last_step() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let task = repo.create(draft(steps(2), None)).unwrap();
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("CREATE TRIGGER reject_complete BEFORE UPDATE OF status ON todo_tasks WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;").unwrap();
    assert!(repo
        .set_steps(
            &task.id,
            serde_json::from_value(steps(3)).unwrap(),
            Some("s3"),
            None
        )
        .is_err());
    assert_eq!(repo.list().unwrap()[0], task);
}

#[test]
fn terminal_task_edit_cannot_overwrite_steps_or_undo_record() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = repo.create(draft(steps(2), None)).unwrap();
    repo.set_status(&task.id, TodoStatus::InProgress).unwrap();
    let completed = repo.update(&task.id, draft(steps(3), Some("s3"))).unwrap();
    assert!(repo.update(&task.id, draft(steps(0), None)).is_err());
    assert_eq!(repo.list().unwrap()[0], completed);
    let mut text_only = draft(steps(3), None);
    text_only.title = "终态只改文字".into();
    let edited = repo.update(&task.id, text_only).unwrap();
    assert_eq!(edited.step_completion, completed.step_completion);
    repo.set_status(&task.id, TodoStatus::Pending).unwrap();
    let held = repo.archive(&task.id).unwrap();
    assert!(repo.update(&task.id, draft(steps(0), None)).is_err());
    assert_eq!(repo.list_archived().unwrap()[0], held);
}

#[test]
fn exported_steps_backup_has_a_new_version_and_restores_all_steps() {
    let dir = tempfile::tempdir().unwrap();
    let mut storage = pometodo_core::local::LocalStorage::open(dir.path()).unwrap();
    storage.repo.create(draft(steps(3), Some("s3"))).unwrap();
    let archive = dir.path().join("steps.zip");
    pometodo_core::backup::export_backup(&storage, &archive).unwrap();
    let mut zip = zip::ZipArchive::new(std::fs::File::open(&archive).unwrap()).unwrap();
    let mut bytes = Vec::new();
    zip.by_name("tasks.json")
        .unwrap()
        .read_to_end(&mut bytes)
        .unwrap();
    let manifest: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(
        manifest["version"],
        json!(7),
        "旧端必须拒绝此备份，不能静默丢掉步骤"
    );
    let prepared = pometodo_core::backup::prepare_backup(&archive).unwrap();
    let other = tempfile::tempdir().unwrap();
    let mut restored = pometodo_core::local::LocalStorage::open(other.path()).unwrap();
    pometodo_core::backup::import_backup(&mut restored, prepared).unwrap();
    let task = restored.repo.list().unwrap()[0].clone();
    assert_eq!(serde_json::to_value(&task).unwrap()["steps"], steps(3));
    let reopened = restored
        .repo
        .set_status(&task.id, TodoStatus::Pending)
        .unwrap();
    assert_eq!(serde_json::to_value(reopened).unwrap()["steps"], steps(2));
}

#[test]
fn upgrading_a_saved_database_keeps_a_readable_pre_upgrade_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("pometodo.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    repo.create(draft(json!([]), None)).unwrap();
    drop(repo);
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch("ALTER TABLE todo_tasks DROP COLUMN steps_known;ALTER TABLE todo_tasks DROP COLUMN steps;ALTER TABLE todo_tasks DROP COLUMN step_completion;PRAGMA user_version=8;").unwrap();
    drop(conn);
    let repo = TodoRepository::open(&path).unwrap();
    assert_eq!(repo.list().unwrap().len(), 1);
    let backups: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("pometodo-before-steps-v9-")
                && entry.path().extension().is_some_and(|e| e == "sqlite")
        })
        .collect();
    assert_eq!(backups.len(), 1);
    let before = rusqlite::Connection::open(backups[0].path()).unwrap();
    assert_eq!(
        before
            .pragma_query_value::<i64, _>(None, "user_version", |r| r.get(0))
            .unwrap(),
        8
    );
    assert_eq!(
        before
            .query_row::<i64, _, _>("SELECT count(*) FROM todo_tasks", [], |r| r.get(0))
            .unwrap(),
        1
    );
}
