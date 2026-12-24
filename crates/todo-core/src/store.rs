use crate::models::{
    ReminderAction, StepCompletion, SyncTask, TodoDraft, TodoReminder, TodoStatus, TodoStep,
    TodoTask,
};
use chrono::{DateTime, Duration as ChronoDuration, FixedOffset, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};
use std::path::Path;
use std::time::Duration;

pub struct TodoRepository {
    conn: Connection,
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupRecord {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeat_known: Option<bool>,
    /// 仅显式清空需要额外来源标记；非空步骤可从内容推断已知。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steps_known: Option<bool>,
    pub task: TodoTask,
    pub created_at: String,
    pub deleted_at: Option<String>,
    pub version: i64,
}

pub fn validate_backup_records(records: &[BackupRecord]) -> Result<(), String> {
    let mut ids = std::collections::HashSet::new();
    if records.len() > 100_000 {
        return Err("备份任务数量超过限制".into());
    }
    for record in records {
        let task = &record.task;
        if let Some(state) = &task.workflow { crate::workflow::validate_task_state(state, task.status)?; }
        if record.steps_known == Some(false) && !task.steps.is_empty() {
            return Err("备份步骤来源标记无效".into());
        }
        if record.repeat_known == Some(false) && task.repeat.is_some() {
            return Err("备份重复规则来源标记无效".into());
        }
        if task.repeat_completion.as_ref().is_some_and(|record| {
            task.repeat.is_none()
                || task.status != TodoStatus::Completed
                || record.child_version < 1
                || crate::repeat::child_id(&task.id).ok().as_deref() != Some(&record.child_id)
        }) {
            return Err("备份重复完成记录无效".into());
        }
        if task
            .repeat_source_id
            .as_ref()
            .is_some_and(|source| crate::repeat::child_id(source).ok().as_deref() != Some(&task.id))
        {
            return Err("备份重复来源记录无效".into());
        }
        if uuid::Uuid::parse_str(&task.id).is_err() || !ids.insert(&task.id) || record.version < 1 {
            return Err("备份任务标识重复或无效".into());
        }
        validate(TodoDraft {
            repeat: Some(task.repeat.clone()),
            steps: Some(task.steps.clone()),
            completed_step_id: None,
            customer_name: task.customer_name.clone(),
            category: task.category.clone(),
            start_at: task.start_at.clone(),
            title: task.title.clone(),
            note: task.note.clone(),
            received_at: task.received_at.clone(),
            due_at: task.due_at.clone(),
            reminder_at: task.reminder_at.clone(),
            attachment_paths: task.attachment_paths.clone(),
        })?;
        if task.step_completion.as_ref().is_some_and(|completion| {
            completion.previous_status == TodoStatus::Completed
                || task.status != TodoStatus::Completed
                || !task
                    .steps
                    .iter()
                    .any(|step| step.id == completion.trigger_step_id && step.completed)
        }) {
            return Err("备份中的步骤完成记录无效".into());
        }
        for date in [
            (!record.created_at.is_empty()).then_some(&record.created_at),
            Some(&task.updated_at),
            record.deleted_at.as_ref(),
            task.completed_at.as_ref(),
            task.urgent_at.as_ref(),
            task.archived_at.as_ref(),
            task.reminder_at.as_ref(),
            task.reminder_next_at.as_ref(),
            task.repeat_completion
                .as_ref()
                .and_then(|r| r.previous_reminder_at.as_ref()),
        ]
        .into_iter()
        .flatten()
        {
            DateTime::parse_from_rfc3339(date).map_err(|_| "备份中包含无效日期")?;
        }
    }
    Ok(())
}

const SELECT_TASK: &str = "SELECT id, customer_name, title, note, status, received_at,
    due_at, reminder_at, reminder_revision,
    (SELECT next_trigger_at FROM todo_reminders WHERE task_id=todo_tasks.id
      AND revision=todo_tasks.reminder_revision AND status IN ('scheduled','delivered')
      ORDER BY next_trigger_at LIMIT 1),
    urgent_at, completed_at, attachment_paths, updated_at, archived_at, category, start_at, waiting_at, created_at, steps, step_completion, todo_tasks.* FROM todo_tasks";

mod repeat;
mod workflow;

fn optional_json<T: serde::de::DeserializeOwned>(
    row: &Row<'_>,
    name: &str,
) -> rusqlite::Result<Option<T>> {
    match row.get::<_, Option<String>>(name) {
        Ok(Some(value)) => serde_json::from_str(&value).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                0,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        }),
        Ok(None) | Err(rusqlite::Error::InvalidColumnName(_)) => Ok(None),
        Err(error) => Err(error),
    }
}

pub(crate) fn storage_error(error: rusqlite::Error) -> String {
    format!("本地数据操作失败，请检查磁盘空间和目录权限：{error}")
}

fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn status_name(status: TodoStatus) -> &'static str {
    match status {
        TodoStatus::Pending => "pending",
        TodoStatus::InProgress => "in_progress",
        TodoStatus::Completed => "completed",
    }
}

fn same_optional_instant(left: &Option<String>, right: &Option<String>) -> bool {
    match (left, right) {
        (None, None) => true,
        (Some(a), Some(b)) => DateTime::parse_from_rfc3339(a)
            .ok()
            .zip(DateTime::parse_from_rfc3339(b).ok())
            .is_some_and(|(a, b)| a == b),
        _ => false,
    }
}

fn read_task(row: &Row<'_>) -> rusqlite::Result<TodoTask> {
    let status: String = row.get(4)?;
    let status = match status.as_str() {
        "pending" => TodoStatus::Pending,
        "in_progress" => TodoStatus::InProgress,
        "completed" => TodoStatus::Completed,
        _ => return Err(rusqlite::Error::InvalidQuery),
    };
    let attachments: String = row.get(12)?;
    let attachment_paths = serde_json::from_str(&attachments).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(12, rusqlite::types::Type::Text, Box::new(error))
    })?;
    Ok(TodoTask {
        workflow: optional_json(row, "workflow")?,
        repeat: optional_json(row, "repeat")?,
        repeat_completion: optional_json(row, "repeat_completion")?,
        repeat_source_id: row
            .get::<_, Option<String>>("repeat_source_id")
            .or_else(|error| {
                if matches!(error, rusqlite::Error::InvalidColumnName(_)) {
                    Ok(None)
                } else {
                    Err(error)
                }
            })?,
        steps: read_json_column(row, "steps")?,
        step_completion: read_json_column(row, "step_completion")?,
        id: row.get(0)?,
        customer_name: row.get(1)?,
        title: row.get(2)?,
        note: row.get(3)?,
        status,
        created_at: row.get("created_at")?,
        received_at: row.get(5)?,
        due_at: row.get(6)?,
        reminder_at: row.get(7)?,
        reminder_revision: row.get(8)?,
        reminder_next_at: row.get(9)?,
        urgent_at: row.get(10)?,
        completed_at: row.get(11)?,
        attachment_paths,
        updated_at: row.get(13)?,
        archived_at: row.get(14)?,
        waiting_at: row.get(17)?,
        // 旧库没有这一列时按未分类处理，不因为缺列而读不出任务。
        category: row.get::<_, Option<String>>(15)?.unwrap_or_default(),
        start_at: row.get(16)?,
    })
}

fn read_json_column<T: serde::de::DeserializeOwned>(
    row: &Row<'_>,
    name: &str,
) -> rusqlite::Result<T> {
    let json: String = row.get(name)?;
    serde_json::from_str(&json).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            row.as_ref().column_index(name).unwrap_or(0),
            rusqlite::types::Type::Text,
            Box::new(error),
        )
    })
}

fn get_task(conn: &Connection, id: &str) -> Result<TodoTask, String> {
    conn.query_row(
        &format!("{SELECT_TASK} WHERE id = ?1 AND deleted_at IS NULL"),
        [id],
        read_task,
    )
    .optional()
    .map_err(storage_error)?
    .ok_or_else(|| "这条待办不存在或已删除".into())
}

fn cancel_active_reminders(
    conn: &Connection,
    task_id: &str,
    timestamp: &str,
    action: &str,
) -> Result<(), String> {
    conn.execute(
        "UPDATE todo_reminders SET status='cancelled', handled_at=?2, action=?3
         WHERE task_id=?1 AND status IN ('scheduled','delivered')",
        params![task_id, timestamp, action],
    )
    .map_err(storage_error)?;
    Ok(())
}

