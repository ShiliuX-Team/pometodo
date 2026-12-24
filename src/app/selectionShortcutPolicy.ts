import type { FeedbackMessage } from "../features/todo/next/WorkspaceFeedback";

function needsMacSelectionPermission(message: string): boolean {
  return message.includes("辅助功能中允许 PomeTodo");
}

/** 权限操作步骤留在主面板，等用户读完或手动关闭。 */
export function selectionShortcutFeedback(message: string, fallback?: string): FeedbackMessage {
  if (needsMacSelectionPermission(message)) return { tone: "error", text: message, persistent: true };
  return { tone: "error", text: conciseSelectionShortcutMessage(message, fallback) };
}

/** 快捷整理只保护待办编辑与保存，不把设置页本身当作未完成草稿。 */
export function selectionShortcutBlockMessage(state: {
  todoEditorOpen: boolean;
  todoBusy: boolean;
}): string | null {
  if (state.todoBusy) return "正在处理，请稍后整理";
  if (state.todoEditorOpen) return "请先保存或关闭待办";
  return null;
}

/** 面向用户的快捷整理提示限制为短句；完整技术信息仍由原生错误和日志保留。 */
export function conciseSelectionShortcutMessage(
  message: string | null | undefined,
  fallback = "整理失败，请稍后重试",
): string {
  const compact = message?.replace(/\s+/g, " ").trim() ?? "";
  if (!compact) return fallback;
  if (needsMacSelectionPermission(compact)) return "需要辅助功能授权，请查看主面板";
  if (/快捷键注册失败|可能已被系统或其他程序占用|already registered/i.test(compact)) return "快捷键已被占用";
  if (/系统保留组合|system reserved/i.test(compact)) return "系统快捷键不可用";
  const characters = Array.from(compact);
  return characters.length <= 32 ? compact : `${characters.slice(0, 31).join("")}…`;
}
