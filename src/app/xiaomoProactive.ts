import type { TodoTask } from "../contracts/todo";
import {
  SPEAK_SCORE_FLOOR,
  budgetVerdict,
  daysBetween,
  localDay,
  riskOf,
  speakScore,
  type BlockedBy,
  type BudgetState,
} from "./xiaomoBudget";

/**
 * 小沫能力的唯一开关口。付费权益上线前恒为真；上线后只改这一个函数
 * （改成读服务端给的权益结论），其余小沫代码都不用动。
 */
export function canUseXiaoMo(): boolean {
  return true;
}

export type ProactiveReason = "due-today" | "overdue" | "due-tomorrow";

/**
 * 七个封闭动作编号（契约：文案开放、编号封闭）。
 * 以后小沫自己生成的句子只能挑这六个，程序也只认这六个——
 * 越界的那一个按钮被单独丢弃，卡片照说，不因为一句坏输出把整张卡废掉。
 */
export type ProactiveActionKind =
  /** A1 现在开始（把这条切到进行中）。 */
  | "start"
  /** A2 现在完成。 */
  | "complete"
  /** A3 设提醒：带时间参数，档位不写在编号里（写死两档就配不上动态文案）。 */
  | "remind"
  /** A4 打开这条任务。 */
  | "open"
  /** A5 今天先不说：只压今天，明天同一件事还能再提。退路之一。 */
  | "quiet-today"
  /** A6 以后不提这条：同一句话从此不再打扰。退路之二。 */
  | "never-this"
  /** A7 稍后提醒：先收起，按设置里的「稍后再提醒」时长到点再提这一句；不改任务本身的提醒时间。 */
  | "snooze";

export const PROACTIVE_ACTION_KINDS: readonly ProactiveActionKind[] = [
  "start", "complete", "remind", "open", "quiet-today", "never-this", "snooze",
];

export interface ProactiveAction {
  kind: ProactiveActionKind;
  /** 只给 remind 用（ISO 时间串）。其余编号带着它也一律忽略，不靠它藏语义。 */
  when?: string | null;
}

/** 一个按钮＝一句开放文案绑一个封闭编号。 */
export interface ProactiveButton {
  label: string;
  action: ProactiveAction;
}

/** 卡片必须有关掉的出口，所以程序自己补的这一句是固定的，不交给文案生成。 */
export const PROACTIVE_FALLBACK_BUTTON: ProactiveButton = { label: "今天先不说", action: { kind: "quiet-today" } };
/** 一张卡最多几个按钮：再多就不是提醒，是问卷。 */
export const PROACTIVE_MAX_BUTTONS = 3;

function isProactiveActionKind(value: unknown): value is ProactiveActionKind {
  return typeof value === "string" && (PROACTIVE_ACTION_KINDS as readonly string[]).includes(value);
}

/**
 * 外面递来的按钮形状：字段一律未知。
 * 以后这些是模型吐出来的 JSON，不能假设它守规矩，只能全部当可疑输入来收。
 */
export interface LooseProactiveButton {
  label?: unknown;
  action?: { kind?: unknown; when?: unknown } | null;
}

/**
 * 把"外面递来的一串按钮"收成能上台的那几个：无效的一个个丢，不整批作废。
 * 规则按《小沫调性与懂他机制辩论记录》§7.7：只认六个编号、文案不许空、
 * 同一编号不重复出现、超过三个裁掉、两个退路编号都没了自动补 A5。
 */
export function normalizeProactiveButtons(
  raw: readonly (LooseProactiveButton | null)[],
): ProactiveButton[] {
  const seen = new Set<ProactiveActionKind>();
  const buttons: ProactiveButton[] = [];
  for (const item of raw) {
    if (buttons.length >= PROACTIVE_MAX_BUTTONS) break;
    const kind = item?.action?.kind;
    const label = typeof item?.label === "string" ? item.label.trim() : "";
    if (!isProactiveActionKind(kind) || !label || seen.has(kind)) continue;
    // remind 没有能解析的时间＝这个按钮点了什么也做不了，丢掉它、留卡片。
    const when = item!.action?.when;
    if (kind === "remind" && (typeof when !== "string" || !Number.isFinite(Date.parse(when)))) continue;
    seen.add(kind);
    buttons.push({ label, action: { kind, when: kind === "remind" ? String(when) : null } });
  }
  if (!seen.has("quiet-today") && !seen.has("never-this")) buttons.push(PROACTIVE_FALLBACK_BUTTON);
  return buttons.slice(0, PROACTIVE_MAX_BUTTONS);
}

