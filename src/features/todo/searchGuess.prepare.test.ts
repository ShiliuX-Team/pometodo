/**
 * 装脑子（本机语义模型下载）这一块的接线钉测。
 *
 * 三件事各钉一条：
 * 1. 那一格什么时候说什么话——默认什么都不说，只有「小沫 + 开关开 + 此刻在搜 + 本机没模型」才说一次；
 * 2. 那次下载由**宿主在程序启动时**起（不再等用户搜一次），且只有小沫浮球会起，仍守一个进程只起一次；
 * 3. 原生状态映射绝不让界面抛错（命令没注册／断网都只回「什么都不显示」），文案简体、口语、不写逗号。
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  GUESS_HINT_PREPARING,
  GUESS_HINT_PREPARE_FAILED,
  SETTINGS_HINT_FAILED,
  SETTINGS_HINT_PREPARING,
  modelStatusHint,
  prepareNoteFor,
  type PrepareNoteInput,
} from "./searchGuess";
import { createSemanticModelServices, type SemanticModelState } from "../../native/semanticServices";

const repoOf = (relative: string) =>
  readFileSync(join(fileURLToPath(new URL("../../../", import.meta.url)), relative), "utf8");

const base: PrepareNoteInput = {
  allowed: true,
  settingOn: true,
  searching: true,
  modelReady: false,
  phase: "preparing",
};

describe("那一格只在缺模型的时候说话", () => {
  it("下载中：一句准备中的话，用已经定稿的灰字语气（settled）", () => {
    expect(prepareNoteFor(base)).toEqual({ tone: "settled", text: GUESS_HINT_PREPARING });
    expect(prepareNoteFor({ ...base, phase: "failed" })).toEqual({ tone: "settled", text: GUESS_HINT_PREPARE_FAILED });
  });

  it("模型已经就绪／还没开始下／根本没在搜：那一行整个不出现", () => {
    expect(prepareNoteFor({ ...base, modelReady: true })).toBeNull();
    expect(prepareNoteFor({ ...base, phase: "none" })).toBeNull();
    expect(prepareNoteFor({ ...base, phase: "ready" })).toBeNull();
    expect(prepareNoteFor({ ...base, searching: false })).toBeNull();
  });

  it("经典浮球或关掉开关：那一格没有对象可说，整行不出现", () => {
    expect(prepareNoteFor({ ...base, allowed: false })).toBeNull();
    expect(prepareNoteFor({ ...base, settingOn: false })).toBeNull();
  });
});

describe("装脑子改在程序启动时悄悄起（不再等用户搜一次）", () => {
  const shell = repoOf("src/app/AppShell.tsx");

  it("归属判定全工程只有这一处：小沫才有这次下载，经典浮球一个字节都不下", () => {
    expect(shell.match(/floatingBallSkin === "xiaomo"/g)).toHaveLength(1);
    expect(shell).toContain('const searchGuessAllowed = info?.semanticSearchAvailable === true && info?.floatingBallSkin === "xiaomo";');
    const block = shell.slice(shell.indexOf("// 悄悄装脑子"), shell.indexOf("// 设置保存后先占位新版本"));
    // 起不起只看这一条归属判定与本机状态，不另建第二道开关。
    expect(block).toContain("if (!semanticStatusRead || !searchGuessAllowed) return;");
    expect(block).toContain('if (semanticModel.modelReady || semanticModel.phase !== "none") return;');
    expect(block).toContain("startSemanticPrepare();");
    // 这一次不依赖用户搜索：触发条件里没有 searching、也没有待办页的 active。
    expect(block).not.toMatch(/searching|active/);
  });

  it("「一个进程只起一次」还是原来那条守卫，且开机先读一次状态再决定", () => {
    expect(shell).toContain("if (semanticPrepareStartedRef.current) return;");
    // 状态没读回来之前不起：早就装好的机器不该被再起一次下载（读失败也算回过，仍会起）。
    expect(shell.match(/setSemanticStatusRead\(true\)/g)).toHaveLength(2);
  });

  it("待办页不再持有这个触发口：整条前端只剩宿主这一处起下载", () => {
    expect(shell).not.toContain("onSemanticPrepare");
    expect(repoOf("src/features/todo/TodoPage.tsx")).not.toContain("onSemanticPrepare");
  });
});

describe("设置页那一行的状态", () => {
  it("就绪／还没读回状态都没什么可说，沿用原来那句能力说明", () => {
    expect(modelStatusHint("ready")).toBeNull();
    // 「搜一次就会自己开始」那句随行为一起删了：启动就在装，没有「还没开始装」这一态。
    expect(modelStatusHint("none")).toBeNull();
    const guess = repoOf("src/features/todo/searchGuess.ts");
    expect(guess).not.toContain("SETTINGS_HINT_WAITING");
    expect(guess).not.toContain("小沫还没开始装脑子");
    expect(modelStatusHint("preparing")).toBe(SETTINGS_HINT_PREPARING);
    expect(modelStatusHint("failed")).toBe(SETTINGS_HINT_FAILED);
    const section = repoOf("src/features/settings/components/FloatingBallSection.tsx");
    // 空状态（浏览器预览、别的会话）回落到原说明：这一行不会因为缺参数就少字。
    expect(section).toContain('searchGuessModelPhase ?? "ready"');
    expect(section).toContain('?? "让小沫猜一猜你要找啥"');
    // 模型状态不会再加一张角标；当前四行小沫专属项含线框模式。
    expect(section.match(/xiaomoBadge/g)).toHaveLength(4);
  });
});

describe("原生状态映射：任何失败都不许把界面弄崩", () => {
  const empty: SemanticModelState = { phase: "none", reason: null, modelReady: false };
  /** 假的原生入口：形状与 Rust 的 `json!` 对齐，界面前后拿到的都是收好的四态。 */
  const fakeInvoke = (value: unknown, calls?: string[]) =>
    ((async (command: string) => {
      calls?.push(command);
      return value;
    }) as unknown) as Parameters<typeof createSemanticModelServices>[0];
  const throwingInvoke = (async () => {
    throw new Error("no matching command pometodo_semantic_prepare");
  }) as unknown as Parameters<typeof createSemanticModelServices>[0];

  it("四态与失败原因都带回来；未知取值塌回「什么都不显示」", async () => {
    const seen: string[] = [];
    const services = createSemanticModelServices(
      fakeInvoke({ prepareState: "failed", prepareReason: "model.onnx 校验没过", modelReady: false }, seen),
    );
    expect(await services.prepare()).toEqual({
      phase: "failed",
      reason: "model.onnx 校验没过",
      modelReady: false,
    });
    expect(seen).toEqual(["pometodo_semantic_prepare"]);
    expect(await createSemanticModelServices(fakeInvoke({ modelReady: true })).read())
      .toEqual({ phase: "ready", reason: null, modelReady: true });
    // 老版本原生、命令未注册、返回不是对象：一律塌成「不知道」，界面于是什么都不多说。
    expect(await createSemanticModelServices(fakeInvoke({ prepareState: "别的值" })).read())
      .toEqual(empty);
    expect(await createSemanticModelServices(fakeInvoke(null)).read()).toEqual(empty);
  });

  it("命令未注册／原生报错：read 只是回「不知道」，不 reject", async () => {
    expect(await createSemanticModelServices(throwingInvoke).read()).toEqual(empty);
  });

  it("prepare 失败时退回去读一次状态（原因以状态命令为准，不显「未知错误」）", async () => {
    const calls: string[] = [];
    // 第一条命令炸掉（断网），第二条（查状态）才带着真正的原因回来。
    const flakyInvoke = ((async (command: string) => {
      calls.push(command);
      if (command === "pometodo_semantic_prepare") throw new Error("断网");
      return { modelReady: false, prepareState: "failed", prepareReason: "拿不到模型清单 检查网络" };
    }) as unknown) as Parameters<typeof createSemanticModelServices>[0];
    const services = createSemanticModelServices(flakyInvoke);
    expect(await services.prepare()).toEqual({
      phase: "failed",
      reason: "拿不到模型清单 检查网络",
      modelReady: false,
    });
    expect(calls).toEqual(["pometodo_semantic_prepare", "pometodo_semantic_status"]);
  });
});

