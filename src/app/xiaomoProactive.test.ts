import { describe, expect, it } from "vitest";
import {
  COMPANION_DAILY_LIMIT,
  EMPTY_COMPANION_STATE,
  EMPTY_PROACTIVE_STATE,
  allowsProactiveNow,
  canUseXiaoMo,
  companionAllowed,
  daysBetween,
  describeReminderWhen,
  localDay,
  markCompanionShown,
  markProactiveShown,
  normalizeProactiveButtons,
  PROACTIVE_ACTION_KINDS,
  PROACTIVE_FALLBACK_BUTTON,
  PROACTIVE_MAX_BUTTONS,
  PROACTIVE_MIN_GAP_MS,
  pickProactiveTip,
  shortTitle,
  snoozeProactive,
  tooSoon,
  withinQuietHours,
} from "./xiaomoProactive";
import type { QuietHours } from "./xiaomoProactive";
import type { BlockedBy, BudgetState } from "./xiaomoBudget";
import type { TodoTask } from "../contracts/todo";
import type { ProactiveState } from "./xiaomoProactive";

const at = (year: number, month: number, day: number, hour = 10, minute = 0) => new Date(year, month - 1, day, hour, minute);
const iso = (date: Date) => date.toISOString();

const task = (id: string, overrides: Partial<TodoTask> = {}): TodoTask => ({
  id, customerName: "虚构客户", title: `任务${id}`, note: "", status: "pending",
  receivedAt: iso(at(2026, 9, 20)), dueAt: null, completedAt: null,
  attachmentPaths: [], updatedAt: iso(at(2026, 9, 20)), ...overrides,
});

const now = at(2026, 9, 23, 10);

