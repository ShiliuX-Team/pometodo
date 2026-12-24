use crate::models::{StepCompletion, TodoStatus, TodoStep, TodoTask};
use std::collections::HashSet;

pub fn validate_steps(steps: Vec<TodoStep>) -> Result<Vec<TodoStep>, String> {
    if steps.len() > 100 {
        return Err("一条任务最多添加100个步骤".into());
    }
    let mut ids = HashSet::new();
    let mut result = Vec::new();
    for mut step in steps {
        step.text = step.text.trim().to_string();
        if step.text.is_empty() {
            continue;
        }
        if step.id.is_empty() || step.id.len() > 64 || !ids.insert(step.id.clone()) {
            return Err("步骤标识重复或无效，请重新打开步骤".into());
        }
        if step.text.chars().count() > 200 {
            return Err("每个步骤最多填写200个字".into());
        }
        result.push(step);
    }
    Ok(result)
}

/// 同步状态必须完整且有效；不把损坏的远端清单静默过滤成空清单。
pub fn validate_sync_state(
    steps: &[TodoStep],
    completion: Option<&StepCompletion>,
    status: TodoStatus,
) -> Result<(), String> {
    if validate_steps(steps.to_vec())? != steps {
        return Err("同步步骤内容无效".into());
    }
    if completion.is_some_and(|record| {
        status != TodoStatus::Completed
            || record.previous_status == TodoStatus::Completed
            || steps.is_empty()
            || !steps.iter().all(|step| step.completed)
            || !steps.iter().any(|step| step.id == record.trigger_step_id)
    }) {
        return Err("同步步骤完成记录无效".into());
    }
    Ok(())
}

pub fn completion_trigger<'a>(
    previous: &TodoTask,
    steps: &'a [TodoStep],
    trigger: Option<&'a str>,
) -> Option<&'a str> {
    if previous.status == TodoStatus::Completed
        || previous.archived_at.is_some()
        || steps.is_empty()
        || !steps.iter().all(|step| step.completed)
    {
        return None;
    }
    let id = trigger?;
    if !steps.iter().any(|step| step.id == id && step.completed)
        || previous
            .steps
            .iter()
            .any(|step| step.id == id && step.completed)
    {
        return None;
    }
    Some(id)
}
