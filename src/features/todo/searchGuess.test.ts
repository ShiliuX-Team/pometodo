/**
 * 「接管搜索框」接线层测试：两组 id（字段等值命中／小沫猜的）的调度、作废、回退与追加口径
 * 全部钉死在这里，判据本身一个数字都不在这里重复。
 * 不依赖 Tauri：请求与计时器都是注入的假件，逐条对应用户能感知的行为。
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { TodoTask } from "../../contracts/todo";
import {
  GUESS_DEBOUNCE_MS,
  GUESS_HINT_FOUND,
  GUESS_HINT_GUESS_ONLY,
  GUESS_HINT_NOTHING,
  GUESS_HINT_SEARCHING,
  SEARCH_FIELD_LIMIT,
  SEARCH_GUESS_LIMIT,
  SEARCH_GUESS_SETTING_KEY,
  applyFieldHits,
  applyGuessHits,
  conditionNoteFor,
  createGuessSearchRunner,
  guessHintFor,
  readSearchGuessEnabled,
  writeSearchGuessEnabled,
  type GuessOutcome,
  type GuessSearchRunner,
} from "./searchGuess";

function task(id: string, overrides: Partial<TodoTask> = {}): TodoTask {
  return {
    id,
    customerName: "",
    title: `任务${id}`,
    note: "",
    status: "pending",
    receivedAt: "2026-09-20T09:00:00+08:00",
    dueAt: null,
    urgentAt: null,
    completedAt: null,
    attachmentPaths: [],
    ...overrides,
  };
}

interface FakeTimer {
  dueHandlers: Array<() => void>;
  setTimer(handler: () => void, _ms: number): number;
  clearTimer(id: number): void;
  fireAll(): void;
}

function fakeTimers(): FakeTimer {
  const dueHandlers: Array<() => void> = [];
  const pending = new Map<number, () => void>();
  let nextId = 1;
  return {
    dueHandlers,
    setTimer(handler) {
      const id = nextId++;
      pending.set(id, handler);
      return id;
    },
    clearTimer(id) {
      pending.delete(id);
    },
    fireAll() {
      const handlers = [...pending.values()];
      pending.clear();
      for (const handler of handlers) {
        dueHandlers.push(handler);
        handler();
      }
    },
  };
}

/** Rust 一次查询回给界面的两组 id（假请求按这一形状注入，两边同源）。 */
type FakeOutcome = Partial<GuessOutcome>;
type Result = { outcome: FakeOutcome; error?: never } | { error: true; outcome?: never };

const emptyOutcome = (outcome: FakeOutcome): GuessOutcome => ({ fieldIds: outcome.fieldIds ?? [], guessIds: outcome.guessIds ?? [] });

interface Harness {
  runner: GuessSearchRunner;
  requests: string[];
  respond(index: number, result: Result): void;
  timers: FakeTimer;
}

function harness(script?: (query: string, index: number) => Result | "pending"): Harness {
  const requests: string[] = [];
  const waiters: Array<(result: Result) => void> = [];
  const timers = fakeTimers();
  const runner = createGuessSearchRunner({
    request: (query) => {
      const index = requests.length;
      requests.push(query);
      const preset = script?.(query, index);
      if (preset && preset !== "pending") {
        return preset.error ? Promise.reject(new Error("模型没就绪")) : Promise.resolve(emptyOutcome(preset.outcome));
      }
      return new Promise<GuessOutcome>((resolve, reject) => {
        waiters[index] = (result) => (result.error ? reject(new Error("推理失败")) : resolve(emptyOutcome(result.outcome)));
      });
    },
    setTimer: timers.setTimer.bind(timers),
    clearTimer: timers.clearTimer.bind(timers),
  });
  runner.setEnabled(true);
  return {
    runner,
    requests,
    timers,
    respond(index, result) {
      waiters[index]?.(result);
    },
  };
}

