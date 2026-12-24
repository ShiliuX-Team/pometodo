use super::*;
use crate::workflow::{
    self as model, WorkflowDefinition, WorkflowHistoryEntry, WorkflowStage, WorkflowTaskState,
};

const CONFIG_KEY: &str = "task_workflow_definition";
fn supported(conn: &Connection) -> Result<bool, String> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('todo_tasks') WHERE name='workflow')",
        [],
        |row| row.get(0),
    )
    .map_err(storage_error)
}

fn definition(conn: &Connection) -> Result<WorkflowDefinition, String> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM app_preferences WHERE key=?1",
            [CONFIG_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(storage_error)?;
    let value = raw
        .map(|value| {
            serde_json::from_str(&value).map_err(|_| "本机状态流转设置损坏，请保留资料".to_string())
        })
        .transpose()?
        .unwrap_or_default();
    model::validate_definition(&value)?;
    Ok(value)
}

pub(super) fn save_definition(conn: &Connection, value: &WorkflowDefinition) -> Result<(), String> {
    model::validate_definition(value)?;
    let mut query = conn
        .prepare("SELECT status,workflow FROM todo_tasks WHERE workflow IS NOT NULL")
        .map_err(storage_error)?;
    let rows = query
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(storage_error)?;
    let ids: std::collections::HashSet<&str> =
        value.stages.iter().map(|stage| stage.id.as_str()).collect();
    for row in rows {
        let (_, raw) = row.map_err(storage_error)?;
        let state: WorkflowTaskState =
            serde_json::from_str(&raw).map_err(|_| "任务流转记录损坏".to_string())?;
        if !ids.contains(state.stage_id.as_str())
            || state
                .history
                .iter()
                .any(|h| !ids.contains(h.stage_id.as_str()))
        {
            return Err("已有任务或撤销记录正在使用此阶段，不能删除".into());
        }
    }
    conn.execute(
        "INSERT OR REPLACE INTO app_preferences(key,value) VALUES(?1,?2)",
        params![
            CONFIG_KEY,
            serde_json::to_string(value).map_err(|e| e.to_string())?
        ],
    )
    .map_err(storage_error)?;
    Ok(())
}

pub(super) fn receive_definition(
    conn: &Connection,
    incoming: &WorkflowDefinition,
) -> Result<(), String> {
    model::validate_definition(incoming)?;
    let current = definition(conn)?;
    if current.stages == incoming.stages {
        return Ok(());
    }
    // The nested remote revision is not a local editor lock: independent devices
    // can produce the same counter for different content. Only a local content
    // change advances this token; the cloud navigation CAS lives in its baseline.
    let next = WorkflowDefinition {
        revision: current
            .revision
            .checked_add(1)
            .ok_or("状态设置版本已超限")?,
        stages: incoming.stages.clone(),
    };
    save_definition(conn, &next)
}

fn current_state(task: &TodoTask) -> WorkflowTaskState {
    task.workflow
        .clone()
        .unwrap_or_else(|| model::legacy_state(task.status))
}

fn checked_task(conn: &Connection, id: &str, expected: Option<&str>) -> Result<TodoTask, String> {
    if !supported(conn)? {
        return Err("资料尚未完成安全升级，普通任务仍可使用".into());
    }
    let task = get_task(conn, id)?;
    if expected.is_some_and(|expected| expected != task.updated_at) {
        return Err("任务已更新，请关闭后重试".into());
    }
    if task.archived_at.is_some() {
        return Err("请先恢复搁置任务，再修改进度".into());
    }
    Ok(task)
}

fn timestamp_after(previous: &str, timestamp: &str) -> String {
    match (
        DateTime::parse_from_rfc3339(previous),
        DateTime::parse_from_rfc3339(timestamp),
    ) {
        (Ok(previous), Ok(timestamp)) if timestamp <= previous => (previous
            + ChronoDuration::milliseconds(1))
        .with_timezone(&Utc)
        .to_rfc3339_opts(SecondsFormat::Millis, true),
        _ => timestamp.to_string(),
    }
}

