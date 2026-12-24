use super::*;
use crate::repeat::{RepeatCompletion, RepeatRule};

pub(super) fn save_rule(
    conn: &Connection,
    id: &str,
    rule: &Option<RepeatRule>,
) -> Result<(), String> {
    let version: i64 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(storage_error)?;
    if version < 13 {
        return if rule.is_none() {
            Ok(())
        } else {
            Err("附件目录暂不可用，重复功能尚未安全升级；普通任务仍可保存".into())
        };
    }
    if let Some(rule) = rule {
        crate::repeat::validate(rule)?;
    }
    conn.execute(
        "UPDATE todo_tasks SET repeat=?2,repeat_known=1 WHERE id=?1",
        params![id, serde_json::to_string(rule).map_err(|e| e.to_string())?],
    )
    .map_err(storage_error)?;
    Ok(())
}

fn shifted(
    value: &Option<String>,
    old_due: DateTime<FixedOffset>,
    next_due: DateTime<chrono::Local>,
) -> Result<Option<String>, String> {
    value
        .as_deref()
        .map(|value| {
            let old = DateTime::parse_from_rfc3339(value).map_err(|_| "重复任务时间无效")?;
            Ok((next_due + (old - old_due))
                .with_timezone(&Utc)
                .to_rfc3339_opts(SecondsFormat::Millis, true))
        })
        .transpose()
}

pub(super) fn complete(
    conn: &Connection,
    parent: &TodoTask,
    timestamp: &str,
) -> Result<Option<RepeatCompletion>, String> {
    let Some(rule) = &parent.repeat else {
        return Ok(None);
    };
    if parent.archived_at.is_some() {
        return Err("请先恢复搁置任务，再完成重复任务".into());
    }
    let due = DateTime::parse_from_rfc3339(parent.due_at.as_deref().ok_or("重复任务需要交付日期")?)
        .map_err(|_| "重复任务交付日期无效")?;
    let completed = DateTime::parse_from_rfc3339(timestamp)
        .map_err(|_| "完成时间无效")?
        .with_timezone(&chrono::Local);
    let floor = if rule.mode == crate::repeat::RepeatMode::Fixed {
        completed.max(chrono::Local::now())
    } else {
        completed
    };
    let Some(next) = crate::repeat::next_due(rule, due.with_timezone(&chrono::Local), floor)?
    else {
        return Ok(None);
    };
    let id = crate::repeat::child_id(&parent.id)?;
    let existing: Option<(Option<String>, Option<String>, i64,i64)> = conn.query_row(
        "SELECT repeat_source_id,deleted_at,version,reminder_revision FROM todo_tasks WHERE id=?1", [&id],
        |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?)),
    ).optional().map_err(storage_error)?;
    if existing
        .as_ref()
        .is_some_and(|(source, _, _, _)| source.as_deref() != Some(&parent.id))
    {
        return Err("下一次任务标识发生冲突，原任务未改变".into());
    }
    if let Some((_, None, _, _)) = existing {
        // Another device may already have delivered the same deterministic child.
        // Never replace its content or claim that later edits are safe to undo.
        return Ok(Some(RepeatCompletion {
            child_id: id,
            child_version: 1,
            previous_reminder_at: parent.reminder_at.clone(),
        }));
    }
    let version = existing
        .as_ref()
        .map(|(_, _, version, _)| version + 1)
        .unwrap_or(1);
    let mut steps = parent.steps.clone();
    for step in &mut steps {
        step.completed = false;
    }
    let reminder = shifted(&parent.reminder_at, due, next)?;
    let start = shifted(&parent.start_at, due, next)?;
    let reminder_revision = existing
        .as_ref()
        .map(|(_, _, _, revision)| *revision)
        .unwrap_or(0)
        + i64::from(reminder.is_some());
    let timestamp = now();
    let known: bool = conn
        .query_row(
            "SELECT steps_known FROM todo_tasks WHERE id=?1",
            [&parent.id],
            |row| row.get(0),
        )
        .map_err(storage_error)?;
    conn.execute("INSERT INTO todo_tasks(id,customer_name,category,title,note,status,received_at,start_at,due_at,reminder_at,reminder_revision,attachment_paths,created_at,updated_at,version,steps,step_completion,steps_known,repeat,repeat_completion,repeat_source_id,repeat_known)
        VALUES(?1,?2,?3,?4,?5,'pending',?6,?7,?8,?9,?10,?11,?12,?12,?13,?14,'null',?15,?16,'null',?17,1)
        ON CONFLICT(id) DO UPDATE SET customer_name=excluded.customer_name,category=excluded.category,title=excluded.title,note=excluded.note,status='pending',received_at=excluded.received_at,start_at=excluded.start_at,due_at=excluded.due_at,reminder_at=excluded.reminder_at,reminder_revision=excluded.reminder_revision,attachment_paths=excluded.attachment_paths,updated_at=excluded.updated_at,version=excluded.version,steps=excluded.steps,step_completion='null',steps_known=excluded.steps_known,repeat=excluded.repeat,repeat_completion='null',repeat_source_id=excluded.repeat_source_id,repeat_known=1,deleted_at=NULL,archived_at=NULL,completed_at=NULL,urgent_at=NULL,waiting_at=NULL",
        params![id,parent.customer_name,parent.category,parent.title,parent.note,timestamp,start,next.with_timezone(&Utc).to_rfc3339_opts(SecondsFormat::Millis,true),reminder,reminder_revision,serde_json::to_string(&parent.attachment_paths).map_err(|e|e.to_string())?,timestamp,version,serde_json::to_string(&steps).map_err(|e|e.to_string())?,known,serde_json::to_string(rule).map_err(|e|e.to_string())?,parent.id]).map_err(storage_error)?;
    cancel_active_reminders(conn, &id, &timestamp, "repeat_replaced")?;
    workflow::initialize(conn, &id)?;
    if let Some(at) = reminder {
        conn.execute("INSERT INTO todo_reminders(instance_id,task_id,revision,original_at,next_trigger_at,status) VALUES(?1,?2,?3,?4,?4,'scheduled')",params![uuid::Uuid::new_v4().to_string(),id,reminder_revision,at]).map_err(storage_error)?;
    }
    Ok(Some(RepeatCompletion {
        child_id: id,
        child_version: version,
        previous_reminder_at: parent.reminder_at.clone(),
    }))
}