/// 原有完成／撤回和步骤自动完成共用，调用方统一持有同一个SQLite事务。
fn apply_core_status(
    conn: &Connection,
    id: &str,
    status: TodoStatus,
    timestamp: &str,
) -> Result<TodoTask, String> {
    let mut existing = get_task(conn, id)?;
    if existing.status == status {
        return Ok(existing);
    }
    if existing.status == TodoStatus::Completed && status != TodoStatus::Completed {
        repeat::undo(conn, &existing, timestamp)?;
        if let Some(completion) = &existing.step_completion {
            if let Some(step) = existing
                .steps
                .iter_mut()
                .find(|step| step.id == completion.trigger_step_id)
            {
                step.completed = false;
            }
        }
    }
    if status == TodoStatus::Completed {
        cancel_active_reminders(conn, id, timestamp, "completed")?;
    }
    let repeat_completion = if status == TodoStatus::Completed {
        repeat::complete(conn, &existing, timestamp)?
    } else {
        None
    };
    let steps = serde_json::to_string(&existing.steps).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE todo_tasks SET status=?2, completed_at=?3,
        urgent_at=CASE WHEN ?2='completed' THEN NULL ELSE urgent_at END,
        waiting_at=CASE WHEN ?2='completed' THEN NULL ELSE waiting_at END,
        reminder_at=CASE WHEN ?2='completed' AND ?6 THEN NULL ELSE reminder_at END,
        steps=?5, step_completion='null', updated_at=?4, version=version+1
        WHERE id=?1 AND deleted_at IS NULL",
        params![
            id,
            status_name(status),
            (status == TodoStatus::Completed).then_some(timestamp),
            timestamp,
            steps,
            existing.repeat.is_none()
        ],
    )
    .map_err(storage_error)?;
    if existing.repeat.is_some() || existing.repeat_completion.is_some() {
        conn.execute(
            "UPDATE todo_tasks SET repeat_completion=?2 WHERE id=?1",
            params![
                id,
                serde_json::to_string(&repeat_completion).map_err(|e| e.to_string())?
            ],
        )
        .map_err(storage_error)?;
    }
    if status != TodoStatus::Completed
        && existing.status == TodoStatus::Completed
        && existing.repeat.is_some()
    {
        let at = existing
            .repeat_completion
            .as_ref()
            .and_then(|r| r.previous_reminder_at.as_deref())
            .or(existing.reminder_at.as_deref());
        repeat::restore_reminder(conn, &existing, at, timestamp)?;
    }
    get_task(conn, id)
}

fn apply_status(conn:&Connection,id:&str,status:TodoStatus,timestamp:&str)->Result<TodoTask,String>{workflow::set_status_in(conn,id,status,timestamp)}

fn write_steps(
    conn: &Connection,
    previous: &TodoTask,
    steps: Vec<TodoStep>,
    trigger: Option<&str>,
    timestamp: &str,
) -> Result<TodoTask, String> {
    let trigger = crate::steps::completion_trigger(previous, &steps, trigger).map(str::to_string);
    let should_start = previous.status == TodoStatus::Pending
        && previous.archived_at.is_none()
        && steps.iter().any(|step| step.completed);
    let completion = if steps == previous.steps {
        previous.step_completion.clone()
    } else {
        None
    };
    conn.execute("UPDATE todo_tasks SET steps=?2,step_completion=?3,steps_known=1,updated_at=?4,version=version+1 WHERE id=?1",
        params![previous.id,serde_json::to_string(&steps).map_err(|e| e.to_string())?,
            serde_json::to_string(&completion).map_err(|e| e.to_string())?,timestamp]).map_err(storage_error)?;
    if let Some(trigger_step_id) = trigger {
        apply_status(conn, &previous.id, TodoStatus::Completed, timestamp)?;
        let completion = StepCompletion {
            previous_status: previous.status,
            trigger_step_id,
        };
        conn.execute(
            "UPDATE todo_tasks SET step_completion=?2 WHERE id=?1",
            params![
                previous.id,
                serde_json::to_string(&completion).map_err(|e| e.to_string())?
            ],
        )
        .map_err(storage_error)?;
    } else if should_start {
        apply_status(conn, &previous.id, TodoStatus::InProgress, timestamp)?;
    }
    get_task(conn, &previous.id)
}

fn read_reminder(row: &Row<'_>) -> rusqlite::Result<TodoReminder> {
    Ok(TodoReminder {
        instance_id: row.get(0)?,
        task_id: row.get(1)?,
        revision: row.get(2)?,
        original_at: row.get(3)?,
        next_trigger_at: row.get(4)?,
        status: row.get(5)?,
        delivered_at: row.get(6)?,
        handled_at: row.get(7)?,
        action: row.get(8)?,
        title: row.get(9)?,
        customer_name: row.get(10)?,
    })
}

const SELECT_REMINDER: &str = "SELECT r.instance_id,r.task_id,r.revision,r.original_at,
    r.next_trigger_at,r.status,r.delivered_at,r.handled_at,r.action,t.title,t.customer_name
    FROM todo_reminders r JOIN todo_tasks t ON t.id=r.task_id";

fn validate(mut draft: TodoDraft) -> Result<TodoDraft, String> {
    if let Some(Some(rule)) = &draft.repeat {
        crate::repeat::validate_due(rule, draft.due_at.as_deref())?;
    }
    draft.steps = draft.steps.map(crate::steps::validate_steps).transpose()?;
    draft.customer_name = draft.customer_name.trim().to_string();
    draft.category = draft.category.trim().chars().take(24).collect();
    draft.title = draft.title.trim().to_string();
    draft.note = draft.note.trim().to_string();
    if draft.title.is_empty() {
        return Err("请填写任务内容".into());
    }
    DateTime::parse_from_rfc3339(&draft.received_at)
        .map_err(|_| "接收日期无效，请重新选择".to_string())?;
    if let Some(date) = &draft.due_at {
        DateTime::parse_from_rfc3339(date)
            .map_err(|_| "完成日期无效，请重新选择或清空".to_string())?;
    }
    if let Some(date) = &draft.reminder_at {
        DateTime::parse_from_rfc3339(date)
            .map_err(|_| "提醒时间无效，请重新选择或清空".to_string())?;
    }
    Ok(draft)
}

impl TodoRepository {
    pub fn backup_records(&self) -> Result<Vec<BackupRecord>, String> {
        let columns = SELECT_TASK
            .strip_suffix(" FROM todo_tasks")
            .expect("task query has a fixed table");
        let mut statement = self
            .conn
            .prepare(&format!(
                "{columns}, deleted_at, version, steps_known FROM todo_tasks"
            ))
            .map_err(storage_error)?;
        let result = statement
            .query_map([], |row| {
                let task = read_task(row)?;
                let known: bool = row.get("steps_known")?;
                Ok(BackupRecord {
                    repeat_known: (row.get::<_, bool>("repeat_known").unwrap_or(false)
                        && task.repeat.is_none())
                    .then_some(true),
                    steps_known: (known && task.steps.is_empty()).then_some(true),
                    task,
                    // 这里按**列名**取，不按下标：上面的列清单是从 SELECT_TASK 挪过来的，
                    // 任务表每加一列，这些下标就会整体错位（加 waiting_at 时就是这么崩的）。
                    created_at: row.get("created_at")?,
                    deleted_at: row.get("deleted_at")?,
                    version: row.get("version")?,
                })
            })
            .map_err(storage_error)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(storage_error)?;
        validate_backup_records(&result)?;
        Ok(result)
    }

    pub fn replace_backup_records(
        &mut self,
        records: &[BackupRecord],
        images: &std::collections::BTreeMap<String, String>,
    ) -> Result<(), String> {
        self.replace_backup_records_with_workflow(records, images, None)
    }

