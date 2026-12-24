use pometodo_core::{
    models::{TodoDraft, TodoStatus},
    store::TodoRepository,
    workflow::WorkflowStage,
};
use serde_json::json;

#[test]
fn expanded_stage_icons_and_legacy_checklist_round_trip_without_migration() {
    use pometodo_core::{
        backup::{export_backup, import_backup, prepare_backup},
        local::LocalStorage,
        workflow::{validate_definition, WorkflowDefinition},
    };

    for icon in ["circle-alert", "circle-plus", "circle-question", "circle-star", "hourglass", "checklist"] {
        let root = tempfile::tempdir().unwrap();
        let source_path = root.path().join("source");
        let mut source = LocalStorage::open(&source_path).unwrap();
        let mut value = serde_json::to_value(source.repo.workflow().unwrap()).unwrap();
        value["stages"][1]["icon"] = json!(icon);
        let definition: WorkflowDefinition = serde_json::from_value(value).unwrap();
        source.repo.set_workflow(definition.stages, 0).unwrap();
        let saved = source.repo.workflow().unwrap();
        drop(source);

        let source = LocalStorage::open(&source_path).unwrap();
        assert_eq!(source.repo.workflow().unwrap(), saved, "reopen: {icon}");
        assert_eq!(serde_json::to_value(&saved).unwrap()["stages"][1]["icon"], icon);
        let archive = root.path().join("icons.zip");
        export_backup(&source, &archive).unwrap();
        let mut target = LocalStorage::open(&root.path().join("target")).unwrap();
        import_backup(&mut target, prepare_backup(&archive).unwrap()).unwrap();
        assert_eq!(target.repo.workflow().unwrap(), saved, "backup: {icon}");
        let wire = serde_json::to_vec(&target.repo.workflow().unwrap()).unwrap();
        let mut peer = TodoRepository::open_in_memory().unwrap();
        peer.apply_workflow_from_sync(serde_json::from_slice(&wire).unwrap()).unwrap();
        assert_eq!(peer.workflow().unwrap(), saved, "sync: {icon}");

        for index in [0, 2] {
            let mut fixed = serde_json::to_value(WorkflowDefinition::default()).unwrap();
            fixed["stages"][index]["icon"] = json!(icon);
            assert!(validate_definition(&serde_json::from_value(fixed).unwrap()).is_err());
        }
    }
}

#[test]
fn optional_stage_icons_persist_backup_and_sync_without_changing_legacy_definitions() {
    use pometodo_core::{backup::{export_backup,import_backup,prepare_backup},local::LocalStorage,workflow::{WorkflowDefinition,validate_definition}};
    let root=tempfile::tempdir().unwrap();let source_path=root.path().join("icons-source");
    let mut source=LocalStorage::open(&source_path).unwrap();
    let mut value=serde_json::to_value(source.repo.workflow().unwrap()).unwrap();
    value["stages"][1]["icon"]=json!("flag");
    value["stages"][1]["hidden"]=json!(true);
    let definition:WorkflowDefinition=serde_json::from_value(value).unwrap();
    source.repo.set_workflow(definition.stages,0).unwrap();
    let created=source.repo.create(task()).unwrap();
    let progressed=source.repo.advance_task(&created.id,None).unwrap();
    assert_eq!(progressed.workflow.as_ref().unwrap().stage_id,"progress","隐藏仅影响导航，不跳过业务阶段");
    drop(source);
    let source=LocalStorage::open(&source_path).unwrap();
    assert_eq!(serde_json::to_value(source.repo.workflow().unwrap()).unwrap()["stages"][1]["icon"],"flag");
    assert_eq!(serde_json::to_value(source.repo.workflow().unwrap()).unwrap()["stages"][1]["hidden"],true);
    let archive=root.path().join("icons.zip");export_backup(&source,&archive).unwrap();
    let mut target=LocalStorage::open(&root.path().join("icons-target")).unwrap();
    import_backup(&mut target,prepare_backup(&archive).unwrap()).unwrap();
    assert_eq!(target.repo.workflow().unwrap().stages,source.repo.workflow().unwrap().stages);
    let mut peer=TodoRepository::open_in_memory().unwrap();peer.apply_workflow_from_sync(target.repo.workflow().unwrap()).unwrap();
    assert_eq!(peer.workflow().unwrap().stages,target.repo.workflow().unwrap().stages);
    for icon in ["circle","dots","clock","flag","star","checklist"] {
        let mut value=serde_json::to_value(WorkflowDefinition::default()).unwrap();value["stages"][1]["icon"]=json!(icon);
        validate_definition(&serde_json::from_value(value).unwrap()).unwrap();
    }
    let mut invalid=serde_json::to_value(WorkflowDefinition::default()).unwrap();invalid["stages"][1]["icon"]=json!("external-url");
    assert!(serde_json::from_value::<WorkflowDefinition>(invalid).is_err());
    for index in [0,2] {let mut fixed=serde_json::to_value(WorkflowDefinition::default()).unwrap();fixed["stages"][index]["icon"]=json!("flag");assert!(validate_definition(&serde_json::from_value(fixed).unwrap()).is_err());}
    for index in [0,2] {let mut fixed=serde_json::to_value(WorkflowDefinition::default()).unwrap();fixed["stages"][index]["hidden"]=json!(true);assert!(validate_definition(&serde_json::from_value(fixed).unwrap()).is_err());}
    let legacy=serde_json::to_value(WorkflowDefinition::default()).unwrap();assert!(legacy["stages"][1].get("icon").is_none());
}

