import { expect, it } from "vitest";
import { completionAction } from "./completion";
import type { TodoTask } from "../../contracts/todo";

const now = new Date(2026, 8, 29, 12);
const task = (id: string, extra: Partial<TodoTask> = {}) => ({ id, status: "pending", dueAt: new Date(2026, 8, 29).toISOString(), ...extra } as TodoTask);
it("只有完成最后一件今日事项才庆祝，未来任务不阻挡", () => {
  expect(completionAction(task("a"), [task("a", { status: "completed" }), task("future", { dueAt: new Date(2026, 9, 1).toISOString() })], now)).toBe("today-complete");
  expect(completionAction(task("a"), [task("b")], now)).toBe("complete");
  expect(completionAction(task("a", { dueAt: null }), [], now)).toBe("complete");
  expect(completionAction(task("a", { status: "completed" }), [], now)).toBe("complete");
  expect(completionAction(undefined, [], now)).toBe("complete");
});
