/**
 * 浮球拖放（把图片或文件丢到球上）的判定层：全部纯逻辑。
 *
 * 不碰 React、不碰 Tauri、不设计时器、不读全局——因为"接住之后走哪条路、说什么话"
 * 是作者定过规矩的地方（球只负责接收、核对一律回主窗口新增页、整理不能用必须写明原因、
 * 失败必须说未扣次数），这些只能被测试钉住，不能散在组件里靠肉眼验收。
 *
 * 四条已经实测过的事实决定了这里的形状：
 * 1. 穿透窗只在"光标进判定圈、摘掉 WS_EX_TRANSPARENT"的那段时间当得落点。落点在哪由原生侧
 *    按同一个圈（视觉半径 27 + 容差 7）判定，圈外（比如丢在展开的菜单上）连文件都不收；
 *    前端只看 pometodo-floating-hover 这条既有事件，不再自己算一遍几何，免得两处口径打架。
 * 2. 离开时收不到 DragLeave（一加回穿透，OLE 就换了目标），所以"接住了"的高亮
 *    不许依赖 DragLeave 复位，只能靠"最后一次 DragOver 之后多久"自己兜回去。
 * 3. 只有"文件列表"这种拖法拿得到路径；微信／QQ 里直接拽的位图 wry 根本不发事件。
 *    拿不到路径就什么都不做——不截屏兜底，那等于替用户决定他要记什么。
 * 4. 四个 tauri.*.conf.json 里那几处 `dragDropEnabled: false` 与这颗球无关，不许改成 true：
 *    那是 per-window 开关、只写在 label 为 main 的那一项上（Tauri 源码
 *    `if !config.drag_drop_enabled { builder.disable_drag_drop_handler() }`），而球是
 *    floating.rs 用 WebviewWindowBuilder 建出来的、从不调那个方法，落点目标本来就注册着。
 *    主窗口反而是靠这个 false 才能用 HTML5 的 dataTransfer.files 收附件
 *    （TodoDialog 的拖进来那一块）；改成 true 等于把已验收功能改坏。
 */
import type { TodoRecognitionDraft, TodoRecognitionResult } from "../../contracts/todo";
import type { FloatingDropHandoff } from "../../contracts/floatingDrop";

/** 没有 DragLeave 可用：最后一次 DragOver 之后这么久，就当鼠标已经拖着东西走开了。 */
export const DROP_HOVER_STALE_MS = 1200;
/** 一次拖放最多接几个：超过就只处理前面这些，剩下的当场说清，不让球憋着一排任务。 */
export const DROP_QUEUE_LIMIT = 6;
/** 整理引擎自己判重（RecognitionPermit），拿不到结果就当超时，别把回执永远挂在球上。 */
export const DROP_ARRANGE_TIMEOUT_MS = 25000;
/** 接收用好奇，19 的低落观感只用于受挫。 */
export const DROP_FACE = "04";
/** 图片正在交给整理服务处理：25 搜索中。 */
export const DROP_PROCESS_FACE = "25";
/** 整理或落附件成功：10 来劲，表示“收到并往下走”，不冒充庆祝。 */
export const DROP_SUCCESS_FACE = "10";
/** 整理失败、服务不可用：19 低落（原名灵光一现，按实际观感分配）。 */
export const DROP_FAILURE_FACE = "19";
export const DROP_PROCESSING_NOTICE = "整理中 ..";
/** 贴边要先整颗探出来再接住：CSS 的位置过渡是 150ms，留一点余量再挂回执。 */
export const DROP_PEEK_SETTLE_MS = 170;
/** 落放那句结论比主动提示留得久一点：失败那句（含"本次未扣次数"）得让人来得及看。 */
export const DROP_RECEIPT_HOLD_MS = 6000;
/**
 * 拖着文件刚进这颗球上方那句：还没松手，所以只说"接得住"，不许说"已收进附件"。
 * 挂多久＝DROP_HOVER_STALE_MS：拖的动作本身在给这条续命（每次 DragOver 重新挂一次），
 * 一旦没有 DragOver 了，这句和"接住了"那张脸在同一刻一起落回去。
 */
export const DROP_HOVER_NOTICE = "让我试试";
/**
 * 一批多张时那句"收到 N 张，一张一张来"至少挂这么久再动下一张。
 * 不等待的话它和紧接着的"接住了"在同一次渲染里，用户根本看不见报过数。
 */