fn write_state(
    conn: &Connection,
    task: &TodoTask,
    state: &WorkflowTaskState,
    timestamp: &str,
    completed_at: Option<&str>,
) -> Result<TodoTask, String> {
    let status = model::status_for_stage(&state.stage_id);
    model::validate_task_state(state, status)?;
    if status != task.status {
        apply_core_status(conn, &task.id, status, timestamp)?;
    }
    conn.execute("UPDATE todo_tasks SET workflow=?2,completed_at=?3,updated_at=?4,version=version+?5 WHERE id=?1 AND deleted_at IS NULL",params![task.id,serde_json::to_string(state).map_err(|e|e.to_string())?,completed_at,timestamp,i64::from(status==task.status)]).map_err(storage_error)?;
    get_task(conn, &task.id)
}

pub(super) fn move_in(
    conn: &Connection,
    task: &TodoTask,
    target: &str,
    timestamp: &str,
) -> Result<TodoTask, String> {
    let config = definition(conn)?;
    if !config.stages.iter().any(|s| s.id == target) {
        return Err("目标阶段已改变，请刷新后重试".into());
    }
    let mut state = current_state(task);
    if state.stage_id == target {
        return Ok(task.clone());
    }
    let timestamp = timestamp_after(&task.updated_at, timestamp);
    state.history.push(WorkflowHistoryEntry {
        stage_id: state.stage_id.clone(),
        started_at: state.started_at.clone(),
        completed_at: task.completed_at.clone(),
    });
    if state.history.len() > model::MAX_WORKFLOW_HISTORY {
        state.history.remove(0);
    }
    if state.started_at.is_none() && state.stage_id == "pending" && target != "pending" {
        state.started_at = Some(timestamp.clone());
    }
    state.stage_id = target.into();
    write_state(
        conn,
        task,
        &state,
        &timestamp,
        (target == "done").then_some(timestamp.as_str()),
    )
}

pub(super) fn undo_in(
    conn: &Connection,
    task: &TodoTask,
    timestamp: &str,
) -> Result<TodoTask, String> {
    let mut state = current_state(task);
    let Some(previous) = state.history.pop() else {
        // Both legacy and synchronized/initialized progress states may lack history.
        // Returning the system progress stage to pending is an explicit new move,
        // not an invented visit. Unknown custom-stage predecessors stay unknown.
        if task.status == TodoStatus::InProgress && state.stage_id == "progress" {
            return move_in(conn, task, "pending", timestamp);
        }
        // Old/imported completion records may have no actual predecessor even when
        // the lifecycle stage was filled in. Reopen by the completion contract,
        // recording this new move without inventing visits to business stages.
        if task.status == TodoStatus::Completed && state.stage_id == "done" {
            let target = task
                .step_completion
                .as_ref()
                .map(|record| model::stage_for_status(record.previous_status))
                .unwrap_or("pending");
            return move_in(conn, task, target, timestamp);
        }
        return Ok(task.clone());
    };
    if !definition(conn)?
        .stages
        .iter()
        .any(|s| s.id == previous.stage_id)
    {
        return Err("撤销目标阶段已改变，请保留任务并检查状态设置".into());
    }
    state.stage_id = previous.stage_id;
    state.started_at = previous.started_at;
    let timestamp = timestamp_after(&task.updated_at, timestamp);
    write_state(
        conn,
        task,
        &state,
        &timestamp,
        previous.completed_at.as_deref(),
    )
}

pub(super) fn advance_in(
    conn: &Connection,
    task: &TodoTask,
    timestamp: &str,
) -> Result<TodoTask, String> {
    if !supported(conn)? {
        return apply_core_status(conn, &task.id, TodoStatus::Completed, timestamp);
    }
    let config = definition(conn)?;
    let state = current_state(task);
    let index = config
        .stages
        .iter()
        .position(|s| s.id == state.stage_id)
        .ok_or("任务阶段已改变，请检查状态设置")?;
    move_in(
        conn,
        task,
        &config.stages[(index + 1).min(config.stages.len() - 1)].id,
        timestamp,
    )
}