fn task() -> TodoDraft {
    serde_json::from_value(json!({"customerName":"虚构工作流","title":"交付示例","note":"保留备注","receivedAt":"2026-10-24T01:00:00Z","startAt":"2026-10-30T01:00:00Z","dueAt":null,"attachmentPaths":[]})).unwrap()
}

#[test]
fn legacy_progress_can_return_to_pending_without_inventing_old_visits() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("legacy.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    custom(&mut repo);
    let created = repo.create(task()).unwrap();
    rusqlite::Connection::open(&path).unwrap().execute(
        "UPDATE todo_tasks SET status='in_progress',workflow=NULL WHERE id=?1", [&created.id]
    ).unwrap();
    let old = repo.list().unwrap().into_iter().find(|t|t.id==created.id).unwrap();
    assert!(old.workflow.is_none());
    assert!(repo.undo_task(&old.id, Some("stale")).is_err());
    let pending = repo.undo_task(&old.id, Some(&old.updated_at)).unwrap();
    assert_eq!(pending.status, TodoStatus::Pending);
    assert_eq!(pending.note, old.note);
    assert_eq!(pending.start_at, old.start_at);
    let flow = pending.workflow.as_ref().unwrap();
    assert!(flow.started_at.is_none());
    assert_eq!(flow.history.len(), 1);
    assert_eq!(flow.history[0].stage_id, "progress");
    assert!(flow.history[0].started_at.is_none());
}

#[test]
fn pending_direct_completion_skips_middle_but_undo_returns_to_pending() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let created = repo.create(task()).unwrap();
    let done = repo.set_status(&created.id, TodoStatus::Completed).unwrap();
    assert_eq!(done.status, TodoStatus::Completed);
    assert_eq!(done.workflow.as_ref().unwrap().history.len(), 1);
    let pending = repo.undo_task(&created.id, Some(&done.updated_at)).unwrap();
    assert_eq!(pending.status, TodoStatus::Pending);
    assert!(pending.completed_at.is_none());
    assert_eq!(pending.note, created.note);
}

