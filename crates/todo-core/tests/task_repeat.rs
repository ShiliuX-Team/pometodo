use chrono::{Duration, Local, SecondsFormat};
use pometodo_core::{
    models::{TodoDraft, TodoStatus},
    store::TodoRepository,
};
use serde_json::{json, Value};

fn draft(rule: Value) -> TodoDraft {
    let now = Local::now();
    serde_json::from_value(json!({
        "customerName":"虚构来源", "category":"测试", "title":"周期任务", "note":"保留备注",
        "receivedAt":now.to_rfc3339_opts(SecondsFormat::Millis, true),
        "startAt":(now-Duration::hours(2)).to_rfc3339(),
        "dueAt":now.to_rfc3339(), "reminderAt":(now-Duration::minutes(10)).to_rfc3339(),
        "attachmentPaths":[], "steps":[{"id":"first","text":"检查","completed":false}],
        "repeat":rule
    }))
    .unwrap()
}

fn rule() -> Value {
    json!({"unit":"day","interval":3,"anchor":Local::now().date_naive().to_string(),
        "weekdays":[],"monthDay":1,"until":null,"mode":"completion"})
}

#[test]
fn repeat_rule_is_persisted_and_old_draft_omission_preserves_it() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = repo.create(draft(rule())).unwrap();
    assert_eq!(serde_json::to_value(&task).unwrap()["repeat"], rule());
    let mut edit = serde_json::to_value(draft(rule())).unwrap();
    edit.as_object_mut().unwrap().remove("repeat");
    let edited = repo
        .update(&task.id, serde_json::from_value(edit).unwrap())
        .unwrap();
    assert_eq!(serde_json::to_value(edited).unwrap()["repeat"], rule());
}

#[test]
fn completing_repeating_task_creates_one_reset_child_and_retries_are_idempotent() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    let tasks = repo.list().unwrap();
    assert_eq!(tasks.len(), 2);
    let child = tasks.iter().find(|task| task.id != parent.id).unwrap();
    assert_eq!(child.status, TodoStatus::Pending);
    assert_eq!(child.title, parent.title);
    assert_eq!(child.note, parent.note);
    assert!(!child.steps[0].completed);
    assert!(child.completed_at.is_none());
    assert_eq!(
        serde_json::to_value(child).unwrap()["repeatSourceId"],
        parent.id
    );
}

#[test]
fn undo_retracts_only_untouched_child_and_can_complete_again() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    assert_eq!(repo.list().unwrap().len(), 2);
    repo.set_status(&parent.id, TodoStatus::Pending).unwrap();
    assert_eq!(repo.list().unwrap().len(), 1);
    repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    assert_eq!(repo.list().unwrap().len(), 2);
}

#[test]
fn fixed_week_without_weekdays_and_end_before_current_due_are_rejected() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let mut weekly = rule();
    weekly["unit"] = "week".into();
    weekly["mode"] = "fixed".into();
    assert!(repo.create(draft(weekly)).is_err());
    let mut ending = rule();
    ending["until"] = Local::now().date_naive().to_string().into();
    let mut input = draft(ending);
    input.due_at = Some((Local::now() + Duration::days(1)).to_rfc3339());
    assert!(repo.create(input).is_err());
}

#[test]
fn edited_child_blocks_undo_without_modifying_either_task() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    let child = repo
        .list()
        .unwrap()
        .into_iter()
        .find(|t| t.id != parent.id)
        .unwrap();
    repo.set_status(&child.id, TodoStatus::InProgress).unwrap();
    let before = repo.backup_records().unwrap();
    assert!(repo
        .set_status(&parent.id, TodoStatus::Pending)
        .unwrap_err()
        .contains("下一次"));
    assert_eq!(
        serde_json::to_value(repo.backup_records().unwrap()).unwrap(),
        serde_json::to_value(before).unwrap()
    );
}