pub(super) fn undo(conn: &Connection, parent: &TodoTask, timestamp: &str) -> Result<(), String> {
    let Some(record) = &parent.repeat_completion else {
        return Ok(());
    };
    let child = get_task(conn, &record.child_id)
        .map_err(|_| "下一次任务已删除或处理，无法撤回本次完成".to_string())?;
    let version: i64 = conn
        .query_row(
            "SELECT version FROM todo_tasks WHERE id=?1",
            [&record.child_id],
            |row| row.get(0),
        )
        .map_err(storage_error)?;
    if child.repeat_source_id.as_deref() != Some(&parent.id)
        || version != record.child_version
        || child.status != TodoStatus::Pending
        || child.archived_at.is_some()
        || child.repeat_completion.is_some()
    {
        return Err("下一次任务已修改或处理，无法撤回本次完成；已保留所有内容".into());
    }
    cancel_active_reminders(conn, &record.child_id, timestamp, "repeat_undo")?;
    conn.execute("UPDATE todo_tasks SET deleted_at=?2,reminder_at=NULL,updated_at=?2,version=version+1 WHERE id=?1",params![record.child_id,timestamp]).map_err(storage_error)?;
    Ok(())
}

pub(super) fn undo_incoming(
    conn: &Connection,
    parent: &TodoTask,
    timestamp: &str,
) -> Result<(), String> {
    if let Some(record) = &parent.repeat_completion {
        let tombstone:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM todo_tasks WHERE id=?1 AND repeat_source_id=?2 AND deleted_at IS NOT NULL AND version=?3 AND status='pending')",params![record.child_id,parent.id,record.child_version+1],|r|r.get(0)).map_err(storage_error)?;
        if tombstone {
            return Ok(());
        }
    }
    undo(conn, parent, timestamp)
}

