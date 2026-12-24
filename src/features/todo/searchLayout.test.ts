import { describe, expect, it } from "vitest";
import { shouldCollapseTodoSearch, TODO_SEARCH_COMPACT_BREAKPOINT } from "./searchLayout";

describe("待办页窄面板搜索状态", () => {
  it("正在输入时删空或改变窗口宽度都不收起", () => {
    expect(shouldCollapseTodoSearch(true, "", true)).toBe(false);
    expect(shouldCollapseTodoSearch(true, "   ", true)).toBe(false);
  });
  it("空查询在窄面板自动回到图标态", () => {
    expect(shouldCollapseTodoSearch(true, "")).toBe(true);
    expect(shouldCollapseTodoSearch(true, "   ")).toBe(true);
  });

  it("已有查询不因窄面板调整而被收起", () => {
    expect(shouldCollapseTodoSearch(true, "展板")).toBe(false);
    expect(shouldCollapseTodoSearch(false, "")).toBe(false);
  });

  it("在比原先更窄的面板宽度也优先保留输入框", () => {
    expect(TODO_SEARCH_COMPACT_BREAKPOINT).toBe(720);
  });
});