pub(super) fn set_status_in(
    conn: &Connection,
    id: &str,
    status: TodoStatus,
    timestamp: &str,
) -> Result<TodoTask, String> {
    let task = get_task(conn, id)?;
    if !supported(conn)? {
        let status = if task.status == TodoStatus::Completed && status == TodoStatus::Pending {
            task.step_completion
                .as_ref()
                .map(|record| record.previous_status)
                .unwrap_or(status)
        } else {
            status
        };
        return apply_core_status(conn, id, status, timestamp);
    }
    if task.status == status {
        return Ok(task);
    }
    if task.status == TodoStatus::Completed
        && status == TodoStatus::Pending
        && task
            .workflow
            .as_ref()
            .is_some_and(|state| !state.history.is_empty())
    {
        return undo_in(conn, &task, timestamp);
    }
    let config = definition(conn)?;
    let target = match status {
        TodoStatus::Pending if task.status == TodoStatus::Completed && task.workflow.is_none() => {
            task.step_completion
                .as_ref()
                .map(|record| model::stage_for_status(record.previous_status))
                .unwrap_or("pending")
        }
        TodoStatus::InProgress => config.stages[1].id.as_str(),
        _ => model::stage_for_status(status),
    };
    move_in(conn, &task, target, timestamp)
}

pub(super) fn initialize(conn: &Connection, id: &str) -> Result<(), String> {
    if !supported(conn)? {
        return Ok(());
    }
    let state = model::legacy_state(TodoStatus::Pending);
    conn.execute(
        "UPDATE todo_tasks SET workflow=?2 WHERE id=?1",
        params![
            id,
            serde_json::to_string(&state).map_err(|e| e.to_string())?
        ],
    )
    .map_err(storage_error)?;
    Ok(())
}

pub(super) fn apply_sync(
    conn: &Connection,
    task: &SyncTask,
    previous: Option<&TodoTask>,
) -> Result<(), String> {
    let state = if let Some(state) = &task.workflow {
        model::validate_task_state(state, task.status)?;
        Some(state.clone())
    } else {
        previous.and_then(|previous| {
            model::reconcile_legacy_state(
                previous.workflow.as_ref(),
                previous.status,
                task.status,
                previous.completed_at.as_deref(),
            )
        })
    };
    if let Some(state) = &state {
        let config = definition(conn)?;
        if !config.stages.iter().any(|stage| stage.id == state.stage_id)
            || state
                .history
                .iter()
                .any(|h| !config.stages.iter().any(|stage| stage.id == h.stage_id))
        {
            return Err("同步任务使用了尚未同步的业务阶段，请先同步状态设置".into());
        }
        conn.execute(
            "UPDATE todo_tasks SET workflow=?2 WHERE id=?1",
            params![
                task.id,
                serde_json::to_string(state).map_err(|e| e.to_string())?
            ],
        )
        .map_err(storage_error)?;
    }
    Ok(())
}

