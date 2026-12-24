import { describe, expect, it } from "vitest";
import { isTodoSearchDismissKey, isTodoSearchShortcut } from "./searchState";

describe("待办搜索键盘入口", () => {
  it("在 Windows 使用 Ctrl+F、在 macOS 使用 Cmd+F", () => {
    expect(isTodoSearchShortcut({ key: "f", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, isComposing: false })).toBe(true);
    expect(isTodoSearchShortcut({ key: "F", ctrlKey: false, metaKey: true, altKey: false, shiftKey: false, defaultPrevented: false, isComposing: false })).toBe(true);
    expect(isTodoSearchShortcut({ key: "f", ctrlKey: true, metaKey: false, altKey: true, shiftKey: false, defaultPrevented: false, isComposing: false })).toBe(false);
    expect(isTodoSearchShortcut({ key: "f", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true, defaultPrevented: false, isComposing: false })).toBe(false);
  });

  it("忽略 IME 和已被其他弹层消费的 Escape", () => {
    expect(isTodoSearchDismissKey({ key: "Escape", defaultPrevented: false, isComposing: false })).toBe(true);
    expect(isTodoSearchDismissKey({ key: "Escape", defaultPrevented: true, isComposing: false })).toBe(false);
    expect(isTodoSearchDismissKey({ key: "Escape", defaultPrevented: false, isComposing: true })).toBe(false);
  });
});
