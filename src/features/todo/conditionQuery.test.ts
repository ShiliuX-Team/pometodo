/**
 * 搜索条件门的规则表测试：清单里每一条规则各钉一条断言，
 * 外加两条**结构性**的钉子——翻不成条件时必须与今天的行为逐条一致、
 * 翻成条件时是"并集"而不是"替换"（用户打的字一个都不许被改写）。
 * 日期一律注入固定的 now，不依赖机器时钟。
 */
import { describe, expect, it } from "vitest";
import type { TodoTask } from "../../contracts/todo";
import { matchTodoSearch } from "./todoModel";
import {
  DUE_SOON_DAYS,
  LONG_PENDING_DAYS,
  parseSearchCondition,
  resolveSearchMatcher,
  searchConditionLabel,
} from "./conditionQuery";

/** 2026-09-23 是星期三：本周一 09-21、本周日 09-27、周五 09-25。 */
const NOW = new Date(2026, 8, 23, 10, 0, 0);

function task(id: string, overrides: Partial<TodoTask> = {}): TodoTask {
  return {
    id,
    customerName: "",
    title: `任务${id}`,
    note: "",
    status: "pending",
    receivedAt: "2026-09-20T09:00:00.000Z",
    dueAt: null,
    completedAt: null,
    attachmentPaths: [],
    ...overrides,
  };
}