#[test]
fn steps_and_reminder_completion_generate_children_in_their_existing_transactions() {
    use pometodo_core::models::ReminderAction;
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    let mut steps = parent.steps.clone();
    steps[0].completed = true;
    let done = repo
        .set_steps(&parent.id, steps, Some("first"), Some(&parent.updated_at))
        .unwrap();
    assert_eq!(repo.list().unwrap().len(), 2);
    assert!(done.step_completion.is_some());
    let reopened = repo.set_status(&parent.id, TodoStatus::Pending).unwrap();
    assert!(!reopened.steps[0].completed);
    assert_eq!(repo.list().unwrap().len(), 1);
    repo.set_status(&parent.id, TodoStatus::InProgress).unwrap();
    let now = Local::now().fixed_offset();
    let events = repo.claim_due_reminders(now).unwrap();
    let event = events.iter().find(|r| r.task_id == parent.id).unwrap();
    repo.handle_reminder(&event.instance_id, ReminderAction::Complete, now)
        .unwrap();
    repo.handle_reminder(&event.instance_id, ReminderAction::Complete, now)
        .unwrap();
    assert_eq!(repo.list().unwrap().len(), 2);
}

#[test]
fn old_sync_completion_backfills_once_and_old_sync_reopen_retracts_child() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    let mut remote = repo.get_for_sync(&parent.id).unwrap().unwrap();
    remote.workflow = None;
    remote.repeat = None;
    remote.repeat_completion = None;
    remote.status = TodoStatus::Completed;
    remote.completed_at = Some(Local::now().to_rfc3339());
    remote.reminder_at = None;
    remote.version += 1;
    repo.upsert_from_sync(&remote).unwrap();
    assert_eq!(repo.list().unwrap().len(), 2);
    assert!(repo.list().unwrap().iter().all(|t| t.reminder_at.is_some()));
    let mut reopen = repo.get_for_sync(&parent.id).unwrap().unwrap();
    reopen.workflow = None;
    reopen.repeat = None;
    reopen.repeat_completion = None;
    reopen.status = TodoStatus::Pending;
    reopen.completed_at = None;
    reopen.reminder_at = None;
    reopen.version += 1;
    repo.upsert_from_sync(&reopen).unwrap();
    assert_eq!(repo.list().unwrap().len(), 1);
    assert!(repo.list().unwrap()[0].repeat_completion.is_none());
    assert!(repo.list().unwrap()[0].reminder_at.is_some());
}

#[test]
fn repeat_zip_and_explicit_clear_provenance_round_trip() {
    use pometodo_core::{
        backup::{export_backup, import_backup, prepare_backup},
        local::LocalStorage,
    };
    let source = tempfile::tempdir().unwrap();
    let target = tempfile::tempdir().unwrap();
    let mut storage = LocalStorage::open(source.path()).unwrap();
    let parent = storage.repo.create(draft(rule())).unwrap();
    storage
        .repo
        .set_status(&parent.id, TodoStatus::Completed)
        .unwrap();
    let archive = source.path().join("repeat.zip");
    export_backup(&storage, &archive).unwrap();
    let mut destination = LocalStorage::open(target.path()).unwrap();
    import_backup(&mut destination, prepare_backup(&archive).unwrap()).unwrap();
    assert_eq!(destination.repo.list().unwrap().len(), 2);
    destination
        .repo
        .set_status(&parent.id, TodoStatus::Pending)
        .unwrap();
    let mut clear = draft(Value::Null);
    clear.steps = None;
    destination.repo.update(&parent.id, clear).unwrap();
    let sync =
        serde_json::to_value(destination.repo.get_for_sync(&parent.id).unwrap().unwrap()).unwrap();
    assert!(sync.get("repeat").is_some());
    assert!(sync["repeat"].is_null());
    let second = target.path().join("clear.zip");
    export_backup(&destination, &second).unwrap();
    import_backup(&mut storage, prepare_backup(&second).unwrap()).unwrap();
    let sync =
        serde_json::to_value(storage.repo.get_for_sync(&parent.id).unwrap().unwrap()).unwrap();
    assert!(sync.get("repeat").is_some());
    assert!(sync["repeat"].is_null());
}

