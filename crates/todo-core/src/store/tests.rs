use super::*;

#[test]
fn failed_restore_rolls_back_the_delete_and_keeps_preferences() {
    let mut current = TodoRepository::open_in_memory().unwrap();
    let saved = current.create(sample()).unwrap();
    current.set_theme("dark").unwrap();
    let mut source = TodoRepository::open_in_memory().unwrap();
    source.create(sample()).unwrap();
    let records = source.backup_records().unwrap();
    current.conn.execute_batch("CREATE TRIGGER fail_restore BEFORE INSERT ON todo_tasks BEGIN SELECT RAISE(ABORT, 'simulated disk failure'); END;").unwrap();
    assert!(current
        .replace_backup_records(&records, &std::collections::BTreeMap::new())
        .is_err());
    assert_eq!(current.list().unwrap()[0].id, saved.id);
    assert_eq!(current.theme().unwrap(), "dark");
}

fn sample() -> TodoDraft {
    TodoDraft {
        repeat: None,
        steps: None,
        completed_step_id: None,
        category: String::new(),
        customer_name: "示例客户".into(),
        title: "准备示例文档".into(),
        note: "虚构测试内容".into(),
        received_at: "2026-09-06T09:00:00+08:00".into(),
        start_at: None,
        due_at: None,
        reminder_at: None,
        attachment_paths: vec![],
    }
}

#[test]
fn tasks_survive_reopen_with_nullable_due_date() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("todo.sqlite");
    let created = {
        let mut repo = TodoRepository::open(&db).unwrap();
        repo.create(sample()).unwrap()
    };
    let repo = TodoRepository::open(&db).unwrap();
    let tasks = repo.list().unwrap();
    assert_eq!(tasks.len(), 1);
    assert_eq!(tasks[0].id, created.id);
    assert_eq!(tasks[0].customer_name, "示例客户");
    assert_eq!(tasks[0].due_at, None);
    assert_eq!(tasks[0].status, TodoStatus::Pending);
}

#[test]
fn creation_time_is_exposed_and_preserved_through_edits_reopen_and_legacy_backup() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("creation-time.sqlite");
    let mut repo = TodoRepository::open(&db).unwrap();
    let created = repo.create(sample()).unwrap();
    let initial = serde_json::to_value(&created).unwrap();
    let recorded = repo.backup_records().unwrap()[0].created_at.clone();
    assert_eq!(initial["createdAt"], recorded);
    let creation_time = "2026-10-10T01:00:00.123Z";
    repo.conn
        .execute(
            "UPDATE todo_tasks SET created_at=?2 WHERE id=?1",
            params![created.id, creation_time],
        )
        .unwrap();

    let mut edited = sample();
    edited.title = "编辑后的虚构任务".into();
    edited.received_at = "2026-12-01T00:00:00+08:00".into();
    let saved = repo.update(&created.id, edited).unwrap();
    assert_eq!(
        serde_json::to_value(saved).unwrap()["createdAt"],
        creation_time
    );
    let mut backup = serde_json::to_value(repo.backup_records().unwrap()).unwrap();
    // 旧备份只有外层createdAt；恢复时仍以原有持久化创建时间为准。
    backup[0]["task"]
        .as_object_mut()
        .unwrap()
        .remove("createdAt");
    let legacy_records: Vec<BackupRecord> = serde_json::from_value(backup).unwrap();
    repo.replace_backup_records(&legacy_records, &std::collections::BTreeMap::new())
        .unwrap();
    drop(repo);
    let reopened = TodoRepository::open(&db).unwrap();
    let tasks = reopened.list().unwrap();
    assert_eq!(
        serde_json::to_value(&tasks[0]).unwrap()["createdAt"],
        creation_time
    );
    assert_eq!(
        reopened.backup_records().unwrap()[0].created_at,
        creation_time
    );
}

#[test]
fn required_fields_and_invalid_dates_do_not_create_rows() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    // 客户为选填：空白客户会保留为空字符串并正常建任务。
    let mut draft = sample();
    draft.customer_name = "  ".into();
    let created_without_customer = repo.create(draft).unwrap();
    assert_eq!(created_without_customer.customer_name, "");
    let mut draft = sample();
    draft.title = "\n".into();
    assert!(repo.create(draft).is_err());
    let mut draft = sample();
    draft.due_at = Some("明天".into());
    assert!(repo.create(draft).is_err());
    // 仅空客户任务入库。
    assert_eq!(repo.list().unwrap().len(), 1);
}

