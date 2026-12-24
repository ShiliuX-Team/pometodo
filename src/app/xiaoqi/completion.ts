import type { TodoTask } from "../../contracts/todo";
import { isTodoInToday } from "../../features/todo/todoModel";

/** 只由成功的完成动作调用；删除、搁置、改日期、刷新都不能冒充做完。 */
export function completionAction(previous: TodoTask | undefined, remaining: TodoTask[], now = new Date()): "complete" | "today-complete" {
  return previous && !previous.archivedAt && isTodoInToday(previous, now)
    && !remaining.some(task => !task.archivedAt && isTodoInToday(task, now))
    ? "today-complete" : "complete";
}