#[test]
fn two_undo_redo_rounds_reuse_child_identity_and_rebuild_reminders() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let mut input = draft(rule());
    input.attachment_paths = vec![format!("{}.pdf", uuid::Uuid::new_v4())];
    let parent = repo.create(input).unwrap();
    let mut child_id = None;
    let mut previous_version = 0;
    for _ in 0..3 {
        let done = repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
        let record = done.repeat_completion.as_ref().unwrap();
        if let Some(id) = &child_id {
            assert_eq!(&record.child_id, id);
        } else {
            child_id = Some(record.child_id.clone());
        }
        assert!(record.child_version > previous_version);
        previous_version = record.child_version;
        let child = repo
            .list()
            .unwrap()
            .into_iter()
            .find(|t| t.id == record.child_id)
            .unwrap();
        assert_eq!(child.attachment_paths, parent.attachment_paths);
        assert!(child.reminder_at.is_some());
        let at =
            chrono::DateTime::parse_from_rfc3339(child.reminder_at.as_deref().unwrap()).unwrap();
        let events = repo.claim_due_reminders(at).unwrap();
        assert_eq!(events.iter().filter(|r| r.task_id == child.id).count(), 1);
        let child_synced = repo.get_for_sync(&child.id).unwrap().unwrap();
        let parent_synced = repo.get_for_sync(&parent.id).unwrap().unwrap();
        repo.upsert_from_sync(&child_synced).unwrap();
        repo.upsert_from_sync(&parent_synced).unwrap();
        assert_eq!(
            repo.get_for_sync(&child.id).unwrap().unwrap().version,
            record.child_version
        );
        repo.set_status(&parent.id, TodoStatus::Pending).unwrap();
        assert!(repo
            .get_for_sync(&child.id)
            .unwrap()
            .unwrap()
            .deleted_at
            .is_some());
        assert_eq!(repo.list().unwrap().len(), 1);
        assert!(repo
            .outstanding_reminders()
            .unwrap()
            .iter()
            .all(|r| r.task_id != child.id));
    }
}

#[test]
fn source_collision_and_child_write_failure_roll_back_the_parent_and_last_step() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("pometodo.sqlite");
    let mut repo = TodoRepository::open(&db).unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    let sql = rusqlite::Connection::open(&db).unwrap();
    sql.execute_batch("CREATE TRIGGER reject_child BEFORE INSERT ON todo_tasks WHEN NEW.repeat_source_id IS NOT NULL BEGIN SELECT RAISE(ABORT,'synthetic child failure'); END;").unwrap();
    let mut steps = parent.steps.clone();
    steps[0].completed = true;
    assert!(repo
        .set_steps(&parent.id, steps, Some("first"), None)
        .is_err());
    assert_eq!(repo.list().unwrap(), vec![parent.clone()]);
    sql.execute_batch("DROP TRIGGER reject_child;").unwrap();
    let child_id = pometodo_core::repeat::child_id(&parent.id).unwrap();
    let mut other_input = draft(Value::Null);
    other_input.reminder_at = None;
    let other = repo.create(other_input).unwrap();
    sql.execute(
        "UPDATE todo_tasks SET id=?2 WHERE id=?1",
        rusqlite::params![other.id, child_id],
    )
    .unwrap();
    assert!(repo
        .set_status(&parent.id, TodoStatus::Completed)
        .unwrap_err()
        .contains("冲突"));
    assert_eq!(
        repo.get_for_sync(&parent.id).unwrap().unwrap().status,
        TodoStatus::Pending
    );
}

