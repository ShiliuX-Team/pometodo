/**
 * PomeTodo 待办纯逻辑：筛选、排序、计数、日期展示与识别回填。
 * 提取自 sltool 待办模块；任务、筛选与识别草稿类型来自固定接口，
 * 本模块不再重复定义数据结构，也不包含记账动作与旧数据导入摘要。
 */
import { match as matchPinyin } from "pinyin-pro";
import type {
  TodoFilter,
  TodoRecognitionDraft,
  TodoStatus,
  TodoStatusCounts,
  TodoTask,
} from "../../contracts/todo";

export type { TodoFilter, TodoRecognitionDraft, TodoStatus, TodoStatusCounts, TodoTask };

export const TODO_BATCH_SIZE = 10;

export interface TodoQuickDueOption {
  label: string;
  days: number;
}

export const DEFAULT_TODO_QUICK_DUE_OPTIONS: TodoQuickDueOption[] = [
  { label: "今天", days: 0 },
  { label: "明天", days: 1 },
  { label: "后天", days: 2 },
  { label: "+3天", days: 3 },
  { label: "+7天", days: 7 },
];

export interface TodoListSlice {
  items: TodoTask[];
  hasMore: boolean;
  hiddenCount: number;
}

export interface TodoDueInfo {
  tone: "overdue" | "today" | "upcoming" | "normal" | "completed";
  label: string;
}

/** 完成/交付动词词包；工作场景为「交付」，生活/学习为「完成」。 */
export interface TodoDueWords {
  today: string;
  tomorrow: string;
  onTime: string;
  late: (days: number) => string;
  unscheduled: string;
  clear: string;
  expiringToday: string;
}

export function dueWordsFor(dueWord: "交付" | "完成"): TodoDueWords {
  const todayWord = dueWord === "交付" ? "今日" : "今天";
  return {
    today: `${todayWord}${dueWord}`,
    tomorrow: `明天${dueWord}`,
    onTime: `按时${dueWord}`,
    late: (days) => `逾期 ${days} 天${dueWord}`,
    unscheduled: `未设${dueWord}日期`,
    clear: `不设${dueWord}日期`,
    expiringToday: `${todayWord}到期`,
  };
}

const DEFAULT_DUE_WORDS = dueWordsFor("交付");

export type TodoWorkflowAction = "defer" | "start" | "rollback" | "complete" | "restore";

/** 新增和编辑弹层的表单字段；日期是表单显示值，保存前再转 ISO。 */
export interface TodoDraftFields {
  customerName: string;
  title: string;
  note: string;
  receivedAt: string;
  dueAt: string;
  reminderAt?: string;
  attachmentPaths: string[];
}

const statusRank: Record<TodoStatus, number> = {
  pending: 0,
  in_progress: 1,
  completed: 2,
};

/**
 * 分类名比较只用这一个口径：去空格 + 忽略大小写。计数、筛选、候选列表、编辑框选中项
 * 必须共用它，否则侧栏写的条数会和点进去看到的不一致；Rust 侧 `categories()` 合并分类
 * 时用的也是同一规则（trim + 小写），两边不能各写一份。
 */
export function categoryKey(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase();
}

/** 这条任务是否属于侧栏当前选中的分类。 */
export function taskMatchesCategory(task: Pick<TodoTask, "category">, sourceId: string): boolean {
  return categoryKey(task.category) === categoryKey(sourceId);
}

/**
 * 按分类数任务，键是归一化后的分类名（空串就是「未分类」）。
 * 侧栏决定显不显示、条数徽标都读这里，才能和点进去看到的列表是同一个数。
 */
