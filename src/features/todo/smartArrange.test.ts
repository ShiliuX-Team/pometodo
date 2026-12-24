import { describe, expect, it } from "vitest";
import { clipboardIntent, hasTodoDraftContent } from "./smartArrange";
import { appendTodoRecognitionAttachments, applyTodoRecognitionDraft, type TodoDraftFields } from "./todoModel";

const emptyDraft: TodoDraftFields = { customerName: "", title: "", note: "", receivedAt: "", dueAt: "", reminderAt: "", attachmentPaths: [] };
const retryResult = { title: "核对虚构初稿", customerName: "示例来源", note: "整理后的摘要", receivedAt: "2026-10-08", dueAt: "2026-10-12", attachmentPaths: ["retry-image"] };

it("已有步骤也是手工草稿，不能被快捷整理覆盖", () => {
  expect(hasTodoDraftContent({ steps: [{ text: "用户手工拆分" }] })).toBe(true);
  expect(hasTodoDraftContent({ steps: [{ text: "  " }] })).toBe(false);
});

function applyRetry(current: TodoDraftFields, failureBaseline: TodoDraftFields | null) {
  return hasTodoDraftContent(current, failureBaseline)
    ? appendTodoRecognitionAttachments(current, retryResult)
    : applyTodoRecognitionDraft(current, retryResult);
}

describe("失败原文与成功重试的草稿衔接", () => {
  it("失败自动保留原文但未经编辑时，成功重试填入标题日期并保留附件", () => {
    const failed = applyTodoRecognitionDraft(emptyDraft, { note: "虚构捕获原文", attachmentPaths: ["failed-image"] });
    const retried = applyRetry(failed, failed);
    expect(retried.title).toBe("核对虚构初稿");
    expect(retried.customerName).toBe("示例来源");
    expect(retried.note).toBe("整理后的摘要");
    expect(retried.receivedAt).toBe("2026-10-08T00:00");
    expect(retried.dueAt).toBe("2026-10-12T00:00");
    expect(retried.attachmentPaths).toEqual(["failed-image", "retry-image"]);
  });

  it("用户改过原文、新增输入或改回原文，都不覆盖手工草稿", () => {
    const failed = applyTodoRecognitionDraft(emptyDraft, { note: "虚构捕获原文", attachmentPaths: ["failed-image"] });
    for (const edited of [
      { ...failed, note: "用户补充说明" },
      { ...failed, title: "用户新输入" },
      { ...failed, customerName: "用户来源" },
      { ...failed, dueAt: "2026-10-20T00:00" },
      { ...failed },
    ]) {
      expect(applyRetry(edited, failed)).toEqual({ ...edited, attachmentPaths: ["failed-image", "retry-image"] });
    }
  });

  it("普通已有草稿仍受保护，没有失败基线时不把文字当自动填入", () => {
    const manual = { ...emptyDraft, note: "用户手动内容", attachmentPaths: ["manual-image"] };
    expect(applyRetry(manual, null)).toEqual({ ...manual, attachmentPaths: ["manual-image", "retry-image"] });
  });
});

describe("clipboard intention", () => {
  it("首页粘贴不受已关闭旧任务的残留草稿影响", () => {
    expect(clipboardIntent({ editorOpen: false, editable: false, available: true, busy: false, editing: false, draftHasContent: true })).toBe("arrange");
    expect(clipboardIntent({ editorOpen: false, editable: false, available: true, busy: false, editing: true, draftHasContent: true })).toBe("arrange");
  });

  it("只把用户实际填写的字段或附件视为已有草稿，默认接收日期不算内容", () => {
    expect(hasTodoDraftContent({ title: "", customerName: "", note: "", receivedAt: "2026-09-27", attachmentPaths: [] })).toBe(false);
    expect(hasTodoDraftContent({ title: "结账" })).toBe(true);
    expect(hasTodoDraftContent({ customerName: "小潘" })).toBe(true);
    expect(hasTodoDraftContent({ note: "补充说明" })).toBe(true);
    expect(hasTodoDraftContent({ dueDate: "2026-09-28" })).toBe(true);
    expect(hasTodoDraftContent({ attachmentPaths: ["clipboard.txt"] })).toBe(true);
  });

  // 2026-09-26 作者实机报的 bug：点一下搜索框再 Ctrl+V，结果进了智能整理。
  // 判据只留一条——焦点在输入框里就是"我要往这格粘东西"，任何状态下都不该被抢走。
  it("焦点在任何输入框里（含搜索框、任务内容、来源）都是普通粘贴，AI 开着、正忙都不抢", () => {
    for (const available of [false, true]) for (const busy of [false, true]) for (const editing of [false, true]) {
      expect(clipboardIntent({ editorOpen: true, editable: true, available, busy, editing })).toBe("native");
    }
  });

  it("编辑已有待办：焦点不在框里时，剪贴板里的图只当附件收，不新建也不整理", () => {
    for (const available of [false, true]) {
      expect(clipboardIntent({ editorOpen: true, editable: false, available, busy: false, editing: true, draftHasContent: true })).toBe("attachment");
    }
    for (const available of [false, true]) {
      expect(clipboardIntent({ editorOpen: true, editable: false, available, busy: true, editing: true, draftHasContent: true })).toBe("ignore");
    }
  });

  it("新建草稿已有内容时，后续 Ctrl+V 只追加附件，不再次整理覆盖字段", () => {
    for (const available of [false, true]) {
      expect(clipboardIntent({ editorOpen: true, editable: false, available, busy: false, editing: false, draftHasContent: true })).toBe("attachment");
    }
  });

  it("新建那一侧：没碰任何输入框直接粘贴就走整理", () => {
    expect(clipboardIntent({ editorOpen: true, editable: false, available: true, busy: false, editing: false, draftHasContent: false })).toBe("arrange");
    expect(clipboardIntent({ editorOpen: true, editable: false, available: false, busy: false, editing: false, draftHasContent: false })).toBe("attachment");
    for (const available of [false, true]) {
      expect(clipboardIntent({ editorOpen: true, editable: false, available, busy: true, editing: false, draftHasContent: false })).toBe("ignore");
    }
  });
});