#[test]
fn utc_storage_keeps_local_wall_time_and_millisecond_date_offsets() {
    use chrono::{TimeZone, Timelike};
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let original = Local
        .from_local_datetime(
            &Local::now()
                .date_naive()
                .and_hms_milli_opt(0, 7, 12, 345)
                .unwrap(),
        )
        .earliest()
        .unwrap();
    let mut input = draft(rule());
    input.due_at = Some(
        original
            .with_timezone(&chrono::Utc)
            .to_rfc3339_opts(SecondsFormat::Millis, true),
    );
    input.start_at = Some(
        (original - Duration::milliseconds(7_200_125)).to_rfc3339_opts(SecondsFormat::Millis, true),
    );
    input.reminder_at = Some(
        (original - Duration::milliseconds(660_789)).to_rfc3339_opts(SecondsFormat::Millis, true),
    );
    let parent = repo.create(input).unwrap();
    repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    let child = repo
        .list()
        .unwrap()
        .into_iter()
        .find(|t| t.id != parent.id)
        .unwrap();
    assert!(child.due_at.as_deref().unwrap().ends_with('Z'));
    assert!(child.start_at.as_deref().unwrap().ends_with('Z'));
    assert!(child.reminder_at.as_deref().unwrap().ends_with('Z'));
    let due = chrono::DateTime::parse_from_rfc3339(child.due_at.as_deref().unwrap())
        .unwrap()
        .with_timezone(&Local);
    assert_eq!(
        (
            due.hour(),
            due.minute(),
            due.second(),
            due.timestamp_subsec_millis()
        ),
        (0, 7, 12, 345)
    );
    assert_eq!(
        due.date_naive(),
        Local::now().date_naive() + Duration::days(3)
    );
    assert_eq!(
        (due.fixed_offset()
            - chrono::DateTime::parse_from_rfc3339(child.start_at.as_deref().unwrap()).unwrap())
        .num_milliseconds(),
        7_200_125
    );
    assert_eq!(
        (due.fixed_offset()
            - chrono::DateTime::parse_from_rfc3339(child.reminder_at.as_deref().unwrap()).unwrap())
        .num_milliseconds(),
        660_789
    );
}

#[test]
fn local_v12_upgrade_saves_complete_zip_and_online_snapshot_before_schema_v13() {
    use pometodo_core::local::LocalStorage;
    let dir = tempfile::tempdir().unwrap();
    let mut storage = LocalStorage::open(dir.path()).unwrap();
    let task = storage.repo.create(draft(Value::Null)).unwrap();
    drop(storage);
    let previous_snapshots: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .filter_map(Result::ok)
        .map(|e| e.path())
        .collect();
    let path = dir.path().join("pometodo.sqlite");
    let sql = rusqlite::Connection::open(&path).unwrap();
    sql.execute_batch("DROP INDEX idx_todo_repeat_source;ALTER TABLE todo_tasks DROP COLUMN repeat;ALTER TABLE todo_tasks DROP COLUMN repeat_completion;ALTER TABLE todo_tasks DROP COLUMN repeat_source_id;ALTER TABLE todo_tasks DROP COLUMN repeat_known;PRAGMA user_version=12;").unwrap();
    drop(sql);
    let storage = LocalStorage::open(dir.path()).unwrap();
    assert_eq!(storage.repo.list().unwrap()[0].id, task.id);
    let backups: Vec<_> = std::fs::read_dir(storage.backup_directory())
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("pometodo-before-repeat-v13-")
        })
        .collect();
    assert_eq!(backups.len(), 1);
    assert_eq!(
        pometodo_core::backup::prepare_backup(&backups[0].path())
            .unwrap()
            .task_count(),
        1
    );
    let snapshots: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .filter_map(Result::ok)
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("pometodo-before-repeat-v13-")
                && !previous_snapshots.contains(&e.path())
        })
        .collect();
    assert_eq!(snapshots.len(), 1);
    assert_eq!(
        rusqlite::Connection::open(snapshots[0].path())
            .unwrap()
            .pragma_query_value::<i64, _>(None, "user_version", |r| r.get(0))
            .unwrap(),
        12
    );
    drop(storage);
    assert_eq!(
        rusqlite::Connection::open(path)
            .unwrap()
            .pragma_query_value::<i64, _>(None, "user_version", |r| r.get(0))
            .unwrap(),
        14
    );
}

