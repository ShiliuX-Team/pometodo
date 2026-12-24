import { describe, expect, it } from "vitest";
import {
  ADVICE_DAILY_LIMIT,
} from "./xiaomoBudget";
import { EMPTY_PROACTIVE_STATE, pickProactiveTip, PROACTIVE_FALLBACK_BUTTON } from "./xiaomoProactive";
import type { TodoTask } from "../contracts/todo";
import {
  BANNED_PHRASES,
  VOICE_BADGE_MAX,
  VOICE_BREAKER_FAILURES,
  VOICE_DAILY_CANDIDATES,
  VOICE_LABEL_MAX,
  VOICE_PROMPT_VERSION,
  VOICE_TEXT_MAX,
  VOICE_TRANSPORT_FAILED,
  buildVoiceInput,
  buildVoicePrompt,
  cachedLineUsable,
  factFingerprint,
  parseVoiceOutput,
  resolveVoiceTip,
  voiceBreakerTripped,
  voiceBudgetForDay,
  withVoiceTimeout,
} from "./xiaomoVoice";

const at = (year: number, month: number, day: number, hour = 10, minute = 0) => new Date(year, month - 1, day, hour, minute);
const iso = (date: Date) => date.toISOString();
const now = at(2026, 9, 23, 10);

const task = (id: string, overrides: Partial<TodoTask> = {}): TodoTask => ({
  id, customerName: "虚构客户", title: `任务${id}`, note: "", status: "pending",
  receivedAt: iso(at(2026, 9, 20)), dueAt: null, completedAt: null,
  attachmentPaths: [], updatedAt: iso(at(2026, 9, 20)), ...overrides,
});

const ok = (raw: string) => {
  const verdict = parseVoiceOutput(raw);
  return verdict.line;
};

const violationsOf = (raw: string) => parseVoiceOutput(raw).violations;

const buttons = (list: unknown) => JSON.stringify({
  text: "「任务a」明天交付，还没设提醒",
  buttons: list,
});

