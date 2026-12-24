/**
 * 「接管搜索框」前端纯逻辑：设置存取、异步查询调度与结果约束。
 *
 * 口径（对齐高保真原型修订 65，作者已实机验收）：
 * - 候选范围＝全部未删除待办、跨状态视图（含已完成、已搁置），分类筛选继续生效；
 * - 小沫猜的最多 3 条，只能追加在字面命中之后，绝不插队、绝不移动已有条目；
 * - 已被字面命中（按全部待办同一套 matchTodoSearch 子串规则）的不再当"猜的"出现；
 * - 打字停顿约 180ms 才发请求；在途请求遇到搜索词变化、开关关闭或皮肤切走立即作废；
 * - **判据不在这里**：字段精确匹配（腿 1）与「按余弦排序取前 3」这两条路的口径全在
 *   Rust 数据层那一份（`crates/todo-core/src/semantic.rs`）。语义那一侧**只排序、不判断库里到底
 *   有没有**（2026-09-26 删掉了闸门与那三个具名常量，理由写在那份文件的顶部注释里）。
 *   这里收到的两组 id 已经排完：`fieldIds` 是分类名／状态词的等值命中（确定结果，不挂角标、
 *   不吃那三条预算），`guessIds` 才是猜的。界面的职责是"拿到几条显示几条"，
 *   并按「字面／字段有没有命中」决定那一格说哪句话；
 * - 模型没就绪／推理失败一律退回字面结果，界面与今天逐条相同，不报错、不弹提示。
 * 归属判定只有一个入口：宿主传入的 floatingBallSkin === 'xiaomo'（设置页同一判定），
 * 经典皮肤下这里永远不会被调用，功能真的不生效，不是只藏开关。
 */
import type { TodoTask } from "../../contracts/todo";
import { matchTodoSearch, taskMatchesCategory } from "./todoModel";

/** 猜的条目最多显示几条。预算本身在 Rust 那侧（SEMANTIC_GUESS_LIMIT），这里只做追加显示的同一上限。 */
export const SEARCH_GUESS_LIMIT = 3;
/** 字段精确匹配最多显示几条。同样是 Rust 侧 FIELD_MATCH_LIMIT 的同一个数，不吃上面那三条预算。 */
export const SEARCH_FIELD_LIMIT = 6;
/** 打字停顿多久才发请求：再短就是每个字符一次推理，再长用户会觉得卡。 */
export const GUESS_DEBOUNCE_MS = 180;
/** 开关存本机（localStorage），默认开；与总览偏好、形态记忆同一套存储方式。 */
export const SEARCH_GUESS_SETTING_KEY = "pometodo-search-guess-enabled";

/** 一次判定的两组结果（形状与原生入口一致，两边靠结构类型对齐，不互相 import）。 */
export interface GuessOutcome {
  fieldIds: readonly string[];
  guessIds: readonly string[];
}

const NO_RESULT: GuessOutcome = { fieldIds: [], guessIds: [] };

