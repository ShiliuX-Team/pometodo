/**
 * 「接管搜索框」的原生入口：只有这两条命令，全部失败都当"没有这个能力"处理。
 * 服务端点与判据在 `src-tauri/src/semantic.rs` + `crates/todo-core/src/semantic.rs`（三条腿都算在那一侧），
 * 这里只做形状收窄：**判据整条链路只在 Rust 数据层那一份**（三个具名常量），
 * 不够格的候选在出 Rust 门之前就被丢掉，所以返回形状里连分数都不给界面——界面拿不到分数，
 * 也就无从在 TS 里再判一遍（两处阈值迟早会漂）。界面只做"拿到几条显示几条、一条没有就说没有"。
 *
 * 两组结果在形状上就是分开的，界面才不会把它们混成一件事：
 * - `fieldIds`：查询整句就是分类名或状态词时的**字段精确匹配**（等值判断，不是猜的）。
 *   不挂小沫角标、不吃「最多 3 条」那笔预算（预算只约束 `guessIds` 那一组）。
 * - `guessIds`：按意思猜出来的，按分数从高到低，最多 `SEMANTIC_GUESS_LIMIT` 条，要挂角标。
 * 条数上限也在 Rust 那侧，这里不接受界面传 limit：传了就等于把判据的预算交给界面改。
 */
import type { InvokeCommand } from "./todoServices";

interface SemanticOutcomeDto {
  fieldHits: string[];
  // 每条命中带着余弦分，这里刻意不声明它（见文件头）。
  guesses: { taskId: string }[];
}

interface SemanticStatusDto {
  modelReady: boolean;
  /** 首启后台下载的状态（Rust 侧新增字段）：原有字段的名称与含义一律没动。 */
  prepareState?: SemanticPreparePhase;
  prepareReason?: string | null;
}

/** 本机模型的准备状态：`none` 还没试过／`preparing` 正在下／`ready` 齐了／`failed` 试过没成。 */
export type SemanticPreparePhase = "none" | "preparing" | "ready" | "failed";

export interface SemanticModelState {
  phase: SemanticPreparePhase;
  /** 失败原因（给人看的一句话）；成功或进行中为 null。 */
  reason: string | null;
  modelReady: boolean;
}

export interface SemanticSearchOutcome {
  fieldIds: string[];
  guessIds: string[];
}

const EMPTY: SemanticSearchOutcome = { fieldIds: [], guessIds: [] };

export function createSemanticSearch(invoke: InvokeCommand): (query: string) => Promise<SemanticSearchOutcome> {
  return async (query) => {
    const outcome = await invoke<SemanticOutcomeDto | null>("pometodo_semantic_search", { query });
    if (!outcome) return EMPTY;
    return {
      fieldIds: outcome.fieldHits ?? [],
      guessIds: (outcome.guesses ?? []).map((hit) => hit.taskId),
    };
  };
}

/** 模型三件套（model.onnx／tokenizer.json／分词口径）是否已在模型目录里就绪。 */
export function createSemanticStatusProbe(invoke: InvokeCommand): () => Promise<boolean> {
  return () =>
    invoke<SemanticStatusDto>("pometodo_semantic_status")
      .then((status) => status.modelReady === true)
      .catch(() => false);
}

const UNKNOWN: SemanticModelState = { phase: "none", reason: null, modelReady: false };

function asModelState(value: SemanticStatusDto | null | undefined): SemanticModelState {
  if (!value || typeof value !== "object") return UNKNOWN;
  const phase: SemanticPreparePhase =
    value.prepareState === "preparing" || value.prepareState === "ready"
    || value.prepareState === "failed" || value.prepareState === "none"
      ? value.prepareState
      : value.modelReady === true ? "ready" : "none";
  return { phase, reason: typeof value.prepareReason === "string" ? value.prepareReason : null, modelReady: value.modelReady === true };
}

/**
 * 「开始准备（下载）」与「查准备状态」。
 *
 * 两条都是**绝不 reject**：命令没注册、原生侧出错、断网，一律回一份「什么都不显示」的状态，
 * 由调用方按 `phase` 决定文案。是否该调 `prepare` 由待办页那唯一的归属判定决定
 * （`searchGuessAllowed` 那条线），这里不另建判定口，也不重复判一次。
 * 原生侧另有闸门：同一进程只允许一份下载在跑，重复调用只会拿回同一份「正在准备中」。
 */
export interface SemanticModelServices {
  /** 查一次状态（不下载）。 */
  read(): Promise<SemanticModelState>;
  /** 起一次后台准备；已经在下／已经就绪／这个进程已经试过，都只是回当前状态。 */
  prepare(): Promise<SemanticModelState>;
}

export function createSemanticModelServices(invoke: InvokeCommand): SemanticModelServices {
  const read = () =>
    invoke<SemanticStatusDto>("pometodo_semantic_status").then(asModelState).catch(() => UNKNOWN);
  return {
    read,
    prepare: () =>
      invoke<SemanticStatusDto>("pometodo_semantic_prepare").then(asModelState).catch(read),
  };
}