/** 本地日期字符串，月/日都补零——不补零的 `2026-09-9` 解析不出来，会把"没匹配上"伪装成规则错了。 */
function day(offsetDays: number, base: Date = NOW) {
  const date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays, 12);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}T12:00:00`;
}

function hits(raw: string, ...tasks: TodoTask[]) {
  const match = resolveSearchMatcher(raw, NOW);
  return tasks.filter((t) => match(t)).map((t) => t.id);
}

describe("条件清单：逐条规则各钉一条", () => {
  it("逾期的＝有截止日、已过、没做完", () => {
    expect(parseSearchCondition("所有逾期的", NOW)?.key).toBe("overdue");
    expect(
      hits("所有逾期的", task("late", { dueAt: day(-1) }), task("today", { dueAt: day(0) }), task("done", { dueAt: day(-3), status: "completed", completedAt: day(-2) }), task("nodue", {})),
    ).toEqual(["late"]);
  });

  it(`快到期的＝${DUE_SOON_DAYS} 天内，第 ${DUE_SOON_DAYS + 1} 天不算`, () => {
    expect(parseSearchCondition("快到期的", NOW)?.key).toBe("due_soon");
    expect(
      hits("快到期的", task("d0", { dueAt: day(0) }), task("d2", { dueAt: day(DUE_SOON_DAYS) }), task("d3", { dueAt: day(DUE_SOON_DAYS + 1) })),
    ).toEqual(["d0", "d2"]);
  });

  it("今天要做的＝只看今天，不把明天捎上", () => {
    expect(parseSearchCondition("今天要做的", NOW)?.key).toBe("due_today");
    expect(hits("今天要做的", task("d0", { dueAt: day(0) }), task("d1", { dueAt: day(1) }))).toEqual(["d0"]);
  });

  it("周五之前＝到本周五当天为止，不被当成「本周」", () => {
    const cond = parseSearchCondition("这个星期五之前需要完成的", NOW);
    expect(cond?.key).toBe("due_before_weekday");
    expect(hits("这个星期五之前需要完成的", task("mon", { dueAt: day(-2) }), task("fri", { dueAt: day(2) }), task("sat", { dueAt: day(3) }))).toEqual(["mon", "fri"]);
  });

  it("本周要完成的＝周一到周日，下周一不算", () => {
    expect(parseSearchCondition("本周要完成的", NOW)?.key).toBe("due_this_week");
    expect(hits("本周要完成的", task("sun", { dueAt: day(4) }), task("next_mon", { dueAt: day(5) }))).toEqual(["sun"]);
  });

  it("下个月的走下个月，不落在本周", () => {
    expect(parseSearchCondition("下个月的有哪些", NOW)?.key).toBe("due_next_month");
    expect(hits("下个月的有哪些", task("oct", { dueAt: day(20) }), task("this_week", { dueAt: day(1) }))).toEqual(["oct"]);
  });

  it("没写日期的＝截止日为空，有截止日的一条都不给", () => {
    expect(parseSearchCondition("没写日期的", NOW)?.key).toBe("no_due_date");
    expect(hits("没写日期的", task("nodue", {}), task("hasdue", { dueAt: day(9) }))).toEqual(["nodue"]);
  });

  it("加急的只看那个标记，跟日期无关", () => {
    expect(parseSearchCondition("最紧急的任务", NOW)?.key).toBe("urgent");
    expect(hits("最紧急的任务", task("u", { urgentAt: day(0) }), task("plain", { dueAt: day(-9) }))).toEqual(["u"]);
  });

  it("没分类的算确定条件，已完成也照常在里面", () => {
    expect(parseSearchCondition("没分类的", NOW)?.key).toBe("no_category");
    expect(hits("没分类的", task("c", { category: "" }), task("has", { category: "工作" }))).toEqual(["c"]);
  });

  it(`拖了很久的＝收到满 ${LONG_PENDING_DAYS} 天且没做完，差一天都不算`, () => {
    expect(parseSearchCondition("放了很久的", NOW)?.key).toBe("long_pending");
    expect(
      hits("放了很久的", task("old", { receivedAt: day(-LONG_PENDING_DAYS) }), task("fresh", { receivedAt: day(-3) }), task("olddone", { receivedAt: day(-40), status: "completed" })),
    ).toEqual(["old"]);
  });

  it("某人＋没做完＝字面带上那个人，做完了的不给", () => {
    const cond = parseSearchCondition("王姨那边还没做完的", NOW);
    expect(cond?.key).toBe("open_with");
    expect(cond?.literal).toBe("王姨那边");
    expect(
      hits("王姨那边还没做完的", task("wang", { title: "给王姨那边回话" }), task("wangdone", { title: "王姨那边的合同", status: "completed" }), task("zhang", { title: "张姐的发票" })),
    ).toEqual(["wang"]);
  });
});

describe("两条结构性钉子", () => {
  it("日期栏里是脏数据时宁可不算命中，也不抛错、不瞎给", () => {
    const junk = [
      task("j1", { dueAt: "2026-09-9T12:00:00", receivedAt: "2026-09-9T12:00:00" }),
      task("j2", { dueAt: "不是日期", receivedAt: "不是日期" }),
    ];
    for (const raw of ["所有逾期的", "快到期的", "放了很久的", "没写日期的"]) {
      expect(() => resolveSearchMatcher(raw, NOW)).not.toThrow();
      expect(hits(raw, ...junk)).toEqual(junk.filter((t) => matchTodoSearch(t, raw)).map((t) => t.id));
    }
  });

  it("翻不成条件时与今天的行为逐条一致，一条不多一条不少", () => {
    const pool = [
      task("a", { title: "打印合同", dueAt: day(-2) }),
      task("b", { title: "报销打车费", urgentAt: day(0) }),
      task("c", { title: "买猫粮", status: "completed" }),
    ];
    for (const raw of ["合同", "报销", " 猫粮 ", "马斯克火星情报局", "学习", "", "   "]) {
      expect(parseSearchCondition(raw, NOW)).toBeNull();
      const match = resolveSearchMatcher(raw, NOW);
      expect(pool.filter((t) => match(t)).map((t) => t.id)).toEqual(
        pool.filter((t) => matchTodoSearch(t, raw)).map((t) => t.id),
      );
    }
  });

  it("翻成条件是并集：字面那一条不许被条件顶掉（用户的话没被改写，所以不需要退回按钮）", () => {
    // 这条其实**不**逾期（截止日在未来），但标题里正好写着「逾期的」三个字。
    const literalOnly = task("word", { title: "把逾期的单子重新排一遍", dueAt: day(20) });
    const reallyOverdue = task("late", { title: "给厂家催款", dueAt: day(-4) });
    expect(hits("逾期的", literalOnly, reallyOverdue)).toEqual(["word", "late"]);
  });

  it("条件回显说人话，并且绝不把确定的事说成「猜」", () => {
    const labels = ["所有逾期的", "快到期", "今天要做的", "周五之前", "本周的", "没写日期的", "加急", "没分类", "拖了很久", "张姐没做完的"]
      .map((raw) => searchConditionLabel(raw, NOW));
    for (const label of labels) {
      expect(label).toBeTruthy();
      expect(label).not.toMatch(/猜|不一定|可能/);
    }
    expect(searchConditionLabel("合同", NOW)).toBeNull();
  });

  it("只有一句完整的话才翻：单字与空串一律走字面", () => {
    expect(parseSearchCondition("", NOW)).toBeNull();
    expect(parseSearchCondition(" ", NOW)).toBeNull();
    expect(parseSearchCondition("急", NOW)).toBeNull();
  });
});

describe("拼音搜索", () => {
  it("用姓名首字母、全拼和混拼匹配客户及标题，备注仍保留原文搜索", () => {
    const pool = [
      task("customer", { customerName: "张三", title: "寄出合同" }),
      task("title", { title: "张三确认报价" }),
      task("note", { note: "王姐介绍张三" }),
      task("other", { customerName: "王五", title: "跟进订单" }),
    ];

    expect(hits("zs", ...pool)).toEqual(["customer", "title"]);
    expect(hits("zhangsan", ...pool)).toEqual(["customer", "title"]);
    expect(hits("zhangs", ...pool)).toEqual(["customer", "title"]);
    expect(hits("张三", ...pool)).toEqual(["customer", "title", "note"]);
  });
});