#[test]
fn initialized_progress_without_history_can_return_to_pending_without_losing_steps() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("initialized-progress.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let created = repo.create(task()).unwrap();
    let flow = json!({"stageId":"progress","startedAt":null,"history":[]});
    rusqlite::Connection::open(&path).unwrap().execute("UPDATE todo_tasks SET status='in_progress',workflow=?2 WHERE id=?1",rusqlite::params![created.id,flow.to_string()]).unwrap();
    let active = repo.list().unwrap().into_iter().find(|t|t.id==created.id).unwrap();
    assert!(repo.undo_task(&active.id,Some("stale")).is_err());
    let pending=repo.undo_task(&active.id,Some(&active.updated_at)).unwrap();
    assert_eq!(pending.status,TodoStatus::Pending);
    assert_eq!(pending.steps,active.steps);
    assert_eq!(pending.note,active.note);
    let state=pending.workflow.unwrap();
    assert_eq!(state.stage_id,"pending");
    assert_eq!(state.history.len(),1);
    assert_eq!(state.history[0].stage_id,"progress");
}

#[test]
fn explicit_done_without_history_reopens_using_completion_contract() {
    use pometodo_core::models::TodoStep;
    let dir=tempfile::tempdir().unwrap();
    let path=dir.path().join("done-without-history.sqlite");
    let mut repo=TodoRepository::open(&path).unwrap();
    let first=repo.create(task()).unwrap();
    repo.set_status(&first.id,TodoStatus::Completed).unwrap();
    let empty_done=json!({"stageId":"done","startedAt":null,"history":[]});
    rusqlite::Connection::open(&path).unwrap().execute("UPDATE todo_tasks SET workflow=?2 WHERE id=?1",rusqlite::params![first.id,empty_done.to_string()]).unwrap();
    let reopened=repo.undo_task(&first.id,None).unwrap();
    assert_eq!(reopened.status,TodoStatus::Pending);
    assert_eq!(reopened.workflow.as_ref().unwrap().history[0].stage_id,"done");

    let with_steps=repo.create(task()).unwrap();
    repo.advance_task(&with_steps.id,None).unwrap();
    let done=repo.set_steps(&with_steps.id,vec![TodoStep{id:"last".into(),text:"真实步骤".into(),completed:true}],Some("last"),None).unwrap();
    assert_eq!(done.step_completion.as_ref().unwrap().previous_status,TodoStatus::InProgress);
    rusqlite::Connection::open(&path).unwrap().execute("UPDATE todo_tasks SET workflow=?2 WHERE id=?1",rusqlite::params![with_steps.id,empty_done.to_string()]).unwrap();
    let reopened=repo.undo_task(&with_steps.id,None).unwrap();
    assert_eq!(reopened.status,TodoStatus::InProgress);
    assert_eq!(reopened.workflow.as_ref().unwrap().stage_id,"progress");
    assert_eq!(reopened.steps.len(),1);
    assert_eq!(reopened.note,done.note);
}

#[test]
fn local_storage_open_upgrades_existing_v13_profile_and_preserves_task() {
    let root = tempfile::tempdir().unwrap();
    let profile = root.path().join("profile");
    std::fs::create_dir_all(&profile).unwrap();
    let path = profile.join("pometodo.sqlite");
    let id = {
        let mut repo = TodoRepository::open(&path).unwrap();
        repo.create(task()).unwrap().id
    };
    {
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.execute_batch("ALTER TABLE todo_tasks DROP COLUMN workflow; PRAGMA user_version=13;").unwrap();
    }
    let mut storage = pometodo_core::local::LocalStorage::open(&profile).unwrap();
    let version: i64 = rusqlite::Connection::open(&path).unwrap().pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
    assert_eq!(version, 14);
    assert_eq!(storage.repo.list().unwrap()[0].id, id);
    assert_eq!(storage.repo.advance_task(&id, None).unwrap().status, TodoStatus::InProgress);
    assert!(std::fs::read_dir(&profile).unwrap().any(|entry| entry.unwrap().file_name().to_string_lossy().starts_with("pometodo-before-workflow-v14-")));
}
fn custom(repo: &mut TodoRepository) {
    let config = repo.workflow().unwrap();
    repo.set_workflow(
        vec![
            WorkflowStage {
                id: "pending".into(),
                name: "未开始".into(),
                icon: None,
                hidden: false,
            },
            WorkflowStage {
                id: "progress".into(),
                name: "制作中".into(),
                icon: None,
                hidden: false,
            },
            WorkflowStage {
                id: "review".into(),
                name: "待验收".into(),
                icon: None,
                hidden: false,
            },
            WorkflowStage {
                id: "done".into(),
                name: "已完成".into(),
                icon: None,
                hidden: false,
            },
        ],
        config.revision,
    )
    .unwrap();
}