impl TodoRepository {
    /// Navigation preferences, workflow and their sync baseline commit together.
    pub fn apply_navigation_from_sync(
        &mut self,
        patch: Option<serde_json::Value>,
        workflow: Option<&WorkflowDefinition>,
        marker: &str,
    ) -> Result<(), String> {
        let settings = patch
            .map(|patch| self.settings()?.patched(patch))
            .transpose()?;
        let serialized = settings
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())?;
        let tx = self.conn.transaction().map_err(storage_error)?;
        if let Some(workflow) = workflow {
            receive_definition(&tx, workflow)?;
        }
        if let (Some(settings), Some(serialized)) = (&settings, &serialized) {
            tx.execute(
                "INSERT OR REPLACE INTO app_preferences(key,value) VALUES('app_settings',?1)",
                [serialized],
            )
            .map_err(storage_error)?;
            tx.execute(
                "INSERT OR REPLACE INTO app_preferences(key,value) VALUES('theme',?1)",
                [&settings.theme],
            )
            .map_err(storage_error)?;
        }
        tx.execute(
            "INSERT OR REPLACE INTO app_preferences(key,value) VALUES('sync_navigation_state',?1)",
            [marker],
        )
        .map_err(storage_error)?;
        tx.commit().map_err(storage_error)
    }
    pub fn workflow(&self) -> Result<WorkflowDefinition, String> {
        definition(&self.conn)
    }
    pub fn set_workflow(
        &mut self,
        stages: Vec<WorkflowStage>,
        expected_revision: i64,
    ) -> Result<WorkflowDefinition, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let current = definition(&tx)?;
        if current.revision != expected_revision {
            return Err("状态设置已更新，请重新打开后修改".into());
        }
        if current.stages == stages {
            return Ok(current);
        }
        let next = WorkflowDefinition {
            revision: current
                .revision
                .checked_add(1)
                .ok_or("状态设置版本已超限")?,
            stages,
        };
        save_definition(&tx, &next)?;
        tx.commit().map_err(storage_error)?;
        Ok(next)
    }
    /// Sync arbitration uses the cloud navigation version. The workflow revision
    /// stays a device-local editor CAS token and is never copied from a peer.
    pub fn apply_workflow_from_sync(&mut self, value: WorkflowDefinition) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        receive_definition(&tx, &value)?;
        tx.commit().map_err(storage_error)
    }
    pub fn advance_task(
        &mut self,
        id: &str,
        expected_updated_at: Option<&str>,
    ) -> Result<TodoTask, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let task = checked_task(&tx, id, expected_updated_at)?;
        let result = advance_in(&tx, &task, &now())?;
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }
    pub fn undo_task(
        &mut self,
        id: &str,
        expected_updated_at: Option<&str>,
    ) -> Result<TodoTask, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let task = checked_task(&tx, id, expected_updated_at)?;
        let result = undo_in(&tx, &task, &now())?;
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }
    pub fn move_task_stage(
        &mut self,
        id: &str,
        target: &str,
        expected_updated_at: Option<&str>,
    ) -> Result<TodoTask, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let task = checked_task(&tx, id, expected_updated_at)?;
        let result = move_in(&tx, &task, target, &now())?;
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }
    pub fn fill_sync_workflow(&mut self, task: &SyncTask) -> Result<(), String> {
        if task.workflow.is_none() {
            return Ok(());
        }
        let tx = self.conn.transaction().map_err(storage_error)?;
        let matches:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM todo_tasks WHERE id=?1 AND updated_at=?2 AND version=?3 AND status=?4 AND workflow IS NULL)",params![task.id,task.updated_at,task.version,status_name(task.status)],|row|row.get(0)).map_err(storage_error)?;
        if matches {
            apply_sync(&tx, task, None)?;
        }
        tx.commit().map_err(storage_error)
    }
    pub(super) fn upgrade_workflow_schema(&mut self) -> Result<(), String> {
        let version: i64 = self
            .conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(storage_error)?;
        if version >= 14 {
            return Ok(());
        }
        if let Some(path) = self.conn.path().filter(|p| !p.is_empty()) {
            let backup = Path::new(path)
                .parent()
                .ok_or("无法确定数据升级副本位置")?
                .join(format!(
                    "pometodo-before-workflow-v14-{}.sqlite",
                    uuid::Uuid::new_v4()
                ));
            self.snapshot_to(&backup)?;
        }
        let tx = self.conn.transaction().map_err(storage_error)?;
        if !supported(&tx)? {
            tx.execute_batch("ALTER TABLE todo_tasks ADD COLUMN workflow TEXT;")
                .map_err(storage_error)?;
        }
        tx.execute_batch("PRAGMA user_version=14;")
            .map_err(storage_error)?;
        tx.commit().map_err(storage_error)
    }
}
