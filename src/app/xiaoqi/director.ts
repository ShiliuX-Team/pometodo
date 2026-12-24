/**
 * 小沫表情总闸：唯一决定"这一刻球上显示哪个编号"的纯逻辑。
 *
 * 为什么要它（《小沫调性与懂他机制辩论记录》§7.8）：之前 FloatingBall.tsx 里 13 处各自
 * `setPetState`，谁后写谁赢，贴边缩回还会随机滚成"装死"。这里把换脸收成一条不变式：
 *
 *   分层优先级 贴边 > 闹钟 > 菜单 > 落放 > 主动提示 > 场景 > 悬停 > 待机
 *   低层不得抢占已显示的高层；高层释放时回落到"仍然活跃的最高层"，不重挑脸。
 *   下发前跑唯一断言 faceFits(编号, 上下文)，不匹配就降级到该层安全态并本机记一笔。
 *
 * 本模块不碰 React、不设计时器、不用 Math.random——序列靠"层"和事件推进；
 * 待机池用 nonce 轮换取脸，所以同一上下文两次调用结果一定相同（回落不随机）。
 * 27 个编号的参数一律以 states.ts 为准，这里只登记语义分类，不改那条数据。
 */

/**
 * 分层优先级：
 * - dock / alarm 在最上面：贴边是"姿态"（五官得留在屏内），闹钟是用户自己定的到点的事。
 * - menu 之上不抢：菜单开着就是用户正在盯着这一块。
 * - **drag（用户正在搬动浮球）排在 menu 之下**：
 *   这是用户亲手抓住球的一刻，专属表情要压过普通悬停和待机；松手后立刻交回真实位置状态。
 * - **drop（用户把图片／文件丢到球上）排在 drag 之下、proactive 之上**：
 *   这是用户自己动手的一刻，回话必须压过小沫自己发起的那句话（proactive），
 *   否则"我拖了张图，球却在念它自己的提醒"。单独一层而不是借 scene：
 *   scene 是"演完就谢幕"的一次性反馈（庆祝、被忽略序列），落放的"接住了"要一路挂到
 *   回执说完，两者同层会互相踩（谁后写谁赢，正是这块以前那个毛病）。
 */
export type FaceLayer = "dock" | "alarm" | "menu" | "drag" | "drop" | "proactive" | "scene" | "hover" | "idle";

/** 数组顺序＝优先级顺序，越靠前越高。 */
export const LAYER_ORDER: readonly FaceLayer[] = ["dock", "alarm", "menu", "drag", "drop", "proactive", "scene", "hover", "idle"];

export function layerRank(layer: FaceLayer): number {
  return LAYER_ORDER.indexOf(layer);
}

/** 睡觉系：闭眼或趴着的脸。屏上有话时用它们＝"睡觉脸说话"。 */
export const SLEEPING_FACES: readonly string[] = ["01", "06", "09", "26", "27"];
/** 一次性脉冲态：自己会演完谢幕，不能当回落目标（否则会卡在半程，或对着空屏庆祝）。 */
export const PULSE_FACES: readonly string[] = ["08", "12", "15", "22", "23", "24"];
/** 报错时不许出现的脸：笑、庆祝、害羞、得意、来劲——用户此刻要的是"它知道出事了"。 */
export const ERROR_UNFITTING_FACES: readonly string[] = ["17", "22", "13", "18", "10"];
/** 打盹、眼皮打架、装死只属于深夜：白天挂着＝付费管家在用户有急事时装死。 */
export const NIGHT_ONLY_FACES: readonly string[] = ["01", "06", "27"];

export const DOCK_FACE = "01";
export const ALARM_FACE = "20";
export const WAKE_FACE = "02";
/** 各层安全态：断言不通过时降级到这里，只用睁着眼、不是脉冲的脸。 */
export const SAFE_TALKING_FACE = "04";
export const SAFE_IDLE_FACE = "03";

/** 菜单观察组：14 斜眼 / 21 东张西望 / 16 偷瞄，沿用静止后少量换脸的节奏。 */
export const MENU_POOL: readonly string[] = ["14", "21", "16"];
export const MENU_ENTRY_FACE = "14";
/** 菜单里换脸的节奏：鼠标静止够久才换、两次之间隔够久、最多两次就停住。 */
export const MENU_STILL_MS = 1500;
export const MENU_ROTATE_GAP_MS = 5000;
export const MENU_MAX_ROTATIONS = 2;

/** 连续被忽略：不靠计时器，靠"又被忽略一次"这个事件往前推一格。 */
export const IGNORED_SEQUENCE: readonly string[] = ["14", "11", "24", "09"];