describe("接管搜索框开关（存本机，默认开）", () => {
  function memoryStorage(): Storage {
    const map = new Map<string, string>();
    return {
      get length() {
        return map.size;
      },
      key: (index: number) => [...map.keys()][index] ?? null,
      getItem: (key: string) => (map.has(key) ? (map.get(key) as string) : null),
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
      clear: () => map.clear(),
    } as unknown as Storage;
  }

  it("没存过＝开；写关后读到关；存储不可用也按开", () => {
    const storage = memoryStorage();
    expect(readSearchGuessEnabled(storage)).toBe(true);
    expect(readSearchGuessEnabled(null)).toBe(true);
    writeSearchGuessEnabled(storage, false);
    expect(readSearchGuessEnabled(storage)).toBe(false);
    expect(storage.getItem(SEARCH_GUESS_SETTING_KEY)).toBe("0");
    writeSearchGuessEnabled(storage, true);
    expect(readSearchGuessEnabled(storage)).toBe(true);
  });
});

describe("猜的查询调度", () => {
  it("停顿约 180ms 才发请求：连打只发一次", () => {
    const h = harness();
    h.runner.onQuery("设");
    h.runner.onQuery("设置");
    h.runner.onQuery("设置提醒");
    h.timers.fireAll();
    expect(h.requests).toEqual(["设置提醒"]);
    expect(GUESS_DEBOUNCE_MS).toBe(180);
  });

  it("请求在途时改搜索词：旧应答立即作废，只有新词的应答能落到界面", async () => {
    const h = harness();
    h.runner.onQuery("第一");
    h.timers.fireAll();
    h.runner.onQuery("第二");
    expect(h.runner.getSnapshot().phase).toBe("searching");
    h.respond(0, { outcome: { fieldIds: ["old-field"], guessIds: ["old-1"] } });
    await Promise.resolve();
    await Promise.resolve();
    // 迟到的旧应答一个 id 都不许留下（两组一起作废，字段组也不例外）。
    expect(h.runner.getSnapshot().fieldIds).toEqual([]);
    expect(h.runner.getSnapshot().guessIds).toEqual([]);
    expect(h.runner.getSnapshot().phase).toBe("searching");
    h.timers.fireAll();
    h.respond(1, { outcome: { guessIds: ["new-1"] } });
    await Promise.resolve();
    await Promise.resolve();
    expect(h.runner.getSnapshot().phase).toBe("settled");
    expect(h.runner.getSnapshot().guessIds).toEqual(["new-1"]);
    expect(h.runner.getSnapshot().fieldIds).toEqual([]);
    expect(h.runner.getSnapshot().query).toBe("第二");
  });

  it("两组 id 各留各的位置：字段组与猜的组互不覆盖，也不合并成一串", async () => {
    const h = harness(() => ({ outcome: { fieldIds: ["f-1", "f-2"], guessIds: ["g-1"] } }));
    h.runner.onQuery("学习");
    h.timers.fireAll();
    await Promise.resolve();
    await Promise.resolve();
    const snapshot = h.runner.getSnapshot();
    expect(snapshot.phase).toBe("settled");
    expect(snapshot.fieldIds).toEqual(["f-1", "f-2"]);
    expect(snapshot.guessIds).toEqual(["g-1"]);
  });

  it("清空搜索框不发请求，回 idle", () => {
    const h = harness();
    h.runner.onQuery("发票");
    h.runner.onQuery("   ");
    h.timers.fireAll();
    expect(h.requests).toEqual([]);
    expect(h.runner.getSnapshot().phase).toBe("idle");
  });

  it("功能关闭（经典皮肤/开关关/模型没就绪）：一次请求都不发，界面回字面", async () => {
    const h = harness();
    h.runner.onQuery("发票");
    h.timers.fireAll();
    expect(h.requests).toEqual(["发票"]);
    // 切到经典浮球：在途应答作废，之后不再发。
    h.runner.setEnabled(false);
    expect(h.runner.getSnapshot().phase).toBe("idle");
    h.runner.onQuery("再搜");
    h.timers.fireAll();
    expect(h.requests).toEqual(["发票"]);
    h.respond(0, { outcome: { fieldIds: ["late-field"], guessIds: ["late"] } });
    await Promise.resolve();
    await Promise.resolve();
    expect(h.runner.getSnapshot().fieldIds).toEqual([]);
    expect(h.runner.getSnapshot().guessIds).toEqual([]);
  });

  it("模型缺失/推理失败：静默落回空结果，不抛错（结果与今天一致）", async () => {
    const h = harness(() => ({ error: true }));
    h.runner.onQuery("发票");
    h.timers.fireAll();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.runner.getSnapshot().phase).toBe("settled");
    expect(h.runner.getSnapshot().fieldIds).toEqual([]);
    expect(h.runner.getSnapshot().guessIds).toEqual([]);
  });
});