#[test]
fn advance_and_actual_history_undo_preserve_planned_start() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let created = repo.create(task()).unwrap();
    let progress = repo
        .advance_task(&created.id, Some(&created.updated_at))
        .unwrap();
    assert_eq!(progress.workflow.as_ref().unwrap().stage_id, "progress");
    assert_eq!(progress.status, TodoStatus::InProgress);
    assert!(progress.workflow.as_ref().unwrap().started_at.is_some());
    assert_eq!(progress.start_at, created.start_at);
    let review = repo
        .advance_task(&created.id, Some(&progress.updated_at))
        .unwrap();
    assert_eq!(review.workflow.as_ref().unwrap().stage_id, "review");
    assert!(review.completed_at.is_none());
    let done = repo
        .advance_task(&created.id, Some(&review.updated_at))
        .unwrap();
    assert_eq!(done.status, TodoStatus::Completed);
    let undone = repo.undo_task(&created.id, Some(&done.updated_at)).unwrap();
    assert_eq!(undone.workflow.as_ref().unwrap().stage_id, "review");
    assert_eq!(
        undone.workflow.as_ref().unwrap().started_at,
        progress.workflow.unwrap().started_at
    );
    assert!(undone.completed_at.is_none());
    assert_eq!(undone.note, created.note);
}

#[test]
fn stale_task_and_config_revisions_are_rejected_without_writes() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let created = repo.create(task()).unwrap();
    assert!(repo.advance_task(&created.id, Some("stale")).is_err());
    assert_eq!(repo.list().unwrap()[0], created);
    let config = repo.workflow().unwrap();
    assert!(repo
        .set_workflow(config.stages.clone(), config.revision - 1)
        .is_err());
    assert_eq!(repo.workflow().unwrap(), config);
}

#[test]
fn reorder_does_not_change_undo_and_referenced_stages_cannot_be_deleted() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let created = repo.create(task()).unwrap();
    let progress = repo.advance_task(&created.id, None).unwrap();
    let review = repo.advance_task(&created.id, None).unwrap();
    let mut config = repo.workflow().unwrap();
    config.stages.swap(1, 2);
    let config = repo.set_workflow(config.stages, config.revision).unwrap();
    // Reordering changes real forward transitions, without moving existing tasks.
    assert_eq!(repo.list().unwrap()[0].workflow.as_ref().unwrap().stage_id, "review");
    let new_task = repo.create(task()).unwrap();
    assert_eq!(repo.advance_task(&new_task.id, None).unwrap().workflow.unwrap().stage_id, "review");
    assert_eq!(repo.advance_task(&new_task.id, None).unwrap().workflow.unwrap().stage_id, "progress");
    assert_eq!(repo.advance_task(&new_task.id, None).unwrap().workflow.unwrap().stage_id, "done");
    let undone = repo
        .undo_task(&review.id, Some(&review.updated_at))
        .unwrap();
    assert_eq!(undone.workflow.as_ref().unwrap().stage_id, "progress");
    assert_eq!(
        undone.workflow.as_ref().unwrap().started_at,
        progress.workflow.unwrap().started_at
    );
    assert!(repo
        .set_workflow(
            config
                .stages
                .into_iter()
                .filter(|stage| stage.id != "progress")
                .collect(),
            config.revision
        )
        .is_err());
}

#[test]
fn legacy_status_calls_keep_workflow_consistent_and_do_not_skip_completion_history() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let created = repo.create(task()).unwrap();
    repo.advance_task(&created.id, None).unwrap();
    repo.advance_task(&created.id, None).unwrap();
    let done = repo.set_status(&created.id, TodoStatus::Completed).unwrap();
    assert_eq!(done.workflow.as_ref().unwrap().stage_id, "done");
    let reopened = repo.set_status(&created.id, TodoStatus::Pending).unwrap();
    assert_eq!(reopened.workflow.as_ref().unwrap().stage_id, "review");
    assert_eq!(reopened.status, TodoStatus::InProgress);
}

