// 所有浮球皮肤共用的番茄钟状态机。判定与流转只在这一处，界面和设置页都只读它。
//
// 一条铁律：真值是"这一段几点结束"的墙上时间，不是还剩多少秒。
// 浮球窗口被遮、被最小化、机器睡眠时，WebView2 会把定时器节流甚至停掉（rAF 同时停），
// 任何"每秒减一"的写法都会按后台时长线性漂走。所以这里只存 endAt，
// 每次取剩余都重算 now → 差值；唤醒后第一次取数就自动对上，睡过点则按到点处理。
//
// 两个时长是分开的：focusMinutes 是用户刚选的那一档（面板里点出来的，不再靠滚轮），
// 当前这一段多长由 phase + breakKind 推出来（见 segmentMinutes）——
// 合成一个字段的话，一进休息"25 分钟"就被 5 顶掉，下一段专注会变成 5 分钟。
//
// banked 记的是"这一段到点后已经记过账了"。没有它，settle 每被调一次就多记一次、
// 轮次也多涨一次——机器睡一觉回来数字就会翻倍。

export const FOCUS_STEPS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60] as const;
/** 自定义时长的上限（分钟）：群友要过 8 小时倒计时（2026-10-09），给到 12 小时。 */
export const CUSTOM_FOCUS_MAX_MINUTES = 720;

/** 专注时长是否可用：12 档之外也接受自定义，只要是 1 分钟到 12 小时的整分钟。 */
export function validFocusMinutes(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= CUSTOM_FOCUS_MAX_MINUTES;
}

/**
 * 自定义时长输入：纯数字按分钟（"90"），带 h／小时／时 按小时（"8小时"、"1.5h"）。
 * 读不懂或超出 1 分钟～12 小时返回 null。
 */
export function parseFocusInput(text: string): number | null {
  const match = text.trim().match(/^(\d+(?:\.\d+)?)\s*(h|hr|小时|时|m|min|分钟|分)?$/i);
  if (!match) return null;
  const value = Number(match[1]);
  const hours = /^(h|hr|小时|时)$/i.test(match[2] ?? "");
  const minutes = Math.round(hours ? value * 60 : value);
  return validFocusMinutes(minutes) ? minutes : null;
}
export const DEFAULT_FOCUS_MINUTES = 25;
export const SHORT_BREAK_MINUTES = 5;
export const LONG_BREAK_MINUTES = 15;
/** 攒满几段专注来一次长歇。 */
export const ROUNDS_BEFORE_LONG_BREAK = 4;

export const POMODORO_STORE_KEY = "pometodo-pomodoro-v1";

export type PomodoroPhase = "idle" | "focus" | "break";
export type PomodoroBreakKind = "short" | "long";
/** 时间到了、等用户点：要开始的是休息（专注到点），还是下一段专注（休息到点）。 */
export type PomodoroAwaiting = "break" | "focus" | null;

export interface PomodoroState {
  phase: PomodoroPhase;
  breakKind: PomodoroBreakKind | null;
  /** 用户挑的专注时长档位，跨休息段保留。 */
  focusMinutes: number;
  /** 这一段几点结束（epoch ms）。暂停与空闲时为 null。 */
  endAt: number | null;
  /** 暂停时剩下的毫秒；没暂停为 null。 */
  pausedLeftMs: number | null;
  /** 今天已完成的专注段数，决定下一次休息是短还是长。 */
  roundsDone: number;
  /** 今天累计专注毫秒，只在本机、跨天归零。 */
  focusMsToday: number;
  /** 上面那个累计属于哪个本地日历日。 */
  day: string;
  /** 当前这一段到点后已否记账，防重复。 */
  banked: boolean;
}

export const IDLE: PomodoroState = {
  phase: "idle", breakKind: null, focusMinutes: DEFAULT_FOCUS_MINUTES,
  endAt: null, pausedLeftMs: null, roundsDone: 0, focusMsToday: 0, day: "", banked: false,
};

/** 本地日历日。故意不用 UTC：用户心里的"今天"就是本地那天。 */
export function localDay(now: number): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 当前这一段有多长（分钟）。空闲时按用户挑的那档显示。 */
export function segmentMinutes(state: PomodoroState): number {
  if (state.phase === "break") return state.breakKind === "long" ? LONG_BREAK_MINUTES : SHORT_BREAK_MINUTES;
  return state.focusMinutes;
}

export function remainingMs(state: PomodoroState, now: number): number {
  if (state.pausedLeftMs !== null) return Math.max(0, state.pausedLeftMs);
  if (state.endAt === null) return 0;
  return Math.max(0, state.endAt - now);
}

