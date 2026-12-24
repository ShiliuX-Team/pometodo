/**
 * 小沫"这一刻值不值得开口"的额度与打分（纯逻辑，不碰 React、不碰 Tauri、不用随机）。
 *
 * 为什么要它（《小沫调性与懂他机制辩论记录》§7.6、《浮球交接文档》§14）：
 * v1 用**一个全局 30 分钟间隔**同时充当"频率限制"和"时机判断"，两头都错——
 * 刚保存的任务只要距上次开口超过 30 分会立刻冒（作者怕的打扰是真的），
 * 而真紧急的新候选又被同一闸门憋掉。这里把它拆成三件事：
 *   额度（一天／一个时段能说几句） · 打分（这条值不值得说） · 记账（为什么闭嘴）。
 *
 * 三条不讨喜但必要的取向：
 * 1. **闹钟级不进来**。用户自己设的到点提醒等同闹钟，任何时候照响、不占额度
 *    （与"免打扰只压系统通知、用户自设等同闹钟"的既定口径一致）。本模块只管小沫自己发起的。
 * 2. **只收不放**。这批的数全部按辩论里的"建议起步值"写，比现状更严；
 *    要放开必须先看 `blockedBy` 那本账——§7.6 自己定的顺序就是"先补记录，再放开额度"。
 * 3. **逾期不随天数放大**。逾期 1 天给 0.55、≥3 天封顶 0.65，否则"囤积型"用户
 *    会看到球天天只喊逾期，恰好变成我们最想防的焦虑放大器。
 */

/**
 * 本地日历日，用来判断"今天说过没有"。**这条规则只有一份**：
 * 额度、主动提示的记账、陪伴级计数都过它，否则换个模块各自 `toDateString()` 会出现
 * "额度以为换天了、账本以为没换天"这种对不上的静默错误。
 */
export function localDay(value: Date): string {
  const month = `${value.getMonth() + 1}`.padStart(2, "0");
  const day = `${value.getDate()}`.padStart(2, "0");
  return `${value.getFullYear()}-${month}-${day}`;
}

/** 小沫自己发起的两级。闹钟级（用户自设提醒）不在这里，它永远优先且不占额度。 */
export type ProactiveTier = "advice" | "companion";

/** 建议级每日额度（§14.7 第 2 条：克制派 1、主动派 5，辩论建议 3 起步——数值待作者拍）。 */
export const ADVICE_DAILY_LIMIT = 3;
/** 小沫主动发起的话一天硬顶（§7.6：底座 5 句＋用户回应挣得最多 3 句，取 6 这个上限）。 */
export const PROACTIVE_DAILY_HARD_CAP = 6;
/** 同一个时段封顶 2 句：一天分四段，避免"刚说完又来一句"的连续感。 */
export const PROACTIVE_SLOT_LIMIT = 2;
/** 分数低于这条就不说——不是"换个说法再说"，是闭嘴。 */
export const SPEAK_SCORE_FLOOR = 0.35;
/** 连续被忽略到第几次就整体静默（只留到点提醒卡；§14.5 的累计 4 次那条）。 */
export const SILENCE_AFTER_IGNORES = 4;
/**
 * 静默不是死刑：连着这么久没有新增"被忽略"，惩罚就退回原地。
 * 没有这一条，用户验收时连点四次「今天先不说」就把小沫永久弄哑，
 * 而界面上一个字都不会解释——那正是作者两次点名反对的"第二套隐形规则"。
 */
export const IGNORE_DECAY_DAYS = 3;
/** 忽略惩罚的斜率：每被忽略一次，分数往下掉 0.15。 */
export const IGNORE_PENALTY = 0.15;

/** 额度记在本机，按本地日历日归零；不上传、不进备份（备份只带任务与附件）。 */
export const BUDGET_STATE_KEY = "pometodo-xiaomo-budget";
/** 闸门拒绝留痕（§14.6"每次闸门拒绝都要在本地落一笔"）。有上限的环形数组，同 face-blocks 那条做法。 */
export const BLOCK_LOG_KEY = "pometodo-xiaomo-blocks";
export const BLOCK_LOG_LIMIT = 40;

/**
 * 为什么闭嘴。这条枚举就是以后统计"哪条规则该下架"的字段名，
 * 加值要先想清楚它能不能从日志里单独区分出来。
 */
