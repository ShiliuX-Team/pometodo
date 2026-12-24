import { describe, expect, it } from "vitest";
import { getTodoRecognitionSource } from "./recognitionSource";

describe("智能整理输入源", () => {
  it("Ctrl+V 即使表单有旧附件也必须读取当前剪贴板", () => {
    expect(getTodoRecognitionSource("clipboard", ["previous.png"])).toEqual({ kind: "clipboard" });
  });

  it("附件触发优先识别最后一张附件", () => {
    expect(getTodoRecognitionSource("attachment", ["first.png", "latest.png"])).toEqual({ kind: "attachment", id: "latest.png" });
  });

  it("附件触发没有附件时回退到剪贴板", () => {
    expect(getTodoRecognitionSource("attachment", [])).toEqual({ kind: "clipboard" });
  });
});
