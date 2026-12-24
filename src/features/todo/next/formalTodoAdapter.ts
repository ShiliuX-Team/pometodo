/**
 * 正式任务到 4173 展示模型的纯映射。
 *
 * 正式 SQLite 是唯一事实来源：这里只读取真实字段做展示换算，
 * 不新增原型才有的分类、重复、开始时间等假字段，也不改写持久化数据。
 * 归档任务作为 stopped 状态单独展示，不影响正式待办列表。
 */
import type { TodoTask,WorkflowDefinition } from "../../../contracts/todo";
import {defaultWorkflow,workflowTaskPresentation} from '../workflowPresentation';
import { formatTodoReceivedLabel, getTodoDueInfo, startOfLocalDay, type TodoDueWords } from "../todoModel";

export type WorkspaceStatus = "pending" | "in-progress" | "completed" | "stopped";

/** 胶囊配色，与 4173 的 due-pill 修饰类一一对应。 */
export type WorkspaceDueTone = "danger" | "warning" | "soon" | "success" | "muted";

export interface WorkspaceTask {
  workflowInfo?:ReturnType<typeof workflowTaskPresentation>;
  workflowEnabled?:boolean;
  id: string;
  title: string;
  note: string;
  /** 正式 customerName，来源（客户）维度。 */
  source: string;
  /** 正式 category，与来源独立；空表示未分类。 */
  category: string;
  status: WorkspaceStatus;
  /** 来源旁的小字日期，如「9月8日」。 */
  receivedLabel: string;
  /** 交付日期或完成情况的短语，如「逾期 2 天」「今天交付」。 */
  dueLabel: string;
  dueTone: WorkspaceDueTone;
  /** 独立的开始日期；不和交付日期共用展示字段。 */
  startLabel: string;
  startTone: WorkspaceDueTone;
  urgent: boolean;
  /** 待回复：已把东西交出去、等对方回音。只是记号，任务仍在进行中。 */
  waiting: boolean;
  /** 还没到点的提醒预告文案，如「9月18日 09:00 提醒」；用户点过「10分钟后再提醒」时带「改到」；已触发或没有提醒时为空。 */
  reminderLabel: string;
  /** 用户点「10分钟后再提醒」之前的原定时间，如「9月19日 22:04」；没点过或没有提醒时为空。 */
  reminderSnoozedFrom: string;
  /** 设过提醒（含时间已过的）：到点后卡片只留一个铃铛，入口不消失。 */
  reminderSet: boolean;
  attachmentCount: number;
  completedAt: string | null;
  attachmentPaths: string[];
  receivedAt: string;
  /** 原始任务，写操作与编辑回填直接使用。 */
  task: TodoTask;
}

function dueToneOf(tone: ReturnType<typeof getTodoDueInfo>): WorkspaceDueTone {
  switch (tone?.tone) {
    case "overdue":
      return "danger";
    case "today":
      return "warning";
    case "upcoming":
      return "soon";
    case "completed":
      return "success";
    default:
      return "muted";
  }
}

function parseTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatReminderClock(date: Date | null): string {
  if (!date) return "";
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hours}:${minutes}`;
}

function formatStartLabel(value: string | null | undefined, now: Date): string {
  const start = parseTime(value);
  if (!start || Number.isNaN(now.getTime())) return "";
  const days = Math.round((startOfLocalDay(start) - startOfLocalDay(now)) / 86400000);
  if (days === 0) return "今天开始";
  if (days === 1) return "明天开始";
  if (days === -1) return "昨天开始";
  return `${start.getMonth() + 1}月${start.getDate()}日开始`;
}

function startToneOf(value: string | null | undefined, now: Date): WorkspaceDueTone {
  const start = parseTime(value);
  if (!start || Number.isNaN(now.getTime())) return "muted";
  const daysUntilStart = Math.round((startOfLocalDay(start) - startOfLocalDay(now)) / 86400000);
  // 近期开工与近期交付同样重要；已过或较远的开始日期保持中性显示。
  return daysUntilStart === 0 ? "warning" : daysUntilStart > 0 && daysUntilStart <= 3 ? "soon" : "muted";
}

export interface ToWorkspaceTaskOptions {
  workflow?:WorkflowDefinition;
  /** 归档列表中的任务按「已搁置」展示。 */
  archived?: boolean;
  now?: Date;
  words?: TodoDueWords;
}

export function toWorkspaceTask(task: TodoTask, options: ToWorkspaceTaskOptions = {}): WorkspaceTask {
  const { archived = false, now = new Date(), words } = options;
  const due = getTodoDueInfo(task, now, words);
  const reminderAt = parseTime(task.reminderAt);
  // 重复完成保留提醒配置供撤回和下次使用；终态没有活跃调度。
  const reminderActive = !archived && !task.archivedAt && task.status !== "completed";
  // 真正会响的时间：只有用户点过「10分钟后再提醒」才会比原定时间晚。
  const reminderNextAt = parseTime(task.reminderNextAt) ?? reminderAt;
  const reminderPending = reminderActive && reminderNextAt !== null && reminderNextAt.getTime() > now.getTime();
  const reminderSnoozed =
    reminderAt !== null && reminderNextAt !== null && reminderNextAt.getTime() !== reminderAt.getTime();
  return {
    workflowInfo:workflowTaskPresentation(task,options.workflow??defaultWorkflow),
    workflowEnabled:!!options.workflow||!!task.workflow,
    id: task.id,
    title: task.title,
    note: task.note,
    source: task.customerName,
    category: (task.category ?? "").trim(),
    status: archived ? "stopped" : task.status === "in_progress" ? "in-progress" : task.status,
    receivedLabel: formatTodoReceivedLabel(task.receivedAt),
    dueLabel: archived ? "" : due?.label === "今日交付" ? "今天交付" : due?.label ?? "",
    dueTone: archived ? "muted" : dueToneOf(due),
    startLabel: archived ? "" : formatStartLabel(task.startAt, now),
    startTone: archived ? "muted" : startToneOf(task.startAt, now),
    urgent: !archived && task.status !== "completed" && Boolean(task.urgentAt),
    // 和加急同一套口径：已归档或已完成的任务谈不上"还在等谁"。
    waiting: !archived && task.status !== "completed" && Boolean(task.waitingAt),
    // 到点之后不再显示时间文字：卡片上的时间只剩「逾期」一个声音，铃铛只表示这里设过提醒。
    reminderLabel: reminderPending
      ? `${reminderSnoozed ? "改到 " : ""}${formatReminderClock(reminderNextAt)} 提醒`
      : "",
    reminderSnoozedFrom: reminderActive && reminderSnoozed ? formatReminderClock(reminderAt) : "",
    reminderSet: reminderActive && reminderAt !== null,
    attachmentCount: task.attachmentPaths.length,
    completedAt: task.completedAt,
    attachmentPaths: [...task.attachmentPaths],
    receivedAt: task.receivedAt,
    task,
  };
}
