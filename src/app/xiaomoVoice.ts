/**
 * 小沫"自己组织语言"那一层：提示词、输出契约、验收、当日缓存与熔断。
 * 全部纯逻辑——**这一层不碰网络、不碰 React**，真正调模型的传输由外面注入，
 * 所以服务端那条通道还没上线时，这块可以先写完、先测完、先不接线。
 *
 * 形状按《小沫调性与懂他机制辩论记录》§7.7 的结论：
 * **把约束从"话该怎么说"挪到"数据给什么、动作有什么"**——模型读不到的字段它就没法编，
 * 白名单里没有的动作它就没法造。于是提示词只剩 4 条硬规矩＋2 处自由发挥，
 * 正是作者要的"少拘束、硬底线"。
 *
 * 四条不能让步的事实：
 * 1. **一次只喂一条任务**（不喂整个清单）：成本、延迟、幻觉对象一起变小。
 * 2. **喂进去的字段必须是程序真的会写的**（《小沫懂他机制的数据地基核对.md》）：
 *    `start_at` 是用户手填、`set_status` 不写时间戳、`due_at` 覆盖写没有历史——
 *    所以"被推迟了几次""从开工到完成耗时""卡住多久"这三条**永远算不出来**，不许进输入。
 * 3. **模型只改"怎么说"，没有"说不说"的权力**（§7.5 主干结论）：能不能开口、说哪件事、
 *    一天说几次全由 `pickProactiveTip` ＋额度池＋Q 分裁决，每一道闭嘴都已经落了 `blockedBy` 账。
 *    再给模型一次否决就是第二套隐形规则，而且它没有出口、没有留痕、不能反悔。
 *    所以这一层**不认 `silent`**：任何一次失败都照说规则版那一句，用户看到的永远不少于今天。
 * 4. **失败绝不让人察觉**：不报错、不变灰、不出现"AI 不可用"字样。规则版兜底句不许删
 *    （它现在有两个身份：兜底＋上线前的对照组，靠 `fromVoice` 分开统计）。
 * 5. **胶囊只有一行文案＋一排按钮**（`FloatingBall.tsx` 的 `renderProactiveNotice`：
 *    直接 `voiceShorten(tip.text)`，不给第二行）。所以句子和按钮文案都得在渲染前挡下来，
 *    而模型给的 `badge` 在这里**根本没有位置**。
 *
 * 提示词实测 501 字（§7.7 当时估的"约 380 字"少了三成，主要是六个动作编号和 JSON 示例那两条，
 * 这两条删不得）。往后按 §7.7 那条维护规则裁：从没被违反过的先删。
 */

import type { TodoTask } from "../contracts/todo";
import {
  normalizeProactiveButtons,
  type LooseProactiveButton,
  type ProactiveButton,
  type ProactiveTip,
} from "./xiaomoProactive";

/** 提示词改了就把版本号往上抬一位：缓存按版本号作废，免得新规则拿旧句子念。 */
export const VOICE_PROMPT_VERSION = "v2-office-dry-wit";

/** 一句话上限。作者定的胶囊宽度约束最终要按像素量（批次 7），这里先按字挡最坏的。 */
export const VOICE_TEXT_MAX = 40;
/** 角标上限：浮球现在唯一在用的角标是"急"一个字，给两个字留余地。 */
export const VOICE_BADGE_MAX = 2;
/** 一颗按钮的字数上限（"明早 9 点提醒"这种七字句要能过）。 */
export const VOICE_LABEL_MAX = 10;
/** 现场调用的本地超时：过了就放弃这一句，不重试、不记"今天说过"。 */
export const VOICE_TIMEOUT_MS = 2500;
/** 一天连吃这么多次失败，当天就只走规则版（不再花冤枉钱、也不再冒说错的风险）。 */
export const VOICE_BREAKER_FAILURES = 3;
/** 当日合并预生成最多几条候选（§7.7：一次生成、开口零延迟、成本约 1/3）。 */
export const VOICE_DAILY_CANDIDATES = 5;

