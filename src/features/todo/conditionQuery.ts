import type { TodoTask } from "../../contracts/todo";
import { addLocalDays, matchTodoSearch, startOfLocalDay } from "./todoModel";

/**
 * 搜索框的「条件门」：把「所有逾期的」「本周要完成的」「王姨还没做完的」这类
 * **说的是条件、不是词**的问法，翻成对本机任务的筛选。
 *
 * 为什么单独一扇门（而不是塞进语义那条腿）：
 * - 条件命中是**确定的**，和关键字命中同级，不该挂「小沫猜的」角标、也不该被"最多三条"卡住；
 * - 它**天生敢说没有**——库里没有逾期的就是 0 条，不会硬指，绕开整条阈值问题；
 * - 纯本机字符串判断，不联网、不扣次数、断网也在。
 *
 * 命中口径是 **字面 ∪ 条件**（不是"翻成条件就不再搜字面"）：用户打的话一个字都不被改写，
 * 所以不需要"改回只搜字面"的退回按钮，也就不新增任何控件。多出来的那一格只用来**说明为什么多这几条**。
 *
 * 清单是 09-26 与作者一起从 24 行砍到 11 行的那版：只留现成字段真填了的（截止日、加急、
 * 收到时间、状态、分类、客户名），空栏驱动的（有开始时间的／有提醒的）一条都不做；
 * 「可以快速完成的」认答不了——软件里没存"这件事要做多久"。
 */

/** 「快到期」的水位。依据不是手感而是产品里现成只有「今天／明天」两档到期口径，写 3 天会自己打脸。 */
export const DUE_SOON_DAYS = 2;

/** 「拖了很久的」＝收到满两周还没做完。两周是「不是一时忘了、但也没到逾期」的那段空白。 */
export const LONG_PENDING_DAYS = 14;

export interface SearchCondition {
  /** 稳定标识，测试与埋点钉这个，不钉中文。 */
  key: string;
  /** 回显给用户看的那句人话，例如「逾期、还没做完」。 */
  label: string;
  test: (task: TodoTask, now: Date) => boolean;
  /** 组合规则（某人＋没做完）从原句里剥出来的字面词。只用于回显与核对，判定已经并进 test。 */
  literal?: string;
}

const DAY_MS = 86_400_000;

const dayDiff = (value: string | null | undefined, now: Date) => {
  if (!value) return Number.NaN;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return Number.NaN;
  return Math.round((startOfLocalDay(new Date(time)) - startOfLocalDay(now)) / DAY_MS);
};

const isOpen = (task: TodoTask) => task.status !== "completed";

/** 有截止日、且落在 [今天＋from, 今天＋to] 这个闭区间里的未完成任务。 */
const dueWithinDays = (from: number, to: number) => (task: TodoTask, now: Date) => {
  if (!isOpen(task) || !task.dueAt) return false;
  const days = dayDiff(task.dueAt, now);
  return !Number.isNaN(days) && days >= from && days <= to;
};

/** 本周一零点那类「按本地日历天」的算法，与 todoModel 里显示「逾期 N 天」用的是同一套口径。 */
function mondayOf(now: Date) {
  return addLocalDays(now, -((now.getDay() + 6) % 7));
}

/** 星期几之前：「周五之前」＝到本周五当天截止（含）。说法里点到周几就取那个周几，已过则算下周。 */
function weekdayTarget(now: Date, weekday: number) {
  const monday = mondayOf(now);
  const target = new Date(startOfLocalDay(addLocalDays(new Date(monday), weekday - 1)));
  return target.getTime() < startOfLocalDay(now) ? addLocalDays(target, 7) : target;
}

const WEEKDAY_INDEX: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };

/**
 * 「没做完」这一类说法。**长词排在前面**是有原因的：正则的择一是从左往右试的，
 * 「还没做完」若被「还没做」先咬掉，句中就剩一个孤零零的「完」，字面词就脏了。
 */
const OPEN_PHRASES = "还没做完|还没完成|还没处理完|还没弄完|还没办完|没做完|没完成|没处理完|没办完|还没办|还没做|未完成";

