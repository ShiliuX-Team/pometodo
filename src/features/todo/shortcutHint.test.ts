import { describe, expect, it } from "vitest";
import { markTodoShortcutHintShown, shouldShowTodoShortcutHint, TODO_SHORTCUT_HINT_STORAGE_KEY } from "./shortcutHint";

function storage(initial?: string) {
  let value = initial ?? null;
  return {
    getItem: (key: string) => key === TODO_SHORTCUT_HINT_STORAGE_KEY ? value : null,
    setItem: (key: string, next: string) => { if (key === TODO_SHORTCUT_HINT_STORAGE_KEY) value = next; },
  };
}

describe("主页快捷键一次性引导", () => {
  it("首次未记录时显示，标记后后续打开不再显示", () => {
    const store = storage();
    expect(shouldShowTodoShortcutHint(store)).toBe(true);
    markTodoShortcutHintShown(store);
    expect(shouldShowTodoShortcutHint(store)).toBe(false);
  });

  it("已记录的引导不会因为重新打开或日期变化再次出现", () => {
    expect(shouldShowTodoShortcutHint(storage("1"))).toBe(false);
  });

  it("本机存储不可用时仍允许当前会话给出一次引导", () => {
    expect(shouldShowTodoShortcutHint(null)).toBe(true);
  });
});