describe("猜的结果只能追加，不能动字面命中", () => {
  // 例句照原型「关于幼儿园」：字面命中＝标题/客户/备注真含「幼儿园」，猜的＝不含但意思相关。
  const pool = [
    task("lit", { title: "联系幼儿园报名" }),
    task("guess-1", { status: "completed", title: "整理环创材料" }),
    task("guess-2", { customerName: "阳光双语小学", title: "门厅文化墙设计" }),
    task("guess-3", { title: "园长开放日方案" }),
    task("guess-4", { title: "托班费用清单" }),
    task("other-view-literal", { title: "幼儿园开学通知" }),
    task("hidden-cat", { title: "联系兴趣班", category: "私事" }),
  ];
  const baseInput = {
    pool,
    visibleIds: new Set(["lit"]),
    query: "幼儿园",
    categoryFilter: "all",
  };

  it("跨视图能命中已完成条目；上限 3 条；顺序按命中分数，不插队", () => {
    const picked = applyGuessHits({
      ...baseInput,
      hitIds: ["guess-1", "guess-2", "guess-3", "guess-4"],
    });
    expect(picked.map((t) => t.id)).toEqual(["guess-1", "guess-2", "guess-3"]);
  });

  it("别的视图里字面就命中的不算猜的；当前列表已显示的不重复；已删除（池子里没有）的跳过", () => {
    const picked = applyGuessHits({
      ...baseInput,
      hitIds: ["other-view-literal", "lit", "gone-404", "guess-2"],
    });
    expect(picked.map((t) => t.id)).toEqual(["guess-2"]);
  });

  it("分类筛选继续生效：分了类的视图不塞别的分类进来", () => {
    const picked = applyGuessHits({
      ...baseInput,
      hitIds: ["hidden-cat", "guess-2"],
      categoryFilter: "私事",
    });
    expect(picked.map((t) => t.id)).toEqual(["hidden-cat"]);
  });
});