describe("小沫主动盯事（最小闭环）", () => {
  it("插座口存在：付费上线前恒为真", () => {
    expect(canUseXiaoMo()).toBe(true);
  });

  it("今天到期还没开始 → 说得出依据，给一个主动作", () => {
    const tip = pickProactiveTip([task("a", { dueAt: iso(at(2026, 9, 23, 18)) })], now, EMPTY_PROACTIVE_STATE);
    expect(tip?.reason).toBe("due-today");
    expect(tip?.text).toBe("今天到期");
    expect(tip?.title).toBe("任务a");
    expect(tip?.buttons[0]).toEqual({ label: "开始", action: { kind: "start", when: null } });
    expect(tip?.buttons.some(button => button.action.kind === "remind")).toBe(false);
  });

  it("今天到期但已在进行中 → 只说还在进行中，主操作变成现在完成", () => {
    const tip = pickProactiveTip(
      [task("a", { status: "in_progress", dueAt: iso(at(2026, 9, 23, 18)) })], now, EMPTY_PROACTIVE_STATE);
    expect(tip?.text).toBe("今天到期");
    expect(tip?.buttons[0]).toEqual({ label: "完成", action: { kind: "complete", when: null } });
  });

  it("明天到期且没设提醒才开口；已设提醒就闭嘴", () => {
    const tomorrow = iso(at(2026, 9, 24, 18));
    const tip = pickProactiveTip([task("a", { dueAt: tomorrow })], now, EMPTY_PROACTIVE_STATE);
    expect(tip?.reason).toBe("due-tomorrow");
    expect(tip?.text).toBe("明天到期");
    expect(tip?.buttons.some(button => button.action.kind === "remind")).toBe(false);
    expect(pickProactiveTip([task("a", { dueAt: tomorrow, reminderAt: tomorrow })], now, EMPTY_PROACTIVE_STATE)).toBeNull();
  });

  it("逾期说得出天数，主操作是打开处理", () => {
    const tip = pickProactiveTip([task("a", { dueAt: iso(at(2026, 9, 20, 18)) })], now, EMPTY_PROACTIVE_STATE);
    expect(tip?.reason).toBe("overdue");
    expect(tip?.text).toBe("逾期3天");
    expect(tip?.buttons[0]).toEqual({ label: "开始", action: { kind: "start", when: null } });
    // 逾期那张必须自带永久闭嘴的出口；另一个退路是「稍后提醒」（2026-10-09 替换「今天不提示」，那条和"不再提示"看着重复）。
    expect(tip?.buttons.map(button => button.action.kind)).toEqual(["start", "snooze", "never-this"]);
  });

  it("今天到期比逾期更该先说；都没到期也没逾期时不硬找话说", () => {
    const rows = [task("late", { dueAt: iso(at(2026, 9, 18, 18)) }), task("today", { dueAt: iso(at(2026, 9, 23, 18)) })];
    expect(pickProactiveTip(rows, now, EMPTY_PROACTIVE_STATE)?.taskId).toBe("today");
    expect(pickProactiveTip([task("far", { dueAt: iso(at(2026, 10, 9, 18)) })], now, EMPTY_PROACTIVE_STATE)).toBeNull();
    expect(pickProactiveTip([task("none")], now, EMPTY_PROACTIVE_STATE)).toBeNull();
  });

  it("已完成和已归档的不算漏事", () => {
    const due = iso(at(2026, 9, 23, 18));
    expect(pickProactiveTip([task("a", { dueAt: due, status: "completed" })], now, EMPTY_PROACTIVE_STATE)).toBeNull();
    expect(pickProactiveTip([task("a", { dueAt: due, archivedAt: iso(now) })], now, EMPTY_PROACTIVE_STATE)).toBeNull();
  });

  it("只有刚记下的任务才冷却；刚改日期不算「刚碰过」", () => {
    const fresh = task("a", { dueAt: iso(at(2026, 9, 24, 18)), receivedAt: iso(at(2026, 9, 23, 9, 50)) });
    expect(pickProactiveTip([fresh], now, EMPTY_PROACTIVE_STATE)).toBeNull();
    // 老任务刚被挪到今天：updatedAt 是几分钟前，但这条恰恰最该提醒。
    const rescheduled = task("b", { dueAt: iso(at(2026, 9, 23, 18)), updatedAt: iso(at(2026, 9, 23, 9, 55)) });
    expect(pickProactiveTip([rescheduled], now, EMPTY_PROACTIVE_STATE)?.taskId).toBe("b");
  });

  it("标题太长就截断加省略号，胶囊不会被撑得很高", () => {
    const long = "一二三四五六七八九十甲乙丙丁戊己";
    expect(shortTitle("短标题")).toBe("短标题");
    expect(shortTitle("  两端空格  ")).toBe("两端空格");
    expect(shortTitle(long)).toBe("一二三四五六七八九十甲乙丙丁…");
    const tip = pickProactiveTip(
      [task("a", { title: long, dueAt: iso(at(2026, 9, 23, 18)) })],
      now, EMPTY_PROACTIVE_STATE)!;
    expect(tip.title).toBe(long);
    expect(tip.text).toBe("今天到期");
  });

  it("静默窗口跟用户设的免打扰走，不再自己写死时间", () => {
    const quiet: QuietHours = { enabled: true, start: "23:00", end: "07:00" };
    expect(allowsProactiveNow(at(2026, 9, 23, 23, 30), quiet)).toBe(false);
    expect(allowsProactiveNow(at(2026, 9, 24, 6, 59), quiet)).toBe(false);
    expect(allowsProactiveNow(at(2026, 9, 24, 7, 0), quiet)).toBe(true);
    expect(allowsProactiveNow(at(2026, 9, 23, 12, 0), quiet)).toBe(true);
    // 没开免打扰：任何时候都能说，包括夜里三点。
    expect(allowsProactiveNow(at(2026, 9, 24, 3), { enabled: false, start: "23:00", end: "07:00" })).toBe(true);
    // 不跨午夜的区间也认；起止相同按"不静默"处理，免得整日被禁言。
    expect(withinQuietHours({ enabled: true, start: "09:00", end: "18:00" }, at(2026, 9, 23, 10))).toBe(true);
    expect(withinQuietHours({ enabled: true, start: "09:00", end: "09:00" }, at(2026, 9, 23, 10))).toBe(false);
    const due = iso(at(2026, 9, 23, 18));
    expect(pickProactiveTip([task("a", { dueAt: due })], at(2026, 9, 23, 23, 30), EMPTY_PROACTIVE_STATE, quiet)).toBeNull();
  });

  it("同一理由一天只说一次；两次开口至少隔半小时", () => {
    const due = iso(at(2026, 9, 23, 18));
    const tip = pickProactiveTip([task("a", { dueAt: due })], now, EMPTY_PROACTIVE_STATE)!;
    const shown = markProactiveShown(EMPTY_PROACTIVE_STATE, now, tip, false);
    expect(tooSoon(shown, now)).toBe(true);
    expect(pickProactiveTip([task("a", { dueAt: due })], now, shown)).toBeNull();
    // 过了间隔，但同一理由今天已经说过，当天不再纠缠。
    const later = new Date(now.getTime() + PROACTIVE_MIN_GAP_MS + 1000);
    expect(tooSoon(shown, later)).toBe(false);
    expect(pickProactiveTip([task("a", { dueAt: due })], later, shown)).toBeNull();
    // 第二天理由还在、又没处理，可以再说一次。
    const nextDay = at(2026, 9, 24, 10);
    expect(pickProactiveTip([task("a", { dueAt: due })], nextDay, shown)?.taskId).toBe("a");
  });

  it("同一个理由处理过就不再重复；拖成逾期属于新依据，可以另说一句", () => {
    const due = iso(at(2026, 9, 23, 18));
    const tip = pickProactiveTip([task("a", { dueAt: due })], now, EMPTY_PROACTIVE_STATE)!;
    const done = markProactiveShown(EMPTY_PROACTIVE_STATE, now, tip, true);
    expect(done.done).toContain(tip.key);
    // 当天不再拿"今天到期"这一句纠缠。
    expect(pickProactiveTip([task("a", { dueAt: due })], now, done)).toBeNull();
    // 第二天它已经逾期，这是新的依据，值得另说一句（并且是新的 key）。
    const next = pickProactiveTip([task("a", { dueAt: due })], at(2026, 9, 25, 10), done)!;
    expect(next.reason).toBe("overdue");
    expect(next.key).toBe("a:overdue");
  });

  it("跨天只清当天名额，ack 记录留着", () => {
    const yesterday: ProactiveState = { day: "2026-09-22", shown: ["x:overdue"], done: ["y:due-today"], lastAt: null };
    const tip = pickProactiveTip([task("a", { dueAt: iso(at(2026, 9, 23, 18)) })], now, yesterday)!;
    const next = markProactiveShown(yesterday, now, tip, false);
    expect(next.day).toBe("2026-09-23");
    expect(next.shown).toEqual([tip.key]);
    expect(next.done).toEqual(["y:due-today"]);
    expect(next.lastAt).toBe(now.toISOString());
  });

  it("今天明天和逾期提示均不生成程序预设的提醒时间", () => {
    for (const due of [at(2026, 9, 22), at(2026, 9, 23), at(2026, 9, 24)]) {
      const tip = pickProactiveTip([task("a", { dueAt: iso(due) })], now, EMPTY_PROACTIVE_STATE)!;
      expect(tip.buttons.every(button => button.action.when == null)).toBe(true);
      expect(tip.buttons.some(button => button.action.kind === "remind")).toBe(false);
    }
  });

  it("按本地日历日算逾期，跨月不出错", () => {
    expect(localDay(at(2026, 9, 3))).toBe("2026-09-03");
    expect(daysBetween(at(2026, 9, 1, 23), at(2026, 9, 3, 1))).toBe(2);
    expect(daysBetween(at(2026, 1, 1), at(2025, 12, 31))).toBe(-1);
  });

  it("陪伴级情绪话有额度账：超过上限就不再冒", () => {
    let state = EMPTY_COMPANION_STATE;
    expect(companionAllowed(state, now)).toBe(true);
    for (let i = 0; i < COMPANION_DAILY_LIMIT; i++) state = markCompanionShown(state, now);
    expect(companionAllowed(state, now)).toBe(false);
    // 换天重新给额度。
    expect(companionAllowed(state, at(2026, 9, 24, 10))).toBe(true);
  });

  it("胶囊的日期动词跟场景词包走，不自己另写一套", () => {
    const rows = [task("a", { dueAt: iso(at(2026, 9, 23, 18)) })];
    expect(pickProactiveTip(rows, now, EMPTY_PROACTIVE_STATE, undefined, "交付")?.text)
      .toBe("今天交付");
    expect(pickProactiveTip(rows, now, EMPTY_PROACTIVE_STATE, undefined, "完成")?.text)
      .toBe("今天完成");
  });
});