/** 时间走完、且没被暂停：此刻该提醒用户了。 */
export function isDue(state: PomodoroState, now: number): boolean {
  return state.phase !== "idle" && state.endAt !== null && state.pausedLeftMs === null && now >= state.endAt;
}

/** 到点了在等什么决定；没在等是 null。 */
export function awaitingOf(state: PomodoroState, now: number): PomodoroAwaiting {
  if (!isDue(state, now)) return null;
  return state.phase === "focus" ? "break" : "focus";
}

/** 球上显示的那两个数字：还剩几分钟，向上取整（刚开始显示整档，最后一分钟显示 1）。 */
export function displayMinutes(state: PomodoroState, now: number): number {
  const left = remainingMs(state, now);
  if (left <= 0) return 0;
  return Math.max(1, Math.ceil(left / 60_000));
}

export function todayFocusMinutes(state: PomodoroState, now: number): number {
  return Math.floor(rolledOver(state, now).focusMsToday / 60_000);
}

/** 跨天了把当天累计和轮次一起归零，免得每个入口都记得调一次。 */
export function rolledOver(state: PomodoroState, now: number): PomodoroState {
  const day = localDay(now);
  if (state.day === day) return state;
  return { ...state, day, focusMsToday: 0, roundsDone: 0 };
}

/** 这一段到此刻实际跑掉了多久（封顶在这一段的总长）。 */
function spentMs(state: PomodoroState, now: number): number {
  const total = segmentMinutes(state) * 60_000;
  return Math.max(0, Math.min(total, total - remainingMs(state, now)));
}

/** 下一段休息是长是短：看"再完成一段之后"是第几段。 */
export function breakKindAfter(state: PomodoroState): PomodoroBreakKind {
  return (state.roundsDone + 1) % ROUNDS_BEFORE_LONG_BREAK === 0 ? "long" : "short";
}

/** 下一段休息有多长（分钟）。到点那一行要说"歇几分钟"，读这个。 */
export function breakMinutesAfter(state: PomodoroState): number {
  return breakKindAfter(state) === "long" ? LONG_BREAK_MINUTES : SHORT_BREAK_MINUTES;
}

export function startFocus(state: PomodoroState, now: number, minutes: number): PomodoroState {
  const base = rolledOver(state, now);
  return {
    ...base, phase: "focus", breakKind: null,
    focusMinutes: validFocusMinutes(minutes) ? minutes : DEFAULT_FOCUS_MINUTES,
    endAt: now + (validFocusMinutes(minutes) ? minutes : DEFAULT_FOCUS_MINUTES) * 60_000, pausedLeftMs: null, banked: false,
  };
}

export function pause(state: PomodoroState, now: number): PomodoroState {
  if (state.endAt === null || state.pausedLeftMs !== null) return state;
  return { ...state, pausedLeftMs: remainingMs(state, now), endAt: null };
}

export function resume(state: PomodoroState, now: number): PomodoroState {
  if (state.pausedLeftMs === null) return state;
  return { ...state, pausedLeftMs: null, endAt: now + state.pausedLeftMs };
}

/**
 * 进休息。专注到点、或用户点「开始休息」都走这里。
 * 已经记过账的那一段（settle 过了）不再重复计段、重复记账。
 */
export function beginBreak(state: PomodoroState, now: number, kind?: PomodoroBreakKind): PomodoroState {
  const base = rolledOver(state, now);
  const counts = base.phase === "focus" && !base.banked;
  const kind2 = kind ?? breakKindAfter(base);
  const minutes = kind2 === "long" ? LONG_BREAK_MINUTES : SHORT_BREAK_MINUTES;
  return {
    ...base, phase: "break", breakKind: kind2,
    endAt: now + minutes * 60_000, pausedLeftMs: null, banked: false,
    roundsDone: base.roundsDone + (counts ? 1 : 0),
    focusMsToday: base.focusMsToday + (counts ? spentMs(base, now) : 0),
  };
}

/** 休息到点或点「继续专注」：开下一段，时长仍用用户挑的那一档。 */
export function beginFocusAgain(state: PomodoroState, now: number): PomodoroState {
  return startFocus({ ...rolledOver(state, now), breakKind: null }, now, state.focusMinutes);
}

/** 跳过现在这一段：休息跳过＝直接开专注；专注跳过＝不进休息，但跑掉的那几分钟照样记账。 */
export function skip(state: PomodoroState, now: number): PomodoroState {
  const base = rolledOver(state, now);
  if (base.phase === "break") return beginFocusAgain(base, now);
  if (base.phase !== "focus") return base;
  return {
    ...base, phase: "idle", breakKind: null, endAt: null, pausedLeftMs: null, banked: false,
    focusMsToday: base.focusMsToday + (base.banked ? 0 : spentMs(base, now)),
  };
}