describe("字段等值命中（腿 1）是确定的结果，与猜的两组各走各的", () => {
  // 例句：查询整句就是分类名「学习」或状态词「已完成」，Rust 侧走字段等值、不问模型。
  const pool = [
    task("lit", { title: "学习计划表", category: "学习" }),
    task("f-1", { title: "看《原则》第三章", category: "学习" }),
    task("f-2", { title: "报名日语课", category: "学习" }),
    task("f-3", { status: "completed", title: "背完 100 个单词" }),
    task("f-4", { title: "整理错题", category: "学习" }),
    task("f-5", { title: "听完一节课", category: "学习" }),
    task("f-6", { title: "做完一套题", category: "学习" }),
    task("f-7", { title: "复习笔记", category: "学习" }),
    task("other-cat", { title: "写周报", category: "工作" }),
  ];
  const baseInput = { pool, visibleIds: new Set(["lit"]), categoryFilter: "all" };

  it("字段组按 Rust 给的原序取条目，上限是字段那一条（6 条），不是猜的三条", () => {
    const picked = applyFieldHits({ ...baseInput, fieldIds: ["f-1", "f-2", "f-3", "f-4", "f-5", "f-6", "f-7"] });
    expect(picked.map((t) => t.id)).toEqual(["f-1", "f-2", "f-3", "f-4", "f-5", "f-6"]);
  });

  it("只去重与沿用分类筛选：字段命中不做「已被字面命中就剔掉」那一步", () => {
    // 标题真写着「学习」的那条已经在列表里，靠 visibleIds 去重即可；
    // 别的视图里标题含「学习」的（f-1）却是字段等值给出的确定结果，不该被当成猜的剔除。
    const picked = applyFieldHits({ ...baseInput, fieldIds: ["f-1", "lit", "other-cat"], categoryFilter: "学习" });
    expect(picked.map((t) => t.id)).toEqual(["f-1"]);
  });

  it("池子里没有的（已删除）跳过；猜的那组不受字段组影响，照旧拿满三条", () => {
    const fieldPicked = applyFieldHits({ ...baseInput, fieldIds: ["gone-404", "f-2"] });
    expect(fieldPicked.map((t) => t.id)).toEqual(["f-2"]);
    const guessed = applyGuessHits({
      pool,
      visibleIds: new Set(["lit"]),
      query: "学习",
      categoryFilter: "all",
      hitIds: ["f-1", "f-2", "f-3", "f-4"],
    });
    expect(guessed.map((t) => t.id)).toEqual(["f-1", "f-2", "f-3"]);
  });
});

describe("提示行那一格（文案定稿一字不改）", () => {
  it("搜索中固定蓝沫＋「小沫在帮你找…」，一直显示到落定", () => {
    expect(guessHintFor({ phase: "searching", guessCount: 0, literalCount: 0 })).toEqual({
      tone: "searching",
      text: GUESS_HINT_SEARCHING,
    });
  });
  it("字面／字段全空手而语义给了候选：说「这几条是小沫猜的…」，那几条照样显示", () => {
    expect(guessHintFor({ phase: "settled", guessCount: 2, literalCount: 0 })?.text).toBe(
      GUESS_HINT_GUESS_ONLY,
    );
    expect(GUESS_HINT_GUESS_ONLY).toBe("这几条是小沫猜的…");
    // 2026-09-26 改动：出现条件从「一条都没有」换成「字面／字段为零、但语义有候选」。
    // 语义那一路已经不再判断「库里到底有没有」，这一刻既不能说没找到，也不能说找到了。
  });
  it("有字面命中、小沫又添了几条：仍那句「也找出几条但不一定对」", () => {
    expect(guessHintFor({ phase: "settled", guessCount: 2, literalCount: 5 })?.text).toBe(
      GUESS_HINT_FOUND,
    );
  });
  it("连一条候选都没有（字面／字段／语义全空手）：仍说那句「没找到」", () => {
    expect(guessHintFor({ phase: "settled", guessCount: 0, literalCount: 0 })?.text).toBe(
      GUESS_HINT_NOTHING,
    );
    expect(GUESS_HINT_NOTHING).toBe("小沫翻了一圈都没找到…");
  });
  it("只有字面命中（小沫并没有介入）：整格不出现，不留空白；没在搜时也整行不存在", () => {
    expect(guessHintFor({ phase: "settled", guessCount: 0, literalCount: 3 })).toBeNull();
    expect(guessHintFor({ phase: "idle", guessCount: 0, literalCount: 0 })).toBeNull();
  });

  // 条件门（搜索框把「所有逾期的」这类话翻成本机筛选）复用的就是这一格，不新建第二套提示。
  it("条件门翻出了条件、又同时有猜的候选：两句都得说，猜的不许被顶掉", () => {
    expect(
      guessHintFor({ phase: "settled", guessCount: 2, literalCount: 5, conditionLabel: "过了约定的日子还没做完" })?.text,
    ).toBe("小沫按「过了约定的日子还没做完」帮你找，也猜了几条但不一定对…");
  });
  it("只有条件命中、没有猜的候选：就那一句，不多嘴", () => {
    expect(
      guessHintFor({ phase: "settled", guessCount: 0, literalCount: 12, conditionLabel: "过了约定的日子还没做完" })?.text,
    ).toBe("小沫按「过了约定的日子还没做完」帮你找");
  });
  it("搜索中仍是第一优先：条件句不许把「小沫在帮你找…」挤掉", () => {
    expect(
      guessHintFor({ phase: "searching", guessCount: 0, literalCount: 0, conditionLabel: "标了加急还没做完" })?.text,
    ).toBe(GUESS_HINT_SEARCHING);
  });
  it("没开「接管搜索框」的人打条件句也有一句话讲清为什么多出卡片——条件门不挂在小沫名下", () => {
    expect(conditionNoteFor("今天到期还没做完")).toEqual({ tone: "settled", text: "小沫按「今天到期还没做完」帮你找" });
    expect(conditionNoteFor(null)).toBeNull();
    expect(conditionNoteFor(undefined)).toBeNull();
  });
});