export interface FaceContext {
  /** 屏上挂着话：提醒卡、主动胶囊、确认语或悬停气泡。 */
  speaking: boolean;
  /** 闹钟级：用户自设的到点提醒还没处理。等同闹钟，任何时候优先。 */
  alarm: boolean;
  /** 正在向用户报错。 */
  error: boolean;
  /** 深夜 23:00–05:00：只有这段时间允许 01/06/27 当待机脸。 */
  lateNight: boolean;
  /** 有未处理提醒或紧急／逾期任务。 */
  pressure: boolean;
  /** 贴边待命（缩在屏幕边上、没探头、菜单没开）。 */
  docked: boolean;
  /** 浮球菜单展开中。 */
  menuOpen: boolean;
  /** 这次下发是回落／降级，不是某层主动要说的话：脉冲态不许走这条路。 */
  fallback?: boolean;
}

export const NEUTRAL_CONTEXT: FaceContext = {
  speaking: false, alarm: false, error: false, lateNight: false, pressure: false,
  docked: false, menuOpen: false,
};

export function withContext(ctx: FaceContext, patch: Partial<FaceContext>): FaceContext {
  return { ...ctx, ...patch };
}

/** 深夜时段：23:00–05:00（含 23 点，不含 5 点）。 */
export function isLateNight(now: Date): boolean {
  const hour = now.getHours();
  return hour >= 23 || hour < 5;
}

/** 有紧急或逾期任务＝有压力；未处理提醒条数一并算进来。 */
export function contextPressure(flags: { urgent: boolean; overdue: boolean; reminders: number }): boolean {
  return flags.reminders > 0 || flags.urgent || flags.overdue;
}

/** 断言：这张脸配不配此刻的上下文。返回不通过的原因，好在本机留一笔。 */
export function faceFitReason(id: string, ctx: FaceContext): string | null {
  if (ctx.docked) return id === DOCK_FACE ? null : "贴边待命锁 01 打盹";
  if (ctx.alarm) return id === ALARM_FACE ? null : "到点提醒必须是 20 回神";
  if (ctx.speaking && SLEEPING_FACES.includes(id)) return "屏上有话时不许用睡脸";
  if (ctx.error && ERROR_UNFITTING_FACES.includes(id)) return "报错时不许用笑脸";
  if (ctx.fallback && PULSE_FACES.includes(id)) return "一次性脉冲态不能当回落目标";
  if (!ctx.lateNight && NIGHT_ONLY_FACES.includes(id)) return "01/06/27 这类睡脸只在深夜 23:00–05:00";
  return null;
}

export function faceFits(id: string, ctx: FaceContext): boolean {
  return faceFitReason(id, ctx) === null;
}

/** 主动提示胶囊能吃到的脸：按理由分 04/15/07。20 归闹钟级独占，不在这张表里。 */
export const PROACTIVE_FACES: readonly string[] = [SAFE_TALKING_FACE, "15", "07"];

/** 该层的安全态：一定过断言——绝不在话还挂着时落到睡脸，也绝不落在脉冲态上。 */
export function safeFace(layer: FaceLayer, ctx: FaceContext): string {
  const first = layer === "dock" ? DOCK_FACE
    : layer === "alarm" ? ALARM_FACE
      : (layer === "idle" || layer === "hover")
        ? (ctx.speaking ? SAFE_TALKING_FACE : SAFE_IDLE_FACE)
        : SAFE_TALKING_FACE;
  const strict = withContext(ctx, { fallback: true });
  for (const candidate of [first, SAFE_TALKING_FACE, SAFE_IDLE_FACE, ALARM_FACE, DOCK_FACE]) {
    if (faceFits(candidate, strict)) return candidate;
  }
  return first;
}

/** 待机池按上下文分档：有急事→03/04；深夜→睡觉系；白天无事→睁眼系。 */
export function idlePool(ctx: FaceContext): readonly string[] {
  if (ctx.pressure) return ["03", "04"];
  return ctx.lateNight ? ["01", "06", "09", "27"] : ["03", "05", "04", "21"];
}

/** 池里按 nonce 轮换取一张：同一个 nonce 同一张脸，所以回落不随机，也不会连着两张一样。 */
export function pickFromPool(pool: readonly string[], nonce: number): string {
  if (!pool.length) return SAFE_IDLE_FACE;
  const index = ((Math.trunc(nonce) % pool.length) + pool.length) % pool.length;
  return pool[index];
}

export function pickIdleFace(ctx: FaceContext, nonce: number): string {
  const candidate = pickFromPool(idlePool(ctx), nonce);
  return faceFits(candidate, ctx) ? candidate : safeFace("idle", ctx);
}

/** 菜单里那一次轮播：沿观察组往后走一格。 */
export function nextMenuFace(current: string | null): string {
  if (!current) return MENU_ENTRY_FACE;
  const at = MENU_POOL.indexOf(current);
  if (at < 0) return MENU_ENTRY_FACE;
  return MENU_POOL[(at + 1) % MENU_POOL.length] ?? MENU_ENTRY_FACE;
}

