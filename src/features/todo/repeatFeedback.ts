import type { TodoTask } from "../../contracts/todo";

export function repeatCompletionText(task: TodoTask, next?: TodoTask): string {
  if (!task.repeatCompletion) return "本次已完成，已到重复截止";
  const due = next?.dueAt ? new Date(next.dueAt) : null;
  return due && Number.isFinite(due.getTime())
    ? `本次已完成，下次为${due.getMonth() + 1}月${due.getDate()}日`
    : "本次已完成，下一次任务已生成";
}