describe("判据只在 Rust 数据层那一份（界面抄不走，也不再判有无）", () => {
  const repoOf = (relative: string) =>
    readFileSync(join(fileURLToPath(new URL("../../../", import.meta.url)), relative), "utf8");

  it("全库连一条候选都没有（Rust 两组都回空）：一个猜的条目都没有，提示行出「小沫翻了一圈都没找到…」", async () => {
    // 语义那一路已经不再判断「库里到底有没有」，所以两组都回空只剩两种真实原因：
    // 库里真的一条待办都没有，或者向量还没算好。这一刻界面仍要有话说明，沿用那句原稿。
    const h = harness(() => ({ outcome: {} }));
    h.runner.onQuery("马斯克火星情报局");
    h.timers.fireAll();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.runner.getSnapshot().phase).toBe("settled");
    expect(h.runner.getSnapshot().fieldIds).toEqual([]);
    expect(h.runner.getSnapshot().guessIds).toEqual([]);
    const picked = applyGuessHits({
      hitIds: h.runner.getSnapshot().guessIds,
      pool: [task("a", { title: "给幼儿园打款" }), task("b", { title: "猫体检" })],
      visibleIds: new Set(),
      query: "马斯克火星情报局",
      categoryFilter: "all",
    });
    expect(picked).toEqual([]);
    expect(guessHintFor({ phase: "settled", guessCount: picked.length, literalCount: 0 })).toEqual({
      tone: "settled",
      text: GUESS_HINT_NOTHING,
    });
    expect(GUESS_HINT_NOTHING).toBe("小沫翻了一圈都没找到…");
  });

  it("负例（库里没有对应事项）也照样给候选：这时说「这几条是小沫猜的…」，不再是「没找到」", async () => {
    // 2026-09-26 的行为改动：同一句负例，Rust 不再整条闭嘴，而是按余弦给前三。
    // 界面不能把它们说成「找到了」，也不能说「没找到」——就直说是猜的，卡片照旧挂角标。
    const h = harness(() => ({ outcome: { guessIds: ["neg-1", "neg-2", "neg-3"] } }));
    h.runner.onQuery("马斯克火星情报局");
    h.timers.fireAll();
    await Promise.resolve();
    await Promise.resolve();
    const picked = applyGuessHits({
      hitIds: h.runner.getSnapshot().guessIds,
      pool: [task("neg-1"), task("neg-2"), task("neg-3"), task("neg-4")],
      visibleIds: new Set(),
      query: "马斯克火星情报局",
      categoryFilter: "all",
    });
    expect(picked.map((t) => t.id)).toEqual(["neg-1", "neg-2", "neg-3"]);
    expect(guessHintFor({ phase: "settled", guessCount: picked.length, literalCount: 0 })?.text).toBe(
      GUESS_HINT_GUESS_ONLY,
    );
  });

  it("Rust 只回一条 id（库里只有这一条候选）：只显示那一条，不再拖第二第三名", async () => {
    const h = harness(() => ({ outcome: { guessIds: ["only-passed"] } }));
    h.runner.onQuery("装修那笔钱该付了");
    h.timers.fireAll();
    await Promise.resolve();
    await Promise.resolve();
    const picked = applyGuessHits({
      hitIds: h.runner.getSnapshot().guessIds,
      pool: [task("only-passed"), task("below-2"), task("below-3")],
      visibleIds: new Set(),
      query: "装修那笔钱该付了",
      categoryFilter: "all",
    });
    expect(picked.map((t) => t.id)).toEqual(["only-passed"]);
    expect(guessHintFor({ phase: "settled", guessCount: picked.length, literalCount: 0 })?.text).toBe(
      GUESS_HINT_GUESS_ONLY,
    );
  });

  it("预算只有两份具名常量，判「有无」那三个数字已经整条删除，TS 侧连分数都拿不到", () => {
    const core = repoOf("crates/todo-core/src/semantic.rs");
    const host = repoOf("src-tauri/src/semantic.rs");
    // 旧的三条腿里那三个「判有无」的具名常量必须一个都不剩（定义全仓唯一这件事由删除本身保证）。
    for (const name of [
      "RELEVANCE_BACKGROUND_MARGIN_SIGMAS",
      "RELEVANCE_TIE_WINDOW_SIGMAS",
      "RELEVANCE_ABSOLUTE_FLOOR_SCORE",
      "BACKGROUND_PROBE_SENTENCES",
    ]) {
      expect(core).not.toContain(name);
      expect(host).not.toContain(name);
    }
    // 数据层里不许再留任何 f64 阈值常量：语义这一路只剩排序，没有判据数字可抄。
    expect(core.match(/pub const [A-Z_0-9]+: f64/g)).toBeNull();
    // 两条预算仍然各一份，定义只出现在数据层。
    for (const name of ["SEMANTIC_GUESS_LIMIT", "FIELD_MATCH_LIMIT"]) {
      expect(core.match(new RegExp(`pub const ${name}: usize`, "g"))).toHaveLength(1);
    }
    // 产品查询走「先问字段、再补向量、然后按余弦排序」的编排入口；
    // 不带判据的 semantic_search 只留给离线对分与回归测试当参照系，宿主不许调它。
    expect(host).toContain("index_and_search(");
    expect(host).toContain("repo.semantic_field_hits(");
    expect(host).toContain("repo.semantic_guesses(");
    expect(host).not.toMatch(/repo\.semantic_search\(/);
    // 界面这几处不许把判据数字抄成第二份，也不许读分数：有了分数迟早会再判一遍。
    for (const file of [
      "src/features/todo/searchGuess.ts",
      "src/features/todo/TodoPage.tsx",
      "src/native/semanticServices.ts",
    ]) {
      const text = repoOf(file);
      for (const value of ["2.94", "0.015", "0.60"]) {
        expect(text).not.toContain(value);
      }
    }
    // 两组条数上限同理只在 Rust 那一份：TS 侧那两个只是显示上限，值必须与 Rust 常量相同。
    const rustLimit = (name: string) => Number(core.match(new RegExp(`pub const ${name}: usize = (\\d+);`))?.[1]);
    expect(SEARCH_GUESS_LIMIT).toBe(rustLimit("SEMANTIC_GUESS_LIMIT"));
    expect(SEARCH_FIELD_LIMIT).toBe(rustLimit("FIELD_MATCH_LIMIT"));
    // 字段组不吃猜的预算：两条上限在 Rust 侧就是两个常量，界面也没有传 limit 的入口。
    const native = repoOf("src/native/semanticServices.ts");
    expect(native).toContain("{ query }");
    expect(native).not.toMatch(/limit\s*:/i);
    // 原生入口的形状收窄到只剩 taskId：DTO 里不许再声明分数，界面也就比不了分
    //（注释里点名 Rust 那个常量是允许的，它指的正是唯一那一份）。
    expect(native).not.toMatch(/^\s*score\??:/m);
    expect(native).not.toMatch(/\.score\b/);
  });

  it("提示文案结尾是中文省略号 U+2026，不是三个英文点；定稿那三句在原型在位时逐字核对", () => {
    const texts = [GUESS_HINT_SEARCHING, GUESS_HINT_FOUND, GUESS_HINT_NOTHING];
    for (const text of [...texts, GUESS_HINT_GUESS_ONLY]) {
      expect(text.endsWith("…")).toBe(true);
      expect(text).not.toContain("...");
    }
    const protoFile = join(
      fileURLToPath(new URL("../../../", import.meta.url)),
      "../PomeTodo/prototype/src/App.jsx",
    );
    if (!existsSync(protoFile)) return; // 原型不在本机（如公开仓库）时跳过这一半，主断言仍生效。
    const proto = readFileSync(protoFile, "utf8").replace(/\r\n/g, "\n");
    // 只核原型里已有的那三句：作者新定的「这几条是小沫猜的…」是 2026-09-26 客户端这一侧改的，
    // 原型没有这一句，拿它去逐字核对会钉上一条根本不存在的文案。
    for (const text of texts) {
      // 原型里必须以同一个整句、单引号包着出现，一字不差（作者是在 4173 原型上验收的这句）。
      expect(proto).toContain(`'${text}'`);
    }
  });
});