describe("动作契约：文案开放、编号封闭", () => {
  const button = (label: string, kind: unknown, when?: string | null) =>
    ({ label, action: { kind, when } });

  it("六个编号之外的按钮逐个丢弃，卡片照说；剩下的仍按原顺序", () => {
    const out = normalizeProactiveButtons([
      button("现在开始", "start"),
      button("帮我写周报", "write-report"),
      null,
      button("  ", "open"),
      button("打开处理", "open"),
    ]);
    expect(out.map(item => item.action.kind)).toEqual(["start", "open", "quiet-today"]);
  });

  it("同一编号重复出现只留第一个；超过三个裁掉", () => {
    const out = normalizeProactiveButtons([
      button("现在开始", "start"),
      button("再给一次开始", "start"),
      button("现在完成", "complete"),
      button("打开处理", "open"),
      button("今天先不说", "quiet-today"),
      button("以后不提", "never-this"),
    ]);
    expect(out).toHaveLength(PROACTIVE_MAX_BUTTONS);
    expect(out.map(item => item.action.kind)).toEqual(["start", "complete", "open"]);
  });

  it("两个退路编号都没了，程序自动补『今天先不说』——用户永远能关掉这张卡", () => {
    const out = normalizeProactiveButtons([button("现在开始", "start")]);
    expect(out[out.length - 1]).toEqual(PROACTIVE_FALLBACK_BUTTON);
    // A5／A6 只要有一个在场就不许再补第二个，否则卡片上出现两句"算了"。
    expect(normalizeProactiveButtons([button("以后不提这条", "never-this")])).toHaveLength(1);
    expect(normalizeProactiveButtons([])).toEqual([PROACTIVE_FALLBACK_BUTTON]);
  });

  it("remind 必须带能解析的时间，否则丢掉那一个按钮而不是整张卡", () => {
    const ok = normalizeProactiveButtons([button("今晚 8 点提醒", "remind", iso(at(2026, 9, 23, 20)))]);
    expect(ok[0].action.kind).toBe("remind");
    expect(ok[0].action.when).toBe(iso(at(2026, 9, 23, 20)));
    // 时间读不懂＝点了什么也不会发生，不能让这种按钮上台。
    const bad = normalizeProactiveButtons([button("等会儿提醒", "remind", "今晚"), button("打开处理", "open")]);
    expect(bad.map(item => item.action.kind)).toEqual(["open", "quiet-today"]);
    // 非 remind 的编号一律不许藏时间：语义只能由编号决定。
    expect(normalizeProactiveButtons([button("现在开始", "start", iso(at(2026, 9, 23, 20)))])[0].action.when).toBeNull();
  });

  it("改完提醒时间说得出定在几点；读不懂就如实说没定上", () => {
    expect(describeReminderWhen(iso(at(2026, 9, 23, 20)), now)).toBe("今天 20:00");
    expect(describeReminderWhen(iso(at(2026, 9, 24, 9)), now)).toBe("明天 09:00");
    expect(describeReminderWhen(iso(at(2026, 9, 28, 14, 30)), now)).toBe("9月28日 14:30");
    expect(describeReminderWhen(null, now)).toBeNull();
    expect(describeReminderWhen("今晚 8 点", now)).toBeNull();
  });

  it("编号表就是那七个，多一个都要先改契约", () => {
    expect(PROACTIVE_ACTION_KINDS).toEqual(["start", "complete", "remind", "open", "quiet-today", "never-this", "snooze"]);
  });
});

