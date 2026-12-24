import type { TodoRecognitionResult } from "../../contracts/todo";

/** 快捷整理只有拿到可确认字段、摘要或附件时才打开新增页，避免失败后弹出空白表单。 */
export function selectionResultCanOpenTodo(result: TodoRecognitionResult): boolean {
  if (result.kind === "empty") return false;
  const draft = result.draft;
  const textFields = [draft.title, draft.customerName, draft.note, draft.receivedAt, draft.dueAt];
  return textFields.some(value => typeof value === "string" && value.trim().length > 0)
    || (draft.attachmentPaths ?? []).some(path => typeof path === "string" && path.trim().length > 0);
}