export function readSearchGuessEnabled(storage: Storage | null | undefined): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(SEARCH_GUESS_SETTING_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeSearchGuessEnabled(storage: Storage | null | undefined, enabled: boolean): void {
  try {
    storage?.setItem(SEARCH_GUESS_SETTING_KEY, enabled ? "1" : "0");
  } catch {
    // 存不下（隐私模式等）不改判定：本次会话仍按当前值生效。
  }
}

/** 提示行三态文案（2026-09-26 作者定稿，一字不改）。 */
export const GUESS_HINT_SEARCHING = "小沫在帮你找…";
export const GUESS_HINT_FOUND = "小沫也找出几条但不一定对…";
/**
 * 2026-09-26 作者定的新文案（逐字，不加前半句、不改标点）：字面／字段一条没命中、
 * 只有语义给的候选时说这一句，那几条候选照旧显示并挂「小沫猜的」角标。
 * 语义这一路已经不再判断「库里到底有没有」（闸门在数据层删掉了），所以这一刻不能说成「没找到」，
 * 也不能说成找到了——它就是猜的。
 */
export const GUESS_HINT_GUESS_ONLY = "这几条是小沫猜的…";
/** 连一条候选都没有（字面／字段／语义全空手）时的说法：沿用原句，不另写新文案。 */
export const GUESS_HINT_NOTHING = "小沫翻了一圈都没找到…";

/**
 * 本机模型还没就绪时的两句。风格与上面三句一致：简体、口语、不写逗号。
 * 「35 兆」是这份模型三件套的实际体积（约 35 MiB），换模型要连文案一起过一遍。
 * 装脑子从 2026-09-26 起改在**程序启动时**由宿主在后台悄悄起（只有小沫浮球才起），
 * 不再等用户搜一次，所以这里没有「还没开始装」这一态可说了。
 */
export const GUESS_HINT_PREPARING = "小沫正在装脑子大概 35 兆";
export const GUESS_HINT_PREPARE_FAILED = "这次没装上 联网后重启会再试";
/** 设置页「接管搜索框」那一行的状态后缀（只有正在装／上次没装上时才替换掉原说明）。 */
export const SETTINGS_HINT_PREPARING = GUESS_HINT_PREPARING;
export const SETTINGS_HINT_FAILED = "脑子还没装上 联网后重启 PomeTodo 会再试一次";

export type GuessPhase = "idle" | "searching" | "settled";

/** 本机模型的准备状态（与 `src/native/semanticServices.ts` 同一个四态，靠结构对齐，不互相 import）。 */
export type ModelPreparePhase = "none" | "preparing" | "ready" | "failed";

export interface PrepareNoteInput {
  /** 归属判定：宿主那唯一的 `floatingBallSkin === "xiaomo"` 那条线。 */
  allowed: boolean;
  /** 「接管搜索框」开关。 */
  settingOn: boolean;
  /** 搜索框里此刻有内容（那一格本来就是结果区顶部的一行）。 */
  searching: boolean;
  /** 本机模型是否已经就绪（就绪了就没有「正在装」可说）。 */
  modelReady: boolean;
  phase: ModelPreparePhase;
}

/**
 * 模型还没就绪时那一格显示什么：这一格**默认什么都不说**（返回 `null`＝整行不渲染、不留高度），
 * 只有在「用户确实搜了一次，而脑子还没装上」这一刻才给一句：下载中／上次没成。
 * 语气与三态定稿同一档，沿用 `settled` 那套灰字样式（不新增样式、不新增颜色、不新增动画）。
 */
export function prepareNoteFor(input: PrepareNoteInput): { tone: "settled"; text: string } | null {
  if (!input.allowed || !input.settingOn || !input.searching || input.modelReady) return null;
  if (input.phase === "preparing") return { tone: "settled", text: GUESS_HINT_PREPARING };
  if (input.phase === "failed") return { tone: "settled", text: GUESS_HINT_PREPARE_FAILED };
  return null;
}

/**
 * 设置页「接管搜索框」那一行的状态后缀；说不上状态时返回 `null`＝沿用原能力说明。
 * `none`（开机那一刻还没读回状态）与 `ready` 都归到「没什么可说」：装脑子已经由宿主在启动时起，
 * 不再有「还没开始装、搜一次才会自己开始」这种要交代的状态。
 */
export function modelStatusHint(phase: ModelPreparePhase): string | null {
  if (phase === "preparing") return SETTINGS_HINT_PREPARING;
  if (phase === "failed") return SETTINGS_HINT_FAILED;
  return null;
}

export interface GuessSearchState extends GuessOutcome {
  phase: GuessPhase;
  query: string;
}

const IDLE: GuessSearchState = { phase: "idle", query: "", fieldIds: [], guessIds: [] };

/**
 * 异步调度状态机：不依赖 React，可在测试里注入假计时器与假请求直接驱动。
 * 序号守卫：每次搜索词变化 enabled 变化都推进 seq，回来晚了的应答因 seq 不符被丢弃，
 * 在途请求就这样"立即作废"（请求本身不可取消，但结果永远进不了界面）。
 */
export interface GuessSearchRunnerOptions {
  request(query: string): Promise<GuessOutcome>;
  debounceMs?: number;
  setTimer?: (handler: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
}

export interface GuessSearchRunner extends GuessSearchState {
  subscribe(listener: () => void): () => void;
  /** 搜索框每次改动都调它：空串直接回 idle，非空重排防抖。 */
  onQuery(query: string): void;
  /** 归属判定与开关的合并结果；变 false 时在途与排队中的请求一起作废。 */
  setEnabled(enabled: boolean): void;
  getSnapshot(): GuessSearchState;
  dispose(): void;
}

export function createGuessSearchRunner(options: GuessSearchRunnerOptions): GuessSearchRunner {
  const debounceMs = options.debounceMs ?? GUESS_DEBOUNCE_MS;
  const setTimer = options.setTimer ?? ((handler, ms) => window.setTimeout(handler, ms) as unknown as number);
  const clearTimer = options.clearTimer ?? ((id) => window.clearTimeout(id));
  const listeners = new Set<() => void>();
  let seq = 0;
  let timer: number | null = null;
  let enabled = false;
  let state: GuessSearchState = IDLE;

  function commit(next: GuessSearchState) {
    state = next;
    for (const listener of listeners) listener();
  }

  function stopPending() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  }

  function fire(query: string, token: number) {
    void options
      .request(query)
      .then((outcome) => {
        // 序号不符＝搜索词在这期间变过：本次应答立即作废，一个 id 都不落界面。
        if (token !== seq) return;
        commit({
          phase: "settled",
          query,
          fieldIds: outcome.fieldIds ?? [],
          guessIds: outcome.guessIds ?? [],
        });
      })
      .catch(() => {
        // 模型没就绪、推理失败、命令未注册：一律退回字面结果，静默到与今天无异。
        if (token !== seq) return;
        commit({ phase: "settled", query, fieldIds: [], guessIds: [] });
      });
  }

  const runner: GuessSearchRunner = {
    get phase() {
      return state.phase;
    },
    get query() {
      return state.query;
    },
    get fieldIds() {
      return state.fieldIds;
    },
    get guessIds() {
      return state.guessIds;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return state;
    },
    onQuery(query) {
      const trimmed = query.trim();
      stopPending();
      seq += 1;
      if (!enabled || !trimmed) {
        commit(IDLE);
        return;
      }
      commit({ phase: "searching", query: trimmed, ...NO_RESULT });
      const token = seq;
      timer = setTimer(() => {
        timer = null;
        fire(trimmed, token);
      }, debounceMs);
    },
    setEnabled(next) {
      if (next === enabled) return;
      enabled = next;
      seq += 1;
      stopPending();
      commit(IDLE);
    },
    dispose() {
      stopPending();
      seq += 1;
      listeners.clear();
      commit(IDLE);
    },
  };
  return runner;
}

export interface ApplyGuessHitsInput {
  /** 按意思猜出来的 id（Rust 那侧按原始余弦排完序的前 3 条，不判有无）。 */
  hitIds: readonly string[];
  /** 候选池：全部未删除待办（含已完成与已搁置）。 */
  pool: readonly TodoTask[];
  /** 当前列表里已显示的字面命中：不重复出现。 */
  visibleIds: ReadonlySet<string>;
  /** 搜索词：用于「按全部待办算已被字面命中」的排除口径。 */
  query: string;
  /** 分类筛选（与列表同一口径）；'all' 表示不限。 */
  categoryFilter: string;
  limit?: number;
}

/**
 * 把猜的 id 收成"可追加的猜的结果"：跳过已显示与字面命中的、跳过分了类的、最多 3 条。
 * 输出只用来追加，调用方不得拿它去动字面命中的顺序。
 */
export function applyGuessHits(input: ApplyGuessHitsInput): TodoTask[] {
  const { hitIds, pool, visibleIds, query, categoryFilter } = input;
  const limit = input.limit ?? SEARCH_GUESS_LIMIT;
  const byId = new Map(pool.map((task) => [task.id, task]));
  const result: TodoTask[] = [];
  const taken = new Set<string>();
  for (const id of hitIds) {
    if (result.length >= limit) break;
    if (taken.has(id) || visibleIds.has(id)) continue;
    const task = byId.get(id);
    if (!task) continue;
    // 别的视图里标题／客户／备注真的写着这几个字的，不算"小沫猜的"（口径同原型修订 65）。
    if (matchTodoSearch(task, query)) continue;
    if (categoryFilter !== "all" && !taskMatchesCategory(task, categoryFilter)) continue;
    taken.add(id);
    result.push(task);
  }
  return result;
}

export interface ApplyFieldHitsInput {
  /** 分类名／状态词等值命中的 id：确定的结果，不是猜的。 */
  fieldIds: readonly string[];
  pool: readonly TodoTask[];
  visibleIds: ReadonlySet<string>;
  categoryFilter: string;
  limit?: number;
}

/**
 * 字段精确匹配的取条目：只去重（已经在列表里的不再重复出现）并沿用分类筛选。
 *
 * 与 [`applyGuessHits`] 有两处刻意的不同，都来自「它是字段等值、不是猜的」：
 * - 不做 `matchTodoSearch` 排除：字面命中与字段命中说的是同一件事，本来就该是同一个结果；
 * - 不吃那三条预算，上限是 [`SEARCH_FIELD_LIMIT`]（Rust 侧 `FIELD_MATCH_LIMIT` 同一个数）。
 * 调用方把这一组渲染成普通条目，不挂小沫角标。
 */
export function applyFieldHits(input: ApplyFieldHitsInput): TodoTask[] {
  const { fieldIds, pool, visibleIds, categoryFilter } = input;
  const limit = input.limit ?? SEARCH_FIELD_LIMIT;
  const byId = new Map(pool.map((task) => [task.id, task]));
  const result: TodoTask[] = [];
  const taken = new Set<string>();
  for (const id of fieldIds) {
    if (result.length >= limit) break;
    if (taken.has(id) || visibleIds.has(id)) continue;
    const task = byId.get(id);
    if (!task) continue;
    if (categoryFilter !== "all" && !taskMatchesCategory(task, categoryFilter)) continue;
    taken.add(id);
    result.push(task);
  }
  return result;
}

export interface GuessHintInput {
  phase: GuessPhase;
  /** 追加在末尾的猜的条目数（字段命中不算：它不是猜的，不该说成「不一定对」）。 */
  guessCount: number;
  /** 当前列表的字面命中数（不含猜的）。 */
  literalCount: number;
  /**
   * 搜索条件门把这句翻成了什么条件（「过了约定的日子还没做完」）；没翻成给 null。
   * 条件命中是确定的，但它同样让列表多出了用户原本搜不到的卡片，所以这一格要替他说明为什么。
   */
  conditionLabel?: string | null;
}

/**
 * 提示行那一格（复用同一行、同一套灰字样式，不新建第二套提示机制）：
 * 搜索中蓝沫＋固定句；落定后灰句；**只有字面命中（小沫并没有介入）时返回 `null`**——
 * 这一格没有话要说就整行不渲染、不留高度（作者 2026-09-26：不要把位置空着）。
 * 字段精确匹配由调用方并进 `literalCount`——它是确定的等值命中，与关键字命中同等看待，
 * 所以既不触发「小沫也找出几条」，也不该触发「没找到」。
 *
 * 2026-09-26 改动：语义这一路不再判断「库里到底有没有」，所以出现条件跟着变了——
 * - 字面／字段命中为零、但语义给了候选：说 `GUESS_HINT_GUESS_ONLY`，那几条候选照旧显示并挂角标；
 * - 字面／字段有命中、语义又给了候选：仍是原来那句 `GUESS_HINT_FOUND`；
 * - 真的连一条候选都没有：`GUESS_HINT_NOTHING`（沿用原句）。
 * 猜的条目到达时永远追加在列表末尾（见 WorkspaceTaskList），不会把已经在看的卡片往上推。
 */
/**
 * 条件门那一格的句子。单独导出是因为**没开「接管搜索框」的人也会打到条件句**，
 * 那句说明不该只存在于语义那条路上；两处共用这一份文案，避免说出两种话。
 */
export function conditionNoteFor(label?: string | null) {
  return label ? { tone: "settled" as const, text: `小沫按「${label}」帮你找` } : null;
}

export function guessHintFor(input: GuessHintInput): { tone: "searching" | "settled"; text: string } | null {
  if (input.phase === "idle") return null;
  if (input.phase === "searching") return { tone: "searching", text: GUESS_HINT_SEARCHING };
  // 条件门排在「猜」之前，但**不能把它顶掉**：同一屏里既有确定命中、又有猜的候选时，
  // 两件事都得说，否则那几条猜的只剩卡片上一只小角标，用户听不到"不一定对"（作者 2026-09-27 抓到）。
  const conditionNote = conditionNoteFor(input.conditionLabel);
  if (conditionNote) {
    return input.guessCount > 0
      ? { tone: "settled", text: `${conditionNote.text}，也猜了几条但不一定对…` }
      : conditionNote;
  }
  if (input.guessCount > 0) {
    return {
      tone: "settled",
      text: input.literalCount === 0 ? GUESS_HINT_GUESS_ONLY : GUESS_HINT_FOUND,
    };
  }
  if (input.literalCount === 0) return { tone: "settled", text: GUESS_HINT_NOTHING };
  return null;
}