/** 整件收掉：轮次清零，今天累计留住。关掉番茄钟开关时也走这里。 */
export function stop(state: PomodoroState, now: number): PomodoroState {
  const base = rolledOver(state, now);
  const counts = base.phase === "focus" && !base.banked;
  return {
    ...base, phase: "idle", breakKind: null, endAt: null, pausedLeftMs: null,
    roundsDone: 0, banked: false,
    focusMsToday: base.focusMsToday + (counts ? spentMs(base, now) : 0),
  };
}

/**
 * 每次取数都先过这一道：机器睡了一觉、或者窗口被冻了半天，
 * 醒来发现时间早过了，就按"到点"处理——该记的记一次、停在等用户点，不补算、不自动开下一段。
 */
export function settle(state: PomodoroState, now: number): PomodoroState {
  const base = rolledOver(state, now);
  if (!isDue(base, now) || base.banked) return base;
  if (base.phase !== "focus") return { ...base, banked: true };
  return {
    ...base, banked: true,
    roundsDone: base.roundsDone + 1,
    focusMsToday: base.focusMsToday + spentMs(base, now),
    // 先把"接下来该歇多久"算出来存着，界面和提醒行都读它
    breakKind: breakKindAfter(base),
  };
}

export function save(state: PomodoroState): string {
  return JSON.stringify(state);
}

/**
 * 本机那份记录：球和右键菜单两个窗口共用一个键，谁都能读、谁都能写。
 * 没有 window（测试环境）或存不下时一律安全落空——存失败最多是下次从头开始，不能把球弄白屏。
 */
export function readStored(now: number): PomodoroState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(POMODORO_STORE_KEY);
    return raw ? load(raw, now) : null;
  } catch { return null; }
}

export function writeStored(state: PomodoroState): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(POMODORO_STORE_KEY, save(state)); } catch { /* 存不下就算了 */ }
}

/**
 * 专注模式会替用户把设置里的「贴边隐藏」关掉，所以得记住**他自己原来是怎么设的**，
 * 结束时照原样还回去。存本机、跟着番茄钟走，不进 AppSettings（那是整包 JSON，动一个字段
 * 就要碰 Rust 结构体，还会牵出老库升级回归）。null＝没有欠着的还原。
 */
export const EDGE_HIDE_MEMORY_KEY = "pometodo-pomodoro-edgehide-v1";

export function readEdgeHideMemory(): boolean | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(EDGE_HIDE_MEMORY_KEY);
  return raw === null ? null : raw === "true";
}

export function writeEdgeHideMemory(on: boolean | null): void {
  if (typeof window === "undefined") return;
  try {
    if (on === null) window.localStorage.removeItem(EDGE_HIDE_MEMORY_KEY);
    else window.localStorage.setItem(EDGE_HIDE_MEMORY_KEY, String(on));
  } catch { /* 存不下就算了：最多是结束时不替用户改回去 */ }
}

/**
 * 右键菜单上那一句「番茄钟」该写什么。菜单和球读同一份本机记录，
 * 所以菜单自己就能定字，不用回头问球"你现在跑没跑"。空闲返回开始那一档。
 */
/** 菜单里空闲时那一项：只写「开始专注」，时长在点开之后选（作者 09-26 定：不写档位、不靠滚轮）。 */
export function menuLabel(state: PomodoroState, now: number): string {
  if (isDue(state, now)) return state.phase === "focus" ? "开始休息" : "继续专注";
  if (state.phase === "idle") return "开始专注";
  if (state.pausedLeftMs !== null) return state.phase === "break" ? "继续休息" : "继续专注";
  return state.phase === "break" ? "跳过休息" : "暂停";
}

/** 那颗菜单项按下去发生什么——一处定义，菜单和球共用。空闲时不在这里开跑（要先选时长）。 */
export function advance(state: PomodoroState, now: number): PomodoroState {
  if (isDue(state, now)) {
    return state.phase === "focus" ? beginBreak(state, now) : beginFocusAgain(state, now);
  }
  switch (state.phase) {
    case "idle": return state;
    case "break": return skip(state, now);
    default: return state.pausedLeftMs === null ? pause(state, now) : resume(state, now);
  }
}

/** 面板里选时长那一行直接用 FOCUS_STEPS 全 12 档平铺（不再分常用／「…」，见 PomodoroDial.tsx）。 */