describe("额度与打分真的能挡住开口（不是只算不拦）", () => {
  const budget = (overrides: Partial<BudgetState> = {}): BudgetState => ({
    day: "2026-09-23", advice: 0, total: 0, slots: {}, ignoreStreak: 0, lastIgnoreAt: null, ...overrides,
  });
  const dueToday = [task("a", { dueAt: iso(at(2026, 9, 23, 18)) })];

  it("建议级一天三条用完，同一件事第四次不再冒", () => {
    expect(pickProactiveTip(dueToday, now, EMPTY_PROACTIVE_STATE, undefined, "到期", {
      budget: budget({ advice: 3, total: 3 }),
    })).toBeNull();
    // 没传额度就维持老行为（这条是"只收不放"的对照：新闸门默认不改变已验收的调用方）。
    expect(pickProactiveTip(dueToday, now, EMPTY_PROACTIVE_STATE, undefined, "到期", {})?.reason).toBe("due-today");
  });

  it("一次闭嘴只落一笔账，并说清是哪道闸门", () => {
    const blocked: [BlockedBy, string | null, string | null][] = [];
    const onBlocked = (by: BlockedBy, taskId: string | null, reason: string | null) => { blocked.push([by, taskId, reason]); };
    // 时段额度：上午已经说过两句（now 是 10:00）。
    pickProactiveTip(dueToday, now, EMPTY_PROACTIVE_STATE, undefined, "到期", { budget: budget({ slots: { morning: 2 } }), onBlocked });
    expect(blocked).toEqual([["budget-slot", null, null]]);
    blocked.length = 0;
    // 今天这条理由说过：报 same-reason-today，并且带上是哪件事、哪个理由。
    pickProactiveTip(dueToday, now, { ...EMPTY_PROACTIVE_STATE, day: "2026-09-23", shown: ["a:due-today"] }, undefined, "到期", { budget: budget(), onBlocked });
    expect(blocked).toEqual([["same-reason-today", "a", "due-today"]]);
    blocked.length = 0;
    // 永久不再提的那条走 already-handled。
    pickProactiveTip(dueToday, now, { ...EMPTY_PROACTIVE_STATE, day: "2026-09-23", done: ["a:due-today"] }, undefined, "到期", { budget: budget(), onBlocked });
    expect(blocked).toEqual([["already-handled", "a", "due-today"]]);
    blocked.length = 0;
    // 无事可说时不许报成"额度用完"。
    pickProactiveTip([], now, EMPTY_PROACTIVE_STATE, undefined, "到期", { budget: budget(), onBlocked });
    expect(blocked).toEqual([["no-candidate", null, null]]);
  });

  it("连被忽略两次之后，逾期那条自己掉到说话线以下；今天到期还说得出口", () => {
    const overdue = [task("late", { dueAt: iso(at(2026, 9, 22, 18)) })];
    expect(pickProactiveTip(overdue, now, EMPTY_PROACTIVE_STATE, undefined, "到期", { budget: budget() })?.reason).toBe("overdue");
    expect(pickProactiveTip(overdue, now, EMPTY_PROACTIVE_STATE, undefined, "到期", { budget: budget({ ignoreStreak: 2 }) })).toBeNull();
    // 惩罚不是把小沫从此弄哑：更硬的理由（今天到期）还在说话线上。
    expect(pickProactiveTip(dueToday, now, EMPTY_PROACTIVE_STATE, undefined, "到期", { budget: budget({ ignoreStreak: 2 }) })?.reason).toBe("due-today");
  });
});