#[test]
fn two_stores_exchange_custom_stages_legacy_changes_and_same_revision_backfill() {
    let mut a = TodoRepository::open_in_memory().unwrap();
    custom(&mut a);
    let mut b = TodoRepository::open_in_memory().unwrap();
    b.apply_workflow_from_sync(a.workflow().unwrap()).unwrap();
    let created = a.create(task()).unwrap();
    a.advance_task(&created.id, None).unwrap();
    let review = a.advance_task(&created.id, None).unwrap();
    let remote = a.get_for_sync(&created.id).unwrap().unwrap();
    b.upsert_from_sync(&remote).unwrap();
    assert_eq!(b.list().unwrap()[0].workflow, review.workflow);
    let undone = b.undo_task(&created.id, None).unwrap();
    a.upsert_from_sync(&b.get_for_sync(&created.id).unwrap().unwrap())
        .unwrap();
    assert_eq!(a.list().unwrap()[0].workflow, undone.workflow);
    let mut legacy = a.get_for_sync(&created.id).unwrap().unwrap();
    legacy.workflow = None;
    legacy.status = TodoStatus::Completed;
    legacy.completed_at = Some("2026-10-25T01:00:00Z".into());
    legacy.version += 1;
    b.upsert_from_sync(&legacy).unwrap();
    let done = b.list().unwrap().remove(0);
    assert_eq!(done.workflow.as_ref().unwrap().stage_id, "done");
    assert_eq!(
        done.workflow
            .as_ref()
            .unwrap()
            .history
            .last()
            .unwrap()
            .stage_id,
        "progress"
    );
    let mut c = TodoRepository::open_in_memory().unwrap();
    c.apply_workflow_from_sync(a.workflow().unwrap()).unwrap();
    c.upsert_from_sync(&legacy).unwrap();
    assert!(c.list().unwrap()[0].workflow.is_none());
    let canonical = b.get_for_sync(&created.id).unwrap().unwrap();
    c.fill_sync_workflow(&canonical).unwrap();
    assert_eq!(c.get_for_sync(&created.id).unwrap().unwrap(), canonical);
    let mut stale = canonical.clone();
    stale.version -= 1;
    stale.workflow.as_mut().unwrap().stage_id = "review".into();
    assert!(c.fill_sync_workflow(&stale).is_ok());
    assert_eq!(c.get_for_sync(&created.id).unwrap().unwrap(), canonical);
}

#[test]
fn sync_rejects_invalid_or_unknown_stages_atomically() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let created = repo.create(task()).unwrap();
    let before = repo.get_for_sync(&created.id).unwrap().unwrap();
    let mut remote = before.clone();
    remote.workflow.as_mut().unwrap().stage_id = "missing".into();
    remote.status = TodoStatus::InProgress;
    remote.title = "不得覆盖".into();
    remote.version += 1;
    assert!(repo.upsert_from_sync(&remote).is_err());
    assert_eq!(repo.get_for_sync(&created.id).unwrap().unwrap(), before);
    remote.workflow.as_mut().unwrap().stage_id = "done".into();
    assert!(repo.upsert_from_sync(&remote).is_err());
    assert_eq!(repo.get_for_sync(&created.id).unwrap().unwrap(), before);
}