describe("归属判定：只有小沫有，经典皮肤必须真的不生效", () => {
  const repoOf = (relative: string) => readFileSync(join(fileURLToPath(new URL("../../../", import.meta.url)), relative), "utf8");

  it("宿主统一要求构建能力明确可用且为小沫，缺字段不能放行", () => {
    const shell = repoOf("src/app/AppShell.tsx");
    // 判定口只有一处（算一次），算出来的值同时给待办页与启动那次后台准备用。
    expect(shell.match(/floatingBallSkin === "xiaomo"/g)).toHaveLength(1);
    expect(shell).toContain('const searchGuessAllowed = info?.semanticSearchAvailable === true && info?.floatingBallSkin === "xiaomo";');
    expect(shell).toContain("searchGuessAllowed={searchGuessAllowed}");
  });

  it("待办页的生效链先要求 searchGuessAllowed：经典皮肤下不建请求、不发查询、不渲染任何一行", () => {
    const page = repoOf("src/features/todo/TodoPage.tsx");
    expect(page).toContain("const guessActive = searchGuessAllowed &&");
    // 提示行、猜的分组、查询调度全部只看 guessActive，没有绕过它的旁路。
    const noteBlock = page.slice(page.indexOf("const guessNote"), page.indexOf("const handleOverviewLayoutChange"));
    expect(noteBlock).toContain("guessActive");
  });
});

