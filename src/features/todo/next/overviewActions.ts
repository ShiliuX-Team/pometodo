import type { TodoStatus, TodoTask } from "../../../contracts/todo";
import type { TodoWriteResult } from "../useTodoController";
import type { OverviewColumnId } from "./overviewModel";
import { toWorkspaceTask, type WorkspaceTask } from "./formalTodoAdapter";

/** 总览动作只依赖正式控制器的写入接口，便于离线验证失败路径。 */
export interface OverviewActionController {
  getTaskById(id: string): TodoTask | undefined;
  setTaskStatus(id: string, status: TodoStatus): Promise<TodoWriteResult>;
  setTaskWaiting(id: string, waiting: boolean): Promise<TodoWriteResult>;
  archiveTask(id: string): Promise<TodoWriteResult>;
  restoreTask(id: string): Promise<TodoWriteResult>;
}

export interface OverviewActionSuccess {
  ok: true;
  /** 只提示卡片落位无法表达的后果；普通成功不产生提示。 */
  text?: string;
  noop?: boolean;
}

export interface OverviewActionFailure {
  ok: false;
  message: string;
}

export type OverviewActionResult = OverviewActionSuccess | OverviewActionFailure;

export interface OverviewActionRunner {
  move(task: WorkspaceTask, from: OverviewColumnId, to: OverviewColumnId): Promise<OverviewActionResult>;
  isBusy(id: string): boolean;
}

interface TaskSnapshot {
  id: string;
  title: string;
  note: string;
  customerName: string;
  category: string | undefined;
  status: TodoStatus;
  waitingAt: string | null | undefined;
  completedAt: string | null;
  reminderAt: string | null | undefined;
  reminderNextAt: string | null | undefined;
  dueAt: string | null;
  startAt: string | null | undefined;
  archivedAt: string | null | undefined;
  updatedAt: string | undefined;
  attachmentPaths: string[];
}

function snapshotOf(task: TodoTask): TaskSnapshot {
  return {
    id: task.id,
    title: task.title,
    note: task.note,
    customerName: task.customerName,
    category: task.category,
    status: task.status,
    waitingAt: task.waitingAt,
    completedAt: task.completedAt,
    reminderAt: task.reminderAt,
    reminderNextAt: task.reminderNextAt,
    dueAt: task.dueAt,
    startAt: task.startAt,
    archivedAt: task.archivedAt,
    updatedAt: task.updatedAt,
    attachmentPaths: [...task.attachmentPaths],
  };
}

function sameSnapshot(expected: TaskSnapshot, actual: TodoTask): boolean {
  const current = snapshotOf(actual);
  return expected.id === current.id
    && expected.title === current.title
    && expected.note === current.note
    && expected.customerName === current.customerName
    && expected.category === current.category
    && expected.status === current.status
    && expected.waitingAt === current.waitingAt
    && expected.completedAt === current.completedAt
    && expected.reminderAt === current.reminderAt
    && expected.reminderNextAt === current.reminderNextAt
    && expected.dueAt === current.dueAt
    && expected.startAt === current.startAt
    && expected.archivedAt === current.archivedAt
    && expected.updatedAt === current.updatedAt
    && expected.attachmentPaths.length === current.attachmentPaths.length
    && expected.attachmentPaths.every((path, index) => path === current.attachmentPaths[index]);
}

const STALE_TASK: OverviewActionFailure = { ok: false, message: "任务已更新，请直接操作当前任务" };

function statusForColumn(column: OverviewColumnId): TodoStatus | null {
  if (column === "pending") return "pending";
  if (column === "in-progress") return "in_progress";
  return null;
}

function labelForColumn(column: OverviewColumnId): string {
  switch (column) {
    case "pending": return "未开始";
    case "in-progress": return "进行中";
    case "waiting": return "待回复";
    case "completed": return "已完成";
    case "stopped": return "已搁置";
  }
}

function columnMatchesTask(task: TodoTask, column: OverviewColumnId): boolean {
  if (column === "stopped") return Boolean(task.archivedAt);
  if (task.archivedAt) return false;
  if (column === "waiting") return task.status !== "completed" && Boolean(task.waitingAt);
  if (column === "completed") return task.status === "completed";
  if (column === "pending") return task.status === "pending";
  return task.status === "in_progress";
}

function hasReminder(task: TodoTask): boolean {
  return Boolean(task.reminderAt || task.reminderNextAt);
}

function success(remindersCancelled = false): OverviewActionSuccess {
  return remindersCancelled ? { ok: true, text: "这条待办的提醒已取消" } : { ok: true };
}

/**
 * 创建带任务级互斥与快照校验的总览动作执行器，避免拖动覆盖随后编辑的内容。
 */
