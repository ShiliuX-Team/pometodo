use pometodo_core::selection_capture::{SelectionAction, SelectionActionItem};
use pometodo_core::{
    models::TodoDraft, selection_capture::SelectionCapturePreferences, store::TodoRepository,
};
use serde_json::json;

fn draft(title: &str) -> TodoDraft {
    serde_json::from_value(json!({"customerName":"虚构项目","category":"工作","title":title,"note":"已有备注","receivedAt":"2026-10-18T01:00:00Z","dueAt":"2026-10-23T15:00:00+08:00","attachmentPaths":[]})).unwrap()
}

#[test]
fn batch_save_is_atomic_and_preserves_each_task() {
    let dir = tempfile::tempdir().unwrap();
    let mut repo = TodoRepository::open(&dir.path().join("tasks.sqlite")).unwrap();
    assert!(repo
        .create_many(vec![draft("核对尺寸"), draft("")])
        .is_err());
    assert!(repo.list().unwrap().is_empty());
    let saved = repo
        .create_many(vec![draft("核对尺寸"), draft("发送通知")])
        .unwrap();
    assert_eq!(saved.len(), 2);
    assert_ne!(saved[0].id, saved[1].id);
    assert_eq!(saved[1].title, "发送通知");
    assert_eq!(saved[0].due_at, draft("x").due_at);
    assert_eq!(repo.list().unwrap().len(), 2);
    assert!(repo.create_many(vec![]).is_err());
    assert!(repo
        .create_many((0..21).map(|_| draft("超量")).collect())
        .is_err());
    assert_eq!(repo.list().unwrap().len(), 2);
}

#[test]
fn batch_rollback_also_covers_sql_failure_after_first_insert() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    rusqlite::Connection::open(&path).unwrap().execute_batch("CREATE TRIGGER reject_fixture BEFORE INSERT ON todo_tasks WHEN NEW.title='拒绝的夹具' BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();
    assert!(repo
        .create_many(vec![draft("第一条"), draft("拒绝的夹具")])
        .is_err());
    assert!(repo.list().unwrap().is_empty());
}

#[test]
fn append_note_reads_latest_and_preserves_other_fields() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let task = repo.create(draft("原任务")).unwrap();
    let mut other = TodoRepository::open(&path).unwrap();
    let mut edit = draft("另一窗已改标题");
    edit.note = "另一窗的备注".into();
    edit.category = "生活".into();
    let before = other.update(&task.id, edit).unwrap();
    let version = repo.get_for_sync(&task.id).unwrap().unwrap().version;
    let after = repo.append_note(&task.id, "  新选中的补充  ").unwrap();
    assert_eq!(after.note, "另一窗的备注\n\n新选中的补充");
    let mut expected = before;
    expected.note = after.note.clone();
    expected.updated_at = after.updated_at.clone();
    assert_eq!(expected, after);
    assert_eq!(
        repo.get_for_sync(&task.id).unwrap().unwrap().version,
        version + 1
    );
    assert!(repo.append_note(&task.id, "   ").is_err());
    assert!(repo.append_note(&task.id, &"x".repeat(16_385)).is_err());
    repo.delete(&task.id).unwrap();
    assert!(repo.append_note(&task.id, "不能恢复已删除任务").is_err());
}

#[test]
fn selection_preferences_default_off_normalize_and_persist() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    assert_eq!(
        repo.selection_capture_preferences().unwrap(),
        SelectionCapturePreferences::default()
    );
    let saved = repo
        .set_selection_capture_preferences(SelectionCapturePreferences {
            enabled: true,
            excluded_apps: vec!["WeChat.exe".into(), "wechat.exe".into()],
            ..Default::default()
        })
        .unwrap();
    assert_eq!(saved.excluded_apps, vec!["wechat.exe"]);
    drop(repo);
    let mut repo = TodoRepository::open(&path).unwrap();
    assert_eq!(repo.selection_capture_preferences().unwrap(), saved);
    assert!(repo
        .set_selection_capture_preferences(SelectionCapturePreferences {
            enabled: true,
            excluded_apps: vec!["C:/private/app.exe".into()],
            ..Default::default()
        })
        .is_err());
    assert_eq!(repo.selection_capture_preferences().unwrap(), saved);
}

#[test]
fn menu_order_and_visibility_are_local_persistent_and_validated() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let mut preferences = SelectionCapturePreferences::default();
    assert_eq!(preferences.actions.len(), 5);
    preferences.actions.swap(0, 3);
    preferences.actions[1].visible = false;
    let saved = repo
        .set_selection_capture_preferences(preferences.clone())
        .unwrap();
    assert_eq!(saved.actions[0].id, SelectionAction::Translate);
    drop(repo);
    let mut repo = TodoRepository::open(&path).unwrap();
    assert_eq!(repo.selection_capture_preferences().unwrap(), saved);
    preferences.actions.push(SelectionActionItem {
        id: SelectionAction::Generate,
        visible: true,
    });
    assert!(repo.set_selection_capture_preferences(preferences).is_err());
}
