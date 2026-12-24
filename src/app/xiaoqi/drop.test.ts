import { describe, expect, it } from "vitest";
import { PULSE_FACES, SLEEPING_FACES, NEUTRAL_CONTEXT, faceFits, withContext } from "./director";
import {
  DROP_FACE,
  DROP_FAILURE_FACE,
  DROP_HANDOFF_ACK_TIMEOUT_MS,
  DROP_HOVER_NOTICE,
  DROP_HOVER_STALE_MS,
  DROP_LEAD_HOLD_MS,
  DROP_PEEK_SETTLE_MS,
  DROP_PROCESS_FACE,
  DROP_PROCESSING_NOTICE,
  DROP_QUEUE_LIMIT,
  DROP_RECEIPT_HOLD_MS,
  DROP_SUCCESS_FACE,
  DROP_UNCHARGED_SUFFIX,
  buildDropHandoff,
  dropHoverStale,
  dropOutcomeOf,
  dropReceiptText,
  dropResultFace,
  dropBubbleNotice,
  dropRoute,
  dropSpokenNotice,
  dropSteps,
  dropUnconfirmedNotice,
  droppedExtensionOf,
  droppedNameOf,
  isDroppedImagePath,
  nextDroppedItem,
  planDroppedPaths,
  storedFailed,
} from "./drop";

const image = "C:\\Users\\me\\Desktop\\截图 2026-09-23.png";
const second = "D:\\a\\b\\其他图.JPG";
const doc = "C:\\Users\\me\\Desktop\\合同.pdf";

describe("浮球拖放：拖进来的是什么", () => {
  it("只认图片扩展名，其余按非图片文件处理", () => {
    expect(isDroppedImagePath(image)).toBe(true);
    expect(isDroppedImagePath("C:\\a\\b.jpeg")).toBe(true);
    expect(isDroppedImagePath(second)).toBe(true);
    expect(isDroppedImagePath(doc)).toBe(false);
    expect(isDroppedImagePath("C:\\a\\包.zip")).toBe(false);
    expect(isDroppedImagePath("C:\\a\\没有扩展名")).toBe(false);
    expect(droppedExtensionOf("C:\\a\\B.PNG")).toBe("png");
    expect(droppedExtensionOf("C:\\a\\隐藏点.x.tar.gz")).toBe("gz");
    expect(droppedNameOf(image)).toBe("截图 2026-09-23.png");
    // 正斜杠（网络路径、别的进程给的拼接方式）也要能取出名字。
    expect(droppedNameOf("D:/share/图.png")).toBe("图.png");
  });

  it("一张图片：直接处理，没有排队", () => {
    const plan = planDroppedPaths([image]);
    expect(plan.mode).toBe("single");
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].kind).toBe("image");
    expect(plan.rest).toEqual([]);
    expect(plan.images).toBe(1);
  });

  it("一次拖多张：一次只接一张，剩下的排队逐张来", () => {
    const plan = planDroppedPaths([image, second, doc]);
    expect(plan.mode).toBe("queue");
    expect(plan.items[0].path).toBe(image);
    expect(plan.rest.map(item => item.path)).toEqual([second, doc]);
    expect(plan.images).toBe(2);
    expect(plan.files).toBe(1);
    expect(nextDroppedItem(plan.rest)?.path).toBe(second);
  });

  it("拿不到路径就什么都不做：不截屏兜底，也不冒表情", () => {
    expect(planDroppedPaths([]).mode).toBe("none");
    // 微信／QQ 里直接拽的位图：事件带回来的是空列表或空项。
    expect(planDroppedPaths([""]).mode).toBe("none");
    expect(planDroppedPaths(["   ", null, undefined]).mode).toBe("none");
    const plan = planDroppedPaths([]);
    expect(plan.items).toEqual([]);
    expect(plan.rest).toEqual([]);
  });

  it("一次拖太多只接前几张，被留下的要说清不是没看见", () => {
    const many = Array.from({ length: DROP_QUEUE_LIMIT + 3 }, (_, index) => `C:\\a\\图${index}.png`);
    const plan = planDroppedPaths(many);
    expect(plan.items).toHaveLength(DROP_QUEUE_LIMIT);
    expect(plan.dropped).toBe(3);
  });
});