/** 规则表：按顺序取第一条命中的，所以"更具体的"排在前面（「快到期」必须在「逾期」之后、在裸「到期」之前）。 */
const RULES: { re: RegExp; build: (raw: string, now: Date) => SearchCondition }[] = [
  {
    re: /逾期|过期|超期|拖过|没赶上|迟了/,
    build: () => ({ key: "overdue", label: "过了约定的日子还没做完", test: dueWithinDays(-100_000, -1) }),
  },
  {
    re: /快?要到期|即将到期|快到期|临期|快到时间|快要到截止/,
    build: () => ({ key: "due_soon", label: `两天内就到期的`, test: dueWithinDays(0, DUE_SOON_DAYS) }),
  },
  {
    re: /今天.{0,2}(到期|截止|要完成|要做|要交|得做完)|今天要(完成|做|交)|当天要做的?/,
    build: () => ({ key: "due_today", label: "今天到期还没做完", test: dueWithinDays(0, 0) }),
  },
  {
    // 周几之前必须先于「这周」判：「周五之前」不是「本周所有」。
    re: /(?:周|星期|礼拜)([一二三四五六日天])(?:号|日)?(之前|以前|前)/,
    build: (raw) => {
      const match = /(?:周|星期|礼拜)([一二三四五六日天])(?:号|日)?(?:之前|以前|前)/.exec(raw)!;
      const weekday = WEEKDAY_INDEX[match[1]];
      return {
        key: "due_before_weekday",
        label: `这周${match[1]}之前到期还没做完`,
        test: (task, now) => {
          if (!isOpen(task) || !task.dueAt) return false;
          const target = weekdayTarget(now, weekday);
          return startOfLocalDay(new Date(task.dueAt)) <= startOfLocalDay(target);
        },
      };
    },
  },
  {
    re: /(这|本|下)(周|星期|个?月)/,
    build: (raw, now) => {
      const next = /下/.test(raw);
      const monthly = /(个?月)/.test(raw) && !/下?\s*周/.test(raw);
      if (monthly) {
        const base = new Date(now.getFullYear(), now.getMonth() + (next ? 1 : 0), 1);
        const last = new Date(base.getFullYear(), base.getMonth() + 1, 0);
        return {
          key: next ? "due_next_month" : "due_this_month",
          label: `${next ? "下" : "这"}个月里到期还没做完`,
          test: dueBetween(now, base, last),
        };
      }
      const monday = next ? addLocalDays(mondayOf(now), 7) : mondayOf(now);
      const sunday = addLocalDays(new Date(startOfLocalDay(monday)), 6);
      return {
        key: next ? "due_next_week" : "due_this_week",
        label: `${next ? "下" : "这"}周里到期还没做完`,
        test: dueBetween(now, monday, sunday),
      };
    },
  },
  {
    re: /(没|未|不)(写|定|设|填|安排|有)(了)?(日期|时间|截止)/,
    build: () => ({
      key: "no_due_date",
      label: "没写约定日子还没做完",
      test: (task) => isOpen(task) && !task.dueAt,
    }),
  },
  {
    re: /加急|紧急|最急|优先(做|处理)?|顶到前面/,
    build: () => ({
      key: "urgent",
      label: "标了加急还没做完",
      test: (task) => isOpen(task) && Boolean(task.urgentAt),
    }),
  },
  {
    re: /没分类|没有分类|未分类/,
    build: () => ({
      key: "no_category",
      label: "还没归到某个分类里",
      test: (task) => !task.category || task.category.trim() === "",
    }),
  },
  {
    re: /拖了很久|放了很久|搁很久|拖挺久|很久没(做|弄)|一直没(做|动|办|弄)/,
    build: () => ({
      key: "long_pending",
      label: "收了两周还没做完",
      test: (task, now) => {
        if (!isOpen(task)) return false;
        // dayDiff 的符号：过去是负数，所以"满两周"是 ≤ -14。
        const days = dayDiff(task.receivedAt, now);
        return !Number.isNaN(days) && days <= -LONG_PENDING_DAYS;
      },
    }),
  },
  {
    // 「王姨那边还没做完的」＝字面「王姨那边」**并且**没做完。
    // 这个「并且」必须写在 test 里面：写在外层并集上，「没做完」自己就变成放行一切未完成任务的口子。
    re: new RegExp(`(${OPEN_PHRASES})`),
    build: (raw) => {
      const literal = raw
        .replace(new RegExp(OPEN_PHRASES, "g"), " ")
        .replace(/(所有|全部|都|的|了|吗|呢|哪些|哪条|帮我看|看一下|查一下)/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return {
        key: "open_with",
        label: literal ? `提到${literal}还没做完` : "还没做完的",
        literal: literal || undefined,
        test: (task) => isOpen(task) && (!literal || matchTodoSearch(task, literal)),
      };
    },
  },
];

function dueBetween(_now: Date, from: Date, to: Date) {
  const lo = startOfLocalDay(from);
  const hi = startOfLocalDay(to);
  return (task: TodoTask, _n: Date) => {
    if (!isOpen(task) || !task.dueAt) return false;
    const time = Date.parse(task.dueAt);
    if (Number.isNaN(time)) return false;
    const day = startOfLocalDay(new Date(time));
    return day >= lo && day <= hi;
  };
}

/**
 * 把搜索框那串字翻成条件。翻不出来返回 `null`——**这就是今天的行为**，
 * 调用方拿 null 一律走字面，绝不因为"想聪明一点"而猜。
 */
export function parseSearchCondition(raw: string, now: Date = new Date()): SearchCondition | null {
  const text = raw.trim();
  // 只有一句完整的话才值得翻条件：单字、纯空格不动字面。
  if (!text) return null;
  for (const rule of RULES) {
    if (rule.re.test(text)) return rule.build(text, now);
  }
  return null;
}

/**
 * 一次解析、逐条判定的那个判断函数：**字面命中 ∪ 条件命中**。
 * 并集而不是替换——用户打的字一个都不被改写，条件只负责额外多找几条。
 */
export function resolveSearchMatcher(raw: string, now: Date = new Date()): (task: TodoTask) => boolean {
  const condition = parseSearchCondition(raw, now);
  if (!condition) return (task) => matchTodoSearch(task, raw);
  return (task) => matchTodoSearch(task, raw) || condition.test(task, now);
}

/** 给那一格提示行用的：这一句被翻成了什么条件；没翻成什么都不说。 */
export function searchConditionLabel(raw: string, now: Date = new Date()): string | null {
  return parseSearchCondition(raw, now)?.label ?? null;
}
