/**
 * 工作台总览的纯展示规则。
 *
 * 总览不引入新的任务状态：waiting 只是任务上的待回复标记，completed 只显示
 * 本地今天完成的任务。写入动作由 overviewActions 统一经过正式控制器执行。
 */
import type { TodoTask } from "../../../contracts/todo";
import { getVisibleTodoTasks, taskMatchesCategory } from "../todoModel";
import { resolveSearchMatcher } from "../conditionQuery";
import type { WorkspaceTask } from "./formalTodoAdapter";

export type OverviewColumnId = "pending" | "in-progress" | "waiting" | "completed" | "stopped";
export type OverviewEntry = "list" | "overview";

export const OVERVIEW_COLUMN_IDS: readonly OverviewColumnId[] = [
  "pending",
  "in-progress",
  "waiting",
  "completed",
  "stopped",
];

export const DEFAULT_OVERVIEW_COLUMNS: OverviewColumnId[] = [
  "pending",
  "in-progress",
  "completed",
];

export const OVERVIEW_PREFERENCES_STORAGE_KEY = "pometodo.workbench.overview.v1";

export interface OverviewPreferences {
  columns: OverviewColumnId[];
  /** 全部列的位置，包括隐藏列；显隐切换不能把列移到末尾。 */
  order: OverviewColumnId[];
  lastEntry: OverviewEntry;
}

export interface OverviewGroups {
  pending: WorkspaceTask[];
  "in-progress": WorkspaceTask[];
  waiting: WorkspaceTask[];
  completed: WorkspaceTask[];
  stopped: WorkspaceTask[];
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function startOfLocalDay(value: Date): number {
  const date = new Date(value.getTime());
  if (Number.isNaN(date.getTime())) return Number.NaN;
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function parseTime(value: string | null | undefined): number {
  if (!value) return Number.NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : Number.NaN;
}

/** completedAt 按本地日历判断；交付日期和提醒时间都不参与。 */
export function isOverviewCompletedToday(task: Pick<WorkspaceTask, "status" | "completedAt">, now: Date): boolean {
  if (task.status !== "completed") return false;
  const completedAt = parseTime(task.completedAt);
  const today = startOfLocalDay(now);
  if (!Number.isFinite(completedAt) || !Number.isFinite(today)) return false;
  return startOfLocalDay(new Date(completedAt)) === today;
}

function emptyGroups(): OverviewGroups {
  return {
    pending: [],
    "in-progress": [],
    waiting: [],
    completed: [],
    stopped: [],
  };
}

/**
 * 把已经完成搜索／分类筛选的任务放进总览列。
 * columns 只决定 waiting 标记是否独占一列；隐藏其它列不会把任务改搬到别列。
 */
export function groupOverviewTasks(
  tasks: readonly WorkspaceTask[],
  columns: readonly OverviewColumnId[],
  now: Date,
): OverviewGroups {
  const groups = emptyGroups();
  const waitingVisible = columns.includes("waiting");

  for (const task of tasks) {
    if (task.status === "stopped") {
      groups.stopped.push(task);
      continue;
    }
    if (task.status === "completed") {
      if (isOverviewCompletedToday(task, now)) groups.completed.push(task);
      continue;
    }
    if (task.status !== "pending" && task.status !== "in-progress") continue;
    if (waitingVisible && task.waiting) {
      groups.waiting.push(task);
    } else {
      groups[task.status].push(task);
    }
  }

  groups.completed = groups.completed
    .map((task, index) => ({ task, index, time: parseTime(task.completedAt) }))
    .sort((left, right) => right.time - left.time || left.index - right.index)
    .map(({ task }) => task);
  return groups;
}

/** 总览自己的搜索／分类交集；排序复用正式待办的稳定规则。 */
export function filterOverviewTasks(
  tasks: readonly TodoTask[],
  query: string,
  category: string,
  now = new Date(),
): TodoTask[] {
  // 与正式列表同一套判定：字面命中 ∪ 条件命中（「总览里搜逾期的」也该给真正逾期的）。
  const matchesSearch = resolveSearchMatcher(query, now);
  const matched = tasks.filter((task) =>
    matchesSearch(task)
    && (category === "all" || taskMatchesCategory(task, category)),
  );
  return getVisibleTodoTasks([...matched]);
}

function isOverviewColumnId(value: unknown): value is OverviewColumnId {
  return typeof value === "string" && (OVERVIEW_COLUMN_IDS as readonly string[]).includes(value);
}

/** 保留合法列的顺序；异常、重复、未知和全部隐藏均回到默认三列。 */
export function normalizeOverviewColumns(value: unknown): OverviewColumnId[] {
  if (!Array.isArray(value) || value.length === 0) return [...DEFAULT_OVERVIEW_COLUMNS];
  const columns: OverviewColumnId[] = [];
  for (const item of value) {
    // 损坏记忆仍沿用安全默认值，不改变合法偏好的位置。
    if (!isOverviewColumnId(item) || columns.includes(item)) return [...DEFAULT_OVERVIEW_COLUMNS];
    columns.push(item);
  }
  return columns;
}

/** 旧完整顺序补入新列，不改变已有位置。隐藏列也保留在完整顺序里。 */
export function normalizeOverviewOrder(value: unknown): OverviewColumnId[] {
  if (!Array.isArray(value)) return [...OVERVIEW_COLUMN_IDS];
  const order: OverviewColumnId[] = [];
  for (const item of value) {
    if (!isOverviewColumnId(item) || order.includes(item)) return [...OVERVIEW_COLUMN_IDS];
    order.push(item);
  }
  return [...order, ...OVERVIEW_COLUMN_IDS.filter((column) => !order.includes(column))];
}

export function normalizeOverviewPreferences(value: unknown): OverviewPreferences {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const order = normalizeOverviewOrder(record.order);
  const visible = normalizeOverviewColumns(record.columns);
  return {
    columns: order.filter((column) => visible.includes(column)),
    order,
    lastEntry: record.lastEntry === "overview" ? "overview" : "list",
  };
}

export function readOverviewPreferences(storage: StorageLike | null | undefined): OverviewPreferences {
  try {
    const raw = storage?.getItem(OVERVIEW_PREFERENCES_STORAGE_KEY);
    return normalizeOverviewPreferences(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeOverviewPreferences(null);
  }
}

export function writeOverviewPreferences(
  storage: StorageLike | null | undefined,
  value: Partial<OverviewPreferences>,
): OverviewPreferences {
  const current = readOverviewPreferences(storage);
  const next = normalizeOverviewPreferences({
    columns: value.columns ?? current.columns,
    order: value.order ?? current.order,
    lastEntry: value.lastEntry ?? current.lastEntry,
  });
  try {
    storage?.setItem(OVERVIEW_PREFERENCES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 存储不可写不应阻止总览当次使用；下次启动会回到默认偏好。
  }
  return next;
}