#[test]
fn waiting_mark_is_independent_from_status_and_clears_on_completion() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let created = repo.create(sample()).unwrap();
    let waiting = repo.set_waiting(&created.id, true).unwrap();
    assert!(waiting.waiting_at.is_some());
    // 待回复只是贴个记号：任务本身的状态一动不动，还停在原来的状态。
    assert_eq!(waiting.status, TodoStatus::Pending);
    // 和加急互不影响，两个记号可以同时存在（催过一次还没回，是真实情况）。
    let both = repo.set_urgent(&created.id, true).unwrap();
    assert!(both.waiting_at.is_some() && both.urgent_at.is_some());
    // 撤回待回复。
    assert!(repo
        .set_waiting(&created.id, false)
        .unwrap()
        .waiting_at
        .is_none());

    repo.set_waiting(&created.id, true).unwrap();
    let done = repo.set_status(&created.id, TodoStatus::Completed).unwrap();
    // 已经结束的任务谈不上还在等谁，完成时这个记号自动落下。
    assert!(done.waiting_at.is_none());
    assert!(repo.set_waiting(&created.id, true).is_err());
}

#[test]
fn edits_keep_identity_and_completion_can_be_reversed() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let created = repo.create(sample()).unwrap();
    let urgent = repo.set_urgent(&created.id, true).unwrap();
    assert!(urgent.urgent_at.is_some());
    let done = repo.set_status(&created.id, TodoStatus::Completed).unwrap();
    assert!(done.completed_at.is_some());
    assert!(done.urgent_at.is_none());
    let restored = repo
        .set_status(&created.id, TodoStatus::InProgress)
        .unwrap();
    assert!(restored.completed_at.is_none());
    let mut draft = sample();
    draft.title = "修改后的示例".into();
    draft.due_at = Some("2026-09-07T00:00:00+08:00".into());
    let edited = repo.update(&created.id, draft).unwrap();
    assert_eq!(edited.id, created.id);
    assert_eq!(edited.status, TodoStatus::InProgress);
    assert_eq!(edited.title, "修改后的示例");
    assert!(edited.due_at.is_some());
    let without_due = repo.update(&created.id, sample()).unwrap();
    assert!(without_due.due_at.is_none());
    assert!(repo.update("missing", sample()).is_err());
}

#[test]
fn deleted_tasks_are_hidden_but_keep_sync_metadata() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = repo.create(sample()).unwrap();
    repo.delete(&task.id).unwrap();
    assert!(repo.list().unwrap().is_empty());
    let metadata: (Option<String>, i64) = repo
        .conn
        .query_row(
            "SELECT deleted_at, version FROM todo_tasks WHERE id = ?1",
            [&task.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert!(metadata.0.is_some());
    assert_eq!(metadata.1, 2);
    assert!(repo.update(&task.id, sample()).is_err());
    assert!(repo.set_status(&task.id, TodoStatus::Pending).is_err());
    // 删除重试是幂等的，不复活或重复写入。
    repo.delete(&task.id).unwrap();
}

#[test]
fn storage_write_failures_reach_the_caller() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let task = repo.create(sample()).unwrap();
    repo.conn.execute_batch("PRAGMA query_only = ON").unwrap();
    assert!(repo.create(sample()).is_err());
    assert!(repo.update(&task.id, sample()).is_err());
    assert!(repo.delete(&task.id).is_err());
    assert_eq!(repo.list().unwrap()[0].title, task.title);
}

#[test]
fn corrupt_or_newer_databases_are_never_replaced() {
    let temp = tempfile::tempdir().unwrap();
    let corrupt = temp.path().join("corrupt.sqlite");
    std::fs::write(&corrupt, b"not a database").unwrap();
    assert!(TodoRepository::open(&corrupt).is_err());
    assert_eq!(std::fs::read(&corrupt).unwrap(), b"not a database");
    let future = temp.path().join("future.sqlite");
    let conn = rusqlite::Connection::open(&future).unwrap();
    conn.execute_batch("PRAGMA user_version = 999").unwrap();
    drop(conn);
    assert!(TodoRepository::open(&future).is_err());
}