describe("两组 id 的前端接线：字段命中按普通条目，猜的才挂角标", () => {
  const repoOf = (relative: string) => readFileSync(join(fileURLToPath(new URL("../../../", import.meta.url)), relative), "utf8");

  it("宿主把两组一起交给待办页，界面不再传 limit", () => {
    const shell = repoOf("src/app/AppShell.tsx");
    expect(shell).toContain("semanticSearch={searchGuessAllowed ? semanticSearch : undefined}");
    expect(shell).toContain("semanticStatus={searchGuessAllowed ? semanticStatusProbe : undefined}");
    const native = repoOf("src/native/semanticServices.ts");
    // 原生入口与待办页的 prop 形状都是「一次查询 → 两组 id」，没有第二条通路。
    expect(native).toMatch(/createSemanticSearch[\s\S]*Promise<SemanticSearchOutcome>/);
    const page = repoOf("src/features/todo/TodoPage.tsx");
    expect(page).toContain("semanticSearch?: (query: string) => Promise<GuessOutcome>;");
    expect(page).not.toMatch(/semanticSearch\(query,\s*/);
  });

  it("待办页两组各走各的入口，且都只在落定后取；字段命中并进 literalCount（不谎报「没找到」）", () => {
    const page = repoOf("src/features/todo/TodoPage.tsx");
    const block = page.slice(page.indexOf("const settledGuess"), page.indexOf("const handleOverviewLayoutChange"));
    expect(block).toContain("applyFieldHits");
    expect(block).toContain("guessSnapshot.fieldIds");
    expect(block).toContain("applyGuessHits");
    expect(block).toContain("guessSnapshot.guessIds");
    expect(block.match(/settledGuess/g)!.length).toBeGreaterThanOrEqual(3);
    expect(block).toContain("quickCompleted?state.visibleTasks.filter(task=>task.status==='completed'&&!task.archivedAt).length:state.visibleTasks.length");
    expect(block).toContain("+ fieldWorkspaceTasks.length");
    // 两组都只追加在渲染末尾，不进字面命中那条链。
    const render = page.slice(page.indexOf("<WorkspaceTaskList"));
    expect(render).toContain("fieldTasks={fieldWorkspaceTasks}");
    expect(render).toContain("guessedTasks={guessedWorkspaceTasks}");
  });

  it("渲染层：字段段的卡片不传 guessed，猜的段的卡片传 guessed（角标只属于猜的）", () => {
    const list = repoOf("src/features/todo/next/WorkspaceTaskList.tsx");
    const fieldCards = list.slice(list.indexOf("fieldTasks.map"), list.indexOf("guessedTasks.map"));
    expect(fieldCards).toContain("key={`field-${task.id}`}");
    expect(fieldCards).not.toMatch(/^\s+guessed$/m);
    // 两段都是追加的独立 section，不渲染分组标题，也不塞进日期分组下面。
    expect(fieldCards).not.toContain("GroupHeader");
    const guessCards = list.slice(list.indexOf("guessedTasks.map"));
    expect(guessCards).toMatch(/^\s+guessed$/m);
  });
});

describe("计数与顶栏口径", () => {
  it("顶栏「有 N 项」与切视图统计只读字面命中，猜的没进任何一条计数链", () => {
    const page = readFileSync(join(fileURLToPath(new URL("../../../", import.meta.url)), "src/features/todo/TodoPage.tsx"), "utf8");
    const totalBlock=page.slice(page.indexOf('const calendarTasks ='),page.indexOf('const hasMore ='));
    expect(totalBlock).toContain('showOverview');
    expect(totalBlock).toContain('overviewFilteredTasks');
    expect(totalBlock).toContain("selectRecordTasks(calendarTasks,{basis:'dueAt',range:'month',month:recordMonth})");
    expect(totalBlock).toContain('selectRecordTasks(recordsTasks,{basis:recordBasis,range:recordRange,month:recordMonth,from:recordFrom,to:recordTo})');
    expect(totalBlock).toContain('workspaceTasks.length');
    expect(totalBlock).not.toContain('guessed');
    expect(page).toContain("count={totalVisible}");
    const scopedBlock = page.slice(page.indexOf("const scopedTasks"), page.indexOf("const overviewSearchTasks"));
    const viewCountsBlock = page.slice(page.indexOf("const viewCounts"), page.indexOf("const baseTasks"));
    const statusCountsBlock = page.slice(page.indexOf("const workspaceTasks = useMemo"), page.indexOf("const groups = useMemo"));
    expect(scopedBlock).not.toContain("guessed");
    expect(viewCountsBlock).not.toContain("guessed");
    expect(statusCountsBlock).not.toContain("guessed");
  });
});
