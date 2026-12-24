//! Business stages retain the three core lifecycle semantics used by reminders and repeats.
use crate::models::TodoStatus;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const MAX_WORKFLOW_HISTORY: usize = 100;
pub const MAX_WORKFLOW_STAGES: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowStageIcon {
    Circle,
    Dots,
    Clock,
    Flag,
    Star,
    Checklist,
    #[serde(rename = "circle-alert")]
    CircleAlert,
    #[serde(rename = "circle-plus")]
    CirclePlus,
    #[serde(rename = "circle-question")]
    CircleQuestion,
    #[serde(rename = "circle-star")]
    CircleStar,
    Hourglass,
}

fn is_false(value: &bool) -> bool { !*value }

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowStage {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<WorkflowStageIcon>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub hidden: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowDefinition {
    pub revision: i64,
    pub stages: Vec<WorkflowStage>,
}

impl Default for WorkflowDefinition {
    fn default() -> Self {
        Self {
            revision: 0,
            stages: vec![
                WorkflowStage {
                    id: "pending".into(),
                    name: "未开始".into(),
                    icon: None,
                    hidden: false,
                },
                WorkflowStage {
                    id: "progress".into(),
                    name: "进行中".into(),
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
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowHistoryEntry {
    pub stage_id: String,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkflowTaskState {
    pub stage_id: String,
    pub started_at: Option<String>,
    #[serde(default)]
    pub history: Vec<WorkflowHistoryEntry>,
}

pub fn stage_for_status(status: TodoStatus) -> &'static str {
    match status {
        TodoStatus::Pending => "pending",
        TodoStatus::InProgress => "progress",
        TodoStatus::Completed => "done",
    }
}
pub fn status_for_stage(id: &str) -> TodoStatus {
    match id {
        "pending" => TodoStatus::Pending,
        "done" => TodoStatus::Completed,
        _ => TodoStatus::InProgress,
    }
}
pub fn legacy_state(status: TodoStatus) -> WorkflowTaskState {
    WorkflowTaskState {
        stage_id: stage_for_status(status).into(),
        started_at: None,
        history: vec![],
    }
}
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
pub fn validate_definition(value: &WorkflowDefinition) -> Result<(), String> {
    if value.revision < 0
        || value.revision > 9_007_199_254_740_991
        || value.stages.len() < 3
        || value.stages.len() > MAX_WORKFLOW_STAGES
        || value.stages.first().map(|s| s.id.as_str()) != Some("pending")
        || value.stages.last().map(|s| s.id.as_str()) != Some("done")
    {
        return Err("状态流转需保留起点、至少一个中间阶段和完成终点".into());
    }
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    for stage in &value.stages {
        let name = stage.name.trim();
        if !valid_id(&stage.id)
            || name.is_empty()
            || name.chars().count() > 16
            || name != stage.name
            || !ids.insert(&stage.id)
            || !names.insert(name.to_lowercase())
            || (matches!(stage.id.as_str(), "pending" | "done") && (stage.icon.is_some() || stage.hidden))
        {
            return Err("状态标识或名称无效，名称不能重复".into());
        }
    }
    if !ids.contains(&"progress".to_string()) {
        return Err("需保留原进行中阶段".into());
    }
    Ok(())
}
pub fn validate_task_state(value: &WorkflowTaskState, status: TodoStatus) -> Result<(), String> {
    if !valid_id(&value.stage_id)
        || status_for_stage(&value.stage_id) != status
        || value.history.len() > MAX_WORKFLOW_HISTORY
    {
        return Err("任务阶段或撤销记录无效".into());
    }
    for date in value.started_at.iter().chain(
        value
            .history
            .iter()
            .flat_map(|h| h.started_at.iter().chain(h.completed_at.iter())),
    ) {
        chrono::DateTime::parse_from_rfc3339(date).map_err(|_| "任务流转时间无效")?;
    }
    for entry in &value.history {
        if !valid_id(&entry.stage_id) || (entry.stage_id != "done" && entry.completed_at.is_some())
        {
            return Err("任务撤销记录无效".into());
        }
    }
    Ok(())
}

pub fn validate_references(
    state: &WorkflowTaskState,
    definition: &WorkflowDefinition,
) -> Result<(), String> {
    if !definition.stages.iter().any(|s| s.id == state.stage_id)
        || state
            .history
            .iter()
            .any(|h| !definition.stages.iter().any(|s| s.id == h.stage_id))
    {
        return Err("任务或撤销记录引用了不存在的业务阶段".into());
    }
    Ok(())
}

/// Missing workflow from an older peer preserves local history; explicit lifecycle changes
/// append the actual previous stage, without pretending the peer visited intermediate stages.
pub fn reconcile_legacy_state(
    previous: Option<&WorkflowTaskState>,
    previous_status: TodoStatus,
    next_status: TodoStatus,
    completed_at: Option<&str>,
) -> Option<WorkflowTaskState> {
    let previous = previous?;
    if previous_status == next_status {
        return Some(previous.clone());
    }
    let mut state = previous.clone();
    state.history.push(WorkflowHistoryEntry {
        stage_id: state.stage_id.clone(),
        started_at: state.started_at.clone(),
        completed_at: if previous_status == TodoStatus::Completed {
            completed_at.map(str::to_owned)
        } else {
            None
        },
    });
    if state.history.len() > MAX_WORKFLOW_HISTORY {
        state.history.remove(0);
    }
    state.stage_id = stage_for_status(next_status).into();
    Some(state)
}