#[test]
fn backfilling_an_old_fixed_completion_skips_to_a_future_local_date() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let now = Local::now();
    let mut r = rule();
    r["mode"] = "fixed".into();
    r["interval"] = 1.into();
    r["anchor"] = (now - Duration::days(10)).date_naive().to_string().into();
    let mut input = draft(r);
    input.due_at = Some((now - Duration::days(10)).to_rfc3339());
    let parent = repo.create(input).unwrap();
    let mut remote = repo.get_for_sync(&parent.id).unwrap().unwrap();
    remote.workflow = None;
    remote.repeat = None;
    remote.status = TodoStatus::Completed;
    remote.completed_at = Some((now - Duration::days(9)).to_rfc3339());
    remote.reminder_at = None;
    remote.version += 1;
    repo.upsert_from_sync(&remote).unwrap();
    let child = repo
        .list()
        .unwrap()
        .into_iter()
        .find(|t| t.id != parent.id)
        .unwrap();
    let due = chrono::DateTime::parse_from_rfc3339(child.due_at.as_deref().unwrap())
        .unwrap()
        .with_timezone(&Local);
    assert!(due.date_naive() > now.date_naive());
    let created = chrono::DateTime::parse_from_rfc3339(&child.created_at).unwrap();
    assert!((created - now.fixed_offset()).num_seconds().abs() < 10);
}

#[test]
fn old_sync_cannot_clear_due_while_preserving_a_repeat_rule() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    let before = serde_json::to_value(repo.backup_records().unwrap()).unwrap();
    let mut remote = repo.get_for_sync(&parent.id).unwrap().unwrap();
    remote.repeat = None;
    remote.due_at = None;
    remote.version += 1;
    assert!(repo
        .upsert_from_sync(&remote)
        .unwrap_err()
        .contains("交付日期"));
    assert_eq!(
        serde_json::to_value(repo.backup_records().unwrap()).unwrap(),
        before
    );
    let mut bare = draft(Value::Null);
    bare.due_at = None;
    bare.reminder_at = None;
    let bare = repo.create(bare).unwrap();
    let mut incoming = repo.get_for_sync(&bare.id).unwrap().unwrap();
    incoming.repeat = Some(Some(serde_json::from_value(rule()).unwrap()));
    assert!(repo.fill_sync_repeat(&incoming).is_err());
    let mut record = repo
        .backup_records()
        .unwrap()
        .into_iter()
        .find(|r| r.task.id == bare.id)
        .unwrap();
    record.task.repeat = Some(serde_json::from_value(rule()).unwrap());
    assert!(pometodo_core::store::validate_backup_records(&[record]).is_err());
}