describe("小沫自己组织语言（模型侧契约）", () => {
  it("提示词是「少拘束」那一版：四条硬规矩＋一处自由发挥，没有文案规则表", () => {
    const prompt = buildVoicePrompt();
    expect(prompt).toContain("只说事实");
    expect(prompt).toContain("职场冷幽默");
    expect(prompt).toContain("不卖萌不喊口号");
    expect(prompt).toContain("自由发挥");
    expect(prompt).not.toContain("R1");
    // 六个动作编号必须逐个列出来——白名单不写清，模型就会造"发送""打电话"。
    for (const kind of ["start", "complete", "remind", "open", "quiet-today", "never-this"]) {
      expect(prompt).toContain(kind);
    }
    for (const word of BANNED_PHRASES) expect(prompt).toContain(word);
  });

  it("提示词里没有 silent 这个选项：闭嘴的权力在程序那侧", () => {
    expect(buildVoicePrompt()).not.toContain("silent");
  });

  it("提示词长度按预算管着（每字都要付 token，§7.7 的维护规则要求能看出涨没涨）", () => {
    expect(buildVoicePrompt().length).toBeLessThanOrEqual(520);
  });

  it("换人格只多一行风格，硬规矩一条不动", () => {
    const strict = buildVoicePrompt("直给：短句、不哄不夸");
    expect(strict).toContain("直给");
    expect(strict.split("\n").filter(line => line.startsWith("1 ")).length).toBe(1);
  });

  it("输入里只有程序真的会写的字段：那三条永远算不出来的事实不许出现", () => {
    const fields = JSON.parse(buildVoiceInput(task("a", { dueAt: iso(at(2026, 9, 22)) }), now, "交付", 1));
    expect(fields.任务).toBe("任务a");
    expect(fields.来源).toBe("虚构客户");
    expect(fields.交付日期).toBeTruthy();
    expect(fields.逾期天数).toBe(1);
    expect(fields.今天到期).toBeUndefined();
    expect(fields.日期动词).toBe("交付");
    for (const forbidden of ["推迟", "延后", "耗时", "卡住", "清单", "未完成条数"]) {
      expect(Object.keys(fields).join()).not.toContain(forbidden);
    }
  });

  it("没填的字段就不给：留空比填个假值安全得多", () => {
    const fields = JSON.parse(buildVoiceInput(task("a", { customerName: "  " }), now, "完成", 0));
    expect(fields.来源).toBeUndefined();
    expect(fields.交付日期).toBeUndefined();
    expect(fields.状态).toBeUndefined();
  });

  it("今天到期与进行中会各自带上，模型才说得出「做到一半」这类话", () => {
    const fields = JSON.parse(buildVoiceInput(
      task("a", { dueAt: iso(at(2026, 9, 23, 18)), status: "in_progress", urgentAt: iso(now) }), now, "交付", 0,
    ));
    expect(fields.今天到期).toBe(1);
    expect(fields.状态).toBe("进行中");
    expect(fields.用户标了加急).toBe(1);
  });

  it("规矩的那一句照说：合法输出原样上台", () => {
    const line = ok(buttons([
      { label: "现在开始", action: { kind: "start" } },
      { label: "今天先不说", action: { kind: "quiet-today" } },
    ]));
    expect(line?.text).toBe("「任务a」明天交付，还没设提醒");
    expect(line?.badge).toBeNull();
    expect(line?.buttons.map(button => button.action.kind)).toEqual(["start", "quiet-today"]);
    expect(violationsOf(buttons([
      { label: "现在开始", action: { kind: "start" } },
      { label: "今天先不说", action: { kind: "quiet-today" } },
    ]))).toEqual([]);
  });

  it("坏 JSON 与不认识的形状都当没说过：整句作废，不猜它想讲什么", () => {
    expect(ok("")).toBeNull();
    expect(ok("这不是 JSON")).toBeNull();
    expect(ok("[]")).toBeNull();
    expect(ok('"一句话"')).toBeNull();
    expect(violationsOf("这不是 JSON")).toEqual(["not-json"]);
    expect(violationsOf('{"badge":"急"}')).toEqual(["text-empty"]);
  });

  it("超一句的长度挡在渲染之前：胶囊只有一行", () => {
    expect(ok(JSON.stringify({ text: "字".repeat(VOICE_TEXT_MAX), buttons: [] }))).not.toBeNull();
    expect(violationsOf(JSON.stringify({ text: "字".repeat(VOICE_TEXT_MAX + 1), buttons: [] }))).toContain("text-too-long");
  });

  it("封杀词出现就整句不上台，藏在角标里的只摘角标", () => {
    expect(violationsOf(JSON.stringify({ text: "这条赶紧加油做完", buttons: [] }))).toContain("banned-word");
    expect(violationsOf(JSON.stringify({ text: "帮你查一下额度还剩多少", buttons: [] }))).toContain("banned-word");
    const raw = JSON.stringify({ text: "「任务a」今天交付", badge: "加油", buttons: [{ label: "打开", action: { kind: "open" } }] });
    expect(ok(raw)?.text).toBe("「任务a」今天交付");
    expect(ok(raw)?.badge).toBeNull();
    expect(violationsOf(raw)).toEqual(["badge-banned"]);
  });

  it("角标不合格只摘角标，不为它废掉整句（分层回落）", () => {
    const raw = JSON.stringify({
      text: "「任务a」今天交付，要不要现在开个头",
      badge: "很紧急哦",
      buttons: [{ label: "现在开始", action: { kind: "start" } }, { label: "以后别提这条", action: { kind: "never-this" } }],
    });
    const line = ok(raw);
    expect(line?.badge).toBeNull();
    expect(line?.text).toContain("今天交付");
    expect(violationsOf(raw)).toEqual(["badge-too-long"]);
    const short = ok(JSON.stringify({
      text: "「任务a」今天交付", badge: "急".repeat(VOICE_BADGE_MAX), buttons: [{ label: "打开", action: { kind: "open" } }],
    }));
    expect(short?.badge).toBe("急急");
  });

  it("模型造出白名单外的动作：那一个丢掉，卡片照说", () => {
    const raw = buttons([
      { label: "帮他发消息给客户", action: { kind: "send-message" } },
      { label: "现在开始", action: { kind: "start" } },
      { label: "今天先不说", action: { kind: "quiet-today" } },
    ]);
    const line = ok(raw);
    expect(line?.buttons.map(button => button.action.kind)).toEqual(["start", "quiet-today"]);
    expect(violationsOf(raw)).toEqual([]);
  });

  it("remind 不给时间＝点了什么也做不了，那颗丢掉但句子留下", () => {
    const line = ok(buttons([
      { label: "明早 9 点提醒我", action: { kind: "remind" } },
      { label: "现在开始", action: { kind: "start" } },
      { label: "今天先不说", action: { kind: "quiet-today" } },
    ]));
    expect(line?.buttons.map(button => button.action.kind)).toEqual(["start", "quiet-today"]);
  });

  it("按钮文案挡住超长：那一排不会自动省略，撑破胶囊比少一颗糟", () => {
    const raw = buttons([
      { label: "字".repeat(VOICE_LABEL_MAX + 1), action: { kind: "start" } },
      { label: "今天先不说", action: { kind: "quiet-today" } },
    ]);
    expect(ok(raw)?.buttons.map(button => button.action.kind)).toEqual(["quiet-today"]);
    expect(violationsOf(raw)).toEqual([]);
  });

  it("一个合法动作都没造出来要记一笔：这条契约最值钱的统计就是它", () => {
    const invented = buttons([{ label: "帮他发消息", action: { kind: "send-message" } }]);
    const line = ok(invented);
    expect(line?.buttons).toEqual([PROACTIVE_FALLBACK_BUTTON]);
    expect(violationsOf(invented)).toEqual(["buttons-dropped"]);
    // 一个按钮都没给是"没参与"，不是"造不出动作"，不能混进同一本账。
    expect(violationsOf(JSON.stringify({ text: "「任务a」今天交付", buttons: [] }))).toEqual([]);
  });

  it("退路按钮不能同时消失：模型只给主动作时程序补上 A5", () => {
    const line = ok(buttons([{ label: "现在就做完", action: { kind: "complete" } }]));
    expect(line?.buttons.map(button => button.action.kind)).toEqual(["complete", "quiet-today"]);
  });

  it("模型自作主张说 silent 也当没看见（它没有闭嘴的权力）", () => {
    const raw = JSON.stringify({
      silent: true, text: "「任务a」今天交付", buttons: [{ label: "打开", action: { kind: "open" } }],
    });
    expect(ok(raw)?.text).toBe("「任务a」今天交付");
  });

  it("落到卡片上只换「怎么说」：说哪件事、为什么现在说、怎么记账一律跟规则版", () => {
    const tip = pickProactiveTip([task("a", { dueAt: iso(at(2026, 9, 23, 18)) })], now, EMPTY_PROACTIVE_STATE)!;
    const outcome = resolveVoiceTip(tip, parseVoiceOutput(JSON.stringify({
      text: "「任务a」今天六点钟就要交付了，先开个头？",
      buttons: [{ label: "现在开始", action: { kind: "start" } }, { label: "今天先不说", action: { kind: "quiet-today" } }],
    })));
    expect(outcome.fromVoice).toBe(true);
    expect(outcome.violations).toEqual([]);
    expect(outcome.tip.text).toContain("先开个头");
    expect(outcome.tip.taskId).toBe(tip.taskId);
    expect(outcome.tip.key).toBe(tip.key);
    expect(outcome.tip.reason).toBe(tip.reason);
  });

  it("这一轮不用它，就把规则版那一句原样还回去：接了模型之后只多不少", () => {
    const tip = pickProactiveTip([task("a", { dueAt: iso(at(2026, 9, 23, 18)) })], now, EMPTY_PROACTIVE_STATE)!;
    for (const verdict of [
      VOICE_TRANSPORT_FAILED,
      parseVoiceOutput("网关挂了"),
      parseVoiceOutput(JSON.stringify({ text: "字".repeat(VOICE_TEXT_MAX + 1), buttons: [] })),
    ]) {
      const outcome = resolveVoiceTip(tip, verdict);
      expect(outcome.fromVoice).toBe(false);
      expect(outcome.tip).toBe(tip);
    }
    expect(VOICE_TRANSPORT_FAILED.violations).toEqual(["transport"]);
  });

  it("当日那句挂在事实指纹上：任务一动就作废，隔夜一律不作数", () => {
    const before = task("a", { dueAt: iso(at(2026, 9, 24)) });
    const fingerprint = factFingerprint(before);
    const cached = { ...ok(JSON.stringify({ text: "「任务a」明天交付", buttons: [{ label: "打开", action: { kind: "open" } }] }))!, fingerprint, day: "2026-09-23", promptVersion: VOICE_PROMPT_VERSION };
    expect(cachedLineUsable(cached, "2026-09-23", fingerprint)).toBe(true);
    expect(cachedLineUsable(cached, "2026-09-24", fingerprint)).toBe(false);
    expect(cachedLineUsable({ ...cached, promptVersion: "v0" }, "2026-09-23", fingerprint)).toBe(false);
    expect(factFingerprint({ ...before, dueAt: iso(at(2026, 9, 25)) })).not.toBe(fingerprint);
    expect(factFingerprint({ ...before, reminderAt: iso(now) })).not.toBe(fingerprint);
    expect(factFingerprint({ ...before, status: "in_progress" })).not.toBe(fingerprint);
    expect(factFingerprint({ ...before, title: "改了个名字" })).toBe(fingerprint);
  });

  it("超时＝这一句不要了：不重试、不记账、更不把球卡住", async () => {
    await expect(withVoiceTimeout(Promise.resolve("响应"), 50)).resolves.toBe("响应");
    await expect(withVoiceTimeout(new Promise(resolve => setTimeout(() => resolve("太慢了"), 40)), 5)).resolves.toBeNull();
    await expect(withVoiceTimeout(Promise.reject(new Error("断网")), 50)).resolves.toBeNull();
  });

  it("当天连吃三次就熔断，剩下时间只走规则版", () => {
    expect(voiceBreakerTripped(VOICE_BREAKER_FAILURES - 1)).toBe(false);
    expect(voiceBreakerTripped(VOICE_BREAKER_FAILURES)).toBe(true);
  });

  it("预生成条数跟着当日额度走，不烧在还没用到的句子上", () => {
    expect(voiceBudgetForDay(ADVICE_DAILY_LIMIT)).toBe(3);
    expect(voiceBudgetForDay(1)).toBe(1);
    expect(voiceBudgetForDay(0)).toBe(0);
    expect(voiceBudgetForDay(-2)).toBe(0);
    expect(voiceBudgetForDay(99)).toBe(VOICE_DAILY_CANDIDATES);
  });
});