    pub fn replace_backup_records_with_workflow(
        &mut self,
        records: &[BackupRecord],
        images: &std::collections::BTreeMap<String, String>,
        definition: Option<&crate::workflow::WorkflowDefinition>,
    ) -> Result<(), String> {
        validate_backup_records(records)?;
        let active_definition = definition.cloned().unwrap_or(self.workflow()?);
        for record in records {if let Some(state)=&record.task.workflow {crate::workflow::validate_references(state,&active_definition)?;}}
        let tx = self.conn.transaction().map_err(storage_error)?;
        tx.execute("DELETE FROM todo_reminders", [])
            .map_err(storage_error)?;
        tx.execute("DELETE FROM todo_tasks", [])
            .map_err(storage_error)?;
        // Old task references were removed in this transaction. The incoming
        // definition is validated against imported records above, while its
        // nested revision must never replace this device's editor CAS token.
        if let Some(definition) = definition { workflow::receive_definition(&tx, definition)?; }
        for record in records {
            let t = &record.task;
            let attachments = t
                .attachment_paths
                .iter()
                .map(|id| {
                    images
                        .get(id)
                        .cloned()
                        .ok_or_else(|| "备份缺少任务截图".to_string())
                })
                .collect::<Result<Vec<_>, _>>()?;
            let attachments = serde_json::to_string(&attachments).map_err(|e| e.to_string())?;
            tx.execute("INSERT INTO todo_tasks(id,customer_name,category,title,note,status,received_at,start_at,due_at,reminder_at,reminder_revision,urgent_at,completed_at,attachment_paths,created_at,updated_at,deleted_at,version,archived_at,waiting_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)", params![t.id,t.customer_name,t.category,t.title,t.note,status_name(t.status),t.received_at,t.start_at,t.due_at,t.reminder_at,t.reminder_revision,t.urgent_at,t.completed_at,attachments,record.created_at,t.updated_at,record.deleted_at,record.version,t.archived_at,t.waiting_at]).map_err(storage_error)?;
            tx.execute(
                "UPDATE todo_tasks SET steps=?2,step_completion=?3,steps_known=?4 WHERE id=?1",
                params![
                    t.id,
                    serde_json::to_string(&t.steps).map_err(|e| e.to_string())?,
                    serde_json::to_string(&t.step_completion).map_err(|e| e.to_string())?,
                    record.steps_known.unwrap_or(!t.steps.is_empty())
                ],
            )
            .map_err(storage_error)?;
            if let Some(state) = &t.workflow {
                tx.execute("UPDATE todo_tasks SET workflow=?2 WHERE id=?1",params![t.id,serde_json::to_string(state).map_err(|e|e.to_string())?]).map_err(storage_error)?;
            }
            if t.repeat.is_some() || record.repeat_known == Some(true) {
                repeat::save_rule(&tx, &t.id, &t.repeat)?;
                tx.execute(
                    "UPDATE todo_tasks SET repeat_completion=?2,repeat_source_id=?3 WHERE id=?1",
                    params![
                        t.id,
                        serde_json::to_string(&t.repeat_completion).map_err(|e| e.to_string())?,
                        t.repeat_source_id
                    ],
                )
                .map_err(storage_error)?;
            }
            if let Some(reminder_at) = &t.reminder_at {
                if record.deleted_at.is_none()
                    && t.archived_at.is_none()
                    && t.status != TodoStatus::Completed
                {
                    let next_trigger_at = t.reminder_next_at.as_ref().unwrap_or(reminder_at);
                    tx.execute(
                        "INSERT INTO todo_reminders(instance_id,task_id,revision,original_at,next_trigger_at,status) VALUES (?1,?2,?3,?4,?5,'scheduled')",
                        params![uuid::Uuid::new_v4().to_string(), t.id, t.reminder_revision.max(1), reminder_at, next_trigger_at],
                    ).map_err(storage_error)?;
                }
            }
        }
        tx.commit().map_err(storage_error)
    }

    /// 调用方持有存储锁；SQLite 在线备份包含 WAL 中已提交的事务。
    pub fn snapshot_to(&self, path: &Path) -> Result<(), String> {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map_err(|error| format!("无法创建备份文件（不会覆盖已有文件）：{error}"))?;
        self.conn
            .backup(rusqlite::DatabaseName::Main, path, None)
            .map_err(storage_error)
    }

    pub fn attachment_ids(&self) -> Result<std::collections::BTreeSet<String>, String> {
        let mut statement = self
            .conn
            .prepare("SELECT attachment_paths FROM todo_tasks")
            .map_err(storage_error)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(storage_error)?;
        let mut ids = std::collections::BTreeSet::new();
        for row in rows {
            let values: Vec<String> = serde_json::from_str(&row.map_err(storage_error)?)
                .map_err(|_| "截图记录损坏，操作已停止")?;
            ids.extend(values);
        }
        Ok(ids)
    }

    pub fn open(path: &Path) -> Result<Self, String> {
        let mut repo = Self::open_before_repeat(path)?;
        repo.upgrade_repeat_schema()?;
        Ok(repo)
    }

    pub(crate) fn open_before_repeat(path: &Path) -> Result<Self, String> {
        Self::from_connection(Connection::open(path).map_err(storage_error)?)
    }

    pub fn open_in_memory() -> Result<Self, String> {
        let mut repo = Self::from_connection(Connection::open_in_memory().map_err(storage_error)?)?;
        repo.upgrade_repeat_schema()?;
        Ok(repo)
    }

