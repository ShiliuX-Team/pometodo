/** 待办页标签的展示配置；任务内部状态仍由 todo.ts 的稳定键维护。 */
export const TODO_TAB_KEYS = ["today", "pending", "in_progress", "completed"] as const;
export type TodoTabKey = (typeof TODO_TAB_KEYS)[number];
/** 归档是未完成任务的独立入口，固定显示在已完成标签左侧，可改名但不参与排序。 */
export type TodoTabExtraKey = "archived";
export type TodoTabLabelKey = TodoTabKey | TodoTabExtraKey;
export type TodoTabLabels = Partial<Record<TodoTabLabelKey, string>>;
export interface TodoTabSettings {
  order: TodoTabKey[];
  labels: TodoTabLabels;
  /** 侧栏里隐藏的状态键；只影响显示，筛选与统计照旧。 */
  hidden: TodoTabLabelKey[];
}
export interface TodoTabSettingsPatch {
  todoTabOrder?: TodoTabKey[];
  todoTabLabels?: TodoTabLabels;
  todoTabHidden?: TodoTabLabelKey[];
}
export type TodoTabSettingsUpdateResult = { ok: true } | { ok: false; message: string };