export function createOverviewActionRunner(controller: OverviewActionController): OverviewActionRunner {
  const busy = new Set<string>();

  async function withLock(id: string, operation: () => Promise<OverviewActionResult>): Promise<OverviewActionResult> {
    if (busy.has(id)) return { ok: false, message: "这条任务正在保存，请稍候" };
    busy.add(id);
    try {
      return await operation();
    } finally {
      busy.delete(id);
    }
  }

  function currentOrStale(id: string, expected: TaskSnapshot): TodoTask | null {
    const current = controller.getTaskById(id);
    if (!current || !sameSnapshot(expected, current)) return null;
    return current;
  }

  async function moveUnlocked(task: WorkspaceTask, from: OverviewColumnId, to: OverviewColumnId): Promise<OverviewActionResult> {
    if (from === to) return { ok: true, noop: true };

    const id = task.id;
    const expected = snapshotOf(task.task);
    const current = currentOrStale(id, expected);
    if (!current || !columnMatchesTask(current, from)) return STALE_TASK;

    if (to === "stopped") {
      if (current.status === "completed") return { ok: false, message: "已完成的待办无需搁置" };
      const result = await controller.archiveTask(id);
      if (!result.ok) return result;
      const after = controller.getTaskById(id);
      if (!after) return { ok: false, message: "任务已保存，但页面暂时无法刷新，请重试" };
      return success(hasReminder(current));
    }

    if (from === "stopped") {
      const result = await controller.restoreTask(id);
      if (!result.ok) return result;
      const restored = controller.getTaskById(id);
      if (!restored || restored.archivedAt) return { ok: false, message: "任务已恢复，但页面暂时无法刷新，请重试" };
      // restore 保留原标记；移回活动状态时仍经过共用分支清待回复，避免落在错误列。
      const restoredFrom = restored.waitingAt ? "waiting" : "pending";
      const moved = await moveUnlocked(toWorkspaceTask(restored), restoredFrom, to);
      if (!moved.ok) return { ok: false, message: `任务已恢复，${moved.message}` };
      return { ...moved, noop: false };
    }

    if (from === "completed" && to === "waiting") {
      return { ok: false, message: "请先重新打开，再标记待回复" };
    }

    // 完成只调用 setTaskStatus：正式服务同事务清待回复、取消提醒调度并推进重复。
    if (to === "completed") {
      const result = await controller.setTaskStatus(id, "completed");
      if (!result.ok) return result;
      const after = controller.getTaskById(id);
      if (!after) return { ok: false, message: "任务已保存，但页面暂时无法刷新，请重试" };
      return success(hasReminder(current));
    }

    // 撤回由原生统一处理；重复任务还要安全撤除下次并恢复原提醒配置的调度。
    if (from === "completed") {
      const status = statusForColumn(to);
      if (!status) return { ok: false, message: "已完成任务不能直接标记待回复" };
      const result = await controller.setTaskStatus(id, status);
      return result.ok ? success() : result;
    }

    // 待回复到另一个活动状态是两个已有命令的组合，故意不伪造事务回滚。
    if (from === "waiting") {
      const targetStatus = statusForColumn(to);
      if (!targetStatus) return { ok: false, message: "内部落点无效，请重试" };
      if (targetStatus === current.status) {
        const cleared = await controller.setTaskWaiting(id, false);
        return cleared.ok ? success() : cleared;
      }
      const moved = await controller.setTaskStatus(id, targetStatus);
      if (!moved.ok) return moved;
      const cleared = await controller.setTaskWaiting(id, false);
      if (!cleared.ok) {
        return {
          ok: false,
          message: `进度已改为${labelForColumn(to)}，待回复标记未取消，请重试`,
        };
      }
      return success();
    }

    if (to === "waiting") {
      const marked = await controller.setTaskWaiting(id, true);
      if (!marked.ok) return marked;
      const after = controller.getTaskById(id);
      if (!after) return { ok: false, message: "任务已保存，但页面暂时无法刷新，请重试" };
      return success();
    }

    const targetStatus = statusForColumn(to);
    if (!targetStatus) return { ok: false, message: "内部落点无效，请重试" };
    const moved = await controller.setTaskStatus(id, targetStatus);
    if (!moved.ok) return moved;

    const after = controller.getTaskById(id);
    if (!after) return { ok: false, message: "任务已保存，但页面暂时无法刷新，请重试" };
    return success();
  }

  return {
    move(task, from, to) {
      return withLock(task.id, () => moveUnlocked(task, from, to));
    },
    isBusy(id) {
      return busy.has(id);
    },
  };
}