/** 封杀的情绪套话：作者点过名的那几句（见 §1 的 R9）。 */
export const BANNED_PHRASES: readonly string[] = [
  "真棒", "太厉害了", "辛苦了", "加油", "你可以的", "我为你骄傲",
  // 这些词一旦出现在球上，等于把内部实现和扣费焦虑推到用户面前。
  "AI", "模型", "大模型", "次数", "扣费", "额度",
];

/**
 * 提示词本体。四段硬规矩、一段自由发挥，没有"文案规则表"。
 * 导出成函数而不是常量：将来按人格（卖萌／严谨／工作搭子）换的只是最后那一段，
 * 硬规矩一条不动——那是底线，不是风格。
 */
export function buildVoicePrompt(persona?: string): string {
  return [
    "你是桌面上的待办小助手「小沫」，替用户盯他自己记下的任务。",
    "默认人格：职场冷幽默；短、准、懂隐喻，轻微毒舌，不卖萌不喊口号。",
    "硬规矩：",
    "1 只说事实：只用下面给的字段，没给的当不知道；不许编客户名、金额、时间。",
    `2 一次只说这一件事，一句话说完（不超过 ${VOICE_TEXT_MAX} 字），句子里带上依据：哪个日期、逾期几天、还没设提醒。`,
    "3 按钮只能从这六个里挑：start 开始／complete 完成／remind 设提醒（必须同时给时间）／open 打开／quiet-today 今天先不说／never-this 以后不提这条。给 2~3 个，最后一个必须是 quiet-today 或 never-this。",
    `4 只输出 JSON，别的一律不要：{"text":"…","badge":"…","buttons":[{"label":"…","action":{"kind":"remind","when":"ISO 时间"}}]}。badge 最多 ${VOICE_BADGE_MAX} 字，可以没有。`,
    "自由发挥：语气、措辞、要不要安抚、提醒得多紧，你自己定。",
    persona ? `风格倾向：${persona}。` : "",
    `不要说这些词：${BANNED_PHRASES.join("、")}。`,
  ].filter(Boolean).join("\n");
}

/**
 * 一次调用喂进去的那一条任务。
 * **只放程序真的会写、且当下算得出的字段**——这就是"少拘束"的实现方式：
 * 它拿不到交付日期的历史，自然编不出"你已经推迟三次了"。
 */
export function buildVoiceInput(task: TodoTask, now: Date, dueWord: string, overdueDays: number): string {
  const fields: Record<string, string | number> = { 任务: task.title.trim() };
  if (task.customerName.trim()) fields.来源 = task.customerName.trim();
  if (task.dueAt) fields.交付日期 = task.dueAt;
  if (task.reminderAt) fields.已设提醒 = task.reminderAt;
  if (task.urgentAt) fields.用户标了加急 = 1;
  if (task.status === "in_progress") fields.状态 = "进行中";
  if (overdueDays > 0) fields.逾期天数 = overdueDays;
  else if (task.dueAt && new Date(task.dueAt).toDateString() === now.toDateString()) fields.今天到期 = 1;
  fields.日期动词 = dueWord;
  fields.现在 = now.toISOString();
  return JSON.stringify(fields);
}

/** 模型该被期望吐出的形状（宽松接收：字段缺了由验收逐条判，不在类型上骗自己）。 */
export interface VoiceRaw {
  text?: unknown;
  badge?: unknown;
  buttons?: unknown;
}

/** 验收通过的那一句：角标可无，按钮一定过完批次 4 那道闸门。 */
export interface VoiceLine {
  text: string;
  badge: string | null;
  buttons: ProactiveButton[];
}

/**
 * 违规原因必须是枚举：不然统计不出"哪条规则最常被违反"，
 * 也就没法执行 §7.7 那条维护规则（≥5% 先加正例、≥20% 把字段收回程序写死、从没被违反的从提示词删掉）。
 * 分两档：`FATAL_VIOLATIONS` 里那几条整句作废，其余只摘掉对应字段（角标、按钮）——见 `parseVoiceOutput`。
 */