#[test]
fn archived_tasks_are_hidden_from_lists_until_restored_to_pending() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let created = repo.create(sample()).unwrap();
    repo.set_urgent(&created.id, true).unwrap();
    let archived = repo.archive(&created.id).unwrap();
    assert_eq!(archived.status, TodoStatus::Pending);
    assert!(archived.archived_at.is_some());
    assert!(archived.urgent_at.is_some());
    assert!(repo.list().unwrap().is_empty());
    assert_eq!(repo.list_archived().unwrap().len(), 1);

    let restored = repo.restore(&created.id).unwrap();
    assert_eq!(restored.status, TodoStatus::Pending);
    assert!(restored.archived_at.is_none());
    assert_eq!(restored.title, created.title);
    assert_eq!(restored.note, created.note);
    assert_eq!(restored.received_at, created.received_at);
    assert_eq!(restored.due_at, created.due_at);
    assert_eq!(restored.attachment_paths, created.attachment_paths);
    assert!(restored.urgent_at.is_some());
    assert!(repo.list_archived().unwrap().is_empty());
    assert_eq!(repo.list().unwrap()[0].id, created.id);
}

#[test]
fn list_all_includes_archived_but_plain_list_and_deleted_do_not() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let kept = repo.create(sample()).unwrap();
    let archived = repo.create(sample()).unwrap();
    repo.archive(&archived.id).unwrap();
    let deleted = repo.create(sample()).unwrap();
    repo.delete(&deleted.id).unwrap();
    let visible: Vec<_> = repo
        .list()
        .unwrap()
        .iter()
        .map(|item| item.id.clone())
        .collect();
    assert_eq!(visible, vec![kept.id.clone()]);
    let all: Vec<_> = repo
        .list_all()
        .unwrap()
        .iter()
        .map(|item| item.id.clone())
        .collect();
    assert!(all.contains(&kept.id));
    assert!(all.contains(&archived.id));
    assert!(!all.contains(&deleted.id));
}

#[test]
fn completed_tasks_cannot_be_archived_and_missing_ids_fail() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let done = repo.create(sample()).unwrap();
    repo.set_status(&done.id, TodoStatus::Completed).unwrap();
    assert!(repo.archive(&done.id).is_err());
    assert!(repo.list_archived().unwrap().is_empty());
    assert_eq!(repo.list().unwrap().len(), 1);
    assert!(repo.archive("missing").is_err());
    assert!(repo.restore("missing").is_err());
}

#[test]
fn editing_keeps_archived_marker_and_archive_even_if_ongoing() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let created = repo.create(sample()).unwrap();
    repo.set_status(&created.id, TodoStatus::InProgress)
        .unwrap();
    let archived = repo.archive(&created.id).unwrap();
    assert_eq!(archived.status, TodoStatus::InProgress);
    let mut draft = sample();
    draft.title = "归档后仍可编辑".into();
    let edited = repo.update(&created.id, draft).unwrap();
    assert!(edited.archived_at.is_some());
    assert!(repo.list().unwrap().is_empty());
    assert_eq!(repo.list_archived().unwrap()[0].title, "归档后仍可编辑");
}

#[test]
fn theme_preference_survives_reopen() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("settings.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    assert_eq!(repo.theme().unwrap(), "system");
    repo.set_theme("dark").unwrap();
    assert!(repo.set_theme("arbitrary").is_err());
    drop(repo);
    let repo = TodoRepository::open(&path).unwrap();
    assert_eq!(repo.theme().unwrap(), "dark");
}

#[test]
fn one_time_reminder_is_persisted_revisioned_and_old_actions_are_stale() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let mut draft = sample();
    draft.reminder_at = Some("2026-09-16T09:00:00+08:00".into());
    let first = repo.create(draft.clone()).unwrap();
    assert_eq!(first.reminder_revision, 1);

    let due = chrono::DateTime::parse_from_rfc3339("2026-09-16T09:00:01+08:00").unwrap();
    let first_event = repo.claim_due_reminders(due).unwrap().remove(0);
    assert_eq!(first_event.task_id, first.id);
    assert_eq!(repo.outstanding_reminders().unwrap().len(), 1);

    draft.reminder_at = Some("2026-09-16T10:00:00+08:00".into());
    let changed = repo.update(&first.id, draft).unwrap();
    assert_eq!(changed.reminder_revision, 2);
    assert!(repo
        .handle_reminder(&first_event.instance_id, ReminderAction::Ignore, due)
        .is_err());
    assert!(repo.outstanding_reminders().unwrap().is_empty());
}

