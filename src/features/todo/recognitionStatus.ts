import type { TodoRecognitionDraft } from "../../contracts/todo";

/** 剪贴板识别结束后的用户可见结果，不把“附件已保存”冒充成“待办已生成”。 */
export type SmartRecognitionResult = "task" | "content" | "attachment" | "failure";
const SMART_RECOGNITION_DEFAULT_NOTICE = "整理完成，请核对后保存";

export function smartRecognitionResultOf(draft: TodoRecognitionDraft, failure = false): SmartRecognitionResult {
  if (failure) return "failure";
  if (draft.title?.trim()) return "task";
  if (draft.note?.trim()) return "content";
  return "attachment";
}

function attachmentSuffix(count: number): string {
  return count > 0 ? ` · ${count}附件` : "";
}

/** 顶部智能整理行的结果文案。 */
export function smartRecognitionRowText(
  result: SmartRecognitionResult | null | undefined,
  attachmentCount: number,
  fallbackLabel = "智能整理完成",
): string {
  switch (result) {
    case "failure":
      return "整理未完成";
    case "task":
      return `已完成整理${attachmentSuffix(attachmentCount)}`;
    case "content":
      return `已读取但未识别出待办${attachmentSuffix(attachmentCount)}`;
    case "attachment":
      return attachmentCount > 0 ? `已添加${attachmentSuffix(attachmentCount)}` : "未读取到可整理的内容";
    default:
      return `${fallbackLabel}${attachmentSuffix(attachmentCount)}`;
  }
}

/** 右下角默认提示核对后保存；具体日期等提醒优先保留。 */
export function smartRecognitionNotice(
  result: SmartRecognitionResult,
  attachmentCount: number,
  originalMessage?: string,
): string {
  const detail = originalMessage?.trim();
  if (detail) return detail;
  if (result === "failure") return "整理未完成，可稍后重试或手动填写";
  if (result === "task") return SMART_RECOGNITION_DEFAULT_NOTICE;
  if (result === "content") return "已读取内容，未识别出待办，请核对备注";
  return attachmentCount > 0 ? "已保留附件，未整理出待办，可重试或手动填写" : "未读取到可整理的内容，请重新复制后重试";
}