export type VoiceViolation =
  | "transport"
  | "not-json"
  | "shape"
  | "text-empty"
  | "text-too-long"
  | "banned-word"
  | "badge-too-long"
  | "badge-banned"
  | "buttons-dropped";

/** 句子级致命违规：这一轮的模型输出不能上台。 */
const FATAL_VIOLATIONS: readonly VoiceViolation[] = ["not-json", "shape", "text-empty", "text-too-long", "banned-word"];

export interface VoiceVerdict {
  /** 能上台的那一句；null＝这一轮不用它，卡片照说规则版那句。 */
  line: VoiceLine | null;
  /** 这一轮违反了哪几条，逐条记到账上（没有违规时是空数组）。 */
  violations: readonly VoiceViolation[];
}

/** 传输失败／超时给外面复用：这一层不碰网络，但那种失败和 JSON 不合格是同一档处理。 */
export const VOICE_TRANSPORT_FAILED: VoiceVerdict = { line: null, violations: ["transport"] };

function isFatal(violations: readonly VoiceViolation[]): boolean {
  return violations.some(reason => FATAL_VIOLATIONS.includes(reason));
}

function hasBanned(text: string): boolean {
  return BANNED_PHRASES.some(word => text.includes(word));
}

/**
 * 收到模型输出 → 能不能上台。
 * 分层回落（§7.7）：**字段级的问题只丢那个字段**（角标超长只扔角标，句子照说）；
 * 句子本身不行这一轮才不出声。`transport`（离线／超时）不经过这里，由调用方直接给
 * `VOICE_TRANSPORT_FAILED`——那种情况连"说错了"都谈不上，更不能报错。
 */
export function parseVoiceOutput(raw: string): VoiceVerdict {
  const violations: VoiceViolation[] = [];
  const trimmed = (raw ?? "").trim();
  let value: VoiceRaw;
  try {
    value = JSON.parse(trimmed) as VoiceRaw;
  } catch {
    return { line: null, violations: ["not-json"] };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { line: null, violations: ["shape"] };
  }
  // 模型自己吐 "silent":false/true 都当没看见——闭嘴的权力在程序那侧（见文件头第 3 条）。
  const text = typeof value.text === "string" ? value.text.trim() : "";
  if (!text) violations.push("text-empty");
  if (text && text.length > VOICE_TEXT_MAX) violations.push("text-too-long");
  if (text && hasBanned(text)) violations.push("banned-word");
  // 角标是"锦上添花"那一档：不合格只把角标摘掉，不为它废掉整句。
  const badgeRaw = typeof value.badge === "string" ? value.badge.trim() : "";
  let badge: string | null = badgeRaw || null;
  if (badge && badge.length > VOICE_BADGE_MAX) {
    violations.push("badge-too-long");
    badge = null;
  }
  if (badge && hasBanned(badge)) {
    violations.push("badge-banned");
    badge = null;
  }
  // 按钮交给批次 4 那道闸门逐个收：越界编号、空文案、remind 没时间的都被丢掉。
  // 两个退路编号都没了时它会自己补「今天先不说」，所以按钮全丢不会让卡片没法关，
  // 但"模型一个合法动作都没造出来"必须记一笔——那是这条契约最值钱的统计。
  const offered: readonly LooseProactiveButton[] = Array.isArray(value.buttons) ? value.buttons : [];
  // 胶囊只有一行文案＋一排按钮，按钮那行不会自动省略，所以字数得挡在渲染之前。
  const candidates = offered.filter(button => typeof button?.label === "string"
    && button.label.trim().length > 0
    && button.label.trim().length <= VOICE_LABEL_MAX);
  const buttons = normalizeProactiveButtons(candidates);
  const fromModel = buttons.filter(button => candidates.some(
    offeredButton => typeof offeredButton?.label === "string" && offeredButton.label.trim() === button.label));
  if (offered.length && !fromModel.length) violations.push("buttons-dropped");
  if (isFatal(violations)) return { line: null, violations };
  return { line: { text, badge, buttons }, violations };
}