describe("稍后提醒：先收起，到点再提这一句", () => {
  const due = [task("a", { dueAt: iso(at(2026, 9, 23, 18)) })];
  const quietBudget = (): BudgetState => ({
    day: "2026-09-23", advice: 99, total: 99, slots: {}, ignoreStreak: 0, lastIgnoreAt: null,
  });

  it("没到点之前不再冒；到点就回来，哪怕刚开过口、当天名额用完", () => {
    const tip = pickProactiveTip(due, now, EMPTY_PROACTIVE_STATE)!;
    const later = snoozeProactive(EMPTY_PROACTIVE_STATE, now, tip, 30);
    expect(later.later).toEqual([{ key: tip.key, at: iso(new Date(now.getTime() + 30 * 60_000)) }]);
    expect(pickProactiveTip(due, new Date(now.getTime() + 29 * 60_000), later)).toBeNull();
    const back = pickProactiveTip(due, new Date(now.getTime() + 30 * 60_000), later, undefined, "到期", { budget: quietBudget() });
    expect(back?.key).toBe(tip.key);
  });

  it("再说过一次就作废，不会到点反复冒；夜间免打扰照样挡住", () => {
    const tip = pickProactiveTip(due, now, EMPTY_PROACTIVE_STATE)!;
    const later = snoozeProactive(EMPTY_PROACTIVE_STATE, now, tip, 10);
    const after = new Date(now.getTime() + 10 * 60_000);
    expect(markProactiveShown(later, after, tip, false).later).toEqual([]);
    const night = { enabled: true, start: "00:00", end: "23:59" };
    expect(pickProactiveTip(due, after, later, night)).toBeNull();
  });

  it("事情已经处理掉（完成或不再提示）就不回来", () => {
    const tip = pickProactiveTip(due, now, EMPTY_PROACTIVE_STATE)!;
    const later = snoozeProactive(EMPTY_PROACTIVE_STATE, now, tip, 10);
    const after = new Date(now.getTime() + 10 * 60_000);
    expect(pickProactiveTip([task("a", { dueAt: due[0].dueAt, status: "completed" })], after, later)).toBeNull();
    expect(pickProactiveTip(due, after, { ...later, done: [tip.key] })).toBeNull();
  });
});