/** 主动提示胶囊按理由吃脸：逾期首日 15 紧张、逾期两天以上 07 蔫了只安抚，其余 04 好奇。
 *  绝不吃 20（闹钟级独占），也不带跳。 */
export function proactiveFace(reason: string, overdueDays = 0): string {
  if (reason === "overdue") return overdueDays >= 2 ? "07" : "15";
  return SAFE_TALKING_FACE;
}

/** 连续被忽略的第 n 次（从 1 起）的脸；走完序列就停在 09 收着，不再演。 */
export function ignoredFace(streak: number): string {
  const index = Math.max(1, Math.trunc(streak)) - 1;
  return IGNORED_SEQUENCE[index] ?? IGNORED_SEQUENCE[IGNORED_SEQUENCE.length - 1];
}

export interface DirectorSnapshot {
  ctx: FaceContext;
  /** 各层此刻要的编号；null／缺项＝这层现在没话说。层内的编号由调用方记住，回落时不重挑。 */
  requests: Partial<Record<FaceLayer, string | null>>;
  /** 当前正在显示的脸属于哪一层（null＝还没下发过）。 */
  showing: { layer: FaceLayer; id: string } | null;
  /** 待机已经换到第几张：只有该换的时候才 +1，所以回落必然拿回同一张。 */
  idleNonce: number;
}

export interface FaceBlock {
  /** 被拦下的编号。 */
  id: string;
  /** 当时要下发它的是哪一层。 */
  layer: FaceLayer;
  /** 为什么拦。 */
  blockedBy: string;
  /** 拦下之后换成了哪张脸。 */
  used: string;
  ctx: FaceContext;
}

export interface FaceDecision {
  id: string;
  layer: FaceLayer;
  /** 这次下发是不是被降级／回落来的（没有自己的话要说，只是接住上一层）。 */
  fallback: boolean;
  blockedBy: FaceBlock | null;
}

/** 此刻活跃的最高层；没有层要说话就是待机层。 */
export function topActiveLayer(snapshot: DirectorSnapshot): FaceLayer {
  for (const layer of LAYER_ORDER) {
    if (snapshot.requests[layer]) return layer;
  }
  return "idle";
}

/**
 * 总闸：给一次上下文，决定下发哪个编号。
 * 纯函数——同一个 snapshot 进两次必得同一个结果，"回落不随机"就是这么来的。
 */
export function decideFace(snapshot: DirectorSnapshot): FaceDecision {
  const ctx = snapshot.ctx;
  const incoming = snapshot.requests;
  const requests: Record<FaceLayer, string | null> = {
    dock: incoming.dock ?? null,
    alarm: incoming.alarm ?? null,
    menu: incoming.menu ?? null,
    drag: incoming.drag ?? null,
    drop: incoming.drop ?? null,
    proactive: incoming.proactive ?? null,
    scene: incoming.scene ?? null,
    hover: incoming.hover ?? null,
    // 待机层永远有脸：没人说话时由它接住全部，按 nonce 取，所以回落不会重挑。
    idle: incoming.idle ?? pickIdleFace(ctx, snapshot.idleNonce),
  };
  let chosen: FaceLayer = "idle";
  for (const layer of LAYER_ORDER) {
    if (requests[layer]) { chosen = layer; break; }
  }
  // 低层不得抢占已显示的高层：显示中的那层如果还有话，就让它把这句讲完。
  const showing = snapshot.showing;
  if (showing && requests[showing.layer] && layerRank(showing.layer) <= layerRank(chosen)) {
    chosen = showing.layer;
  }
  const wanted = requests[chosen] ?? "";
  const reason = faceFitReason(wanted, ctx);
  if (!reason) {
    return { id: wanted, layer: chosen, fallback: chosen === "idle", blockedBy: null };
  }
  const used = safeFace(chosen, ctx);
  return {
    id: used,
    layer: chosen,
    fallback: true,
    blockedBy: { id: wanted, layer: chosen, blockedBy: reason, used, ctx },
  };
}

/** 事件层：会带话说的一次性经过；贴边和待机是"姿态"，不该让待机换脸。 */
export function isEventLayer(layer: FaceLayer): boolean {
  return layer !== "idle" && layer !== "dock";
}

/** 被拦下的账记在本机（localStorage 存最近若干条），不新建后端、不上传。 */
export const FACE_BLOCK_KEY = "pometodo-xiaomo-face-blocks";
export const FACE_BLOCK_LIMIT = 24;

/** 同一张脸、同一个原因只记一次，别把账本刷满。 */
export function appendFaceBlock(blocks: FaceBlock[], block: FaceBlock): FaceBlock[] {
  if (blocks.some(item => item.id === block.id && item.blockedBy === block.blockedBy)) return blocks;
  return [...blocks, block].slice(-FACE_BLOCK_LIMIT);
}

export function localDateKey(now: Date): string {
  const month = `${now.getMonth() + 1}`.padStart(2, "0");
  const day = `${now.getDate()}`.padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}
