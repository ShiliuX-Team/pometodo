/**
 * 工作区列表分组：与 4173 一致的「今日 / 已完成」分组方式，其余状态单组平铺。
 * 只根据真实字段计算展示顺序，不写回任何持久化数据。
 */
import type { WorkspaceTask } from "./formalTodoAdapter";

export type WorkspaceView =
  | "today"
  /** 待回复：东西交出去了、等对方回音。它筛的是任务上的标记，不是任务进度。 */
  | "waiting"
  | "pending"
  | "in-progress"
  | "completed"
  | "stopped";

export type WorkspaceGroupTone = "urgent" | "overdue" | "progressing" | "plain";

export interface WorkspaceGroup {
  key: string;
  /** 空字符串表示该组不显示标题（今日视图的加急组）。 */
  label: string;
  tone: WorkspaceGroupTone;
  collapsible: boolean;
  defaultExpanded: boolean;
  tasks: WorkspaceTask[];
}

function startOfLocalDay(value: Date | string): number {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return Number.NaN;
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function activeDueTime(task: WorkspaceTask): number {
  if (!task.task.dueAt) return Number.NaN;
  return startOfLocalDay(new Date(task.task.dueAt));
}

function isOverdue(task: WorkspaceTask, today: number): boolean {
  const due = activeDueTime(task);
  return Number.isFinite(due) && due < today;
}

/** 最近三天各成一组，再往前统统归进「更早」（2026-10-09 作者：已完成主要用来复盘近几天，不该铺满一屏）。 */
const COMPLETED_EARLIER = "更早";

function completedLabel(task: WorkspaceTask, today: number): string {
  const completed = task.completedAt ? startOfLocalDay(new Date(task.completedAt)) : Number.NaN;
  if (!Number.isFinite(completed)) return COMPLETED_EARLIER;
  const days = Math.round((today - completed) / 86400000);
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  if (days === 2) return "前天";
  return COMPLETED_EARLIER;
}

/** 已完成按完成日期分组，保留数据顺序（列表本身已是最近在前）。近三天展开，「更早」默认折叠。 */
function groupCompleted(tasks: WorkspaceTask[], today: number): WorkspaceGroup[] {
  const order: string[] = [];
  const map = new Map<string, WorkspaceTask[]>();
  for (const task of tasks) {
    const label = completedLabel(task, today);
    if (!map.has(label)) {
      map.set(label, []);
      order.push(label);
    }
    (map.get(label) as WorkspaceTask[]).push(task);
  }
  return order.map((label) => ({
    key: label,
    label,
    tone: "plain" as const,
    collapsible: true,
    defaultExpanded: label !== COMPLETED_EARLIER,
    tasks: map.get(label) as WorkspaceTask[],
  }));
}

export function getWorkspaceGroups(
  tasks: WorkspaceTask[],
  view: WorkspaceView,
  searching: boolean,
  now: Date = new Date(),
): WorkspaceGroup[] {
  if (!tasks.length) return [];
  const today = startOfLocalDay(now);

  if (searching) {
    // 搜索跨状态时按状态归组，避免已完成任务混进「进行中」。
    const buckets: { key: string; label: string; status: WorkspaceTask["status"] }[] = [
      { key: "pending", label: "未开始", status: "pending" },
      { key: "in-progress", label: "进行中", status: "in-progress" },
      { key: "completed", label: "已完成", status: "completed" },
      { key: "stopped", label: "已搁置", status: "stopped" },
    ];
    return buckets
      .map((bucket) => ({
        key: bucket.key,
        label: bucket.label,
        tone: "plain" as const,
        collapsible: false,
        defaultExpanded: true,
        tasks: tasks.filter((task) => task.status === bucket.status),
      }))
      .filter((group) => group.tasks.length > 0);
  }

  if (view === "today") {
    const urgent = tasks.filter((task) => task.urgent);
    const overdue = tasks.filter((task) => !task.urgent && isOverdue(task, today));
    const ordinary = tasks.filter((task) => !task.urgent && !isOverdue(task, today));
    const progressing = ordinary.filter((task) => task.status === "in-progress");
    const pending = ordinary.filter((task) => task.status === "pending");
    return [
      ...(urgent.length ? [{ key: "urgent", label: "加急", tone: "urgent" as const, collapsible: false, defaultExpanded: true, tasks: urgent }] : []),
      ...(overdue.length ? [{ key: "overdue", label: "已逾期", tone: "overdue" as const, collapsible: false, defaultExpanded: true, tasks: overdue }] : []),
      ...(progressing.length ? [{ key: "progressing", label: "进行中", tone: "progressing" as const, collapsible: false, defaultExpanded: true, tasks: progressing }] : []),
      ...(pending.length ? [{ key: "pending", label: "未开始", tone: "plain" as const, collapsible: false, defaultExpanded: true, tasks: pending }] : []),
    ];
  }

  if (view === "completed") {
    return groupCompleted(tasks, today);
  }

  return [{ key: view, label: "", tone: "plain", collapsible: false, defaultExpanded: true, tasks }];
}