export type BlockedBy =
  /** 用户设的免打扰时段内。 */
  | "quiet-hours"
  /** 距上一次主动开口不到最小间隔。 */
  | "min-gap"
  /** 连续被忽略到位，主动话整体静默（只留到点提醒卡）。 */
  | "silenced"
  /** 建议级今天额度用完。 */
  | "budget-day"
  /** 这个时段已经说过两句。 */
  | "budget-slot"
  /** 今天主动发起的总数撞到硬顶。 */
  | "hard-cap"
  /** 分数低于说话线：不是换个说法再说，是闭嘴。 */
  | "score-floor"
  /** 这件事的这条理由今天已经说过。 */
  | "same-reason-today"
  /** 这条理由已经被处理过或用户说过"以后不提"。 */
  | "already-handled"
  /** 此刻没有一件拿得出真实依据的事。 */
  | "no-candidate";

export interface BudgetState {
  day: string;
  /** 今天说掉的建议级条数。 */
  advice: number;
  /** 今天主动发起的总条数（建议＋陪伴），受硬顶约束。 */
  total: number;
  /** 时段编号 → 该时段已说的句数。 */
  slots: Record<string, number>;
  /** 连续被忽略次数：说出去没人理就 +1，真处理了清零。 */
  ignoreStreak: number;
  /** 最近一次"被忽略"发生在什么时候；静默靠它按天退回（见 IGNORE_DECAY_DAYS）。 */
  lastIgnoreAt: string | null;
}

export const EMPTY_BUDGET_STATE: BudgetState = { day: "", advice: 0, total: 0, slots: {}, ignoreStreak: 0, lastIgnoreAt: null };

/** b 比 a 晚几个日历日（按本地时区，不算时分秒）。与 `localDay` 同属"日历"这一层，放在这里以免两头各算一份。 */
export function daysBetween(a: Date, b: Date): number {
  const start = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
  const end = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
  return Math.round((end - start) / 86400000);
}

/** 时段：上午／下午／晚上／深夜。跨点是正常事，所以不做"天"的连续性判断。 */
export function slotOf(now: Date): "morning" | "afternoon" | "evening" | "night" {
  const hour = now.getHours();
  if (hour < 6) return "night";
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  if (hour < 23) return "evening";
  return "night";
}

/** 换天了就把额度清零：所有读入口都过这一道，避免拿昨天的账判今天。 */
export function budgetForDay(state: BudgetState, now: Date): BudgetState {
  const day = localDay(now);
  const lastIgnore = state.lastIgnoreAt ? Date.parse(state.lastIgnoreAt) : Number.NaN;
  // 惩罚跨天留着（"最近烦不烦"不是每天重设一次），但**不许无限期**：
  // 连着 IGNORE_DECAY_DAYS 天没有新增忽略就退回原地，别让一次误会判死刑。
  const decayed = Number.isFinite(lastIgnore)
    && daysBetween(new Date(lastIgnore), now) >= IGNORE_DECAY_DAYS ? 0 : state.ignoreStreak;
  if (state.day === day) return decayed === state.ignoreStreak ? state : { ...state, ignoreStreak: decayed };
  // 忽略惩罚不清零：那是"这个人最近烦不烦"的账，跨天继续有效才收得住。
  return { day, advice: 0, total: 0, slots: {}, ignoreStreak: decayed, lastIgnoreAt: state.lastIgnoreAt };
}

/** 依据门槛（§7.6：到期日、加急、等待对象、今日有完成，四者全无直接判否）。 */
export function hasEvidence(input: {
  dueToday: boolean;
  overdueDays: number;
  dueTomorrow: boolean;
  urgent: boolean;
  waiting: boolean;
  completedToday: boolean;
}): boolean {
  return input.dueToday || input.overdueDays > 0 || input.dueTomorrow
    || input.urgent || input.waiting || input.completedToday;
}

/**
 * 风险强度 0–1。**逾期不随天数放大**是本模块最要紧的一条反直觉设计：
 * 1 天 0.55、2 天 0.60、≥3 天封顶 0.65，只够把话说清楚，不够把普通任务渲染成危机。
 */
export function riskOf(input: { overdueDays: number; dueToday: boolean; hoursLeft?: number; dueTomorrow: boolean }): number {
  if (input.overdueDays > 0) return Math.min(0.55 + 0.05 * (input.overdueDays - 1), 0.65);
  if (input.dueToday) return input.hoursLeft !== undefined && input.hoursLeft < 6 ? 0.9 : 0.8;
  if (input.dueTomorrow) return 0.5;
  return 0;
}

