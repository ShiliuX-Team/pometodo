pub use crate::repeat::{RepeatCompletion, RepeatRule};
use serde::{Deserialize, Serialize};

pub fn deserialize_optional_nullable<'de, D, T>(
    deserializer: D,
) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TodoStatus {
    Pending,
    InProgress,
    Completed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoStep {
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub completed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepCompletion {
    pub previous_status: TodoStatus,
    pub trigger_step_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoTask {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow: Option<crate::workflow::WorkflowTaskState>,
    #[serde(default)]
    pub repeat: Option<RepeatRule>,
    #[serde(default)]
    pub repeat_completion: Option<RepeatCompletion>,
    #[serde(default)]
    pub repeat_source_id: Option<String>,
    pub id: String,
    #[serde(default)]
    pub steps: Vec<TodoStep>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub step_completion: Option<StepCompletion>,
    pub customer_name: String,
    /// 任务所属分类（如工作、生活、学习）；与客户/来源是两个独立维度，空表示未分类。
    #[serde(default)]
    pub category: String,
    pub title: String,
    pub note: String,
    pub status: TodoStatus,
    /// 真实创建时间；旧备份的权威值仍在BackupRecord外层，缺字段可读取。
    #[serde(default)]
    pub created_at: String,
    pub received_at: String,
    /// 开始时间：用户计划的开工时间点；与交付时间独立，空表示未设置。
    #[serde(default)]
    pub start_at: Option<String>,
    pub due_at: Option<String>,
    #[serde(default)]
    pub reminder_at: Option<String>,
    #[serde(default)]
    pub reminder_revision: i64,
    #[serde(default)]
    pub reminder_next_at: Option<String>,
    pub urgent_at: Option<String>,
    /// 待回复：东西已经交出去、正在等对方回音（例如方案发给甲方，等他确认）。
    /// 这是贴在任务上的一个标记，不是状态——任务本身仍然停在「进行中」。
    #[serde(default)]
    pub waiting_at: Option<String>,
    pub completed_at: Option<String>,
    pub attachment_paths: Vec<String>,
    pub updated_at: String,
    /// 未完成任务的独立归档标记；不为空时任务不出现在普通列表、搜索与统计中。
    pub archived_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoDraft {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_optional_nullable"
    )]
    pub repeat: Option<Option<RepeatRule>>,
    /// 省略表示保留现存步骤，空数组表示用户主动删除全部步骤。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steps: Option<Vec<TodoStep>>,
    /// 仅主动勾选提供；删除、打开弹窗或普通编辑不触发完成。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_step_id: Option<String>,
    pub customer_name: String,
    /// 分类独立于客户/来源；前端不传时按未分类处理。
    #[serde(default)]
    pub category: String,
    pub title: String,
    pub note: String,
    pub received_at: String,
    /// 开始时间：什么时候开工；与交付时间独立。
    #[serde(default)]
    pub start_at: Option<String>,
    pub due_at: Option<String>,
    #[serde(default)]
    pub reminder_at: Option<String>,
    pub attachment_paths: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReminderAction {
    Open,
    Complete,
    Snooze,
    Ignore,
    Start,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoReminder {
    pub instance_id: String,
    pub task_id: String,
    pub revision: i64,
    pub title: String,
    pub customer_name: String,
    pub original_at: String,
    pub next_trigger_at: String,
    pub status: String,
    pub delivered_at: Option<String>,
    pub handled_at: Option<String>,
    pub action: Option<String>,
}

/// 云端同步视图：在界面任务之上补充版本号与删除墓碑，供多端同步使用。
/// 不含 reminder_next_at 这类设备本地派生状态（提醒调度每台设备独立，不参与同步）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncTask {
    /// Missing is an older peer and must not erase business stages or undo history.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow: Option<crate::workflow::WorkflowTaskState>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_optional_nullable"
    )]
    pub repeat: Option<Option<RepeatRule>>,
    #[serde(default)]
    pub repeat_completion: Option<RepeatCompletion>,
    #[serde(default)]
    pub repeat_source_id: Option<String>,
    /// 缺失是旧协议；Some([])是明确清空，不能混为一谈。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub steps: Option<Vec<TodoStep>>,
    #[serde(default)]
    pub step_completion: Option<StepCompletion>,
    /// None 表示旧远端未提供创建时间，不能用修改时间冒充后回传。
    #[serde(default)]
    pub created_at: Option<String>,
    pub id: String,
    pub customer_name: String,
    pub category: String,
    pub title: String,
    pub note: String,
    pub status: TodoStatus,
    pub received_at: String,
    pub start_at: Option<String>,
    pub due_at: Option<String>,
    pub reminder_at: Option<String>,
    pub reminder_revision: i64,
    pub urgent_at: Option<String>,
    pub waiting_at: Option<String>,
    pub completed_at: Option<String>,
    pub archived_at: Option<String>,
    pub deleted_at: Option<String>,
    pub attachment_ids: Vec<String>,
    pub version: i64,
    pub updated_at: String,
}
