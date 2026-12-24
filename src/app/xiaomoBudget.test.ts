import { describe, expect, it } from "vitest";
import {
  ADVICE_DAILY_LIMIT,
  ANXIETY_SHARE_LIMIT,
  BLOCK_LOG_LIMIT,
  PROACTIVE_DAILY_HARD_CAP,
  PROACTIVE_SLOT_LIMIT,
  SILENCE_AFTER_IGNORES,
  SPEAK_SCORE_FLOOR,
  appendProactiveBlock,
  anxietyShare,
  budgetForDay,
  budgetVerdict,
  clearBudgetIgnored,
  EMPTY_BUDGET_STATE,
  hasEvidence,
  markBudgetIgnored,
  markBudgetSpoken,
  riskOf,
  slotOf,
  speakScore,
  tooAnxious,
  type BudgetState,
  type ProactiveBlock,
} from "./xiaomoBudget";

const at = (year: number, month: number, day: number, hour = 10, minute = 0) => new Date(year, month - 1, day, hour, minute);
const noon = at(2026, 9, 23, 12);
const state = (overrides: Partial<BudgetState> = {}): BudgetState => ({ ...EMPTY_BUDGET_STATE, day: "2026-09-23", ...overrides });

describe("小沫开口额度（分档池，不是「每天一条」）", () => {
  it("时段按本地钟点分四档，深夜与清晨算同一档", () => {
    expect(slotOf(at(2026, 9, 23, 3))).toBe("night");
    expect(slotOf(at(2026, 9, 23, 9))).toBe("morning");
    expect(slotOf(at(2026, 9, 23, 15))).toBe("afternoon");
    expect(slotOf(at(2026, 9, 23, 20))).toBe("evening");
    expect(slotOf(at(2026, 9, 23, 23, 30))).toBe("night");
  });

  it("换天清零句数，但忽略惩罚跨天留着——那是「最近烦不烦」的账", () => {
    const today = state({ advice: 3, total: 4, slots: { afternoon: 2 }, ignoreStreak: 2 });
    const tomorrow = budgetForDay(today, at(2026, 9, 24, 9));
    expect(tomorrow).toMatchObject({ day: "2026-09-24", advice: 0, total: 0, slots: {}, ignoreStreak: 2 });
  });

  it("同一时段最多两句，第三句被 budget-slot 拦下", () => {
    let budget = state();
    budget = markBudgetSpoken(budget, at(2026, 9, 23, 10), "advice");
    budget = markBudgetSpoken(budget, at(2026, 9, 23, 11), "advice");
    expect(budgetVerdict(budget, at(2026, 9, 23, 11, 30), "advice")).toEqual({ ok: false, blockedBy: "budget-slot" });
    // 换个时段还能说：限的是"连续感"，不是一天只准开一次口。
    expect(budgetVerdict(budget, at(2026, 9, 23, 15), "advice").ok).toBe(true);
  });

  it("建议级一天三条封顶，陪伴级不受这一条但受硬顶", () => {
    const spent = state({ advice: ADVICE_DAILY_LIMIT, total: ADVICE_DAILY_LIMIT, slots: { afternoon: 1 } });
    expect(budgetVerdict(spent, noon, "advice").blockedBy).toBe("budget-day");
    expect(budgetVerdict(spent, noon, "companion").ok).toBe(true);
    const capped = state({ advice: 3, total: PROACTIVE_DAILY_HARD_CAP, slots: { afternoon: 2 } });
    expect(budgetVerdict(capped, noon, "companion").blockedBy).toBe("hard-cap");
  });

  it("连续被忽略到第四条就整体静默，陪伴级也一样", () => {
    const tired = markBudgetIgnored(markBudgetIgnored(state(), noon), noon);
    expect(budgetVerdict(tired, noon, "companion").ok).toBe(true);
    const thrice = markBudgetIgnored(tired, noon);
    expect(thrice.ignoreStreak).toBe(3);
    expect(budgetVerdict(thrice, noon, "advice").ok).toBe(true);
    const silenced = markBudgetIgnored(thrice, noon);
    expect(silenced.ignoreStreak).toBe(SILENCE_AFTER_IGNORES);
    expect(budgetVerdict(silenced, noon, "companion").blockedBy).toBe("silenced");
    // 真处理了一条就把这口气顺回来。
    expect(budgetVerdict(clearBudgetIgnored(silenced, noon), noon, "advice").ok).toBe(true);
  });

  it("说了才算账：判定通过不等于额度已扣", () => {
    const before = state();
    expect(budgetVerdict(before, noon, "advice").ok).toBe(true);
    expect(before.total).toBe(0);
    expect(markBudgetSpoken(before, noon, "advice").total).toBe(1);
  });

  it("静默不是死刑：连着三天没有新增「被忽略」就自己退回来", () => {
    let budget = state();
    for (let index = 0; index < SILENCE_AFTER_IGNORES; index += 1) budget = markBudgetIgnored(budget, noon);
    expect(budgetVerdict(budget, noon, "advice").blockedBy).toBe("silenced");
    // 第二天、第三天都还在静默期里（惩罚跨天留着才收得住）。
    expect(budgetVerdict(budgetForDay(budget, at(2026, 9, 24, 12)), at(2026, 9, 24, 12), "advice").blockedBy).toBe("silenced");
    expect(budgetVerdict(budgetForDay(budget, at(2026, 9, 25, 12)), at(2026, 9, 25, 12), "advice").blockedBy).toBe("silenced");
    // 满 IGNORE_DECAY_DAYS 没有再被推掉，就当"他大概只是那几天忙"，惩罚退回原地。
    const revived = budgetForDay(budget, at(2026, 9, 26, 12));
    expect(revived.ignoreStreak).toBe(0);
    expect(budgetVerdict(revived, at(2026, 9, 26, 12), "advice").ok).toBe(true);
    // 期间说过话不算新增忽略：扣额度不许把 lastIgnoreAt 往前推（否则静默永远退不出来）。
    expect(markBudgetSpoken(budget, at(2026, 9, 24, 12), "advice").lastIgnoreAt).toBe(budget.lastIgnoreAt);
  });
});