/**
 * 打分：`Q = 依据门槛 × 风险 − 0.15 × 连续被忽略`。
 * 没有依据直接 0；分数是内部裁决用的，永不对用户显示。
 */
export function speakScore(input: { evidence: boolean; risk: number; ignoreStreak: number }): number {
  if (!input.evidence) return 0;
  return Math.max(0, input.risk - IGNORE_PENALTY * Math.max(0, input.ignoreStreak));
}

export interface BudgetVerdict {
  ok: boolean;
  blockedBy: BlockedBy | null;
}

/**
 * 额度与静默判定。**判定顺序就是记账顺序**，别随手换：
 * 静默在最前，因为它一旦成立，后面的额度数字都不该被读成"还能再说几句"。
 */
export function budgetVerdict(state: BudgetState, now: Date, tier: ProactiveTier): BudgetVerdict {
  const day = budgetForDay(state, now);
  if (day.ignoreStreak >= SILENCE_AFTER_IGNORES) return { ok: false, blockedBy: "silenced" };
  if (day.total >= PROACTIVE_DAILY_HARD_CAP) return { ok: false, blockedBy: "hard-cap" };
  const slot = slotOf(now);
  if ((day.slots[slot] ?? 0) >= PROACTIVE_SLOT_LIMIT) return { ok: false, blockedBy: "budget-slot" };
  if (tier === "advice" && day.advice >= ADVICE_DAILY_LIMIT) return { ok: false, blockedBy: "budget-day" };
  return { ok: true, blockedBy: null };
}

/** 说出去了才记账：没开口不许先把额度扣掉。 */
export function markBudgetSpoken(state: BudgetState, now: Date, tier: ProactiveTier): BudgetState {
  const day = budgetForDay(state, now);
  const slot = slotOf(now);
  return {
    day: day.day,
    advice: day.advice + (tier === "advice" ? 1 : 0),
    total: day.total + 1,
    slots: { ...day.slots, [slot]: (day.slots[slot] ?? 0) + 1 },
    ignoreStreak: day.ignoreStreak,
    lastIgnoreAt: day.lastIgnoreAt,
  };
}

/** 被忽略一次（说出去没人理／被推掉）。到 §14.5 那条线就让主动话整体静默，只留到点提醒卡。 */
export function markBudgetIgnored(state: BudgetState, now: Date): BudgetState {
  const day = budgetForDay(state, now);
  return { ...day, ignoreStreak: day.ignoreStreak + 1, lastIgnoreAt: now.toISOString() };
}

/** 真处理了就把忽略账清零——不然一次成功之后还要背着前面的"被嫌弃"继续安静。 */
export function clearBudgetIgnored(state: BudgetState, now: Date): BudgetState {
  return { ...budgetForDay(state, now), ignoreStreak: 0, lastIgnoreAt: null };
}

/** 一条拒绝留痕。字段与 §14.6 那本账对齐：谁、哪条理由、被哪道闸门拦下。 */
export interface ProactiveBlock {
  at: string;
  taskId: string | null;
  reason: string | null;
  blockedBy: BlockedBy;
}

/**
 * 往留痕数组尾部追加一条，超过上限就丢最旧的（有界，不会写无限）。
 * 与表情总闸那条 `appendFaceBlock` 同一个形状，方便以后一屏看两本账。
 */
export function appendProactiveBlock(
  saved: readonly ProactiveBlock[],
  entry: ProactiveBlock,
  limit: number = BLOCK_LOG_LIMIT,
): ProactiveBlock[] {
  const next = [...saved, entry];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/**
 * 自省指标（§7.6 最后一条）：主动句里带"逾期／推迟"字样的占比超过 40%，
 * 就认定它在靠焦虑刷存在感。传进来的是句子本身，判定只看字面，不做语义猜测。
 */
export const ANXIETY_WORDS: readonly string[] = ["逾期", "推迟", "延后", "还没交", "拖了"];
export const ANXIETY_SHARE_LIMIT = 0.4;

export function anxietyShare(sentences: readonly string[]): number {
  const spoken = sentences.filter(sentence => sentence.trim().length > 0);
  if (!spoken.length) return 0;
  const anxious = spoken.filter(sentence => ANXIETY_WORDS.some(word => sentence.includes(word))).length;
  return anxious / spoken.length;
}

export function tooAnxious(sentences: readonly string[]): boolean {
  return anxietyShare(sentences) > ANXIETY_SHARE_LIMIT;
}