#[test]
fn last_occurrence_without_child_keeps_reminder_configuration_for_undo() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let mut r = rule();
    r["until"] = Local::now().date_naive().to_string().into();
    let parent = repo.create(draft(r)).unwrap();
    let done = repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    assert_eq!(repo.list().unwrap().len(), 1);
    assert!(done.repeat_completion.is_none());
    assert_eq!(done.reminder_at, parent.reminder_at);
    assert!(done.reminder_next_at.is_none());
    assert!(repo
        .claim_due_reminders(Local::now().fixed_offset())
        .unwrap()
        .is_empty());
    let undone = repo.set_status(&parent.id, TodoStatus::Pending).unwrap();
    assert_eq!(undone.reminder_at, parent.reminder_at);
    assert!(undone.reminder_revision > parent.reminder_revision);
    assert_eq!(
        repo.claim_due_reminders(Local::now().fixed_offset())
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn old_sync_last_completion_and_reopen_preserve_reminder_without_a_child() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let mut r = rule();
    r["until"] = Local::now().date_naive().to_string().into();
    let parent = repo.create(draft(r)).unwrap();
    let mut remote = repo.get_for_sync(&parent.id).unwrap().unwrap();
    remote.workflow = None;
    remote.repeat = None;
    remote.status = TodoStatus::Completed;
    remote.completed_at = Some(Local::now().to_rfc3339());
    remote.reminder_at = None;
    remote.version += 1;
    repo.upsert_from_sync(&remote).unwrap();
    let done = repo.list().unwrap().remove(0);
    assert_eq!(done.reminder_at, parent.reminder_at);
    assert!(done.repeat_completion.is_none());
    let mut remote = repo.get_for_sync(&parent.id).unwrap().unwrap();
    remote.workflow = None;
    remote.repeat = None;
    remote.status = TodoStatus::Pending;
    remote.completed_at = None;
    remote.reminder_at = None;
    remote.version += 1;
    repo.upsert_from_sync(&remote).unwrap();
    let undone = repo.list().unwrap().remove(0);
    assert_eq!(undone.reminder_at, parent.reminder_at);
    assert!(undone.reminder_revision > parent.reminder_revision);
    assert_eq!(
        repo.claim_due_reminders(Local::now().fixed_offset())
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn two_sqlite_stores_exchange_parent_child_in_either_order_and_safely_undo() {
    fn transfer(from: &TodoRepository, to: &mut TodoRepository, parent: &str, child_first: bool) {
        let mut records = from.list_for_sync(None).unwrap();
        records.sort_by_key(|task| {
            if child_first {
                task.id == parent
            } else {
                task.id != parent
            }
        });
        for task in records {
            to.upsert_from_sync(&task).unwrap();
        }
    }
    for child_first in [false, true] {
        let a_dir = tempfile::tempdir().unwrap();
        let b_dir = tempfile::tempdir().unwrap();
        let mut a = TodoRepository::open(&a_dir.path().join("a.sqlite")).unwrap();
        let mut b = TodoRepository::open(&b_dir.path().join("b.sqlite")).unwrap();
        let parent = a.create(draft(rule())).unwrap();
        for _ in 0..2 {
            a.set_status(&parent.id, TodoStatus::Completed).unwrap();
            let record = a
                .list()
                .unwrap()
                .into_iter()
                .find(|task| task.id == parent.id)
                .unwrap()
                .repeat_completion
                .unwrap();
            transfer(&a, &mut b, &parent.id, child_first);
            assert_eq!(
                b.get_for_sync(&record.child_id).unwrap().unwrap().version,
                record.child_version
            );
            b.set_status(&parent.id, TodoStatus::Pending).unwrap();
            transfer(&b, &mut a, &parent.id, child_first);
            assert_eq!(a.list().unwrap().len(), 1);
            assert_eq!(b.list().unwrap().len(), 1);
            assert!(a
                .get_for_sync(&record.child_id)
                .unwrap()
                .unwrap()
                .deleted_at
                .is_some());
        }
    }
}

#[test]
fn completed_parent_allows_text_edits_but_rejects_schedule_or_rule_changes() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    let done = repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    let edit = |task: &pometodo_core::models::TodoTask| {
        serde_json::from_value::<TodoDraft>(json!({"customerName":task.customer_name,"category":task.category,"title":"改正文","note":task.note,"receivedAt":task.received_at,"startAt":task.start_at,"dueAt":task.due_at,"reminderAt":task.reminder_at,"attachmentPaths":task.attachment_paths,"repeat":task.repeat})).unwrap()
    };
    repo.update(&parent.id, edit(&done)).unwrap();
    let mut changed = edit(&done);
    changed.due_at = Some((Local::now() + Duration::days(2)).to_rfc3339());
    assert!(repo
        .update(&parent.id, changed)
        .unwrap_err()
        .contains("下一次"));
    let mut changed = edit(&done);
    changed.repeat = Some(None);
    assert!(repo.update(&parent.id, changed).is_err());
    pometodo_core::store::validate_backup_records(&repo.backup_records().unwrap()).unwrap();
}

#[test]
fn broken_attachment_directory_still_allows_plain_tasks_with_explicit_repeat_off() {
    use pometodo_core::local::LocalStorage;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("attachments"), b"blocked directory").unwrap();
    let mut storage = LocalStorage::open(dir.path()).unwrap();
    assert!(storage.attachment_store().is_err());
    let mut input = draft(Value::Null);
    input.steps = None;
    input.reminder_at = None;
    let task = storage.repo.create(input).unwrap();
    assert_eq!(storage.repo.list().unwrap()[0].id, task.id);
    assert!(storage
        .repo
        .create(draft(rule()))
        .unwrap_err()
        .contains("升级"));
}