export const DROP_LEAD_HOLD_MS = 1500;
/**
 * 交给主窗口之后等多久没等到"落地了"的回音，就当没落地。
 * 主窗口那一侧要预填新增页／往正在编辑的那条上追加附件，都在它自己手里才不丢草稿，
 * 所以球只能问一句、等一句：等不到就把"没接住"说出来的，不许念完成功那句就完事。
 */
export const DROP_HANDOFF_ACK_TIMEOUT_MS = 5000;

/** 只有这几种扩展名按图片处理，与剪贴板那条链路（clipboard.rs::read_clipboard_image_file）同一张表。 */
export const DROP_IMAGE_EXTENSIONS: readonly string[] = ["png", "jpg", "jpeg", "bmp", "gif", "webp"];

export type DroppedKind = "image" | "file";

export interface DroppedItem {
  /** 原生侧给回的完整本地路径（wry 的 CF_HDROP 列表）。 */
  path: string;
  /** 从路径取出的文件名，只用于说话，不用于读取。 */
  name: string;
  kind: DroppedKind;
}

export interface DropPlan {
  /**
   * none = 一个能用的路径都没有（微信/QQ 那种内存位图就是这样）：球上什么都不做。
   * single = 一个，直接处理。
   * queue = 多个：一次只接一张，剩下的排队逐张来。
   */
  mode: "none" | "single" | "queue";
  items: DroppedItem[];
  /** 队首之外还要接着处理的那几个。 */
  rest: DroppedItem[];
  images: number;
  files: number;
  /** 一次拖了超过 DROP_QUEUE_LIMIT 个：被留下的那几个要当场说清，不算没看见。 */
  dropped: number;
}

/** 路径 → 文件名：Windows 反斜杠和正斜杠都要认，取不到就当没有名字。 */
export function droppedNameOf(path: string): string {
  const base = path.split(/[\\/]/).filter(Boolean).pop() ?? "";
  return base;
}