describe("小沫开口打分（Q = 依据 × 风险 − 0.15×忽略）", () => {
  it("四样依据全无直接零分，分数再「好看」也不许冒", () => {
    expect(hasEvidence({ dueToday: false, overdueDays: 0, dueTomorrow: false, urgent: false, waiting: false, completedToday: false })).toBe(false);
    expect(speakScore({ evidence: false, risk: 0.9, ignoreStreak: 0 })).toBe(0);
    expect(hasEvidence({ dueToday: false, overdueDays: 0, dueTomorrow: false, urgent: true, waiting: false, completedToday: false })).toBe(true);
  });

  it("逾期不随天数放大：一天 0.55，三天及以后封顶 0.65", () => {
    expect(riskOf({ overdueDays: 1, dueToday: false, dueTomorrow: false })).toBeCloseTo(0.55);
    expect(riskOf({ overdueDays: 2, dueToday: false, dueTomorrow: false })).toBeCloseTo(0.60);
    expect(riskOf({ overdueDays: 3, dueToday: false, dueTomorrow: false })).toBeCloseTo(0.65);
    expect(riskOf({ overdueDays: 40, dueToday: false, dueTomorrow: false })).toBeCloseTo(0.65);
  });

  it("今天到期最响，剩不到六小时更响；明天到期只给「提前设个提醒」的强度", () => {
    expect(riskOf({ overdueDays: 0, dueToday: true, dueTomorrow: false })).toBeCloseTo(0.8);
    expect(riskOf({ overdueDays: 0, dueToday: true, hoursLeft: 3, dueTomorrow: false })).toBeCloseTo(0.9);
    expect(riskOf({ overdueDays: 0, dueToday: false, dueTomorrow: true })).toBeCloseTo(0.5);
    expect(riskOf({ overdueDays: 0, dueToday: false, dueTomorrow: false })).toBe(0);
  });

  it("被忽略两次之后，逾期那条就掉到说话线以下", () => {
    const fresh = speakScore({ evidence: true, risk: riskOf({ overdueDays: 1, dueToday: false, dueTomorrow: false }), ignoreStreak: 0 });
    const ignored = speakScore({ evidence: true, risk: riskOf({ overdueDays: 1, dueToday: false, dueTomorrow: false }), ignoreStreak: 2 });
    expect(fresh).toBeGreaterThan(SPEAK_SCORE_FLOOR);
    expect(ignored).toBeLessThan(SPEAK_SCORE_FLOOR);
    // 惩罚不许把分数写成负数。
    expect(speakScore({ evidence: true, risk: 0.2, ignoreStreak: 9 })).toBe(0);
  });
});

describe("闸门留痕与自省指标", () => {
  it("留痕有界，丢的是最旧的那条", () => {
    let log: ProactiveBlock[] = Array.from({ length: BLOCK_LOG_LIMIT }, (_, index) => ({
      at: new Date(2026, 8, 20, 10, index % 60).toISOString(),
      taskId: `t${index}`,
      reason: "overdue",
      blockedBy: "quiet-hours" as const,
    }));
    log = appendProactiveBlock(log, { at: "later", taskId: null, reason: null, blockedBy: "hard-cap" });
    expect(log).toHaveLength(BLOCK_LOG_LIMIT);
    expect(log[log.length - 1].blockedBy).toBe("hard-cap");
    expect(log[0].taskId).toBe("t1");
  });

  it("主动句里焦虑字样超过四成就判定它在刷存在感", () => {
    expect(anxietyShare([])).toBe(0);
    expect(anxietyShare(["「A」今天到期，还没开始。", "「B」明天到期，还没设提醒。"])).toBe(0);
    expect(anxietyShare(["「A」逾期 2 天", "「B」逾期 1 天", "「C」今天交付", "「D」今天交付"])).toBeCloseTo(0.5);
    expect(tooAnxious(["逾期 1 天", "逾期 2 天", "今天清完了，漂亮"])).toBe(true);
    expect(ANXIETY_SHARE_LIMIT).toBe(0.4);
  });
});
