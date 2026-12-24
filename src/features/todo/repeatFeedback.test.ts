import { expect, it } from "vitest";
import type { TodoTask } from "../../contracts/todo";
import { repeatCompletionText } from "./repeatFeedback";

it("按真实事务关联说明下一次，截止时不承诺还会生成", () => {
  const task = { repeat: {}, repeatCompletion: { childId: "next" } } as TodoTask;
  expect(repeatCompletionText(task, { dueAt: new Date(2026, 9, 18, 16).toISOString() } as TodoTask)).toBe("本次已完成，下次为10月18日");
  expect(repeatCompletionText(task)).toBe("本次已完成，下一次任务已生成");
  expect(repeatCompletionText({ ...task, repeatCompletion: null })).toBe("本次已完成，已到重复截止");
});