/** 扩展名（小写，不含点）；没有扩展名返回空串。 */
export function droppedExtensionOf(path: string): string {
  const base = droppedNameOf(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : "";
}

/** 第一批只认图片：按扩展名判定，不做内容嗅探（球不读文件字节，也没有解码能力）。 */
export function isDroppedImagePath(path: string): boolean {
  return DROP_IMAGE_EXTENSIONS.includes(droppedExtensionOf(path));
}

/**
 * 拖进来的路径列表 → 这次要怎么处理。
 * 空串与纯空白（wry 对某些 Shell 拖法会给空项）在这里被滤掉，滤完什么都不剩就是 none。
 */
export function planDroppedPaths(paths: readonly (string | null | undefined)[]): DropPlan {
  const usable = paths
    .map(path => (path ?? "").trim())
    .filter(path => path.length > 0)
    .slice(0, DROP_QUEUE_LIMIT)
    .map<DroppedItem>(path => ({
      path,
      name: droppedNameOf(path),
      kind: isDroppedImagePath(path) ? "image" : "file",
    }));
  const dropped = Math.max(0, (paths.filter(path => (path ?? "").trim().length > 0)).length - usable.length);
  const items = usable;
  const images = items.filter(item => item.kind === "image").length;
  const files = items.length - images;
  return {
    mode: items.length === 0 ? "none" : items.length === 1 ? "single" : "queue",
    items,
    rest: items.slice(1),
    images,
    files,
    dropped,
  };
}

// 落点判定（"丢在球上"还是"丢在展开的菜单上"）在原生侧做，不在这里：
// floating.rs 已经知道穿透判定圈的中心与半径，由它在收文件之前就挡掉圈外的落点，
// 免得丢到菜单上的文件被白白收进附件箱变成孤儿。前端只会收到"确实落在球上"的那一批。

export type DropStep = "peek" | "face" | "receipt";

/**
 * 贴边状态下拖进来的动作顺序：先让球整颗探出来，再换表情、挂回执。
 * 反过来的话回执会挂在半颗球旁边，右半边直接跑到屏外（作者定的第三条：先探头、同侧对齐）。
 */
export function dropSteps(input: { docked: "left" | "right" | "top" | null; peekOut: boolean }): DropStep[] {
  return input.docked && !input.peekOut ? ["peek", "face", "receipt"] : ["face", "receipt"];
}

/** "接住了"的高亮该不该复位：只有 DragLeave 到不了的时候才用得上这条兜底。 */
export function dropHoverStale(input: { lastOverAt: number; now: number; ended: boolean }): boolean {
  if (input.ended) return true;
  return input.now - input.lastOverAt >= DROP_HOVER_STALE_MS;
}

/**
 * 走哪条路：正在编辑某条任务时拖进来＝直接追加为该任务的附件（不新建、不跳转）；
 * 其余情况一律打开主窗口的新增待办页核对。
 * editingTaskId 由主窗口那边报过来，报不到就按"没在编辑"走新增页——
 * 宁可让用户多点一次确认，也不能把他正在输入的草稿盖掉。
 */
export function dropRoute(input: { editingTaskId: string | null }): { mode: "append-attachment"; taskId: string } | { mode: "new-task" } {
  return input.editingTaskId ? { mode: "append-attachment", taskId: input.editingTaskId } : { mode: "new-task" };
}

export interface ArrangeAvailability {
  /** 设置页那个总开关。 */
  enabled: boolean;
  /** 这一刻有没有能用的服务：没登录也没自带 Key、额度用完都是 false。 */
  available: boolean;
  /** 原生侧给出的人话原因，能拿到就直接用，不自己编。 */
  message?: string | null;
}

export type DropOutcome =
  /** 整理成功：字段全部填好，交给主窗口新增页确认。 */
  | { status: "arranged"; notice: string; draft: boolean }
  /** 本机读出来的结果（不是 AI 整理）：照旧交给用户确认，但界面沿用原生那句话，不许写成"AI 整理成功"。 */
  | { status: "local"; notice: string; draft: boolean }
  /** 这次根本没有能用的整理服务：开关关、没登录也没自带 Key、额度用完。 */
  | { status: "unavailable"; reason: string; notice: string }
  /** 送了整理但没成：识别失败、超时、图里没认出事。 */
  | { status: "failed"; reason: string; notice: string }
  /** 非图片文件：第一批根本不送整理，只落附件。 */
  | { status: "attachment-only"; notice: string };

/** 结果表情只看结果类别，避免“失败文字＋灵光一现”这种错配散落在组件里。 */
export function dropResultFace(outcome: DropOutcome): string {
  return outcome.status === "unavailable" || outcome.status === "failed"
    ? DROP_FAILURE_FACE
    : DROP_SUCCESS_FACE;
}

/** 气泡只给短回应；主窗口继续保留原因、附件和扣次说明。 */
export function dropBubbleNotice(outcome: DropOutcome): string {
  switch (outcome.status) {
    case "arranged": return "好了！";
    case "local": return "请核对";
    case "attachment-only": return "收到！";
    case "unavailable": return "暂时无法整理";
    case "failed": return "整理失败";
  }
}

/** 作者定的口径：整理没成必须当场写"本次未扣次数"，不能只说失败。 */
export const DROP_UNCHARGED_SUFFIX = "本次未扣次数";

/** 没能送整理（开关关、没登录也没自带 Key、额度用完）：图片已经在附件栏，用户只补标题或放弃。 */
function skippedNotice(reason: string): string {
  return `${reason}，图片先落附件，${DROP_UNCHARGED_SUFFIX}`;
}

/** 送出去了但没成（失败／超时／没认出事）：保留作者那句"整理失败"，括号里写清为什么。 */
function failedNotice(reason: string): string {
  return `整理没成（${reason}），图片先落附件，${DROP_UNCHARGED_SUFFIX}`;
}

/**
 * 这一次到底算不算"整理成功"。判定不看单一开关：
 * 只要这一刻拿不到能用的服务或没拿到 AI 结果，就统一走"图片已落附件 + 说清为什么"。
 */
export function dropOutcomeOf(input: {
  kind: DroppedKind;
  availability: ArrangeAvailability | null;
  result?: TodoRecognitionResult | null;
  error?: string | null;
  timedOut?: boolean;
}): DropOutcome {
  if (input.kind === "file") {
    return { status: "attachment-only", notice: "文件先落附件，不走整理。" };
  }
  if (!input.availability) {
    return { status: "unavailable", reason: "没读到智能整理的状态", notice: skippedNotice("整理没开始") };
  }
  if (!input.availability.enabled) {
    return { status: "unavailable", reason: "智能整理没开", notice: skippedNotice("智能整理没开") };
  }
  if (!input.availability.available) {
    const reason = input.availability.message?.trim() || "现在没有能用的整理服务";
    return { status: "unavailable", reason, notice: skippedNotice(reason) };
  }
  if (input.timedOut) {
    return { status: "failed", reason: "整理没在规定时间内回来", notice: failedNotice("超时") };
  }
  if (input.error) {
    return { status: "failed", reason: input.error, notice: failedNotice(input.error) };
  }
  const result = input.result;
  if (!result) {
    return { status: "failed", reason: "整理没有返回结果", notice: failedNotice("没拿到结果") };
  }
  if (result.kind === "ai") {
    return { status: "arranged", notice: "整理完成，请核对后保存", draft: Boolean(result.draft) };
  }
  if (result.kind === "local") {
    return { status: "local", notice: result.message || "AI 没整理出来，我先把读到的填上。你确认。", draft: Boolean(result.draft) };
  }
  return { status: "failed", reason: result.message || "这张图里没认出要记的事", notice: failedNotice("这张图没认出待办") };
}

/**
 * 球上那句短回执：球只负责接收，一句话讲清"接住了、接下来干什么"。
 * 多图先说排队（作者原话口径），单图按此刻的结论说；读不到的路径不会走到这里。
 */
export function dropReceiptText(input: { images: number; files: number; total: number; outcome?: DropOutcome | null }): string {
  if (input.total > 1) {
    const unit = input.images > 0 ? "张" : "个";
    return `收到${input.total}${unit}！`;
  }
  if (!input.outcome) return "收到！";
  return dropBubbleNotice(input.outcome);
}

/**
 * 球上真正念出来的那句：按走哪条路收一下口。
 * 编辑态是"追加到这条任务上"，不新建也不跳转，所以整理成功时不能念"点开确认一眼就能存"
 * （那是新增页的话）；失败那几句本来就写着"图片已落入附件"，两条路都成立，原样念。
 */
export function dropSpokenNotice(outcome: DropOutcome, mode: DropHandoff["mode"]): string {
  if (mode === "append-attachment" && (outcome.status === "arranged" || outcome.status === "local")) {
    // 编辑态只把附件挂进草稿、没有落盘：这句必须点明"保存这条才留下"，
    // 否则用户取消编辑后发现图不见了，而球当时念的是"已经加上了"。
    return "附件已添加，请保存";
  }
  return outcome.notice;
}

/**
 * 主窗口没回音（没接住这一张）时补的那句：说清"没落地、下一步怎么办"。
 * 这里一定不许写"本次未扣次数"——整理已经成功过一次就已经扣了，那样说是假话；
 * 扣没扣次只有 dropOutcomeOf 那条判定知道，球不在这儿替它圆。
 */
export function dropUnconfirmedNotice(mode: DropHandoff["mode"]): string {
  return mode === "append-attachment"
    ? "附件未添加"
    : "附件未添加";
}

/** 交给主窗口新增页/编辑态的那一份：字段、附件、右下角那句话，一次带全。 */
export type DropHandoff = FloatingDropHandoff;

export function buildDropHandoff(input: {
  requestId: number;
  editingTaskId: string | null;
  attachmentId: string;
  outcome: DropOutcome;
  /** 只放整理成功那份字段包进来；球不解读它，原样交给主窗口去填。 */
  draft?: unknown;
}): DropHandoff {
  const route = dropRoute({ editingTaskId: input.editingTaskId });
  const outcome = input.outcome;
  return {
    requestId: input.requestId,
    mode: route.mode,
    taskId: route.mode === "append-attachment" ? route.taskId : null,
    attachmentPaths: [input.attachmentId],
    draft: outcome.status === "arranged" || outcome.status === "local" ? input.draft ?? null : null,
    // 球上念的与主窗口右下角念的必须是同一句，别一处说"点开确认"一处说"已经加上"。
    notice: dropSpokenNotice(outcome, route.mode),
    arranged: outcome.status === "arranged",
  };
}

/** 队列还走着没有：球上一次只接一张，前一张说完才轮到下一张。 */
export function nextDroppedItem(items: readonly DroppedItem[]): DroppedItem | null {
  return items[0] ?? null;
}

/**
 * 原生侧收文件的结果（floating.rs 的 DroppedFile）：字段是"没有就不发"的，
 * 所以这里全部按可选读，判定只看"有没有拿到能用的附件编号"。
 */
export interface StoredDropItem {
  path: string;
  name?: string;
  /** "image" = 已按 PNG 收进附件箱；"file" = 原样落盘（非图片，或图片没能解码）。 */
  stored?: "image" | "file" | null;
  id?: string | null;
  error?: string | null;
}

/** 收进附件箱这一步成没成：没成的话球上不许说"已作为附件加入"。 */
export function storedFailed(item: StoredDropItem | undefined): string | null {
  if (!item) return "这个文件没能收进附件";
  if (item.error) return item.error;
  if (!item.id) return "这个文件没能收进附件";
  return null;
}