describe("文案风格与判据边界", () => {
  it("三句装脑子文案都是简体口语、不含逗号也不含句号", () => {
    for (const text of [GUESS_HINT_PREPARING, GUESS_HINT_PREPARE_FAILED, SETTINGS_HINT_FAILED]) {
      expect(text).toBeTruthy();
      expect(text).not.toMatch(/[，,。；;]/);
      // 与三态定稿同一套省略号风格：不出现英文三点。
      expect(text).not.toContain("...");
    }
    expect(GUESS_HINT_PREPARING).toContain("35 兆");
  });

  it("判据的数字一个都没抄进界面（那三个阈值已经整条删除，也不许再抄回来）", () => {
    for (const file of [
      "src/features/todo/searchGuess.ts",
      "src/features/todo/TodoPage.tsx",
      "src/native/semanticServices.ts",
      "src/features/settings/components/FloatingBallSection.tsx",
    ]) {
      const text = repoOf(file);
      for (const value of ["2.94", "0.015", "0.60"]) {
        expect(text).not.toContain(value);
      }
    }
  });

  it("正式宿主三个旧 IPC 只接停用响应，不再注册引擎或下载入口", () => {
    const lib = repoOf("src-tauri/src/lib.rs");
    for (const command of ["search", "status", "prepare"]) {
      expect(lib.match(new RegExp(`semantic_unavailable::pometodo_semantic_${command}`, "g"))).toHaveLength(1);
    }
    expect(lib).not.toMatch(/semantic(?:_assets)?::pometodo_semantic_/);
    const unavailable = repoOf("src-tauri/src/semantic_unavailable.rs");
    expect(unavailable).toContain("const AVAILABLE: bool = false;");
    expect(unavailable).toMatch(/pub fn pometodo_semantic_status\(\)/);
    expect(unavailable).toMatch(/pub fn pometodo_semantic_prepare\(\)/);
    expect(unavailable).toMatch(/pub fn pometodo_semantic_search\(query: String\)/);
    expect(unavailable).toContain("按意思搜索暂时停用，请使用普通关键词搜索");
  });
});