pub(super) fn restore_reminder(
    conn: &Connection,
    parent: &TodoTask,
    at: Option<&str>,
    timestamp: &str,
) -> Result<(), String> {
    if let Some(at) = at {
        let revision = parent.reminder_revision + 1;
        cancel_active_reminders(conn, &parent.id, timestamp, "repeat_undo")?;
        conn.execute(
            "UPDATE todo_tasks SET reminder_at=?2,reminder_revision=?3 WHERE id=?1",
            params![parent.id, at, revision],
        )
        .map_err(storage_error)?;
        conn.execute("INSERT INTO todo_reminders(instance_id,task_id,revision,original_at,next_trigger_at,status) VALUES(?1,?2,?3,?4,?4,'scheduled')",params![uuid::Uuid::new_v4().to_string(),parent.id,revision,at]).map_err(storage_error)?;
    }
    Ok(())
}

pub(super) fn sync_fields(
    conn: &Connection,
    task: &SyncTask,
    previous: Option<&TodoTask>,
) -> Result<(), String> {
    let version: i64 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(storage_error)?;
    if version < 13 {
        return if task.repeat.as_ref().is_none_or(|r| r.is_none())
            && task.repeat_completion.is_none()
            && task.repeat_source_id.is_none()
        {
            Ok(())
        } else {
            Err("重复功能尚未安全升级，请先恢复附件目录后同步".into())
        };
    }
    if let Some(rule) = &task.repeat {
        if let Some(rule) = rule {
            crate::repeat::validate(rule)?;
        }
        if rule.is_some() && task.due_at.is_none() {
            return Err("同步重复任务缺少交付日期".into());
        }
        if task.repeat_completion.is_some()
            && (rule.is_none() || task.status != TodoStatus::Completed)
        {
            return Err("同步重复完成记录缺少规则或完成状态".into());
        }
        if let Some(source) = &task.repeat_source_id {
            if crate::repeat::child_id(source)? != task.id {
                return Err("同步重复来源标识不匹配".into());
            }
        }
        if let Some(record) = &task.repeat_completion {
            if record.child_version < 1 || crate::repeat::child_id(&task.id)? != record.child_id {
                return Err("同步重复完成记录无效".into());
            }
            if let Some(at) = &record.previous_reminder_at {
                DateTime::parse_from_rfc3339(at).map_err(|_| "同步重复提醒配置无效")?;
            }
        }
        conn.execute("UPDATE todo_tasks SET repeat=?2,repeat_completion=?3,repeat_source_id=?4,repeat_known=1 WHERE id=?1",params![task.id,serde_json::to_string(rule).map_err(|e|e.to_string())?,serde_json::to_string(&task.repeat_completion).map_err(|e|e.to_string())?,task.repeat_source_id]).map_err(storage_error)?;
    }
    let current = get_task(conn, &task.id);
    if let Ok(mut current) = current {
        if let Some(rule) = &current.repeat {
            crate::repeat::validate_due(rule, current.due_at.as_deref())?;
        }
        if current.status == TodoStatus::Completed && current.reminder_at.is_none() {
            current.reminder_at = previous.and_then(|previous| previous.reminder_at.clone());
        }
        if current.status == TodoStatus::Completed
            && current.repeat.is_some()
            && current.repeat_completion.is_none()
            && current.archived_at.is_none()
        {
            let at = current
                .completed_at
                .as_deref()
                .unwrap_or(&current.updated_at);
            if let Some(record) = complete(conn, &current, at)? {
                conn.execute("UPDATE todo_tasks SET repeat_completion=?2,repeat_known=1,updated_at=?3,version=version+1 WHERE id=?1",params![task.id,serde_json::to_string(&record).map_err(|e|e.to_string())?,now()]).map_err(storage_error)?;
            }
        }
    }
    Ok(())
}