    pub(crate) fn upgrade_repeat_schema(&mut self) -> Result<(), String> {
        let version: i64 = self
            .conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(storage_error)?;
        if version >= 13 {
            return self.upgrade_workflow_schema();
        }
        if let Some(path) = self.conn.path().filter(|p| !p.is_empty()) {
            let backup = Path::new(path)
                .parent()
                .ok_or("无法确定数据升级副本位置")?
                .join(format!(
                    "pometodo-before-repeat-v13-{}.sqlite",
                    uuid::Uuid::new_v4()
                ));
            self.snapshot_to(&backup)?;
        }
        let tx = self.conn.transaction().map_err(storage_error)?;
        if version == 12 {
            let pending:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM app_preferences WHERE key='attachment_names_v12_pending')",[],|r|r.get(0)).map_err(storage_error)?;
            if pending {
                return Err("请先完成附件升级，再升级重复任务".into());
            }
            tx.execute("INSERT OR REPLACE INTO app_preferences(key,value) VALUES('attachment_names_v12_complete','1')",[]).map_err(storage_error)?;
        }
        for (name, definition) in [
            ("repeat", "TEXT"),
            ("repeat_completion", "TEXT"),
            ("repeat_source_id", "TEXT"),
            (
                "repeat_known",
                "INTEGER NOT NULL DEFAULT 0 CHECK(repeat_known IN(0,1))",
            ),
        ] {
            let exists: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM pragma_table_info('todo_tasks') WHERE name=?1)",
                    [name],
                    |r| r.get(0),
                )
                .map_err(storage_error)?;
            if !exists {
                tx.execute_batch(&format!(
                    "ALTER TABLE todo_tasks ADD COLUMN {name} {definition};"
                ))
                .map_err(storage_error)?;
            }
        }
        tx.execute_batch("CREATE UNIQUE INDEX IF NOT EXISTS idx_todo_repeat_source ON todo_tasks(repeat_source_id) WHERE repeat_source_id IS NOT NULL; PRAGMA user_version=13;").map_err(storage_error)?;
        tx.commit().map_err(storage_error)?;
        self.upgrade_workflow_schema()
    }

    fn from_connection(mut conn: Connection) -> Result<Self, String> {
        conn.busy_timeout(Duration::from_secs(3))
            .map_err(storage_error)?;
        // ⚠️ 迁移窗口必须显式关掉外键，这一行是语义向量边表的存活前提，别删。
        // 本仓库用的是 rusqlite `bundled`，而 libsqlite3-sys 的构建脚本带了
        // `-DSQLITE_DEFAULT_FOREIGN_KEYS=1`（实测：新开连接的 `PRAGMA foreign_keys` 就是 1），
        // 所以下面 v2 那种「建新表 → INSERT SELECT → DROP 旧表 → RENAME」一旦重跑，
        // `DROP TABLE todo_tasks` 会做隐式 DELETE FROM，沿 `ON DELETE CASCADE`
        // 把 `todo_semantic_vectors` 里的向量全清掉。关掉之后重建照做，边表一行不少。
        // 迁移结束后下面那条 PRAGMA 又把外键打开，稳态行为（含删除任务连带删向量）不变。
        conn.execute_batch("PRAGMA foreign_keys=OFF;")
            .map_err(storage_error)?;
        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(storage_error)?;
        if version > 14 {
            return Err("这份数据来自较新的 PomeTodo，请更新软件后打开".into());
        }
        if version > 0 && version <= 10 {
            if let Some(path) = conn.path().filter(|path| !path.is_empty()) {
                let parent = Path::new(path).parent().ok_or("无法确定数据升级副本位置")?;
                let prefix = if version <= 8 {
                    "pometodo-before-steps-v9"
                } else if version == 9 {
                    "pometodo-before-steps-start-v10"
                } else {
                    "pometodo-before-steps-sync-v11"
                };
                let backup = parent.join(format!("{prefix}-{}.sqlite", uuid::Uuid::new_v4()));
                std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&backup)
                    .map_err(|error| format!("无法保存升级前资料，原数据库未修改：{error}"))?;
                conn.backup(rusqlite::DatabaseName::Main, &backup, None)
                    .map_err(|error| format!("升级前资料未完整保存，原数据库未修改：{error}"))?;
            }
        }
        if version == 0 {
            let tables: i64 = conn.query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
                [], |row| row.get(0),
            ).map_err(storage_error)?;
            if tables != 0 {
                return Err("无法识别这份数据库，已保留原文件，请通过数据导入处理".into());
            }
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute_batch(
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
                PRAGMA user_version = 2;",
            )
            .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        if version == 1 {
            // 客户改选填：重建任务表去掉客户非空约束，数据与列顺序原样保留。
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute_batch(
                "CREATE TABLE todo_tasks_v2 (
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
                INSERT INTO todo_tasks_v2 SELECT id, customer_name, title, note, status, received_at, due_at, urgent_at, completed_at, attachment_paths, created_at, updated_at, deleted_at, version FROM todo_tasks;
                DROP TABLE todo_tasks;
                ALTER TABLE todo_tasks_v2 RENAME TO todo_tasks;
                CREATE INDEX idx_todo_visible ON todo_tasks(deleted_at, status, updated_at);
                PRAGMA user_version = 2;",
            )
            .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        if version <= 2 {
            // 未完成任务归档标记：v3 在 v1/v2 表上直接加一列，保留全部既有数据与约束。
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute_batch(
                "ALTER TABLE todo_tasks ADD COLUMN archived_at TEXT;
                PRAGMA user_version = 3;",
            )
            .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        if version <= 3 {
            // 单条一次性提醒：任务保存时记录当前修订，提醒事件独立持久化处理状态。
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute_batch(
                "ALTER TABLE todo_tasks ADD COLUMN reminder_at TEXT;
                ALTER TABLE todo_tasks ADD COLUMN reminder_revision INTEGER NOT NULL DEFAULT 0;
                CREATE TABLE todo_reminders (
                    instance_id TEXT PRIMARY KEY,
                    task_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    original_at TEXT NOT NULL,
                    next_trigger_at TEXT NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('scheduled','delivered','handled','cancelled')),
                    delivered_at TEXT,
                    handled_at TEXT,
                    action TEXT,
                    FOREIGN KEY(task_id) REFERENCES todo_tasks(id)
                );
                CREATE INDEX idx_todo_reminders_due ON todo_reminders(status, next_trigger_at);
                CREATE INDEX idx_todo_reminders_task ON todo_reminders(task_id, revision);
                PRAGMA user_version = 4;",
            )
            .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        if version <= 4 {
            // 任务分类：与客户/来源独立的维度，v5 直接加列并保留全部既有数据。
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute_batch(
                "ALTER TABLE todo_tasks ADD COLUMN category TEXT NOT NULL DEFAULT '';
                PRAGMA user_version = 5;",
            )
            .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        if version <= 5 {
            // 开始时间：与交付时间独立的第二个时间点，v6 直接加列并保留全部既有数据。
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute_batch(
                "ALTER TABLE todo_tasks ADD COLUMN start_at TEXT;
                PRAGMA user_version = 6;",
            )
            .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        if version <= 6 {
            // 待回复标记：贴在任务上的时间戳（空表示没标）；v7 直接加列，老数据全部为未标记。
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute_batch(
                "ALTER TABLE todo_tasks ADD COLUMN waiting_at TEXT;
                PRAGMA user_version = 7;",
            )
            .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        if version <= 7 {
            // 「猜你想找」语义向量边表（v8）：**独立表，不给 todo_tasks 加任何列**。
            // 三条理由，后续批次别把它们合掉：
            // ① 加列就要动 models.rs（「只准小改且先报备」红线）；② 同步链路 sync_client.rs 是
            //    禁改红线且按字段点名上送，边表里的东西天然不上云，一行都不用改；
            // ③ 上面 v2 那种「建新表 → DROP 旧表」的重建路径，会在外键开着时沿边表的
            //    ON DELETE CASCADE 把向量一起清掉——所以整段迁移窗口显式关掉外键（见本函数开头），
            //    并由 semantic_vectors_survive_the_rebuild_style_migration 钉住。
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute_batch(crate::semantic::SEMANTIC_SCHEMA_SQL)
                .map_err(storage_error)?;
            tx.execute_batch("PRAGMA user_version = 8;")
                .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        if version <= 8 {
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute_batch(
                "ALTER TABLE todo_tasks ADD COLUMN steps TEXT NOT NULL DEFAULT '[]';
                ALTER TABLE todo_tasks ADD COLUMN step_completion TEXT NOT NULL DEFAULT 'null';
                PRAGMA user_version = 9;",
            )
            .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        if version <= 9 {
            // 修复旧版“已勾步骤却仍未开始”的活动任务，只迁移一次。
            // 用户之后明确撤回状态时不重新推断，也不因步骤全勾而补做完成操作。
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute(
                "UPDATE todo_tasks SET status='in_progress',updated_at=?1,version=version+1
                 WHERE status='pending' AND archived_at IS NULL AND deleted_at IS NULL
                   AND EXISTS (SELECT 1 FROM json_each(todo_tasks.steps) AS step
                     WHERE json_extract(step.value,'$.completed')=1
                       AND length(trim(json_extract(step.value,'$.text')))>0)",
                [now()],
            )
            .map_err(storage_error)?;
            tx.execute_batch("PRAGMA user_version = 10;")
                .map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        if version <= 10 {
            let tx = conn.transaction().map_err(storage_error)?;
            tx.execute_batch("ALTER TABLE todo_tasks ADD COLUMN steps_known INTEGER NOT NULL DEFAULT 0 CHECK(steps_known IN (0,1));
                UPDATE todo_tasks SET steps_known=1 WHERE steps<>'[]' OR step_completion<>'null';
                PRAGMA user_version=11;").map_err(storage_error)?;
            tx.commit().map_err(storage_error)?;
        }
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;",
        )
        .map_err(storage_error)?;
        // 启动时确认所需列可读；不能把损坏或不兼容结构当成空任务列表。
        conn.prepare(&format!("{SELECT_TASK} WHERE deleted_at IS NULL LIMIT 0"))
            .map_err(storage_error)?;
        Ok(Self { conn })
    }

    /// 边表（`semantic.rs`）需要的连接访问器：仅 crate 内可见。
    /// 单独收在这里而不是把向量逻辑塞进本文件，是为了让「任务表一列都没加」这件事可被测试直接验证。
    pub(crate) fn conn(&self) -> &Connection {
        &self.conn
    }

    pub(crate) fn conn_mut(&mut self) -> &mut Connection {
        &mut self.conn
    }

    /// 普通任务列表：排除已删除与已归档任务，供界面、搜索、浮球和统计使用。
    pub fn list(&self) -> Result<Vec<TodoTask>, String> {
        let mut stmt = self
            .conn
            .prepare(&format!(
                "{SELECT_TASK} WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC, id"
            ))
            .map_err(storage_error)?;
        let rows = stmt.query_map([], read_task).map_err(storage_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage_error)
    }

    /// 全部未删除任务（含归档），供导出等数据完整视图使用。
    pub fn list_all(&self) -> Result<Vec<TodoTask>, String> {
        let mut stmt = self
            .conn
            .prepare(&format!(
                "{SELECT_TASK} WHERE deleted_at IS NULL ORDER BY updated_at DESC, id"
            ))
            .map_err(storage_error)?;
        let rows = stmt.query_map([], read_task).map_err(storage_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage_error)
    }

    /// 归档任务列表，按归档时间倒序。
    pub fn list_archived(&self) -> Result<Vec<TodoTask>, String> {
        let mut stmt = self
            .conn
            .prepare(&format!(
                "{SELECT_TASK} WHERE deleted_at IS NULL AND archived_at IS NOT NULL ORDER BY archived_at DESC, updated_at DESC, id"
            ))
            .map_err(storage_error)?;
        let rows = stmt.query_map([], read_task).map_err(storage_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage_error)
    }

    /// 归档未完成任务；保留全部原始字段与当前状态，完成的待办不参与归档。
    pub fn archive(&mut self, id: &str) -> Result<TodoTask, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let task = get_task(&tx, id)?;
        if task.status == TodoStatus::Completed {
            return Err("已完成的待办无需搁置".into());
        }
        let timestamp = now();
        cancel_active_reminders(&tx, id, &timestamp, "archived")?;
        tx.execute(
            "UPDATE todo_tasks SET archived_at=?2, reminder_at=NULL, updated_at=?2, version=version+1 WHERE id=?1 AND deleted_at IS NULL AND archived_at IS NULL",
            params![id, timestamp],
        )
        .map_err(storage_error)?;
        let result = get_task(&tx, id)?;
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }

    /// 恢复归档任务：新版保留暂停前阶段；无流转记录的旧任务沿原规则回到未开始。
    pub fn restore(&mut self, id: &str) -> Result<TodoTask, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let existing = get_task(&tx, id)?;
        if existing.archived_at.is_none() {
            return Err("这条待办不在已搁置中".into());
        }
        let timestamp = now();
        tx.execute(
            "UPDATE todo_tasks SET archived_at=NULL, status=?3, completed_at=NULL,
                updated_at=?2, version=version+1 WHERE id=?1 AND deleted_at IS NULL",
            params![id, timestamp, status_name(if existing.workflow.is_some() {existing.status} else {TodoStatus::Pending})],
        )
        .map_err(storage_error)?;
        let result = get_task(&tx, id)?;
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }

    pub fn create(&mut self, draft: TodoDraft) -> Result<TodoTask, String> {
        self.create_many(vec![draft])?.pop().ok_or_else(|| "任务未保存".into())
    }

    /// 一次整理的全部任务在同一事务内写入，任何一条失败都不新增。
    pub fn create_many(&mut self, drafts: Vec<TodoDraft>) -> Result<Vec<TodoTask>, String> {
        if drafts.is_empty() || drafts.len()>20 { return Err("一次可保存1至20条待办".into()); }
        let drafts: Vec<_> = drafts.into_iter().map(validate).collect::<Result<_,_>>()?;
        let tx=self.conn.transaction().map_err(storage_error)?;
        let mut saved=Vec::with_capacity(drafts.len());
        for draft in drafts {
        let attachments =
            serde_json::to_string(&draft.attachment_paths).map_err(|error| error.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        let timestamp = now();
        let reminder_revision = i64::from(draft.reminder_at.is_some());
        tx.execute(
            "INSERT INTO todo_tasks (id, customer_name, category, title, note, status, received_at, start_at, due_at,
                reminder_at, reminder_revision, attachment_paths, created_at, updated_at)
                VALUES (?1,?2,?3,?4,?5,'pending',?6,?7,?8,?9,?10,?11,?12,?12)",
            params![
                id,
                draft.customer_name,
                draft.category,
                draft.title,
                draft.note,
                draft.received_at,
                draft.start_at,
                draft.due_at,
                draft.reminder_at,
                reminder_revision,
                attachments,
                timestamp
            ],
        )
        .map_err(storage_error)?;
        workflow::initialize(&tx, &id)?;
        if let Some(rule) = &draft.repeat {
            repeat::save_rule(&tx, &id, rule)?;
        }
        if let Some(reminder_at) = &draft.reminder_at {
            tx.execute(
                "INSERT INTO todo_reminders(instance_id,task_id,revision,original_at,next_trigger_at,status)
                 VALUES (?1,?2,?3,?4,?4,'scheduled')",
                params![uuid::Uuid::new_v4().to_string(), id, reminder_revision, reminder_at],
            ).map_err(storage_error)?;
        }
        let result = get_task(&tx, &id)?;
        let result = if let Some(steps) = draft.steps {
            write_steps(
                &tx,
                &result,
                steps,
                draft.completed_step_id.as_deref(),
                &timestamp,
            )?
        } else {
            result
        };

            saved.push(result);
        }
        tx.commit().map_err(storage_error)?;
        Ok(saved)
    }

    /// 在最新备注上原子追加，不覆盖其他窗口改动的标题、日期、状态或步骤。
    pub fn append_note(&mut self,id:&str,text:&str)->Result<TodoTask,String>{
        let text=text.trim();
        if text.is_empty() || text.chars().count()>16_384 {return Err("补充内容为空或超过长度限制".into());}
        let tx=self.conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(storage_error)?;
        let existing=get_task(&tx,id)?;
        let note=if existing.note.is_empty(){text.to_string()}else{format!("{}\n\n{}",existing.note,text)};
        if note.chars().count()>65_536{return Err("已有备注过长，请先整理后再追加".into());}
        tx.execute("UPDATE todo_tasks SET note=?2,updated_at=?3,version=version+1 WHERE id=?1 AND deleted_at IS NULL",params![id,note,now()]).map_err(storage_error)?;
        let saved=get_task(&tx,id)?;tx.commit().map_err(storage_error)?;Ok(saved)
    }

    /// 只追加附件，始终合并事务中的最新清单，不重写异步导入期间的其他编辑。
    pub fn append_attachments(&mut self, id: &str, paths: &[String]) -> Result<TodoTask, String> {
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(storage_error)?;
        let existing = get_task(&tx, id)?;
        let mut attachments = existing.attachment_paths.clone();
        let mut seen: std::collections::HashSet<_> = attachments.iter().cloned().collect();
        for path in paths {
            if seen.insert(path.clone()) {
                attachments.push(path.clone());
            }
        }
        if attachments == existing.attachment_paths {
            tx.commit().map_err(storage_error)?;
            return Ok(existing);
        }
        let attachments = serde_json::to_string(&attachments).map_err(|error| error.to_string())?;
        tx.execute(
            "UPDATE todo_tasks SET attachment_paths=?2, updated_at=?3, version=version+1
             WHERE id=?1 AND deleted_at IS NULL",
            params![id, attachments, now()],
        )
        .map_err(storage_error)?;
        let result = get_task(&tx, id)?;
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }

    pub fn update(&mut self, id: &str, draft: TodoDraft) -> Result<TodoTask, String> {
        let mut draft = validate(draft)?;
        let tx = self.conn.transaction().map_err(storage_error)?;
        let existing = get_task(&tx, id)?;
        if existing.repeat.is_some() && draft.repeat.is_none() && draft.due_at.is_none() {
            return Err("请先取消重复，再清除交付日期".into());
        }
        let rule_changed = draft
            .repeat
            .as_ref()
            .is_some_and(|rule| *rule != existing.repeat);
        let schedule_changed = !same_optional_instant(&draft.due_at, &existing.due_at)
            || !same_optional_instant(&draft.start_at, &existing.start_at)
            || !same_optional_instant(&draft.reminder_at, &existing.reminder_at);
        if existing.status == TodoStatus::Completed
            && (rule_changed || (existing.repeat.is_some() && schedule_changed))
        {
            return Err(if existing.repeat_completion.is_some() {
                "请编辑下一次任务，或先撤回完成后修改排期和重复规则"
            } else {
                "请先撤回完成，再修改排期和重复规则"
            }
            .into());
        }
        if draft.repeat.is_none() {
            if let (Some(rule), Some(due)) = (&existing.repeat, &draft.due_at) {
                let mut check = draft.clone();
                check.repeat = Some(Some(rule.clone()));
                check.due_at = Some(due.clone());
                validate(check)?;
            }
        }
        if (existing.status == TodoStatus::Completed || existing.archived_at.is_some())
            && draft
                .steps
                .as_ref()
                .is_some_and(|steps| *steps != existing.steps)
        {
            return Err("请先撤回任务，再修改步骤".into());
        }
        if draft.reminder_at.is_some()
            && (existing.archived_at.is_some() || existing.status == TodoStatus::Completed)
        {
            // 编辑期间任务可能已由浮球完成／搁置。保留文字与附件修改，
            // 但以数据库里的终态为准，绝不让旧草稿复活已取消提醒。
            draft.reminder_at =
                if existing.repeat.is_some() && existing.status == TodoStatus::Completed {
                    existing.reminder_at.clone()
                } else {
                    None
                };
        }
        if existing.repeat.is_some() && existing.status == TodoStatus::Completed {
            draft.reminder_at = existing.reminder_at.clone();
        }
        let attachments =
            serde_json::to_string(&draft.attachment_paths).map_err(|error| error.to_string())?;
        let reminder_changed = existing.reminder_at != draft.reminder_at;
        let reminder_revision = if reminder_changed {
            existing.reminder_revision + 1
        } else {
            existing.reminder_revision
        };
        let timestamp = now();
        if reminder_changed {
            cancel_active_reminders(&tx, id, &timestamp, "replaced")?;
            if let Some(reminder_at) = &draft.reminder_at {
                tx.execute(
                    "INSERT INTO todo_reminders(instance_id,task_id,revision,original_at,next_trigger_at,status)
                     VALUES (?1,?2,?3,?4,?4,'scheduled')",
                    params![uuid::Uuid::new_v4().to_string(), id, reminder_revision, reminder_at],
                ).map_err(storage_error)?;
            }
        }
        tx.execute(
            "UPDATE todo_tasks SET customer_name=?2, category=?3, title=?4, note=?5, received_at=?6, start_at=?7, due_at=?8,
                reminder_at=?9, reminder_revision=?10, attachment_paths=?11, updated_at=?12,
                version=version+1 WHERE id=?1 AND deleted_at IS NULL",
            params![
                id,
                draft.customer_name,
                draft.category,
                draft.title,
                draft.note,
                draft.received_at,
                draft.start_at,
                draft.due_at,
                draft.reminder_at,
                reminder_revision,
                attachments,
                timestamp
            ],
        )
        .map_err(storage_error)?;
        if let Some(rule) = &draft.repeat {
            repeat::save_rule(&tx, id, rule)?;
        }
        let result = get_task(&tx, id)?;
        let result = if let Some(steps) = draft.steps {
            write_steps(
                &tx,
                &result,
                steps,
                draft.completed_step_id.as_deref(),
                &timestamp,
            )?
        } else {
            result
        };
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }

    pub fn set_status(&mut self, id: &str, status: TodoStatus) -> Result<TodoTask, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let result = apply_status(&tx, id, status, &now())?;
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }

    pub fn set_steps(
        &mut self,
        id: &str,
        steps: Vec<TodoStep>,
        completed_step_id: Option<&str>,
        expected_updated_at: Option<&str>,
    ) -> Result<TodoTask, String> {
        let steps = crate::steps::validate_steps(steps)?;
        let tx = self.conn.transaction().map_err(storage_error)?;
        let existing = get_task(&tx, id)?;
        if existing.status == TodoStatus::Completed || existing.archived_at.is_some() {
            return Err("请先撤回任务，再修改步骤".into());
        }
        if expected_updated_at.is_some_and(|stamp| stamp != existing.updated_at) {
            return Err("任务已更新，请重新打开步骤后再修改".into());
        }
        let result = write_steps(&tx, &existing, steps, completed_step_id, &now())?;
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }

    pub fn set_urgent(&mut self, id: &str, urgent: bool) -> Result<TodoTask, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let task = get_task(&tx, id)?;
        if urgent && task.status == TodoStatus::Completed {
            return Err("已完成的待办无需加急".into());
        }
        let timestamp = now();
        let urgent_at = urgent.then_some(timestamp.clone());
        tx.execute(
            "UPDATE todo_tasks SET urgent_at=?2, updated_at=?3, version=version+1 WHERE id=?1 AND deleted_at IS NULL",
            params![id, urgent_at, timestamp],
        ).map_err(storage_error)?;
        let result = get_task(&tx, id)?;
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }

    /// 标记／取消「待回复」：任务本身的状态一动不动，只是贴上一个等着对方回音的记号。
    /// 已经完成的待办不能标记——都结束了，谈不上还在等谁。
    pub fn set_waiting(&mut self, id: &str, waiting: bool) -> Result<TodoTask, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let task = get_task(&tx, id)?;
        if waiting && task.status == TodoStatus::Completed {
            return Err("已完成的待办无需等待回复".into());
        }
        let timestamp = now();
        let waiting_at = waiting.then_some(timestamp.clone());
        tx.execute(
            "UPDATE todo_tasks SET waiting_at=?2, updated_at=?3, version=version+1 WHERE id=?1 AND deleted_at IS NULL",
            params![id, waiting_at, timestamp],
        ).map_err(storage_error)?;
        let result = get_task(&tx, id)?;
        tx.commit().map_err(storage_error)?;
        Ok(result)
    }

    pub fn delete(&mut self, id: &str) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let timestamp = now();
        cancel_active_reminders(&tx, id, &timestamp, "deleted")?;
        tx.execute(
            "UPDATE todo_tasks SET deleted_at=?2, reminder_at=NULL, updated_at=?2, version=version+1 WHERE id=?1 AND deleted_at IS NULL",
            params![id, timestamp],
        ).map_err(storage_error)?;
        tx.commit().map_err(storage_error)?;
        Ok(())
    }

    /// 已投递但尚未处理的提醒；应用重启后由浮球重新呈现，不会改写状态或重复建实例。
    pub fn outstanding_reminders(&self) -> Result<Vec<TodoReminder>, String> {
        let mut statement = self
            .conn
            .prepare(&format!(
                "{SELECT_REMINDER} WHERE r.status='delivered' AND r.revision=t.reminder_revision
             AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.status!='completed'
             ORDER BY r.next_trigger_at, r.instance_id"
            ))
            .map_err(storage_error)?;
        let rows = statement
            .query_map([], read_reminder)
            .map_err(storage_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage_error)
    }

    /// 认领已到点事件。用户亲手设的到点提醒等同闹钟，任何时候都要照响：
    /// 早先这里会在 22:00–07:00 悄悄把触发时间改写到次日 07:00，
    /// 用户设了提醒却毫无提示，等于把提醒吞掉（作者 2026-09-19 实机反馈）。
    /// 免打扰以后只作为显式设置去约束"我们主动发起"的提示，且顺延必须当场告知。
    pub fn claim_due_reminders(
        &mut self,
        current: DateTime<FixedOffset>,
    ) -> Result<Vec<TodoReminder>, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let mut statement = tx
            .prepare(&format!(
                "{SELECT_REMINDER} WHERE r.status='scheduled' AND r.revision=t.reminder_revision
             AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.status!='completed'
             ORDER BY r.next_trigger_at, r.instance_id"
            ))
            .map_err(storage_error)?;
        let candidates = statement
            .query_map([], read_reminder)
            .map_err(storage_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(storage_error)?;
        drop(statement);

        let current_text = current.to_rfc3339_opts(SecondsFormat::Millis, true);
        let mut claimed = Vec::new();
        for mut reminder in candidates {
            let trigger = DateTime::parse_from_rfc3339(&reminder.next_trigger_at)
                .map_err(|_| "提醒记录中的时间无效")?;
            if trigger > current {
                continue;
            }
            let changed = tx
                .execute(
                    "UPDATE todo_reminders SET status='delivered', delivered_at=?2
                 WHERE instance_id=?1 AND status='scheduled'",
                    params![reminder.instance_id, current_text],
                )
                .map_err(storage_error)?;
            if changed == 1 {
                reminder.status = "delivered".into();
                reminder.delivered_at = Some(current_text.clone());
                claimed.push(reminder);
            }
        }
        tx.commit().map_err(storage_error)?;
        Ok(claimed)
    }

    /// 提醒动作按实例和修订校验。重复点击同一已处理动作幂等；旧实例不能改动新修订。
    pub fn handle_reminder(
        &mut self,
        instance_id: &str,
        action: ReminderAction,
        current: DateTime<FixedOffset>,
    ) -> Result<String, String> {
        // 稍后再提醒推多久，是用户自己在设置里定的档位；读不出设置就退回 10 分钟，别把提醒弄丢。
        // 必须在开事务之前读：事务会占住连接的独占借用。
        let snooze_minutes = if action == ReminderAction::Snooze {
            i64::from(self.settings()?.reminder_snooze_minutes)
        } else {
            10
        };
        let tx = self.conn.transaction().map_err(storage_error)?;
        let record: Option<(String, i64, String, Option<String>)> = tx
            .query_row(
                "SELECT task_id,revision,status,action FROM todo_reminders WHERE instance_id=?1",
                [instance_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()
            .map_err(storage_error)?;
        let (task_id, revision, status, prior_action) =
            record.ok_or_else(|| "这条提醒已不存在".to_string())?;
        let action_name = match action {
            ReminderAction::Open => "open",
            ReminderAction::Complete => "complete",
            ReminderAction::Snooze => "snooze",
            ReminderAction::Ignore => "ignore",
            ReminderAction::Start => "start",
        };
        if status == "handled" && prior_action.as_deref() == Some(action_name) {
            return Ok(task_id);
        }
        let task = get_task(&tx, &task_id)?;
        if status != "delivered"
            || task.reminder_revision != revision
            || task.reminder_at.is_none()
            || task.archived_at.is_some()
            || task.status == TodoStatus::Completed
        {
            return Err("这条提醒已经更新，请以当前任务为准".into());
        }
        let timestamp = current.to_rfc3339_opts(SecondsFormat::Millis, true);
        if action == ReminderAction::Snooze {
            let next = (current + ChronoDuration::minutes(snooze_minutes))
                .to_rfc3339_opts(SecondsFormat::Millis, true);
            tx.execute(
                "UPDATE todo_reminders SET status='scheduled', next_trigger_at=?2,
                 delivered_at=NULL, handled_at=NULL, action='snooze'
                 WHERE instance_id=?1 AND status='delivered'",
                params![instance_id, next],
            )
            .map_err(storage_error)?;
        } else {
            tx.execute(
                "UPDATE todo_reminders SET status='handled', handled_at=?2, action=?3
                 WHERE instance_id=?1 AND status='delivered'",
                params![instance_id, timestamp, action_name],
            )
            .map_err(storage_error)?;
            if action == ReminderAction::Complete {
                let current = get_task(&tx, &task_id)?;
                workflow::advance_in(&tx, &current, &timestamp)?;
            } else if action == ReminderAction::Start {
                // 开始动作只把任务转为进行中，保留急标记与后续提醒，让浮球形成"开始→完成"闭环。
                apply_status(&tx, &task_id, TodoStatus::InProgress, &timestamp)?;
            }
        }
        tx.commit().map_err(storage_error)?;
        Ok(task_id)
    }

    pub fn theme(&self) -> Result<String, String> {
        Ok(self
            .conn
            .query_row(
                "SELECT value FROM app_preferences WHERE key='theme'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(storage_error)?
            .unwrap_or_else(|| "system".into()))
    }

    pub(crate) fn read_preference(&self, key: &str) -> Result<Option<String>, String> {
        self.conn
            .query_row(
                "SELECT value FROM app_preferences WHERE key=?1",
                [key],
                |row| row.get(0),
            )
            .optional()
            .map_err(storage_error)
    }

    pub(crate) fn save_preferences(&mut self, values: &[(&str, &str)]) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        for (key, value) in values {
            tx.execute("INSERT INTO app_preferences(key,value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                params![key,value]).map_err(storage_error)?;
        }
        tx.commit().map_err(storage_error)
    }

    /// 删除分类的数据层动作：把任务上的分类名清空（归到未分类）并写入新的分类偏好。
    /// 两件事必须同一个事务，否则中途失败会留下「分类删了一半」。分类名按 trim + 小写
    /// 匹配，和 `categories()` 的合并口径一致；归档任务一起清，不然恢复归档会把分类带回来。
    /// 返回受影响的任务条数。
    pub(crate) fn remove_category_data(
        &mut self,
        key: &str,
        pref_updates: &[(&str, String)],
    ) -> Result<usize, String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let mut targets: Vec<String> = Vec::new();
        {
            let mut stmt = tx
                .prepare("SELECT id, category FROM todo_tasks WHERE deleted_at IS NULL")
                .map_err(storage_error)?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(storage_error)?;
            for row in rows {
                let (id, category) = row.map_err(storage_error)?;
                if category.trim().to_lowercase() == key {
                    targets.push(id);
                }
            }
        }
        let timestamp = now();
        for id in &targets {
            tx.execute("UPDATE todo_tasks SET category='', updated_at=?2, version=version+1 WHERE id=?1 AND deleted_at IS NULL",
                params![id,timestamp]).map_err(storage_error)?;
        }
        for (key, value) in pref_updates {
            tx.execute("INSERT INTO app_preferences(key,value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                params![key,value]).map_err(storage_error)?;
        }
        tx.commit().map_err(storage_error)?;
        Ok(targets.len())
    }

    pub fn set_theme(&mut self, theme: &str) -> Result<(), String> {
        if !matches!(theme, "light" | "dark" | "system") {
            return Err("不支持的主题选项".into());
        }
        self.conn.execute(
            "INSERT INTO app_preferences(key,value) VALUES ('theme',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [theme],
        ).map_err(storage_error)?;
        Ok(())
    }
}

// ===== 云端同步（移动端方案 P0）=====
// 说明：以下为独立追加的同步读写块，不改动上方既有实现。
// 同步前提：本地 SQLite 任务表已带 id / updated_at / version / deleted_at，
// 云端按（账号, 任务id）隔离存储，合并规则与推送仲裁一致：最后修改优先，同一时刻比版本号。

const SELECT_SYNC_TASK: &str = "SELECT id, customer_name, title, note, status, received_at,
    start_at, due_at, reminder_at, reminder_revision, urgent_at, waiting_at,
    completed_at, archived_at, deleted_at, attachment_paths, version, updated_at, category, NULLIF(created_at, '') AS sync_created_at, steps, step_completion, steps_known, todo_tasks.*
    FROM todo_tasks";

fn read_sync_task(row: &Row<'_>) -> rusqlite::Result<SyncTask> {
    let status: String = row.get(4)?;
    let status = match status.as_str() {
        "pending" => TodoStatus::Pending,
        "in_progress" => TodoStatus::InProgress,
        "completed" => TodoStatus::Completed,
        _ => return Err(rusqlite::Error::InvalidQuery),
    };
    let attachments: String = row.get(15)?;
    let attachment_ids = serde_json::from_str(&attachments).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(15, rusqlite::types::Type::Text, Box::new(error))
    })?;
    Ok(SyncTask {
        workflow: optional_json(row, "workflow")?,
        repeat: if row.get::<_, bool>("repeat_known").unwrap_or(false) {
            Some(optional_json(row, "repeat")?)
        } else {
            None
        },
        repeat_completion: optional_json(row, "repeat_completion")?,
        repeat_source_id: row
            .get::<_, Option<String>>("repeat_source_id")
            .or_else(|error| {
                if matches!(error, rusqlite::Error::InvalidColumnName(_)) {
                    Ok(None)
                } else {
                    Err(error)
                }
            })?,
        steps: if row.get::<_, bool>("steps_known")? {
            Some(read_json_column(row, "steps")?)
        } else {
            None
        },
        step_completion: read_json_column(row, "step_completion")?,
        created_at: row.get("sync_created_at")?,
        id: row.get(0)?,
        customer_name: row.get(1)?,
        title: row.get(2)?,
        note: row.get(3)?,
        status,
        received_at: row.get(5)?,
        start_at: row.get(6)?,
        due_at: row.get(7)?,
        reminder_at: row.get(8)?,
        reminder_revision: row.get(9)?,
        urgent_at: row.get(10)?,
        waiting_at: row.get(11)?,
        completed_at: row.get(12)?,
        archived_at: row.get(13)?,
        deleted_at: row.get(14)?,
        attachment_ids,
        version: row.get(16)?,
        updated_at: row.get(17)?,
        category: row.get::<_, Option<String>>(18)?.unwrap_or_default(),
    })
}

impl TodoRepository {
    /// 同步专用读取：包含已删除墓碑与版本号。changed_since 非空时只取该时刻（RFC3339 字符串比较）之后有修改的任务。
    pub fn list_for_sync(&self, changed_since: Option<&str>) -> Result<Vec<SyncTask>, String> {
        let mut stmt = self
            .conn
            .prepare(&format!(
                "{SELECT_SYNC_TASK} WHERE (?1 IS NULL OR updated_at > ?1) ORDER BY updated_at, id"
            ))
            .map_err(storage_error)?;
        let rows = stmt
            .query_map(params![changed_since], read_sync_task)
            .map_err(storage_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(storage_error)
    }

    /// 同步专用单条读取（含已删除墓碑），供拉取合并时与远端版本对比。
    pub fn get_for_sync(&self, id: &str) -> Result<Option<SyncTask>, String> {
        self.conn
            .query_row(
                &format!("{SELECT_SYNC_TASK} WHERE id = ?1"),
                [id],
                read_sync_task,
            )
            .optional()
            .map_err(storage_error)
    }

    /// 创建元数据可独立补齐，不改业务版本、修改时间或提醒。
    pub fn fill_sync_created_at(
        &mut self,
        id: &str,
        created_at: Option<&str>,
    ) -> Result<(), String> {
        if let Some(stamp) = created_at.filter(|stamp| !stamp.is_empty()) {
            DateTime::parse_from_rfc3339(stamp).map_err(|_| "同步创建时间无效")?;
            self.conn
                .execute(
                    "UPDATE todo_tasks SET created_at=?2 WHERE id=?1 AND created_at<>?2",
                    params![id, stamp],
                )
                .map_err(storage_error)?;
        }
        Ok(())
    }

    /// 同步专用写入：显式保留远端版本号与修改时间（不走本地 version+1 规则），
    /// 云端真实创建时间为规范值，缺失时保留本机值；远端改期或删除时取消旧提醒调度。
    /// 注意：reminder_next_at 是从 todo_reminders 实时计算的派生值，不直接落库。
    pub fn recover_repeat_sync(
        &mut self,
        parent: &SyncTask,
        child: Option<&SyncTask>,
    ) -> Result<(), String> {
        if let Some(child) = child {
            if child.id != crate::repeat::child_id(&parent.id)?
                || child.repeat_source_id.as_deref() != Some(&parent.id)
            {
                return Err("重复冲突恢复关联无效".into());
            }
        }
        let tx = self.conn.transaction().map_err(storage_error)?;
        Self::upsert_sync_in(&tx, parent)?;
        if let Some(child) = child {
            Self::upsert_sync_in(&tx, child)?;
        }
        tx.commit().map_err(storage_error)
    }

    pub fn upsert_from_sync(&mut self, task: &SyncTask) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        Self::upsert_sync_in(&tx, task)?;
        tx.commit().map_err(storage_error)
    }

    fn upsert_sync_in(tx: &Connection, task: &SyncTask) -> Result<(), String> {
        if let Some(steps) = &task.steps {
            crate::steps::validate_sync_state(steps, task.step_completion.as_ref(), task.status)?;
        } else if task.step_completion.is_some() {
            return Err("同步步骤完成记录缺少清单".into());
        }
        let attachments = serde_json::to_string(&task.attachment_ids).map_err(|e| e.to_string())?;
        // 旧协议缺失步骤时保留本机清单；明确给出清单才原子替换。
        let previous_task = get_task(&tx, &task.id).ok();
        let reopening = previous_task.clone().filter(|local| {
            local.status == TodoStatus::Completed
                && task.status != TodoStatus::Completed
                && task.deleted_at.is_none()
                && (local.repeat.is_some() || local.repeat_completion.is_some())
        });
        if let Some(local) = &reopening {
            repeat::undo_incoming(&tx, local, &now())?;
        }
        let local_steps: Option<(String, String, Option<String>)> = tx
            .query_row(
                "SELECT steps,step_completion,completed_at FROM todo_tasks WHERE id=?1",
                [&task.id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(storage_error)?;
        let previous: Option<(Option<String>, i64)> = tx
            .query_row(
                "SELECT reminder_at, reminder_revision FROM todo_tasks WHERE id=?1",
                [&task.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(storage_error)?;
        let reminder_changed = matches!(&previous, Some((at, revision))
            if at.as_deref() != task.reminder_at.as_deref() || *revision != task.reminder_revision);
        tx.execute(
            "INSERT INTO todo_tasks (
                id, customer_name, title, note, status, received_at, due_at, urgent_at,
                completed_at, attachment_paths, created_at, updated_at, deleted_at, version,
                archived_at, reminder_at, reminder_revision, category, start_at, waiting_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)
            ON CONFLICT(id) DO UPDATE SET
                created_at=CASE WHEN excluded.created_at<>'' THEN excluded.created_at ELSE todo_tasks.created_at END,
                customer_name=excluded.customer_name,
                title=excluded.title,
                note=excluded.note,
                status=excluded.status,
                received_at=excluded.received_at,
                due_at=excluded.due_at,
                urgent_at=excluded.urgent_at,
                completed_at=excluded.completed_at,
                attachment_paths=excluded.attachment_paths,
                updated_at=excluded.updated_at,
                deleted_at=excluded.deleted_at,
                version=excluded.version,
                archived_at=excluded.archived_at,
                reminder_at=excluded.reminder_at,
                reminder_revision=excluded.reminder_revision,
                category=excluded.category,
                start_at=excluded.start_at,
                waiting_at=excluded.waiting_at",
            params![
                task.id,
                task.customer_name,
                task.title,
                task.note,
                status_name(task.status),
                task.received_at,
                task.due_at,
                task.urgent_at,
                task.completed_at,
                attachments,
                task.created_at.as_deref().unwrap_or(""),
                task.updated_at,
                task.deleted_at,
                task.version,
                task.archived_at,
                task.reminder_at,
                task.reminder_revision,
                task.category,
                task.start_at,
                task.waiting_at,
            ],
        )
        .map_err(storage_error)?;
        if let Some(steps) = &task.steps {
            tx.execute(
                "UPDATE todo_tasks SET steps=?2,step_completion=?3,steps_known=1 WHERE id=?1",
                params![
                    task.id,
                    serde_json::to_string(steps).map_err(|e| e.to_string())?,
                    serde_json::to_string(&task.step_completion).map_err(|e| e.to_string())?
                ],
            )
            .map_err(storage_error)?;
        } else if let Some((steps_json, completion_json, completed_at)) = local_steps {
            let completion: Option<StepCompletion> =
                serde_json::from_str(&completion_json).map_err(|e| e.to_string())?;
            if let Some(completion) = completion {
                if task.status != TodoStatus::Completed || task.completed_at != completed_at {
                    let mut steps: Vec<TodoStep> =
                        serde_json::from_str(&steps_json).map_err(|e| e.to_string())?;
                    if task.status != TodoStatus::Completed {
                        if let Some(step) = steps
                            .iter_mut()
                            .find(|step| step.id == completion.trigger_step_id)
                        {
                            step.completed = false;
                        }
                    }
                    tx.execute(
                        "UPDATE todo_tasks SET steps=?2,step_completion='null' WHERE id=?1",
                        params![
                            task.id,
                            serde_json::to_string(&steps).map_err(|e| e.to_string())?
                        ],
                    )
                    .map_err(storage_error)?;
                }
            }
        }
        let timestamp = now();
        if task.deleted_at.is_some() {
            cancel_active_reminders(&tx, &task.id, &timestamp, "deleted")?;
        } else if task.status == TodoStatus::Completed || task.archived_at.is_some() {
            cancel_active_reminders(
                &tx,
                &task.id,
                &timestamp,
                if task.status == TodoStatus::Completed {
                    "completed"
                } else {
                    "archived"
                },
            )?;
        } else if reminder_changed {
            // 远端把到点提醒改期：旧调度作废（语义与本地编辑一致），下次调度按新时间重建。
            cancel_active_reminders(&tx, &task.id, &timestamp, "replaced")?;
        }
        if let Some(previous) = &previous_task {
            if previous.repeat.is_some()
                && task.status == TodoStatus::Completed
                && task.reminder_at.is_none()
            {
                tx.execute("UPDATE todo_tasks SET reminder_at=?2,reminder_revision=MAX(reminder_revision,?3) WHERE id=?1",params![task.id,previous.reminder_at,previous.reminder_revision]).map_err(storage_error)?;
            }
        }
        repeat::sync_fields(&tx, task, previous_task.as_ref())?;
        workflow::apply_sync(&tx, task, previous_task.as_ref())?;
        if let Some(local) = reopening {
            tx.execute(
                "UPDATE todo_tasks SET repeat_completion=NULL WHERE id=?1",
                [&task.id],
            )
            .map_err(storage_error)?;
            if task.reminder_at.is_none() && task.repeat.is_none() {
                repeat::restore_reminder(
                    &tx,
                    &local,
                    local
                        .repeat_completion
                        .as_ref()
                        .and_then(|r| r.previous_reminder_at.as_deref())
                        .or(local.reminder_at.as_deref()),
                    &now(),
                )?;
            }
        }
        Ok(())
    }

    pub fn fill_sync_repeat(&mut self, task: &SyncTask) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(storage_error)?;
        let matches:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM todo_tasks WHERE id=?1 AND updated_at=?2 AND version=?3)",params![task.id,task.updated_at,task.version],|r|r.get(0)).map_err(storage_error)?;
        if matches {
            let previous = get_task(&tx, &task.id).ok();
            repeat::sync_fields(&tx, task, previous.as_ref())?;
        }
        tx.commit().map_err(storage_error)
    }

    /// 同一业务版本的协议补传只补步骤字段，不覆盖其他业务内容或本地新编辑。
    pub fn fill_sync_steps(&mut self, task: &SyncTask) -> Result<(), String> {
        if let Some(steps) = &task.steps {
            crate::steps::validate_sync_state(steps, task.step_completion.as_ref(), task.status)?;
            self.conn.execute("UPDATE todo_tasks SET steps=?2,step_completion=?3,steps_known=1 WHERE id=?1 AND updated_at=?4 AND version=?5",
                params![task.id,serde_json::to_string(steps).map_err(|e|e.to_string())?,serde_json::to_string(&task.step_completion).map_err(|e|e.to_string())?,task.updated_at,task.version]).map_err(storage_error)?;
        }
        Ok(())
    }

    /// 同步游标等同步引擎状态；键为白名单，避免任意偏好键被同步链路改写。
    pub fn sync_marker(&self, key: &str) -> Result<Option<String>, String> {
        match key {
            "sync_last_push_at"
            | "sync_pull_cursor"
            | "sync_navigation_state"
            | "sync_creation_metadata_scope"
            | "sync_steps_scope"
            | "sync_repeat_scope"
            | "sync_workflow_scope"
            | "sync_cursor_scope" => {}
            _ => return Err("未知的同步状态键".into()),
        }
        self.read_preference(key)
    }

    pub fn set_sync_marker(&mut self, key: &str, value: Option<&str>) -> Result<(), String> {
        match key {
            "sync_last_push_at"
            | "sync_pull_cursor"
            | "sync_navigation_state"
            | "sync_creation_metadata_scope"
            | "sync_steps_scope"
            | "sync_repeat_scope"
            | "sync_workflow_scope"
            | "sync_cursor_scope" => {}
            _ => return Err("未知的同步状态键".into()),
        }
        match value {
            Some(value) => self.save_preferences(&[(key, value)]),
            None => {
                self.conn
                    .execute("DELETE FROM app_preferences WHERE key=?1", [key])
                    .map_err(storage_error)?;
                Ok(())
            }
        }
    }

    /// 同步水位及其账号归属一起提交，任何一项失败都保留上一轮完整状态。
    pub fn set_sync_markers(&mut self, values: &[(&str, &str)]) -> Result<(), String> {
        for (key, _) in values {
            match *key {
                "sync_last_push_at"
                | "sync_pull_cursor"
                | "sync_navigation_state"
                | "sync_creation_metadata_scope"
                | "sync_steps_scope"
                | "sync_repeat_scope"
                | "sync_workflow_scope"
                | "sync_cursor_scope" => {}
                _ => return Err("未知的同步状态键".into()),
            }
        }
        self.save_preferences(values)
    }
}

#[cfg(test)]
mod tests;