export interface ProactiveTip {
  taskId: string;
  title: string;
  /** taskId:reason——同一件事的同一个理由只说一次。 */
  key: string;
  reason: ProactiveReason;
  /** 句子必须自带依据（日期、逾期天数、没设提醒），说不出依据就不该冒泡。 */
  text: string;
  /** 低频操作只在更多菜单出现；卡片正面固定为查看。 */
  buttons: ProactiveButton[];
}

/** 主动提示的历史：今天说过哪些理由、哪些理由已经处理或ack过、上一次开口在什么时候、哪几句约了稍后再提。 */
export interface ProactiveState {
  day: string;
  shown: string[];
  done: string[];
  lastAt: string | null;
  /** 按了「稍后提醒」的那几句：key 到 at（ISO）之后再提一次。旧存档没有这一项，读成空。 */
  later?: { key: string; at: string }[];
}

export const EMPTY_PROACTIVE_STATE: ProactiveState = { day: "", shown: [], done: [], lastAt: null, later: [] };

const DAY_MS = 86400000;
/**
 * 两次主动开口之间的最小间隔。作者定的口径是"主动情绪话每天≤1条"，
 * 但带真实依据的风险提醒不该被这条压死——所以改成按理由去重＋拉开间隔：
 * 同一件事同一个理由一天只说一次，两次开口至少隔 30 分钟。
 */
export const PROACTIVE_MIN_GAP_MS = 30 * 60 * 1000;
/**
 * 刚创建或刚改过的任务不当候选：用户显然正在处理它，这会儿冒泡就是打扰。
 * 作者 2026-09-23 的直觉——"刚添加完就提示，那不就是打扰我吗"。数值等时机规则定稿后再调。
 */
export const EDIT_COOLDOWN_MS = 30 * 60 * 1000;

/**
 * 标题太长会把胶囊撑得很高，占掉用户的视觉焦点。
 * 超出就截断加省略号，让句子尽量短；完整标题在主窗口任务卡上看。
 */
