/**
 * 一次 Ctrl+V 该干什么。`editing` ＝ 正在编辑一条已有待办，`draftHasContent` ＝ 新建草稿已经有用户内容。
 *
 * 只认一条判据：**焦点在不在输入框里**。在框里就是"我要往这格粘东西"，交回浏览器原生粘贴；
 * 不在框里才轮到程序接管——新建那一侧走整理，编辑那一侧只收剪贴板里的图。
 * 所以「点一下搜索框再 Ctrl+V」绝不会被当成整理（2026-09-26 作者实机报的就是这个）。
 *
 * 曾经这里还有一条"新建那一侧不看焦点、一律走整理"，是为了解决"点新增时光标自动落在
 * 任务内容里，导致 Ctrl+V 永远轮不到整理"。那条已经用更干净的办法治掉了——打开新增时
 * 根本不抢焦点（见 WorkspaceEditor），于是这里不再需要猜意图。
 */
export interface TodoDraftContentLike {
  customerName?: string | null;
  title?: string | null;
  note?: string | null;
  /** 新建表单里的默认接收日期不算用户填写内容；它只在与默认值比较时由调用方决定是否传入。 */
  receivedAt?: string | null;
  dueAt?: string | null;
  dueDate?: string | null;
  startDate?: string | null;
  startTime?: string | null;
  dueTime?: string | null;
  reminderAt?: string | null;
  attachmentPaths?: readonly string[] | null;
  steps?: readonly { text: string }[] | null;
}

export function hasTodoDraftContent(draft: TodoDraftContentLike, failureBaseline?: TodoDraftContentLike | null): boolean {
  // 自动保留的失败原文尚未被编辑时仍归识别流程所有；普通写入会清除这份不可变基线。
  if (draft === failureBaseline) return false;
  return [
    draft.customerName,
    draft.title,
    draft.note,
    draft.dueAt,
    draft.dueDate,
    draft.startDate,
    draft.startTime,
    draft.dueTime,
    draft.reminderAt,
  ].some((value) => typeof value === "string" && value.trim().length > 0)
    || Boolean(draft.attachmentPaths?.some((path) => path.trim().length > 0))
    || Boolean(draft.steps?.some(step => step.text.trim().length > 0));
}

export function clipboardIntent({
  editorOpen,
  editable,
  available,
  busy,
  editing,
  draftHasContent = false,
}: {
  editorOpen: boolean;
  editable: boolean;
  available: boolean;
  busy: boolean;
  editing: boolean;
  draftHasContent?: boolean;
}) {
  if (editable) return "native";
  if (busy) return "ignore";
  // 已有待办或新建草稿已经有内容时都只能追加：Ctrl+V 不能悄悄覆盖用户现场。
  if (editorOpen && (editing || draftHasContent)) return "attachment";
  return available ? "arrange" : "attachment";
}
