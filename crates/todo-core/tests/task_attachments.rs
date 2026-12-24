use chrono::Local;
use pometodo_core::{
    models::{TodoDraft, TodoTask},
    store::TodoRepository,
};
use serde_json::json;

fn draft() -> TodoDraft {
    serde_json::from_value(json!({
        "customerName":"虚构来源", "category":"附件测试", "title":"原始标题", "note":"原始备注",
        "receivedAt":"2026-10-17T01:00:00Z", "dueAt":null,
        "attachmentPaths":["existing.pdf"],
        "steps":[{"id":"check","text":"检查附件","completed":false}]
    }))
    .unwrap()
}

fn assert_only_attachments_changed(before: &TodoTask, after: &TodoTask) {
    let mut expected = before.clone();
    expected.attachment_paths = after.attachment_paths.clone();
    expected.updated_at = after.updated_at.clone();
    assert_eq!(&expected, after);
}

#[test]
fn append_reads_latest_task_and_changes_only_attachments_and_write_markers() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let task = repo.create(draft()).unwrap();
    let mut other = TodoRepository::open(&path).unwrap();
    let mut edited = draft();
    edited.title = "导入期间已修改的标题".into();
    edited.note = "新的备注不能被旧卡片覆盖".into();
    edited.attachment_paths.push("from-other-edit.pdf".into());
    edited.steps.as_mut().unwrap()[0].completed = true;
    other.update(&task.id, edited).unwrap();
    other.set_urgent(&task.id, true).unwrap();
    other.set_waiting(&task.id, true).unwrap();
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute(
            "UPDATE todo_tasks SET updated_at='2020-01-01T00:00:00Z' WHERE id=?1",
            [&task.id],
        )
        .unwrap();
    let before = other.list().unwrap().remove(0);
    let version = other.get_for_sync(&task.id).unwrap().unwrap().version;

    let saved = repo
        .append_attachments(
            &task.id,
            &["existing.pdf".into(), "new.pdf".into(), "new.pdf".into()],
        )
        .unwrap();

    assert_eq!(
        saved.attachment_paths,
        ["existing.pdf", "from-other-edit.pdf", "new.pdf"]
    );
    assert_only_attachments_changed(&before, &saved);
    assert_ne!(saved.updated_at, before.updated_at);
    assert_eq!(
        repo.get_for_sync(&task.id).unwrap().unwrap().version,
        version + 1
    );
}

#[test]
fn empty_and_duplicate_appends_do_not_change_task_or_version() {
    let directory = tempfile::tempdir().unwrap();
    let mut repo = TodoRepository::open(&directory.path().join("tasks.sqlite")).unwrap();
    let task = repo.create(draft()).unwrap();
    let version = repo.get_for_sync(&task.id).unwrap().unwrap().version;

    assert_eq!(repo.append_attachments(&task.id, &[]).unwrap(), task);
    assert_eq!(
        repo.append_attachments(&task.id, &["existing.pdf".into(), "existing.pdf".into()])
            .unwrap(),
        task
    );
    assert_eq!(
        repo.get_for_sync(&task.id).unwrap().unwrap().version,
        version
    );
}

#[test]
fn missing_or_deleted_target_is_rejected_even_for_empty_append() {
    let directory = tempfile::tempdir().unwrap();
    let mut repo = TodoRepository::open(&directory.path().join("tasks.sqlite")).unwrap();
    let task = repo.create(draft()).unwrap();
    repo.delete(&task.id).unwrap();
    let deleted_version = repo.get_for_sync(&task.id).unwrap().unwrap().version;

    for id in [task.id.as_str(), "not-an-existing-task"] {
        assert!(repo.append_attachments(id, &[]).is_err());
        assert!(repo.append_attachments(id, &["new.pdf".into()]).is_err());
    }
    assert!(repo.list().unwrap().is_empty());
    assert_eq!(
        repo.get_for_sync(&task.id).unwrap().unwrap().version,
        deleted_version
    );
}

#[test]
fn append_preserves_completed_repeat_parent_and_its_next_occurrence() {
    let directory = tempfile::tempdir().unwrap();
    let mut repo = TodoRepository::open(&directory.path().join("tasks.sqlite")).unwrap();
    let mut input = draft();
    input.due_at = Some(Local::now().to_rfc3339());
    input.repeat = Some(Some(
        serde_json::from_value(json!({
            "unit":"day", "interval":1, "anchor":Local::now().date_naive().to_string(),
            "weekdays":[], "monthDay":1, "until":null, "mode":"fixed"
        }))
        .unwrap(),
    ));
    let task = repo.create(input).unwrap();
    let mut steps = task.steps.clone();
    steps[0].completed = true;
    let before = repo
        .set_steps(&task.id, steps, Some("check"), None)
        .unwrap();
    let next = repo
        .list()
        .unwrap()
        .into_iter()
        .find(|item| item.id != task.id)
        .unwrap();
    assert!(before.repeat_completion.is_some());
    assert!(before.step_completion.is_some());

    let saved = repo
        .append_attachments(&task.id, &["later.pdf".into()])
        .unwrap();

    assert_only_attachments_changed(&before, &saved);
    let tasks = repo.list().unwrap();
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks.iter().find(|item| item.id == next.id).unwrap(), &next);
}

#[test]
fn failed_append_rolls_back_attachment_list_version_and_timestamp() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let task = repo.create(draft()).unwrap();
    let version = repo.get_for_sync(&task.id).unwrap().unwrap().version;
    rusqlite::Connection::open(&path).unwrap().execute_batch(
        "CREATE TRIGGER reject_attachment_append BEFORE UPDATE OF attachment_paths ON todo_tasks
         BEGIN SELECT RAISE(ABORT,'synthetic append failure'); END;"
    ).unwrap();

    assert!(repo
        .append_attachments(&task.id, &["new.pdf".into()])
        .is_err());
    assert_eq!(repo.list().unwrap()[0], task);
    assert_eq!(
        repo.get_for_sync(&task.id).unwrap().unwrap().version,
        version
    );
}