#[test]
fn v13_upgrade_saves_reopenable_snapshot_and_does_not_invent_old_history() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("tasks.sqlite");
    let mut repo = TodoRepository::open(&path).unwrap();
    let created = repo.create(task()).unwrap();
    drop(repo);
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch("ALTER TABLE todo_tasks DROP COLUMN workflow;PRAGMA user_version=13;")
        .unwrap();
    drop(conn);
    let repo = TodoRepository::open(&path).unwrap();
    let old = repo.list().unwrap().remove(0);
    assert_eq!(old.id, created.id);
    assert!(old.workflow.is_none());
    assert_eq!(old.start_at, created.start_at);
    let snapshots: Vec<_> = std::fs::read_dir(temp.path())
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("pometodo-before-workflow-v14-")
        })
        .collect();
    // One snapshot came from this isolated store's initial creation, another from v13.
    let snapshot = snapshots
        .iter()
        .find(|entry| {
            rusqlite::Connection::open(entry.path())
                .unwrap()
                .pragma_query_value::<i64, _>(None, "user_version", |row| row.get(0))
                .unwrap()
                == 13
                && rusqlite::Connection::open(entry.path())
                    .unwrap()
                    .query_row("SELECT COUNT(*) FROM todo_tasks", [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap()
                    == 1
        })
        .unwrap();
    let snapshot_conn = rusqlite::Connection::open(snapshot.path()).unwrap();
    assert_eq!(
        snapshot_conn
            .query_row(
                "SELECT title FROM todo_tasks WHERE id=?1",
                [created.id],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
        created.title
    );
    assert_eq!(
        snapshot_conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('todo_tasks') WHERE name='workflow'",
                [],
                |row| row.get::<_, i64>(0)
            )
            .unwrap(),
        0
    );
}

#[test]
fn workflow_backup_round_trip_restores_definition_start_and_undo() {
    use pometodo_core::{
        backup::{export_backup, import_backup, prepare_backup},
        local::LocalStorage,
    };
    let temp = tempfile::tempdir().unwrap();
    let mut source = LocalStorage::open(&temp.path().join("source")).unwrap();
    custom(&mut source.repo);
    let created = source.repo.create(task()).unwrap();
    source.repo.advance_task(&created.id, None).unwrap();
    let review = source.repo.advance_task(&created.id, None).unwrap();
    let archive = temp.path().join("workflow.zip");
    export_backup(&source, &archive).unwrap();
    let mut target = LocalStorage::open(&temp.path().join("target")).unwrap();
    import_backup(&mut target, prepare_backup(&archive).unwrap()).unwrap();
    assert_eq!(
        target.repo.workflow().unwrap(),
        source.repo.workflow().unwrap()
    );
    let restored = target.repo.list().unwrap().remove(0);
    assert_eq!(restored.workflow.as_ref().unwrap().stage_id, "review");
    assert_eq!(
        chrono::DateTime::parse_from_rfc3339(
            restored
                .workflow
                .as_ref()
                .unwrap()
                .started_at
                .as_ref()
                .unwrap()
        )
        .unwrap(),
        chrono::DateTime::parse_from_rfc3339(
            review
                .workflow
                .as_ref()
                .unwrap()
                .started_at
                .as_ref()
                .unwrap()
        )
        .unwrap()
    );
    assert_eq!(
        target
            .repo
            .undo_task(&created.id, None)
            .unwrap()
            .workflow
            .unwrap()
            .stage_id,
        "progress"
    );
}

#[test]
fn reminder_complete_advances_one_stage_and_steps_keep_their_auto_completion_contract() {
    use pometodo_core::models::{ReminderAction, TodoStep};
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let mut input = task();
    input.reminder_at = Some("2026-10-24T01:00:00Z".into());
    let created = repo.create(input).unwrap();
    repo.advance_task(&created.id, None).unwrap();
    let at = chrono::DateTime::parse_from_rfc3339("2026-10-24T01:01:00Z").unwrap();
    let event = repo.claim_due_reminders(at).unwrap().remove(0);
    repo.handle_reminder(&event.instance_id, ReminderAction::Complete, at)
        .unwrap();
    let review = repo.list().unwrap().remove(0);
    assert_eq!(review.workflow.as_ref().unwrap().stage_id, "review");
    assert!(review.completed_at.is_none());
    let done = repo
        .set_steps(
            &created.id,
            vec![TodoStep {
                id: "s1".into(),
                text: "最后一步".into(),
                completed: true,
            }],
            Some("s1"),
            Some(&review.updated_at),
        )
        .unwrap();
    assert_eq!(done.workflow.as_ref().unwrap().stage_id, "done");
    let undone = repo.undo_task(&created.id, Some(&done.updated_at)).unwrap();
    assert_eq!(undone.workflow.unwrap().stage_id, "review");
    assert!(!undone.steps[0].completed);
}

#[test]
fn archived_custom_stage_restores_without_changing_its_place_in_the_flow() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let created = repo.create(task()).unwrap();
    repo.advance_task(&created.id, None).unwrap();
    let review = repo.advance_task(&created.id, None).unwrap();
    repo.archive(&created.id).unwrap();
    assert!(repo.advance_task(&created.id, None).is_err());
    let restored = repo.restore(&created.id).unwrap();
    assert_eq!(restored.workflow, review.workflow);
    assert_eq!(restored.status, TodoStatus::InProgress);
}