#[test]
fn night_reminders_fire_on_time_and_snooze_survives_restart() {
    // 用户亲手设的 23:00 提醒性质就是闹钟：夜里也照响。
    // 旧实现会在免打扰时段把它悄悄改写成次日 07:00 且不投递，用户完全不知情。
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("reminder.sqlite");
    let task_id;
    {
        let mut repo = TodoRepository::open(&path).unwrap();
        let mut draft = sample();
        draft.reminder_at = Some("2026-09-16T23:00:00+08:00".into());
        task_id = repo.create(draft).unwrap().id;
        let night = chrono::DateTime::parse_from_rfc3339("2026-09-16T23:00:01+08:00").unwrap();
        let event = repo.claim_due_reminders(night).unwrap().remove(0);
        assert_eq!(event.task_id, task_id);
        repo.handle_reminder(&event.instance_id, ReminderAction::Snooze, night)
            .unwrap();
    }
    let mut repo = TodoRepository::open(&path).unwrap();
    let too_early = chrono::DateTime::parse_from_rfc3339("2026-09-16T23:09:59+08:00").unwrap();
    assert!(repo.claim_due_reminders(too_early).unwrap().is_empty());
    let due = chrono::DateTime::parse_from_rfc3339("2026-09-16T23:10:01+08:00").unwrap();
    assert_eq!(repo.claim_due_reminders(due).unwrap().len(), 1);
}

#[test]
fn snooze_uses_the_interval_the_user_chose() {
    // 「稍后再提醒」推多久由设置里的档位决定，不再是写死的 10 分钟。
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let mut draft = sample();
    draft.reminder_at = Some("2026-09-16T09:00:00+08:00".into());
    repo.create(draft).unwrap();
    repo.update_settings(serde_json::json!({ "reminderSnoozeMinutes": 30 }))
        .unwrap();
    let fired = chrono::DateTime::parse_from_rfc3339("2026-09-16T09:00:01+08:00").unwrap();
    let event = repo.claim_due_reminders(fired).unwrap().remove(0);
    repo.handle_reminder(&event.instance_id, ReminderAction::Snooze, fired)
        .unwrap();

    let still_early = chrono::DateTime::parse_from_rfc3339("2026-09-16T09:10:01+08:00").unwrap();
    assert!(
        repo.claim_due_reminders(still_early).unwrap().is_empty(),
        "选了 30 分钟档，就不该 10 分钟又响"
    );
    let due = chrono::DateTime::parse_from_rfc3339("2026-09-16T09:30:02+08:00").unwrap();
    assert_eq!(repo.claim_due_reminders(due).unwrap().len(), 1);
}

#[test]
fn reminder_complete_and_ignore_are_atomic_and_idempotent() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let due = chrono::DateTime::parse_from_rfc3339("2026-09-16T09:00:01+08:00").unwrap();

    let mut complete_draft = sample();
    complete_draft.title = "完成提醒".into();
    complete_draft.reminder_at = Some("2026-09-16T09:00:00+08:00".into());
    let completed = repo.create(complete_draft).unwrap();
    repo.set_status(&completed.id, TodoStatus::InProgress).unwrap();
    let complete_event = repo.claim_due_reminders(due).unwrap().remove(0);
    assert_eq!(
        repo.handle_reminder(&complete_event.instance_id, ReminderAction::Complete, due)
            .unwrap(),
        completed.id
    );
    assert_eq!(
        repo.handle_reminder(&complete_event.instance_id, ReminderAction::Complete, due)
            .unwrap(),
        completed.id
    );
    let completed_task = repo.list().unwrap().remove(0);
    assert_eq!(completed_task.status, TodoStatus::Completed);
    assert!(completed_task.reminder_at.is_none());

    let mut ignored_draft = sample();
    ignored_draft.title = "忽略提醒".into();
    ignored_draft.reminder_at = Some("2026-09-16T09:00:00+08:00".into());
    let ignored = repo.create(ignored_draft).unwrap();
    let ignore_event = repo.claim_due_reminders(due).unwrap().remove(0);
    repo.handle_reminder(&ignore_event.instance_id, ReminderAction::Ignore, due)
        .unwrap();
    let ignored_task = repo
        .list()
        .unwrap()
        .into_iter()
        .find(|task| task.id == ignored.id)
        .unwrap();
    assert_eq!(ignored_task.status, TodoStatus::Pending);
    assert!(repo.outstanding_reminders().unwrap().is_empty());
}

