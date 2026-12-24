import { describe, expect, it } from "vitest";
import { selectionResultCanOpenTodo } from "./selectionRecognition";
import type { TodoRecognitionResult } from "../../contracts/todo";

describe("选中内容快捷整理的结果落点", () => {
  it("AI 待办、摘要或附件结果进入新增页", () => {
    const task: TodoRecognitionResult = { kind: "ai", draft: { title: "核对初稿" } };
    const note: TodoRecognitionResult = { kind: "local", draft: { note: "关键要点" }, message: "已读取" };
    const image: TodoRecognitionResult = { kind: "local", draft: { attachmentPaths: ["image-id"] }, message: "已保留附件" };
    expect(selectionResultCanOpenTodo(task)).toBe(true);
    expect(selectionResultCanOpenTodo(note)).toBe(true);
    expect(selectionResultCanOpenTodo(image)).toBe(true);
  });

  it("空剪贴板或只有失败提示时不打开空白新增页", () => {
    const empty: TodoRecognitionResult = { kind: "empty", message: "没有内容" };
    const failedText: TodoRecognitionResult = { kind: "local", draft: {}, message: "网络错误" };
    expect(selectionResultCanOpenTodo(empty)).toBe(false);
    expect(selectionResultCanOpenTodo(failedText)).toBe(false);
  });
});
