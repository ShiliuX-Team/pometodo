/** 仅代表用户操作已经保存成功，不由任务列表刷新推断。 */
export type TaskActionFeedback = "create" | "append" | "start" | "complete" | "today-complete" | "reopen" | "hold" | "restore" | "waiting" | "waiting-cancel";
export const TASK_ACTION_FEEDBACK_EVENT = "pometodo-task-action-feedback";
