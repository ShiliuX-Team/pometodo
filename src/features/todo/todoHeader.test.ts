import { describe, expect, it } from "vitest";
import { formatTodoHeaderDate } from "./todoHeader";

describe("待办页标题日期", () => {
  it("使用短日期与星期作为次级信息，避免完整年份抢占标题空间", () => {
    expect(formatTodoHeaderDate(new Date(2026, 8, 10))).toBe("9月10日 周四");
  });
});