describe("浮球拖放：贴边与高亮复位", () => {
  it("贴边时先探头再接住：回执不许挂在半颗球旁边", () => {
    expect(dropSteps({ docked: "left", peekOut: false })).toEqual(["peek", "face", "receipt"]);
    // 已经整颗露出（或本来就没贴边）：不用再探一次。
    expect(dropSteps({ docked: "left", peekOut: true })).toEqual(["face", "receipt"]);
    expect(dropSteps({ docked: null, peekOut: false })).toEqual(["face", "receipt"]);
  });

  it("离开收不到 DragLeave：靠最后一次 DragOver 的时间自己兜回去", () => {
    expect(dropHoverStale({ lastOverAt: 1000, now: 1000 + DROP_HOVER_STALE_MS - 1, ended: false })).toBe(false);
    expect(dropHoverStale({ lastOverAt: 1000, now: 1000 + DROP_HOVER_STALE_MS, ended: false })).toBe(true);
    // 真的收到 Leave（别的拖法会给）时立刻复位，不用等超时。
    expect(dropHoverStale({ lastOverAt: 9000, now: 9100, ended: true })).toBe(true);
  });
});

describe("浮球拖放：整理成没成、走哪条路", () => {
  const ok = { enabled: true, available: true };

  it("编辑态优先：正在编辑某条任务时拖进来＝追加为该任务的附件，不新建不跳转", () => {
    expect(dropRoute({ editingTaskId: "t-1" })).toEqual({ mode: "append-attachment", taskId: "t-1" });
    // 报不到"正在编辑"就按没在编辑走新增页，不能猜一个任务往里塞。
    expect(dropRoute({ editingTaskId: null })).toEqual({ mode: "new-task" });
  });

  it("非图片文件只落附件并说明没送整理", () => {
    const outcome = dropOutcomeOf({ kind: "file", availability: ok });
    expect(outcome.status).toBe("attachment-only");
    expect(outcome.notice).toBe("文件先落附件，不走整理。");
    expect(outcome.notice).not.toContain("整理失败");
  });

  it("整理不可用的每一条理由都要写明未扣次数", () => {
    const cases = [
      dropOutcomeOf({ kind: "image", availability: null }),
      dropOutcomeOf({ kind: "image", availability: { enabled: false, available: true } }),
      dropOutcomeOf({ kind: "image", availability: { enabled: true, available: false, message: "官方体验次数已用完" } }),
      dropOutcomeOf({ kind: "image", availability: ok, error: "识别服务没回应" }),
      dropOutcomeOf({ kind: "image", availability: ok, timedOut: true }),
      dropOutcomeOf({ kind: "image", availability: ok, result: null }),
      dropOutcomeOf({ kind: "image", availability: ok, result: { kind: "empty", message: "图里没认出待办" } }),
    ];
    for (const outcome of cases) {
      expect(outcome.notice).toContain(DROP_UNCHARGED_SUFFIX);
      expect(outcome.notice).toContain("图片先落附件");
    }
    // 没登录也没自带 Key 这类理由由原生给话，界面沿用，不自己编一句"整理失败"。
    expect(dropOutcomeOf({ kind: "image", availability: { enabled: true, available: false, message: "请先登录并开通官方智能整理" } }).notice)
      .toContain("请先登录并开通官方智能整理");
  });

  it("只有 AI 成功才许说整理好了；本机读到的结果沿用原生那句", () => {
    const ai = dropOutcomeOf({ kind: "image", availability: ok, result: { kind: "ai", draft: { title: "回电话" } } });
    expect(ai.status).toBe("arranged");
    expect(ai.notice).not.toContain(DROP_UNCHARGED_SUFFIX);
    const local = dropOutcomeOf({ kind: "image", availability: ok, result: { kind: "local", draft: {}, message: "AI 没成，已用本机读到的内容填好" } });
    expect(local.status).toBe("local");
    expect(local.notice).toBe("AI 没成，已用本机读到的内容填好");
  });

  it("拖放结果切换到匹配的表情：成功积极，处理中专注，失败需要确认", () => {
    expect(dropResultFace({ status: "arranged", notice: "整理好了", draft: true })).toBe(DROP_SUCCESS_FACE);
    expect(dropResultFace({ status: "local", notice: "已填好", draft: true })).toBe(DROP_SUCCESS_FACE);
    expect(dropResultFace({ status: "attachment-only", notice: "已作为附件加入" })).toBe(DROP_SUCCESS_FACE);
    expect(dropResultFace({ status: "unavailable", reason: "没开", notice: "没开" })).toBe(DROP_FAILURE_FACE);
    expect(dropResultFace({ status: "failed", reason: "超时", notice: "整理失败" })).toBe(DROP_FAILURE_FACE);
    expect(DROP_PROCESS_FACE).toBe("25");
    expect(DROP_PROCESSING_NOTICE).toBe("整理中 ..");
    expect(faceFits(DROP_PROCESS_FACE, withContext(NEUTRAL_CONTEXT, { speaking: true }))).toBe(true);
  });

  it("回执一句话：多图先说排队，单图按此刻结论说", () => {
    expect(dropReceiptText({ images: 3, files: 0, total: 3 })).toBe("收到3张！");
    expect(dropReceiptText({ images: 0, files: 2, total: 2 })).toBe("收到2个！");
    expect(dropReceiptText({ images: 1, files: 0, total: 1 })).toBe("收到！");
    expect(dropReceiptText({ images: 0, files: 1, total: 1 })).toBe("收到！");
    // 还没送整理（outcome 为空）才是"接住了"这一句。
    expect(dropReceiptText({ images: 1, files: 0, total: 1, outcome: null })).toBe("收到！");
    const failed = dropOutcomeOf({ kind: "image", availability: ok, timedOut: true });
    expect(dropReceiptText({ images: 1, files: 0, total: 1, outcome: failed })).toBe("整理失败");
  });

  it("交给主窗口的那一份：附件、字段、右下角那句话一次带全", () => {
    const arranged = dropOutcomeOf({ kind: "image", availability: ok, result: { kind: "ai", draft: { title: "回电话" } } });
    const fresh = buildDropHandoff({
      requestId: 7, editingTaskId: null, attachmentId: "uuid.png", outcome: arranged,
      draft: { title: "回电话", dueAt: "2026-09-24T00:00:00+08:00" },
    });
    expect(fresh).toMatchObject({
      requestId: 7, mode: "new-task", taskId: null, attachmentPaths: ["uuid.png"], arranged: true,
    });
    expect(fresh.draft).toMatchObject({ title: "回电话" });
    expect(fresh.notice).toBe(arranged.notice);

    const editing = buildDropHandoff({
      requestId: 8, editingTaskId: "t-1", attachmentId: "uuid2.png",
      outcome: dropOutcomeOf({ kind: "image", availability: ok, error: "识别没成" }),
    });
    expect(editing.mode).toBe("append-attachment");
    expect(editing.taskId).toBe("t-1");
    // 没整理成功就不许带字段过去，免得把用户正在输入的草稿盖掉。
    expect(editing.draft).toBeNull();
    expect(editing.arranged).toBe(false);
    expect(editing.notice).toContain(DROP_UNCHARGED_SUFFIX);
  });

  it("落放专属表情是一张能说话、能谢幕的脸，不许是睡脸也不许是一次性脉冲态", () => {
    // 回执挂在球上时上下文是 speaking；贴边探头后 docked 已释放，所以不带 docked。
    expect(faceFits(DROP_FACE, withContext(NEUTRAL_CONTEXT, { speaking: true }))).toBe(true);
    expect(PULSE_FACES).not.toContain(DROP_FACE);
    expect(SLEEPING_FACES).not.toContain(DROP_FACE);
  });

  it("拖进来那一句只说接得住：还没松手，不许提前说收进附件或整理过", () => {
    expect(DROP_HOVER_NOTICE).toBe("让我试试");
    for (const forbidden of ["已作为附件", "已落入附件", "整理", "未扣次数", "收到"]) {
      expect(DROP_HOVER_NOTICE).not.toContain(forbidden);
    }
    // 这句的寿命就是那根兜底弦：没有 DragOver 之后它和脸一起落回去，不留尾巴。
    expect(DROP_LEAD_HOLD_MS).toBeGreaterThan(0);
  });

  it("编辑态那句不承诺\"点开确认\"；失败那句无论如何留着未扣次数", () => {
    const ok = { enabled: true, available: true };
    const arranged = dropOutcomeOf({ kind: "image", availability: ok, result: { kind: "ai", draft: { title: "回电话" } } });
    // 编辑态只挂进草稿（不落盘），所以这句必须把"保存这条才留下"说出口：
    // 用户取消编辑时那张图就留在附件箱里，念成"已经加到这条待办上"是假话。
    expect(dropSpokenNotice(arranged, "append-attachment")).toBe("附件已添加，请保存");
    expect(dropSpokenNotice(arranged, "append-attachment")).toContain("保存");
    expect(dropSpokenNotice(arranged, "append-attachment")).not.toContain("点开确认");
    // 新增页那条路一个字都不改（作者已经验收过的话术）。
    expect(dropSpokenNotice(arranged, "new-task")).toBe(arranged.notice);
    // 本机读到的结果同样不许念成"点开确认"：编辑态根本没跳转。
    const local = dropOutcomeOf({ kind: "image", availability: ok, result: { kind: "local", draft: {}, message: "AI 没成，已用本机读到的内容填好" } });
    expect(dropSpokenNotice(local, "append-attachment")).not.toContain("点开确认");
    // 失败与"没送整理"那两句在两条路上都是原话：本来就写着附件落好了。
    const failed = dropOutcomeOf({ kind: "image", availability: ok, timedOut: true });
    expect(dropSpokenNotice(failed, "append-attachment")).toBe(failed.notice);
    expect(dropSpokenNotice(failed, "append-attachment")).toContain(DROP_UNCHARGED_SUFFIX);
    const justFile = dropOutcomeOf({ kind: "file", availability: ok });
    expect(dropSpokenNotice(justFile, "append-attachment")).toBe(justFile.notice);
  });

  it("球上念的与交给主窗口的是同一句（两处话术不许各说一套）", () => {
    const arranged = dropOutcomeOf({ kind: "image", availability: { enabled: true, available: true }, result: { kind: "ai", draft: { title: "回电话" } } });
    const editing = buildDropHandoff({ requestId: 1, editingTaskId: "t-9", attachmentId: "a.png", outcome: arranged });
    expect(editing.notice).toBe(dropSpokenNotice(arranged, "append-attachment"));
    const fresh = buildDropHandoff({ requestId: 2, editingTaskId: null, attachmentId: "a.png", outcome: arranged });
    expect(fresh.notice).toBe(arranged.notice);
  });

  it("主窗口没回音那句：说清「没落地、下一步怎么办」，且不假称未扣次数", () => {
    expect(dropUnconfirmedNotice("new-task")).toBe("附件未添加");
    expect(dropUnconfirmedNotice("append-attachment")).toBe("附件未添加");
    for (const mode of ["new-task", "append-attachment"] as const) {
      // 整理成功那一张已经扣过次了，这一句再说"本次未扣次数"就是假话。
      expect(dropUnconfirmedNotice(mode)).not.toContain(DROP_UNCHARGED_SUFFIX);
    }
    // 等回音的这段时间必须比"贴边探头落定"长，否则球还没探出来就判它没接住。
    expect(DROP_HANDOFF_ACK_TIMEOUT_MS).toBeGreaterThan(DROP_PEEK_SETTLE_MS);
    expect(DROP_HANDOFF_ACK_TIMEOUT_MS).toBeLessThan(DROP_RECEIPT_HOLD_MS);
  });

  it("文件没收进附件时不许说\"已作为附件加入\"", () => {
    expect(storedFailed(undefined)).toBe("这个文件没能收进附件");
    expect(storedFailed({ path: doc, name: "合同.pdf", stored: null, id: null, error: "附件超过 64 MB" })).toBe("附件超过 64 MB");
    expect(storedFailed({ path: doc, name: "合同.pdf", stored: "file", id: "uuid.pdf", error: null })).toBeNull();
  });
});