#[test]
fn canonical_completed_parent_restores_after_a_rejected_local_undo_without_erasing_child_edits() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    let canonical_parent = repo.get_for_sync(&parent.id).unwrap().unwrap();
    let child_id = canonical_parent
        .repeat_completion
        .as_ref()
        .unwrap()
        .child_id
        .clone();
    let mut canonical_child = repo.get_for_sync(&child_id).unwrap().unwrap();
    canonical_child.title = "另一端保留的下一次修改".into();
    canonical_child.version += 1;
    canonical_child.updated_at = (Local::now() + Duration::seconds(1)).to_rfc3339();

    repo.set_status(&parent.id, TodoStatus::Pending).unwrap();
    assert!(repo
        .get_for_sync(&child_id)
        .unwrap()
        .unwrap()
        .deleted_at
        .is_some());
    // Native already checks the pushed snapshot before applying a canonical conflict.
    repo.upsert_from_sync(&canonical_parent).unwrap();
    repo.upsert_from_sync(&canonical_child).unwrap();
    let restored_child = repo.get_for_sync(&child_id).unwrap().unwrap();
    assert_eq!(restored_child.title, canonical_child.title);
    assert!(restored_child.deleted_at.is_none());
    assert_eq!(repo.list().unwrap().len(), 2);
    let before = serde_json::to_value(repo.backup_records().unwrap()).unwrap();
    assert!(repo.set_status(&parent.id, TodoStatus::Pending).is_err());
    assert_eq!(
        serde_json::to_value(repo.backup_records().unwrap()).unwrap(),
        before
    );
}

#[test]
fn canonical_pending_parent_retracts_an_unaccepted_local_child() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    let canonical_parent = repo.get_for_sync(&parent.id).unwrap().unwrap();
    let done = repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    let child_id = done.repeat_completion.unwrap().child_id;
    repo.upsert_from_sync(&canonical_parent).unwrap();
    let restored_parent = repo.get_for_sync(&parent.id).unwrap().unwrap();
    assert_eq!(restored_parent.status, TodoStatus::Pending);
    assert!(restored_parent.repeat_completion.is_none());
    assert_eq!(repo.list().unwrap().len(), 1);
    assert!(repo
        .get_for_sync(&child_id)
        .unwrap()
        .unwrap()
        .deleted_at
        .is_some());
}

#[test]
fn repeat_canonical_recovery_and_body_replay_roll_back_together_on_child_error() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let parent = repo.create(draft(rule())).unwrap();
    repo.set_status(&parent.id, TodoStatus::Completed).unwrap();
    let mut canonical = repo.get_for_sync(&parent.id).unwrap().unwrap();
    let child_id = canonical
        .repeat_completion
        .as_ref()
        .unwrap()
        .child_id
        .clone();
    let mut child = repo.get_for_sync(&child_id).unwrap().unwrap();
    repo.set_status(&parent.id, TodoStatus::Pending).unwrap();
    let before = serde_json::to_value(repo.backup_records().unwrap()).unwrap();
    canonical.title = "安全正文重放".into();
    canonical.version += 2;
    canonical.updated_at = (Local::now() + Duration::seconds(1)).to_rfc3339();
    child.repeat.as_mut().unwrap().as_mut().unwrap().interval = 0;
    assert!(repo.recover_repeat_sync(&canonical, Some(&child)).is_err());
    assert_eq!(
        serde_json::to_value(repo.backup_records().unwrap()).unwrap(),
        before
    );
    child.repeat.as_mut().unwrap().as_mut().unwrap().interval = 1;
    child.title = "云端已编辑下一次".into();
    child.version += 1;
    repo.recover_repeat_sync(&canonical, Some(&child)).unwrap();
    assert_eq!(
        repo.get_for_sync(&parent.id).unwrap().unwrap().title,
        "安全正文重放"
    );
    assert_eq!(
        repo.get_for_sync(&child_id).unwrap().unwrap().title,
        "云端已编辑下一次"
    );
}
