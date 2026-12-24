import { describe, expect, it } from "vitest";
import { shouldHandleSettingsEscape } from "./SettingsPage";

describe("设置页中文输入与反馈关闭", () => {
  it("输入法候选取消由输入法处理，父级不能关闭反馈框", () => {
    expect(shouldHandleSettingsEscape({ key: "Escape", isComposing: true, keyCode: 27 })).toBe(false);
    expect(shouldHandleSettingsEscape({ key: "Escape", isComposing: false, keyCode: 229 })).toBe(false);
    expect(shouldHandleSettingsEscape({ key: "Escape", isComposing: false, keyCode: 27 })).toBe(true);
    expect(shouldHandleSettingsEscape({ key: "Enter", isComposing: false, keyCode: 13 })).toBe(false);
  });
});