export function countTasksByCategory(tasks: readonly Pick<TodoTask, "category">[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const task of tasks) {
    const key = categoryKey(task.category);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/**
 * 列表顺序。order＝"added" 时未完成任务按添加时间、新的在前（2026-10-09 群反馈：想按录入先后看）；
 * 加急永远在最前，已完成永远按完成时间——这两条不跟排序设置走。
 */
export function getVisibleTodoTasks(tasks: TodoTask[], order: "due" | "added" = "due") {
  return [...tasks].sort((a, b) => {
    if (a.status === "completed" && b.status === "completed") {
      return getCompletedSortTime(b) - getCompletedSortTime(a);
    }

    const aUrgent = a.status !== "completed" && Boolean(a.urgentAt);
    const bUrgent = b.status !== "completed" && Boolean(b.urgentAt);
    if (aUrgent !== bUrgent) return bUrgent ? 1 : -1;
    if (aUrgent && bUrgent) {
      const urgentDiff = Date.parse(b.urgentAt ?? "") - Date.parse(a.urgentAt ?? "");
      if (urgentDiff !== 0) return urgentDiff;
    }

    if (a.status !== "completed" && b.status !== "completed" && order === "added") {
      const addedDiff = (parseTime(b.createdAt) || 0) - (parseTime(a.createdAt) || 0);
      // 同一毫秒也保持固定顺序，不回落到交付或修改时间，编辑不应改变添加顺序。
      return addedDiff || a.id.localeCompare(b.id);
    }

    if (a.status !== "completed" && b.status !== "completed") {
      const aDue = getActiveDueSortTime(a);
      const bDue = getActiveDueSortTime(b);
      if (aDue !== bDue) return aDue - bDue;
      if (Number.isFinite(aDue) && a.status !== b.status) {
        return a.status === "in_progress" ? -1 : 1;
      }
      return getActivitySortTime(b) - getActivitySortTime(a);
    }

    const statusDiff = statusRank[a.status] - statusRank[b.status];
    if (statusDiff !== 0) return statusDiff;
    return Date.parse(b.receivedAt) - Date.parse(a.receivedAt);
  });
}

/**
 * 待回复的任务：贴了标记、并且还没结束的。
 *
 * 这是一条**展示口径**，不是任务状态——任务仍然停在原来的状态上。
 * 和「加急」同一套：已完成的任务谈不上"还在等谁"，所以一律不算。
 * 计数、筛选、列表三处都调这一个函数，避免各写一遍时口径走散。
 */
export function filterWaitingTasks(tasks: readonly TodoTask[]): TodoTask[] {
  return tasks.filter((task) => task.status !== "completed" && Boolean(task.waitingAt));
}

/** 「今日」= 未结束任务中的加急、已经开始、已逾期或今天到期。
    日期按本地日历判断：今天稍晚开始的也属于今天；开始和交付日期都没设的仍等待安排。 */
export function isTodoInToday(task: TodoTask, now = new Date()) {
  if (task.status === "completed" || task.archivedAt) return false;
  if (task.urgentAt) return true;
  const today = startOfLocalDay(now);
  return [task.startAt, task.dueAt].some((value) => {
    if (!value) return false;
    const date = new Date(value);
    return !Number.isNaN(date.getTime()) && startOfLocalDay(date) <= today;
  });
}

export function getFilteredTodoTasks(
  tasks: TodoTask[],
  filter: TodoFilter,
  now = new Date(),
) {
  if (filter === "today") {
    return tasks.filter((task) => isTodoInToday(task, now));
  }

  return tasks.filter((task) => task.status === filter);
}

const HAN_CHARACTER = /\p{Script=Han}/u;
const PINYIN_QUERY = /^[a-z]+$/;

function matchesPinyin(text: string, query: string) {
  if (!PINYIN_QUERY.test(query) || !HAN_CHARACTER.test(text)) return false;
  return matchPinyin(text, query) !== null;
}

/** 客户、任务内容和备注支持原文字面匹配，以及拼音全拼／首字母匹配。 */
export function matchTodoSearch(task: TodoTask, search: string) {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  if ([task.customerName, task.title, task.note].some((text) => text.toLowerCase().includes(query))) {
    return true;
  }
  return [task.customerName, task.title].some((text) => matchesPinyin(text, query));
}

export function getTodoStatusCounts(tasks: TodoTask[], now = new Date()): TodoStatusCounts {
  return tasks.reduce<TodoStatusCounts>(
    (counts, task) => {
      if (isTodoInToday(task, now)) {
        counts.today += 1;
      }
      counts[task.status] += 1;
      return counts;
    },
    { today: 0, pending: 0, in_progress: 0, completed: 0 },
  );
}

export function getTodoListSlice(tasks: TodoTask[], limit = TODO_BATCH_SIZE): TodoListSlice {
  const safeLimit = Math.max(0, limit);
  const items = tasks.slice(0, safeLimit);
  const hiddenCount = Math.max(0, tasks.length - items.length);

  return {
    items,
    hasMore: hiddenCount > 0,
    hiddenCount,
  };
}

export interface TodoDisplayGroup {
  key: string;
  label: string;
  tone: string;
  tasks: TodoTask[];
}

/** Safari 11 没有 Array.prototype.flatMap；任务分组需要一条不依赖新 API 的展开路径。 */
export function flattenTodoGroups(groups: TodoDisplayGroup[]): TodoTask[] {
  return groups.reduce<TodoTask[]>((tasks, group) => tasks.concat(group.tasks), []);
}

/** 展示分组不改变持久化状态；无日期和未来加急仍保留在今日。 */
export function getTodoDisplayGroups(tasks: TodoTask[], filter: TodoFilter, searching: boolean, now = new Date(), words = DEFAULT_DUE_WORDS): TodoDisplayGroup[] {
  if (searching) {
    const completed = getCompletedTodoGroups(tasks, now);
    return [
      { key: "pending", label: "未开始", tone: "today", tasks: tasks.filter(task => task.status === "pending") },
      { key: "in_progress", label: "进行中", tone: "upcoming", tasks: tasks.filter(task => task.status === "in_progress") },
      { key: "recent", label: "最近已完成", tone: "normal", tasks: flattenTodoGroups(completed.recent) },
      { key: "archived", label: "历史已完成", tone: "normal", tasks: flattenTodoGroups(completed.archived) },
    ].filter(group => group.tasks.length);
  }
  if (filter !== "today") return [{ key: filter, label: "", tone: "normal", tasks }];
  const day = startOfLocalDay(now);
  const keyFor = (task: TodoTask) => {
    if (task.urgentAt) return "urgent";
    const due = getActiveDueSortTime(task);
    if (!Number.isFinite(due)) return "unscheduled";
    if (due < day) return "overdue";
    if (due === day) return task.status === "in_progress" ? "progress" : "pending";
    return "urgent";
  };
  return [
    { key: "urgent", label: "加急", tone: "overdue" },
    { key: "overdue", label: "已逾期", tone: "overdue" },
    { key: "progress", label: "进行中", tone: "upcoming" },
    { key: "pending", label: "未开始", tone: "today" },
    { key: "unscheduled", label: words.unscheduled, tone: "normal" },
  ].map(group => ({ ...group, tasks: tasks.filter(task => keyFor(task) === group.key) })).filter(group => group.tasks.length);
}

/** 老版：含今天的最近七天按完成日期分组，更早记录进入归档。 */
export function getCompletedTodoGroups(tasks: TodoTask[], now = new Date()) {
  const cutoff = startOfLocalDay(addLocalDays(now, -6));
  const groups = new Map<string, TodoDisplayGroup>();
  for (const task of getVisibleTodoTasks(tasks.filter(item => item.status === "completed"))) {
    const date = new Date(getCompletedSortTime(task));
    const key = toLocalDateString(date);
    const days = Math.round((startOfLocalDay(now) - startOfLocalDay(date)) / 86400000);
    const label = days === 0 ? "今天" : days === 1 ? "昨天" : `${date.getMonth() + 1}月${date.getDate()}日`;
    if (!groups.has(key)) groups.set(key, { key, label, tone: "normal", tasks: [] });
    groups.get(key)!.tasks.push(task);
  }
  const all = [...groups.values()].sort((a, b) => b.key.localeCompare(a.key));
  return {
    recent: all.filter(group => startOfLocalDay(new Date(`${group.key}T00:00:00`)) >= cutoff),
    archived: all.filter(group => startOfLocalDay(new Date(`${group.key}T00:00:00`)) < cutoff),
  };
}

export function shouldShowTodoNote(task: TodoTask) {
  return task.note.trim().length > 0;
}

export function normalizeTodoQuickDueOptions(value: unknown): TodoQuickDueOption[] {
  if (!Array.isArray(value)) return DEFAULT_TODO_QUICK_DUE_OPTIONS;

  const normalized = value
    .map((item) => {
      if (!item || typeof item !== "object") return null;

      const label =
        "label" in item && typeof item.label === "string" ? item.label.trim() : "";
      const days =
        "days" in item && typeof item.days === "number" ? Math.trunc(item.days) : Number.NaN;

      if (!label || Number.isNaN(days) || days < 0 || days > 365) return null;
      return { label, days };
    })
    .filter((item): item is TodoQuickDueOption => item !== null)
    .slice(0, 8);

  return normalized.length > 0 ? normalized : DEFAULT_TODO_QUICK_DUE_OPTIONS;
}

export function parseTodoQuickDueOptions(raw: string): TodoQuickDueOption[] {
  try {
    return normalizeTodoQuickDueOptions(JSON.parse(raw));
  } catch {
    return DEFAULT_TODO_QUICK_DUE_OPTIONS;
  }
}

export function serializeTodoQuickDueOptions(options: TodoQuickDueOption[]) {
  return JSON.stringify(normalizeTodoQuickDueOptions(options));
}

export function getTodoWorkflowActions(task: TodoTask): TodoWorkflowAction[] {
  if (task.status === "pending") return ["start"];
  if (task.status === "in_progress") return ["rollback", "complete"];
  return ["restore"];
}

export interface TodoDeferOption {
  key: "tomorrow" | "day_after_tomorrow" | "next_monday";
  label: string;
  dateLabel: string;
  date: string;
}

export function getTodoDeferOptions(now = new Date()): TodoDeferOption[] {
  const tomorrow = addLocalDays(now, 1);
  const dayAfterTomorrow = addLocalDays(now, 2);
  const nextMonday = getNextLocalMonday(now);

  return [
    createDeferOption("tomorrow", "明天", tomorrow),
    createDeferOption("day_after_tomorrow", "后天", dayAfterTomorrow),
    createDeferOption("next_monday", "下周一", nextMonday),
  ];
}

/** 本地零点的毫秒戳。搜索条件门要用同一套「按天」口径，所以在这里导出而不是另写一份。 */
export function startOfLocalDay(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
}

function parseTime(value: string | null | undefined) {
  if (!value) return Number.NaN;
  return Date.parse(value);
}

function getActivitySortTime(task: TodoTask) {
  const updatedAt = parseTime(task.updatedAt);
  if (!Number.isNaN(updatedAt)) return updatedAt;
  const receivedAt = parseTime(task.receivedAt);
  return Number.isNaN(receivedAt) ? 0 : receivedAt;
}

function getCompletedSortTime(task: TodoTask) {
  const completedAt = parseTime(task.completedAt);
  if (!Number.isNaN(completedAt)) return completedAt;
  return getActivitySortTime(task);
}

function getActiveDueSortTime(task: TodoTask) {
  if (!task.dueAt) return Number.POSITIVE_INFINITY;
  const due = new Date(task.dueAt);
  if (Number.isNaN(due.getTime())) return Number.POSITIVE_INFINITY;
  return startOfLocalDay(due);
}

export function addLocalDays(value: Date, days: number) {
  const date = new Date(value.getFullYear(), value.getMonth(), value.getDate());
  date.setDate(date.getDate() + days);
  return date;
}

function getNextLocalMonday(value: Date) {
  const day = value.getDay();
  const daysUntilNextMonday = ((8 - day) % 7) || 7;
  return addLocalDays(value, daysUntilNextMonday);
}

function createDeferOption(key: TodoDeferOption["key"], label: string, date: Date): TodoDeferOption {
  return {
    key,
    label,
    dateLabel: `${date.getMonth() + 1}月${date.getDate()}日`,
    date: toLocalDateString(date),
  };
}

function toLocalDateString(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getTodoDueInfo(task: TodoTask, now = new Date(), words = DEFAULT_DUE_WORDS): TodoDueInfo | null {
  if (!task.dueAt) return task.status === "completed" ? { tone: "normal", label: "已完成" } : null;

  const due = new Date(task.dueAt);
  if (Number.isNaN(due.getTime()) || Number.isNaN(now.getTime())) return null;

  if (task.status === "completed") {
    const completed = new Date(task.completedAt ?? "");
    if (Number.isNaN(completed.getTime())) return { tone: "normal", label: "已完成" };
    const late = Math.round((startOfLocalDay(completed) - startOfLocalDay(due)) / 86400000);
    return late > 0 ? { tone: "overdue", label: words.late(late) } : { tone: "completed", label: words.onTime };
  }

  const daysUntilDue = Math.round((startOfLocalDay(due) - startOfLocalDay(now)) / 86400000);

  if (daysUntilDue < 0) {
    return {
      tone: "overdue",
      label: `逾期 ${Math.abs(daysUntilDue)} 天`,
    };
  }

  if (daysUntilDue === 0) {
    return {
      tone: "today",
      label: words.today,
    };
  }

  return {
    // 明天不再和今天同色（2026-10-09 群反馈分不清）：今天黄，明天与三天内中性灰底，更远只写日期。
    tone: daysUntilDue <= 3 ? "upcoming" : "normal",
    label: daysUntilDue === 1 ? words.tomorrow : `${due.getMonth() + 1}月${due.getDate()}日`,
  };
}

export function formatTodoReceivedLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function formatTodoArchivedLabel(value: string | null) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "已搁置";

  return `于${date.getMonth() + 1}月${date.getDate()}日止`;
}

/** 表单显示值（YYYY-MM-DD）转 ISO；空串返回 null，允许保存无交付日期的任务。 */
export function toTodoIsoDate(value: string) {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day).toISOString();
}

/** 时间戳转本地表单日期；已有日历日期保持原值，无效或空值返回空串。 */
export function toTodoDateInputValue(value: string | null) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const calendarDate = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(calendarDate.getTime()) && calendarDate.toISOString().slice(0, 10) === value
      ? value
      : "";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

/** 时间戳转本地 datetime-local 值；空值或无效值返回空串。 */
export function toTodoDateTimeInputValue(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

/** 本地 datetime-local 值转确定时刻；空值或无效值返回 null。 */
export function toTodoIsoDateTime(value: string | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function toTodoDateOffsetInputValue(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return toTodoDateInputValue(date.toISOString());
}

export function parseTodoDialogDateValue(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatTodoDialogDateDisplay(value: string) {
  const date = parseTodoDialogDateValue(value);
  if (!date) return "";
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}/${month}/${day}`;
}

function cleanRecognizedText(value: string | null | undefined) {
  return typeof value === "string" ? value.trim() : "";
}

export function normalizeTodoRecognitionDueAt(value: string | null | undefined) {
  const text = cleanRecognizedText(value);
  if (!text) return "";
  // 保留 RFC3339 的时刻含义，随后由表单按本地日历显示；不能直接截掉时区。
  if (/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/i.test(text)) {
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
  }

  const match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2}))?$/);
  if (!match) return "";

  const [, year, month, day, hour = "00", minute = "00"] = match;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
}

export function applyTodoRecognitionDraft(
  current: TodoDraftFields,
  recognized: TodoRecognitionDraft,
): TodoDraftFields {
  // 识别填入的字段以本次结果为准（没识别到的字段清空，不保留上一次识别的旧值，
  // 避免"换图重识别"时两张图的内容串在一起）；失败场景由调用方决定不应用。
  const customerName = cleanRecognizedText(recognized.customerName);
  const title = cleanRecognizedText(recognized.title);
  const note = cleanRecognizedText(recognized.note);
  const receivedAt = normalizeTodoRecognitionDueAt(recognized.receivedAt);
  const dueAt = normalizeTodoRecognitionDueAt(recognized.dueAt);
  const attachmentPaths = mergeTodoAttachmentPaths(
    current.attachmentPaths,
    recognized.attachmentPaths,
  );

  return {
    customerName: customerName ?? "",
    title: title ?? "",
    note: note ?? "",
    receivedAt: receivedAt ?? "",
    dueAt: recognized.dueAt === null ? "" : dueAt ?? "",
    reminderAt: current.reminderAt,
    attachmentPaths,
  };
}

/** 识别结果只有附件时，仅追加附件，不能把当前编辑中的字段重置为空。 */
export function appendTodoRecognitionAttachments(
  current: TodoDraftFields,
  recognized: TodoRecognitionDraft,
): TodoDraftFields {
  return {
    ...current,
    attachmentPaths: mergeTodoAttachmentPaths(current.attachmentPaths, recognized.attachmentPaths),
  };
}

export function reorderTodoAttachmentPaths(paths: string[], sourcePath: string, targetPath: string) {
  const sourceIndex = paths.indexOf(sourcePath);
  const targetIndex = paths.indexOf(targetPath);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return paths;

  const next = [...paths];
  const [moved] = next.splice(sourceIndex, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}

function mergeTodoAttachmentPaths(current: string[], recognized: string[] | null | undefined) {
  const merged = [...current];
  const seen = new Set(current);

  for (const rawPath of recognized ?? []) {
    const path = cleanRecognizedText(rawPath);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    merged.push(path);
  }

  return merged;
}