/**
 * 「今天到这」／「退出专注」之后球回的那一句。
 * 统计由表盘和面板展示，气泡只回应结束动作。
 */
export function farewellLine(_rounds: number, _minutes: number): string {
  return "到这吧先";
}

/** 那颗菜单键按下去会落到哪个场景：话术和状态机读同一处判定，不各算各的。 */
export type PomodoroCue = "pick" | "start" | "pause" | "resume" | "break-start" | "break-skip" | "focus-done" | "break-done";

export function advanceKind(state: PomodoroState, now: number): PomodoroCue {
  if (isDue(state, now)) return state.phase === "focus" ? "break-start" : "start";
  if (state.phase === "idle") return "pick";
  if (state.phase === "break") return "break-skip";
  return state.pausedLeftMs === null ? "pause" : "resume";
}

/**
 * 状态切换那一刻球回的话：用户每按一下都有回音，且说的是当前这件事。
 * 气泡补充陪伴感，剩余时间由表盘展示。
 */
export function transitionLine(
  kind: Exclude<PomodoroCue, "pick">,
  state: PomodoroState, _now: number,
): string {
  switch (kind) {
    case "start": return "";
    case "pause": return "缓口气";
    case "resume": return state.phase === "break" ? "歇就好好歇" : "来吧继续！";
    case "break-start": return "歇会再说";
    case "break-skip": return "来吧继续！";
    case "focus-done": return "歇会再说";
    case "break-done": return "继续吧";
  }
}

/** 专注期间球被从边上拦回来／拉回屏内时，头顶那一句：不说清为什么，人会觉得是球自己乱跳。 */
export const NO_DOCK_LINE = "专注时暂不贴边";
/** 自动关／自动开这个设置失败了必须说出来：静默失败＝用户以为有保护，其实球还能贴边藏起来。 */
export const EDGE_HIDE_STUCK_ON = "关闭贴边失败";
export const EDGE_HIDE_STUCK_OFF = "恢复贴边失败";

/**
 * 鼠标滑过时球上方那句话，只在跑着的时候用：专注中还冒平时的「待办 N 条」会让人觉得串了台。
 * 空闲时返回 null，让球说回平时那句。
 */
export function hoverLine(state: PomodoroState | null, now: number): string | null {
  if (!state || state.phase === "idle") return null;
  if (isDue(state, now)) return state.phase === "focus" ? "歇会再说" : "继续吧";
  if (state.pausedLeftMs !== null) return "缓口气";
  return state.phase === "break" ? "歇就好好歇" : "专心点！";
}

/** 读不到、读坏了、形状不对，一律回到空闲——宁可让人重新开始，也不能让球白屏。 */
export function load(raw: string | null, now: number): PomodoroState {
  const day = localDay(now);
  if (!raw) return { ...IDLE, day };
  let parsed: Partial<PomodoroState>;
  try {
    parsed = JSON.parse(raw) as Partial<PomodoroState>;
  } catch {
    return { ...IDLE, day };
  }
  if (typeof parsed !== "object" || parsed === null) return { ...IDLE, day };
  const phase = parsed.phase;
  if (phase !== "idle" && phase !== "focus" && phase !== "break") return { ...IDLE, day };
  const num = (v: unknown, ok: (n: number) => boolean = n => n >= 0) =>
    typeof v === "number" && Number.isFinite(v) && ok(v) ? v : null;
  const breakKind: PomodoroBreakKind | null =
    parsed.breakKind === "long" ? "long" : parsed.breakKind === "short" ? "short" : null;
  const state: PomodoroState = {
    phase,
    breakKind: phase === "break" ? (breakKind ?? "short") : null,
    focusMinutes: num(parsed.focusMinutes, validFocusMinutes) ?? DEFAULT_FOCUS_MINUTES,
    endAt: num(parsed.endAt, n => n > 0),
    pausedLeftMs: num(parsed.pausedLeftMs),
    roundsDone: num(parsed.roundsDone) ?? 0,
    focusMsToday: num(parsed.focusMsToday) ?? 0,
    day: typeof parsed.day === "string" ? parsed.day : day,
    banked: parsed.banked === true,
  };
  const keepToday = { ...IDLE, day: state.day, focusMsToday: state.focusMsToday, focusMinutes: state.focusMinutes };
  // 空闲却带着结束时间、或者在跑却没结束时间也没剩余，都是脏数据：清成空闲。
  if (state.phase === "idle") return (state.endAt === null && state.pausedLeftMs === null) ? state : keepToday;
  if (state.endAt === null && state.pausedLeftMs === null) return keepToday;
  return settle(state, now);
}