export function shortTitle(title: string, max = 14): string {
  const text = title.trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 日历日只有一份规则，定义在 `xiaomoBudget`（额度与记账必须对同一个"今天"）。 */
export { localDay } from "./xiaomoBudget";

/** 日历算法只有一份，都在 `xiaomoBudget`（额度、逾期天数、"今天说过没有"必须同一个历法）。 */
export { daysBetween } from "./xiaomoBudget";

function activeTasks(tasks: TodoTask[]): TodoTask[] {
  return tasks.filter(task => task.status !== "completed" && !task.archivedAt);
}

/**
 * 点了"设提醒"之后要把定在几点当场念出来，不许悄悄写进去。
 * 时间来自用户选择的参数：
 * 今天／明天说钟点，后天及以后带日期，读不懂的时间返回 null 让调用方如实说没定上。
 */
export function describeReminderWhen(at: string | null | undefined, now: Date): string | null {
  const ms = Date.parse(at ?? "");
  if (!Number.isFinite(ms)) return null;
  const when = new Date(ms);
  const clock = `${`${when.getHours()}`.padStart(2, "0")}:${`${when.getMinutes()}`.padStart(2, "0")}`;
  const days = daysBetween(now, when);
  if (days === 0) return `今天 ${clock}`;
  if (days === 1) return `明天 ${clock}`;
  if (days === -1) return `昨天 ${clock}`;
  return `${when.getMonth() + 1}月${when.getDate()}日 ${clock}`;
}

/** 设置页「免打扰时段」的当前值。关着就没有静默窗口。 */
export interface QuietHours {
  enabled: boolean;
  /** "HH:MM" */
  start: string;
  /** "HH:MM" */
  end: string;
}

/** 支持跨午夜（23:00–07:00 这种）；起止相同按"不静默"处理，避免整日被禁。 */
export function withinQuietHours(quiet: QuietHours, now: Date): boolean {
  if (!quiet.enabled) return false;
  const minutes = now.getHours() * 60 + now.getMinutes();
  const parse = (value: string) => {
    const [hour, minute] = value.split(":").map(Number);
    return Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : null;
  };
  const start = parse(quiet.start);
  const end = parse(quiet.end);
  if (start === null || end === null || start === end) return false;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/**
 * 深夜不主动开口——但静默窗口用用户在设置页选的「免打扰时段」，不再自己写死一套时间。
 * 只约束"我们主动发起"的提示：用户亲手设的到点提醒等同闹钟，任何时候照响（那条在 reminders 侧）。
 */
export function allowsProactiveNow(now: Date, quiet: QuietHours): boolean {
  return !withinQuietHours(quiet, now);
}

/** 上一次开口还不到半小时，先憋着——宁可少说，不能变成骚扰。 */
export function tooSoon(state: ProactiveState, now: Date): boolean {
  if (!state.lastAt) return false;
  const last = Date.parse(state.lastAt);
  return Number.isFinite(last) && now.getTime() - last < PROACTIVE_MIN_GAP_MS;
}

/**
 * 陪伴级（悬停久停留后那句情绪话）的每日额度。
 * 之前"每天 ≤1 条"只是文档口径，代码里一次都没记账；这里先把账落地，
 * 数值等动态开口预算那一批上线后再调。
 */
export const COMPANION_DAILY_LIMIT = 2;

export interface CompanionState { day: string; count: number }

export const EMPTY_COMPANION_STATE: CompanionState = { day: "", count: 0 };

export function companionAllowed(state: CompanionState, now: Date): boolean {
  return !(state.day === localDay(now) && state.count >= COMPANION_DAILY_LIMIT);
}

export function markCompanionShown(state: CompanionState, now: Date): CompanionState {
  const day = localDay(now);
  return state.day === day ? { day, count: state.count + 1 } : { day, count: 1 };
}

/** 挑候选时可以带上的额度与留痕上下文（不传就是旧行为：只按理由去重＋最小间隔）。 */
export interface ProactivePickOptions {
  /** 分档额度池（`xiaomoBudget`）。传了才会过 budgetVerdict 与打分下限。 */
  budget?: BudgetState;
  /** 每一次闭嘴都说清是哪道闸门拦的、对着哪件事（§14.6 那本账的字段）。 */
  onBlocked?: (blockedBy: BlockedBy, taskId: string | null, reason: string | null) => void;
}

/** 候选的风险强度：逾期不随天数放大这条在 riskOf 里，不在这里。 */
function candidateRisk(item: { reason: ProactiveReason; days: number }, task: TodoTask, now: Date): number {
  if (item.reason === "overdue") return riskOf({ overdueDays: item.days, dueToday: false, dueTomorrow: false });
  if (item.reason === "due-tomorrow") return riskOf({ overdueDays: 0, dueToday: false, dueTomorrow: true });
  const hoursLeft = task.dueAt ? (new Date(task.dueAt).getTime() - now.getTime()) / 3600000 : undefined;
  return riskOf({ overdueDays: 0, dueToday: true, hoursLeft, dueTomorrow: false });
}

/**
 * 挑出此刻最该开口的那一件事。返回 null 就闭嘴——没有合格候选、刚说过、
 * 免打扰时段、额度用完、或分数低于说话线。分数只做内部裁决，永不对用户显示。
 */
export function pickProactiveTip(
  tasks: TodoTask[],
  now: Date,
  state: ProactiveState,
  quiet: QuietHours = { enabled: false, start: "", end: "" },
  /** 日期动词跟场景词包走：工作说"交付"，生活学习说"完成"。任务行早就跟了，胶囊不能例外。 */
  dueWord = "到期",
  options: ProactivePickOptions = {},
): ProactiveTip | null {
  const { budget, onBlocked } = options;
  const block = (blockedBy: BlockedBy, taskId: string | null = null, reason: string | null = null): null => {
    onBlocked?.(blockedBy, taskId, reason);
    return null;
  };
  if (!allowsProactiveNow(now, quiet)) return block("quiet-hours");

  type Candidate = { task: TodoTask; reason: ProactiveReason; days: number; rank: number };
  const candidates: Candidate[] = [];

  for (const task of activeTasks(tasks)) {
    if (!task.dueAt) continue;
    // 冷却只看"这条是什么时候记下的"——刚记下说明他正在弄它。
    // 绝不能把 updatedAt 算进来：否则用户刚把交付日期挪到今天，
    // 这种最该提醒的情况会被自己挡掉，而且作者永远测不出球会不会说话。
    const born = Date.parse(task.receivedAt) || 0;
    if (born && now.getTime() - born < EDIT_COOLDOWN_MS) continue;
    const due = new Date(task.dueAt);
    if (!Number.isFinite(due.getTime())) continue;
    const diff = daysBetween(now, due);
    const started = task.status === "in_progress";
    let candidate: Candidate | null = null;

    if (diff < 0) {
      candidate = { task, reason: "overdue", days: -diff, rank: 2 };
    } else if (diff === 0) {
      candidate = { task, reason: "due-today", days: 0, rank: started ? 1 : 0 };
    } else if (diff === 1 && !task.reminderAt) {
      // 明天到期但一条提醒都没设——这正是"我没设提醒它也提醒我"最容易被看见的时刻。
      candidate = { task, reason: "due-tomorrow", days: 1, rank: 3 };
    }
    if (!candidate) continue;
    // 加急的往前顶一格，但排不到未到期之前——漏掉今天比漏掉加急更疼。
    if (task.urgentAt && candidate.rank > 0) candidate.rank -= 1;
    candidates.push(candidate);
  }

  const tipFor = (pick: Candidate): ProactiveTip => {
    const started = pick.task.status === "in_progress";
    return {
      taskId: pick.task.id,
      title: pick.task.title,
      key: `${pick.task.id}:${pick.reason}`,
      reason: pick.reason,
      text: pick.reason === "overdue" ? `逾期${pick.days}天` : `${pick.reason === "due-today" ? "今天" : "明天"}${dueWord}`,
      buttons: normalizeProactiveButtons([
        started
          ? { label: "完成", action: { kind: "complete" } }
          : { label: "开始", action: { kind: "start" } },
        { label: "稍后提醒", action: { kind: "snooze" } },
        { label: "不再提示", action: { kind: "never-this" } },
      ]),
    };
  };
  const byRank = (a: Candidate, b: Candidate) =>
    a.rank - b.rank || b.days - a.days || (a.task.updatedAt ?? "").localeCompare(b.task.updatedAt ?? "");

  // 他自己按过「稍后提醒」、时间已到、事情还在：这是他约的，不受开口间隔、当天名额和分数线约束（夜间免打扰照旧）。
  const laterDue = new Set((state.later ?? []).filter(item => Date.parse(item.at) <= now.getTime()).map(item => item.key));
  const asked = candidates.filter(item => {
    const key = `${item.task.id}:${item.reason}`;
    return laterDue.has(key) && !state.done.includes(key);
  });
  if (asked.length > 0) return tipFor(asked.sort(byRank)[0]);

  if (tooSoon(state, now)) return block("min-gap");
  if (budget) {
    const verdict = budgetVerdict(budget, now, "advice");
    if (!verdict.ok) return block(verdict.blockedBy ?? "hard-cap");
  }

  const saidToday = state.day === localDay(now);
  // 被滤掉的候选先记下，最后只报第一条：一次闭嘴落一笔账，同件事记两行会把统计冲歪。
  const dropped: { blockedBy: BlockedBy; taskId: string; reason: ProactiveReason }[] = [];
  const usable = candidates.filter(item => {
    const key = `${item.task.id}:${item.reason}`;
    if (state.done.includes(key)) { dropped.push({ blockedBy: "already-handled", taskId: item.task.id, reason: item.reason }); return false; }
    if (saidToday && state.shown.includes(key)) { dropped.push({ blockedBy: "same-reason-today", taskId: item.task.id, reason: item.reason }); return false; }
    return true;
  });
  if (usable.length === 0) {
    const first = dropped[0];
    return block(first ? first.blockedBy : "no-candidate", first?.taskId ?? null, first?.reason ?? null);
  }
  // 连着被忽略会把分数往下拽：低过说话线就不是"换个说法再说"，是闭嘴。
  const ignoreStreak = budget?.ignoreStreak ?? 0;
  const worth = usable.filter(item => speakScore({
    evidence: true,
    risk: candidateRisk(item, item.task, now),
    ignoreStreak,
  }) >= SPEAK_SCORE_FLOOR);
  if (worth.length === 0) return block("score-floor", usable[0].task.id, usable[0].reason);
  return tipFor(worth.sort(byRank)[0]);
}

/** 把一次开口记进历史：今天的理由记下，处理过的理由永久不再提。 */
export function markProactiveShown(state: ProactiveState, now: Date, tip: ProactiveTip, resolved: boolean): ProactiveState {
  const day = localDay(now);
  const kept: ProactiveState = state.day === day ? state : { ...state, day, shown: [] };
  const shown = kept.shown.includes(tip.key) ? kept.shown : [...kept.shown, tip.key];
  // "明天再说"只算今天说过；处理过或明确 ack 的理由，以后不再拿同一句话重复打扰。
  const done = resolved && !kept.done.includes(tip.key) ? [...kept.done, tip.key] : kept.done;
  // 这句已经说过（或刚被处理）：约过的「稍后」随之作废，不会到点又冒一次。
  const later = (kept.later ?? []).filter(item => item.key !== tip.key);
  return { day, shown, done, lastAt: now.toISOString(), later };
}

/** 「稍后提醒」：记成今天说过（不算处理），并约好 minutes 分钟后再提这一句。 */
export function snoozeProactive(state: ProactiveState, now: Date, tip: ProactiveTip, minutes: number): ProactiveState {
  const marked = markProactiveShown(state, now, tip, false);
  const at = new Date(now.getTime() + minutes * 60_000).toISOString();
  return { ...marked, later: [...(marked.later ?? []), { key: tip.key, at }] };
}
