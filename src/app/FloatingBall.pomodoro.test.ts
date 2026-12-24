import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as pomodoro from "./pomodoro";
import { speechAllowed, speechWins } from "./xiaoqi/speech";
import { feedbackText } from "../components/feedbackText";

// 只执行组件中的真实番茄钟闭包，替换窗口/状态写入边界；不依赖原生窗口或真实本机资料。
const source = ts.createSourceFile("FloatingBall.tsx", readFileSync(new URL("./FloatingBall.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const functions = new Map<string, ts.FunctionDeclaration>();
const effects: ts.CallExpression[] = [];
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node);
  if (ts.isCallExpression(node) && node.expression.getText(source) === "useEffect") effects.push(node);
  ts.forEachChild(node, visit);
}
visit(source);
function execute<T>(code: string, bindings: Record<string, unknown>): T {
  const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  return new Function(...Object.keys(bindings), js)(...Object.values(bindings)) as T;
}
function effect(dependency: string, bindings: Record<string, unknown>) {
  const node = [...effects].reverse().find(candidate => candidate.arguments[1]?.getText(source) === `[${dependency}]`);
  if (!node) throw new Error(`缺少 ${dependency} effect`);
  execute(`return (${node.arguments[0].getText(source)})();`, bindings);
}
function handlers(skin: "classic" | "xiaomo", initial: pomodoro.PomodoroState | null = null) {
  const pomodoroRef = { current: initial };
  const skinRef = { current: skin };
  const demoRef = { current: null as object | null };
  const setPomodoroPicking = vi.fn();
  const expand = vi.fn().mockResolvedValue(undefined);
  const collapse = vi.fn();
  const setPomodoro = vi.fn((next: pomodoro.PomodoroState) => { pomodoroRef.current = next; });
  const names = ["xiaomoPomodoro", "advancePomodoro", "pickPomodoroMinutes", "stopPomodoroNow", "pomodoroMinutesDone"];
  const declarations = names.flatMap(name => functions.has(name) ? [functions.get(name)!.getText(source)] : []).join("\n");
  const actions = execute<{ advancePomodoro(): void; pickPomodoroMinutes(minutes: number): void; stopPomodoroNow(): void }>(
    `${declarations}\nreturn { advancePomodoro, pickPomodoroMinutes, stopPomodoroNow };`,
    { ...pomodoro, IDLE_POMODORO: pomodoro.IDLE, advancePomodoroState: pomodoro.advance, stopPomodoro: pomodoro.stop,
      pomodoroRef, skinRef, demoRef, canUseXiaoMo: () => true, setPomodoroPicking, expand, collapse, setPomodoro, sayReply: vi.fn() },
  );
  return { ...actions, pomodoroRef, skinRef, demoRef, setPomodoroPicking, expand, collapse, setPomodoro };
}

afterEach(() => vi.useRealTimers());

describe("经典与小沫共用番茄钟", () => {
  it.each(["classic", "xiaomo"] as const)("%s 演示时忽略真实开始指令，不打开选时长", skin => {
    const clock = handlers(skin);
    clock.demoRef.current = {};
    clock.advancePomodoro();
    expect(clock.setPomodoroPicking).not.toHaveBeenCalled();
    expect(clock.expand).not.toHaveBeenCalled();
    expect(clock.setPomodoro).not.toHaveBeenCalled();
  });

  it.each(["classic", "xiaomo"] as const)("%s 演示时忽略真实暂停和退出指令，保留计时记录", skin => {
    const running = pomodoro.startFocus(pomodoro.IDLE, Date.now(), 25);
    const clock = handlers(skin, running);
    clock.demoRef.current = {};
    clock.advancePomodoro();
    clock.stopPomodoroNow();
    expect(clock.setPomodoro).not.toHaveBeenCalled();
    expect(clock.pomodoroRef.current).toBe(running);
  });

  it("经典可打开选时长并按所选档位开始", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-08T10:00:00+08:00"));
    const clock = handlers("classic");
    clock.advancePomodoro();
    expect(clock.setPomodoroPicking).toHaveBeenCalledWith(true);
    expect(clock.expand).toHaveBeenCalledWith(false);
    clock.pickPomodoroMinutes(40);
    expect(clock.pomodoroRef.current).toMatchObject({ phase: "focus", focusMinutes: 40, endAt: Date.now() + 40 * 60_000 });
    expect(clock.collapse).toHaveBeenCalledOnce();
  });

  it("小沫开始后切到经典仍可暂停、继续和退出，计时记录保持同一份", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-08T10:00:00+08:00"));
    const clock = handlers("xiaomo");
    clock.pickPomodoroMinutes(25);
    vi.setSystemTime(Date.now() + 5 * 60_000);
    clock.skinRef.current = "classic";
    clock.advancePomodoro();
    expect(clock.pomodoroRef.current).toMatchObject({ phase: "focus", pausedLeftMs: 20 * 60_000, endAt: null });
    clock.advancePomodoro();
    expect(clock.pomodoroRef.current).toMatchObject({ phase: "focus", pausedLeftMs: null, endAt: Date.now() + 20 * 60_000 });
    clock.stopPomodoroNow();
    expect(clock.pomodoroRef.current).toMatchObject({ phase: "idle", endAt: null, focusMsToday: 5 * 60_000 });
  });

  it("经典到点仍展开提醒卡且不抢焦点，重复重算不再弹一次", () => {
    const now = Date.now();
    const state = pomodoro.startFocus(pomodoro.IDLE, now - 5 * 60_000, 5);
    const expand = vi.fn();
    const lastPomodoroDue = { current: null };
    const bindings = { ...pomodoro, pomodoro: state, skinRef: { current: "classic" }, demoRef: { current: null }, lastPomodoroDue,
      requestFace: vi.fn(), ALARM_FACE: "20", setNudge: vi.fn(), sayReply: vi.fn(), expand };
    effect("pomodoro", bindings);
    effect("pomodoro", bindings);
    expect(expand).toHaveBeenCalledExactlyOnceWith(false);
    expect(lastPomodoroDue.current).toBe("break");
  });

  it.each([
    { mode: true, edgeHide: true, expected: pomodoro.EDGE_HIDE_STUCK_ON },
    { mode: false, edgeHide: false, expected: pomodoro.EDGE_HIDE_STUCK_OFF },
  ])("经典贴边设置失败有可见错误出口：$expected", async ({ mode, edgeHide, expected }) => {
    const setError = vi.fn();
    const expand = vi.fn();
    const helper = functions.get("reportPomodoroError")?.getText(source) ?? "";
    const dependencies = { ...pomodoro, pomodoroMode: mode, focusOwnsEdgeHide: { current: !mode }, edgeHideRef: { current: edgeHide },
      writeEdgeHideMemory: vi.fn(), readEdgeHideMemory: () => true, setEdgeHideSetting: vi.fn().mockRejectedValue(new Error("隔离失败")),
      skinRef: { current: "classic" }, setError, expand, sayReply: vi.fn(), PROACTIVE_NOTICE_MS: 5000 };
    const callback = effects.find(candidate => candidate.arguments[1]?.getText(source) === "[pomodoroMode]")!;
    execute(`${helper}\nreturn (${callback.arguments[0].getText(source)})();`, dependencies);
    await Promise.resolve();
    expect(setError).toHaveBeenCalledWith(expected);
    expect(expand).toHaveBeenCalledWith(false);
  });

  it("经典仍屏蔽全部小沫气泡，包括错误话语", () => {
    const setSpeech = vi.fn();
    const say = execute<(purpose: string) => boolean>(`${functions.get("say")!.getText(source)}\nreturn purpose => say("reply", "隔离提示", null, purpose);`, {
      speechAllowed, speechWins, feedbackText, talkRef: { current: true }, skinRef: { current: "classic" },
      speechRef: { current: null }, speechTimer: { current: null }, setSpeech,
    });
    for (const purpose of ["interaction", "instruction", "error"]) expect(say(purpose)).toBe(false);
    expect(setSpeech).not.toHaveBeenCalled();
  });
});