#[test]
fn reminder_start_marks_task_in_progress_and_keeps_lifecycle_fields() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let due = chrono::DateTime::parse_from_rfc3339("2026-09-16T09:00:01+08:00").unwrap();

    let mut draft = sample();
    draft.title = "开始提醒".into();
    draft.reminder_at = Some("2026-09-16T09:00:00+08:00".into());
    let created = repo.create(draft).unwrap();
    let event = repo.claim_due_reminders(due).unwrap().remove(0);
    assert_eq!(
        repo.handle_reminder(&event.instance_id, ReminderAction::Start, due)
            .unwrap(),
        created.id
    );
    // 重复点击同一开始动作幂等。
    repo.handle_reminder(&event.instance_id, ReminderAction::Start, due)
        .unwrap();

    let task = repo.list().unwrap().remove(0);
    assert_eq!(task.status, TodoStatus::InProgress);
    assert!(task.completed_at.is_none());
    // 开始不清后续提醒，下次到点应转为"完成了吗"语义。
    assert!(task.reminder_at.is_some());
    assert!(repo.outstanding_reminders().unwrap().is_empty());
}

#[test]
fn stale_editor_can_save_text_after_floating_completion_without_reactivating_reminder() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let mut editor_draft = sample();
    editor_draft.title = "编辑中的任务".into();
    editor_draft.reminder_at = Some("2026-09-16T09:00:00+08:00".into());
    let task = repo.create(editor_draft.clone()).unwrap();
    repo.set_status(&task.id, TodoStatus::InProgress).unwrap();
    let due = chrono::DateTime::parse_from_rfc3339("2026-09-16T09:00:01+08:00").unwrap();
    let event = repo.claim_due_reminders(due).unwrap().remove(0);
    repo.handle_reminder(&event.instance_id, ReminderAction::Complete, due)
        .unwrap();

    editor_draft.note = "编辑器里刚补充的内容".into();
    let saved = repo.update(&task.id, editor_draft).unwrap();

    assert_eq!(saved.status, TodoStatus::Completed);
    assert_eq!(saved.note, "编辑器里刚补充的内容");
    assert!(saved.reminder_at.is_none());
    assert!(repo.outstanding_reminders().unwrap().is_empty());
    assert!(repo.claim_due_reminders(due).unwrap().is_empty());
}

#[test]
fn terminal_task_actions_cancel_reminders_and_restore_does_not_reactivate_them() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    for action in ["complete", "archive", "delete"] {
        let mut draft = sample();
        draft.title = action.into();
        draft.reminder_at = Some("2026-09-16T09:00:00+08:00".into());
        let task = repo.create(draft).unwrap();
        match action {
            "complete" => {
                repo.set_status(&task.id, TodoStatus::Completed).unwrap();
            }
            "archive" => {
                repo.archive(&task.id).unwrap();
                let restored = repo.restore(&task.id).unwrap();
                assert!(restored.reminder_at.is_none());
            }
            _ => {
                repo.delete(&task.id).unwrap();
            }
        }
    }
    let due = chrono::DateTime::parse_from_rfc3339("2026-09-16T09:01:00+08:00").unwrap();
    assert!(repo.claim_due_reminders(due).unwrap().is_empty());
}

#[test]
fn legacy_backup_tasks_without_reminder_fields_default_to_disabled() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    repo.create(sample()).unwrap();
    let mut value = serde_json::to_value(repo.backup_records().unwrap().remove(0)).unwrap();
    let task = value["task"].as_object_mut().unwrap();
    task.remove("reminderAt");
    task.remove("reminderRevision");
    task.remove("reminderNextAt");
    let record: BackupRecord = serde_json::from_value(value).unwrap();
    assert!(record.task.reminder_at.is_none());
    assert_eq!(record.task.reminder_revision, 0);
    assert!(record.task.reminder_next_at.is_none());
}