#[test]
fn navigation_workflow_and_baseline_roll_back_as_one_transaction() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let created = repo.create(task()).unwrap();
    repo.move_task_stage(&created.id, "review", None).unwrap();
    let before = repo.workflow().unwrap();
    let settings = repo.settings().unwrap();
    let mut invalid = before.clone();
    invalid.stages.retain(|stage| stage.id != "review");
    invalid.revision += 1;
    assert!(repo
        .apply_navigation_from_sync(
            Some(json!({"theme":"dark"})),
            Some(&invalid),
            "must-not-commit"
        )
        .is_err());
    assert_eq!(repo.workflow().unwrap(), before);
    assert_eq!(repo.settings().unwrap(), settings);
    assert!(repo.sync_marker("sync_navigation_state").unwrap().is_none());
    let mut renamed = before.clone();
    renamed.stages[1].name = "处理中".into();
    renamed.revision = 19;
    repo.apply_navigation_from_sync(Some(json!({"theme":"dark"})), Some(&renamed), "canonical")
        .unwrap();
    let received = repo.workflow().unwrap();
    assert_eq!(received.stages, renamed.stages);
    assert_eq!(received.revision, before.revision + 1);
    assert_eq!(repo.settings().unwrap().theme, "dark");
    assert_eq!(
        repo.sync_marker("sync_navigation_state")
            .unwrap()
            .as_deref(),
        Some("canonical")
    );
    repo.set_sync_markers(&[("sync_workflow_scope", "scope")])
        .unwrap();
    assert_eq!(
        repo.sync_marker("sync_workflow_scope").unwrap().as_deref(),
        Some("scope")
    );
}

#[test]
fn history_is_bounded_and_invalid_transitions_keep_the_saved_task() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let created = repo.create(task()).unwrap();
    for i in 0..125 {
        repo.move_task_stage(
            &created.id,
            if i % 2 == 0 { "progress" } else { "review" },
            None,
        )
        .unwrap();
    }
    let saved = repo.list().unwrap().remove(0);
    assert_eq!(saved.workflow.as_ref().unwrap().history.len(), 100);
    assert!(repo
        .move_task_stage(&created.id, "missing", Some(&saved.updated_at))
        .is_err());
    assert_eq!(repo.list().unwrap()[0], saved);
}

#[test]
fn unknown_legacy_completion_time_remains_unknown_in_undo_history() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let created = repo.create(task()).unwrap();
    let mut remote = repo.get_for_sync(&created.id).unwrap().unwrap();
    remote.workflow = None;
    remote.status = TodoStatus::Completed;
    remote.completed_at = None;
    remote.version += 1;
    repo.upsert_from_sync(&remote).unwrap();
    remote.status = TodoStatus::Pending;
    remote.version += 1;
    repo.upsert_from_sync(&remote).unwrap();
    let reopened = repo.list().unwrap().remove(0);
    let state = reopened.workflow.as_ref().unwrap();
    assert_eq!(state.history.last().unwrap().stage_id, "done");
    assert!(state.history.last().unwrap().completed_at.is_none());
    pometodo_core::store::validate_backup_records(&repo.backup_records().unwrap()).unwrap();
    let restored = repo.undo_task(&created.id, None).unwrap();
    assert_eq!(restored.status, TodoStatus::Completed);
    assert!(restored.completed_at.is_none());
}