/**
 * 把这一轮的结论落到那张卡上。
 * 关键：**任务、理由、记账键一律跟规则版**（`pickProactiveTip` 已经裁决过"说哪件事、为什么现在说"），
 * 模型只许改写"怎么说"——换句子和按钮，别的都不动。
 * 句子过不了验收就原样还回规则版那一句；传输失败同样，所以接了模型之后
 * 用户能看到的话**只多不少**，弱网那天也不至于比现在说得少。
 *
 * 模型给的 `badge` 这一版**没用**：`ProactiveTip` 里根本没有角标位（§7.7 记的"角标是零实现"），
 * 等那一位真加上了再从这里取，不偷偷塞进文本里冒充。
 */
export function resolveVoiceTip(tip: ProactiveTip, verdict: VoiceVerdict): VoiceOutcome {
  if (!verdict.line) return { tip, fromVoice: false, violations: verdict.violations };
  return {
    tip: { ...tip, text: verdict.line.text, buttons: verdict.line.buttons },
    fromVoice: true,
    violations: verdict.violations,
  };
}

export interface VoiceOutcome {
  /** 最终上台的那张卡：可能是模型那句，也可能原样是规则版那句。 */
  tip: ProactiveTip;
  /** true＝这句是模型说的；false＝用的规则版兜底句。上线后靠这一位分对照两组数据。 */
  fromVoice: boolean;
  /**
   * 这一轮违反了哪几条，交给调用方记账。
   * **别记进 `BlockedBy` 那本账**：那本账的字段含义是"为什么闭嘴"，而这里球照样说了一句，
   * 混进去等于把"哪条规则最常被违反"和"为什么没说"两件事搅成一锅。存到哪一处等接线时定。
   */
  violations: readonly VoiceViolation[];
}

/**
 * 事实指纹：任务 id、更新时间、交付日期、提醒时间。
 * 当日预生成的那句挂在指纹上，**这四个里任何一个变了这句就作废**——
 * 用户刚把交付日期挪到今天，球还在念"明天交付"，是这类缓存最容易出的丑。
 */
export function factFingerprint(task: TodoTask): string {
  return [
    task.id,
    task.updatedAt ?? "",
    task.dueAt ?? "",
    task.reminderAt ?? "",
    task.status,
  ].join("|");
}

export interface CachedVoiceLine extends VoiceLine {
  fingerprint: string;
  /** 当日有效：隔夜的句子作废（§7.7 明写不做隔夜缓存）。 */
  day: string;
  promptVersion: string;
}

/** 缓存命中判定：换天、换提示词版本、事实变了，任一条不满足就当没有。 */
export function cachedLineUsable(cached: CachedVoiceLine | null, day: string, fingerprint: string): cached is CachedVoiceLine {
  return Boolean(cached)
    && cached!.day === day
    && cached!.fingerprint === fingerprint
    && cached!.promptVersion === VOICE_PROMPT_VERSION;
}

/**
 * 本地超时：**到点就当这句没有**，不重试、不记账。
 * 传输由调用方给，这一层只负责"别为了等一句话把球卡住"。
 */
export function withVoiceTimeout<T>(request: Promise<T>, ms: number = VOICE_TIMEOUT_MS): Promise<T | null> {
  return new Promise(resolve => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      resolve(null);
    }, ms);
    request.then(
      value => { if (!settled) { settled = true; clearTimeout(timer); resolve(value); } },
      () => { if (!settled) { settled = true; clearTimeout(timer); resolve(null); } },
    );
  });
}

/** 当天熔断：连吃三次失败，今天剩下的时间只走规则版兜底句——和单次失败同一档处理，只是不再花这笔钱。 */
export function voiceBreakerTripped(failuresToday: number): boolean {
  return failuresToday >= VOICE_BREAKER_FAILURES;
}

/** 一次落放／一次刷新最多预生成几条，别把当日额度一次烧在一堆还没用到的句子上。 */
export function voiceBudgetForDay(remainingAdvice: number): number {
  return Math.max(0, Math.min(VOICE_DAILY_CANDIDATES, remainingAdvice));
}