#[test]
fn incoming_equal_cloud_revision_invalidates_an_open_local_workflow_draft() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    custom(&mut repo);
    let open_draft = repo.workflow().unwrap();
    let mut incoming = open_draft.clone();
    incoming.stages[1].name = "另一台修改的名称".into();
    repo.apply_workflow_from_sync(incoming.clone()).unwrap();
    let received = repo.workflow().unwrap();
    assert_eq!(received.revision, open_draft.revision + 1);
    assert_eq!(received.stages, incoming.stages);
    assert!(repo
        .set_workflow(open_draft.stages, open_draft.revision)
        .is_err());
    incoming.revision = 500;
    repo.apply_workflow_from_sync(incoming).unwrap();
    assert_eq!(
        repo.workflow().unwrap(),
        received,
        "同内容回声不改变本机CAS版本"
    );
}

#[test]
fn navigation_receipt_advances_only_local_workflow_content_revision() {
    let mut repo = TodoRepository::open_in_memory().unwrap();
    let original = repo.workflow().unwrap();
    let mut incoming = original.clone();
    incoming.stages[1].name = "远端新名称".into();
    repo.apply_navigation_from_sync(None, Some(&incoming), "cloud-nav-v1")
        .unwrap();
    let received = repo.workflow().unwrap();
    assert_eq!(received.revision, original.revision + 1);
    assert!(repo
        .set_workflow(original.stages, original.revision)
        .is_err());
    incoming.revision = 900;
    repo.apply_navigation_from_sync(None, Some(&incoming), "cloud-nav-v2")
        .unwrap();
    assert_eq!(repo.workflow().unwrap(), received);
    assert_eq!(
        repo.sync_marker("sync_navigation_state")
            .unwrap()
            .as_deref(),
        Some("cloud-nav-v2")
    );
}

#[test]
fn backup_restore_invalidates_old_config_drafts_after_replacing_stage_references() {
    use pometodo_core::{
        backup::{export_backup, import_backup, prepare_backup},
        local::LocalStorage,
    };
    let temp = tempfile::tempdir().unwrap();
    let mut source = LocalStorage::open(&temp.path().join("source")).unwrap();
    custom(&mut source.repo);
    let imported = source.repo.create(task()).unwrap();
    source
        .repo
        .move_task_stage(&imported.id, "review", None)
        .unwrap();
    let archive = temp.path().join("workflow-cas.zip");
    export_backup(&source, &archive).unwrap();
    let mut target = LocalStorage::open(&temp.path().join("target")).unwrap();
    let mut local = source.repo.workflow().unwrap();
    local.stages[2].id = "local-only".into();
    local.stages[2].name = "本机旧阶段".into();
    target.repo.set_workflow(local.stages, 0).unwrap();
    let old_task = target.repo.create(task()).unwrap();
    target
        .repo
        .move_task_stage(&old_task.id, "local-only", None)
        .unwrap();
    let old_draft = target.repo.workflow().unwrap();
    assert_eq!(old_draft.revision, source.repo.workflow().unwrap().revision);
    import_backup(&mut target, prepare_backup(&archive).unwrap()).unwrap();
    let received = target.repo.workflow().unwrap();
    assert_eq!(received.revision, old_draft.revision + 1);
    assert_eq!(received.stages, source.repo.workflow().unwrap().stages);
    assert!(target
        .repo
        .set_workflow(old_draft.stages, old_draft.revision)
        .is_err());
    let tasks = target.repo.list().unwrap();
    assert_eq!(tasks.len(), 1);
    assert_eq!(tasks[0].id, imported.id);
    assert_eq!(tasks[0].workflow.as_ref().unwrap().stage_id, "review");
    let records = target.repo.backup_records().unwrap();
    let mut echoed = received.clone();
    echoed.revision = 500;
    target
        .repo
        .replace_backup_records_with_workflow(
            &records,
            &std::collections::BTreeMap::new(),
            Some(&echoed),
        )
        .unwrap();
    assert_eq!(
        target.repo.workflow().unwrap(),
        received,
        "同内容备份不得重置本机CAS版本"
    );
}
