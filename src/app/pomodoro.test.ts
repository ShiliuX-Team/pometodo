import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOCUS_MINUTES, FOCUS_STEPS, LONG_BREAK_MINUTES,
  ROUNDS_BEFORE_LONG_BREAK, SHORT_BREAK_MINUTES,
  advance, advanceKind, awaitingOf, beginBreak, beginFocusAgain, breakKindAfter, displayMinutes,
  farewellLine, hoverLine, isDue, load, localDay, menuLabel, NO_DOCK_LINE, pause, remainingMs, resume,
  rolledOver, save, segmentMinutes, settle, skip, startFocus, stop, todayFocusMinutes,
  transitionLine, IDLE, parseFocusInput, CUSTOM_FOCUS_MAX_MINUTES,
} from "./pomodoro";

const MIN = 60_000;
const T0 = 1_780_000_000_000;

it("专注时拦球的那句话照作者原话钉住（改了就是改他的文案）", () => {
  expect(NO_DOCK_LINE).toBe("专注时暂不贴边");
});

describe("番茄钟状态机", () => {
  it("时长档位封顶 60 分钟，全是两位数", () => {
    expect(FOCUS_STEPS).toEqual([5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]);
    // 球心只放得下两个数字，所以任何一档都不能超过 60
    expect(Math.max(...FOCUS_STEPS)).toBeLessThanOrEqual(60);
  });

  it("刚开始显示整档，最后一分钟显示 1 而不是 0", () => {
    const s = startFocus(IDLE, T0, 25);
    expect(displayMinutes(s, T0)).toBe(25);
    expect(displayMinutes(s, T0 + 24 * MIN)).toBe(1);
    expect(displayMinutes(s, T0 + 25 * MIN)).toBe(0);
  });

  it("球被遮住半天后回来，数字按真实剩余回正（不许按秒递减）", () => {
    const s = startFocus(IDLE, T0, 25);
    // 冻结 10 分钟没有任何 tick，醒来第一次取数就该是 15
    expect(displayMinutes(s, T0 + 10 * MIN)).toBe(15);
    expect(remainingMs(s, T0 + 10 * MIN)).toBe(15 * MIN);
  });

  it("睡过点：停在等用户点，把跑掉的记进今天，不自动开下一段", () => {
    const s = startFocus(IDLE, T0, 25);
    const after = settle(s, T0 + 40 * MIN);
    expect(isDue(after, T0 + 40 * MIN)).toBe(true);
    expect(awaitingOf(after, T0 + 40 * MIN)).toBe("break");
    expect(todayFocusMinutes(after, T0 + 40 * MIN)).toBe(25);
    // 还没进休息：休息要用户点，或到点提醒行上点「开始休息」
    expect(after.phase).toBe("focus");
    // 再睡一觉也不会重复记账
    expect(todayFocusMinutes(settle(after, T0 + 90 * MIN), T0 + 90 * MIN)).toBe(25);
  });

  it("暂停冻住、继续按剩余重排结束时间", () => {
    const s = startFocus(IDLE, T0, 25);
    const p = pause(s, T0 + 5 * MIN);
    expect(p.endAt).toBeNull();
    expect(p.pausedLeftMs).toBe(20 * MIN);
    expect(displayMinutes(p, T0 + 99 * MIN)).toBe(20);
    const r = resume(p, T0 + 100 * MIN);
    expect(r.endAt).toBe(T0 + 100 * MIN + 20 * MIN);
    expect(r.pausedLeftMs).toBeNull();
  });

  it("跳过专注：不进休息、轮次不涨、跑掉的那几分钟照样记账", () => {
    const s = startFocus(IDLE, T0, 25);
    const sk = skip(s, T0 + 8 * MIN);
    expect(sk.phase).toBe("idle");
    expect(sk.roundsDone).toBe(0);
    expect(todayFocusMinutes(sk, T0 + 8 * MIN)).toBe(8);
  });

  it("满 4 段专注才来一次长歇", () => {
    let s = startFocus(IDLE, T0, 25);
    const kinds: string[] = [];
    for (let i = 0; i < ROUNDS_BEFORE_LONG_BREAK; i++) {
      kinds.push(breakKindAfter(s));
      s = beginFocusAgain(beginBreak(s, s.endAt! + MIN), s.endAt! + MIN);
    }
    expect(kinds).toEqual(["short", "short", "short", "long"]);
  });

  it("休息到点等的是「继续专注」，跳过休息直接开下一段", () => {
    const b = beginBreak(startFocus(IDLE, T0, 25), T0 + 25 * MIN);
    expect(b.phase).toBe("break");
    expect(segmentMinutes(b)).toBe(SHORT_BREAK_MINUTES);
    const due = settle(b, T0 + 30 * MIN);
    expect(awaitingOf(due, T0 + 30 * MIN)).toBe("focus");
    const next = beginFocusAgain(b, T0 + 30 * MIN);
    expect(next.phase).toBe("focus");
    // 关键一条：进过休息之后，下一段专注仍是用户挑的那 25 分钟，不是休息的 5 分钟
    expect(next.focusMinutes).toBe(25);
    expect(next.endAt).toBe(T0 + 30 * MIN + 25 * MIN);
    expect(next.roundsDone).toBe(1);
    expect(skip(b, T0 + 28 * MIN).phase).toBe("focus");
  });

  it("长歇用 15 分钟", () => {
    let s = startFocus(IDLE, T0, 25);
    for (let i = 0; i < 3; i++) s = beginFocusAgain(beginBreak(s, s.endAt! + MIN), s.endAt! + MIN);
    const long = beginBreak(s, s.endAt! + MIN);
    expect(long.breakKind).toBe("long");
    expect(segmentMinutes(long)).toBe(LONG_BREAK_MINUTES);
  });

  it("档位表就是那 12 档：封顶 60、全两位数", () => {
    expect(FOCUS_STEPS).toEqual([5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]);
    expect(Math.max(...FOCUS_STEPS)).toBeLessThanOrEqual(60);
    // 12 档之外可以自定义（1 分钟～12 小时，10-09 起）；超出范围的进不来
    expect(startFocus(IDLE, T0, 77).focusMinutes).toBe(77);
    expect(startFocus(IDLE, T0, 721).focusMinutes).toBe(DEFAULT_FOCUS_MINUTES);
    expect(startFocus(IDLE, T0, 2.5).focusMinutes).toBe(DEFAULT_FOCUS_MINUTES);
  });

  it("右键菜单那一句跟着状态变字，空闲时只写「开始专注」", () => {
    const idle = load(null, T0);
    expect(menuLabel(idle, T0)).toBe("开始专注");
    const running = startFocus(idle, T0, 45);
    expect(menuLabel(running, T0 + MIN)).toBe("暂停");
    expect(menuLabel(pause(running, T0 + MIN), T0 + MIN)).toBe("继续专注");
    expect(menuLabel(settle(running, T0 + 45 * MIN), T0 + 45 * MIN)).toBe("开始休息");
    const rest = beginBreak(running, T0 + 45 * MIN);
    expect(menuLabel(rest, T0 + 46 * MIN)).toBe("跳过休息");
    expect(menuLabel(settle(rest, T0 + 50 * MIN), T0 + 50 * MIN)).toBe("继续专注");
  });

  it("那颗键落到哪个场景，由同一处判定说：空闲＝先选时长", () => {
    const idle = load(null, T0);
    expect(advanceKind(idle, T0)).toBe("pick");
    expect(advance(idle, T0)).toBe(idle); // 不在这里偷偷开跑
    const running = startFocus(idle, T0, 30);
    expect(advanceKind(running, T0 + MIN)).toBe("pause");
    expect(advanceKind(pause(running, T0 + MIN), T0 + MIN)).toBe("resume");
    expect(advanceKind(settle(running, T0 + 30 * MIN), T0 + 30 * MIN)).toBe("break-start");
    const rest = beginBreak(running, T0 + 30 * MIN);
    expect(advanceKind(rest, T0 + 31 * MIN)).toBe("break-skip");
    expect(advanceKind(settle(rest, T0 + 35 * MIN), T0 + 35 * MIN)).toBe("start");
  });

  it("每个场景回的那句话都带得上当前这件事", () => {
    const running = startFocus(IDLE, T0, 30);
    expect(transitionLine("start", running, T0)).toBe("");
    expect(transitionLine("pause", pause(running, T0 + MIN), T0 + MIN)).toBe("缓口气");
    expect(transitionLine("resume", running, T0 + 5 * MIN)).toBe("来吧继续！");
    const rest = beginBreak(running, T0 + 30 * MIN);
    expect(transitionLine("break-start", rest, T0 + 30 * MIN)).toBe("歇会再说");
    expect(transitionLine("break-skip", rest, T0 + 31 * MIN)).toBe("来吧继续！");
    expect(transitionLine("focus-done", running, T0 + 30 * MIN)).toBe("歇会再说");
    expect(transitionLine("break-done", rest, T0 + 35 * MIN)).toBe("继续吧");
  });

  it("菜单那颗键按下去：一颗键走完整一轮，不会自己开下一段专注", () => {
    let s = advance(startFocus(IDLE, T0, 25), T0 + MIN);
    expect(s.pausedLeftMs).toBe(24 * MIN);
    s = advance(s, T0 + MIN);
    expect(s.endAt).toBe(T0 + MIN + 24 * MIN);
    s = advance(settle(s, T0 + 25 * MIN), T0 + 25 * MIN);
    expect(s.phase).toBe("break");
    expect(s.roundsDone).toBe(1);
    // 休息到点再按一次＝开始下一段；中间没有任何自动衔接
    s = advance(settle(s, T0 + 30 * MIN), T0 + 30 * MIN);
    expect(s.phase).toBe("focus");
    expect(s.focusMinutes).toBe(25);
    // 一直按到想收手：跳过休息回到专注，再按一次暂停、再按结束态可回到空闲
    s = skip(s, T0 + 31 * MIN);
    expect(s.phase).toBe("idle");
    // 上一段专注跑掉的这 1 分钟照样记账：25（第一段）+ 1
    expect(todayFocusMinutes(s, T0 + 31 * MIN)).toBe(26);
  });

  it("跨天把今天累计归零，其他状态照旧", () => {
    const s = settle(startFocus(IDLE, T0, 25), T0 + 25 * MIN);
    expect(todayFocusMinutes(s, T0 + 25 * MIN)).toBe(25);
    const nextDay = rolledOver(s, T0 + 25 * MIN + 24 * 60 * MIN);
    expect(nextDay.day).toBe(localDay(T0 + 25 * MIN + 24 * 60 * MIN));
    expect(nextDay.focusMsToday).toBe(0);
  });

  it("结束一轮：清零轮次、留住今天累计", () => {
    const s = settle(startFocus(IDLE, T0, 25), T0 + 25 * MIN);
    const st = stop(s, T0 + 25 * MIN);
    expect(st.phase).toBe("idle");
    expect(st.roundsDone).toBe(0);
    expect(st.endAt).toBeNull();
    expect(todayFocusMinutes(st, T0 + 25 * MIN)).toBe(25);
  });

  it("存进去再读出来，跑着的那一段不丢", () => {
    const s = startFocus(IDLE, T0, 45);
    const back = load(save(s), T0 + 5 * MIN);
    expect(back.phase).toBe("focus");
    expect(back.focusMinutes).toBe(45);
    expect(displayMinutes(back, T0 + 5 * MIN)).toBe(40);
  });

  it("读坏了一律回空闲，但今天累计能留就留", () => {
    expect(load(null, T0).phase).toBe("idle");
    expect(load("{坏掉的", T0).phase).toBe("idle");
    expect(load(JSON.stringify({ phase: "focus", minutes: 999 }), T0).phase).toBe("idle");
    expect(load(JSON.stringify({ phase: "nonsense" }), T0).phase).toBe("idle");
    const dirty = load(JSON.stringify({
      phase: "focus", minutes: 25, endAt: null, pausedLeftMs: null, focusMsToday: 12 * MIN,
    }), T0);
    expect(dirty.phase).toBe("idle");
    expect(todayFocusMinutes(dirty, T0)).toBe(12);
  });

  it("档位读不到合法值就回默认 25，脏数据回空闲", () => {
    const bad = load(JSON.stringify({ phase: "focus", focusMinutes: 9999, endAt: T0 + MIN }), T0);
    expect(bad.focusMinutes).toBe(25);
    expect(load(JSON.stringify({ phase: "focus", focusMinutes: 77, endAt: T0 + MIN }), T0).focusMinutes).toBe(77);
    const idle = load(JSON.stringify({ phase: "idle", focusMinutes: 45 }), T0);
    expect(idle.phase).toBe("idle");
    expect(idle.focusMinutes).toBe(45);
  });

  it("悬停那句话：跑着的时候只讲番茄钟，空闲时交回平时那句", () => {
    expect(hoverLine(null, T0)).toBeNull();
    expect(hoverLine(load(null, T0), T0)).toBeNull();
    const running = startFocus(IDLE, T0, 30);
    expect(hoverLine(running, T0 + 5 * MIN)).toBe("专心点！");
    expect(hoverLine(pause(running, T0 + 5 * MIN), T0 + 5 * MIN)).toBe("缓口气");
    const rest = beginBreak(running, T0 + 30 * MIN);
    expect(hoverLine(rest, T0 + 31 * MIN)).toBe("歇就好好歇");
    expect(hoverLine(settle(running, T0 + 30 * MIN), T0 + 30 * MIN)).toBe("歇会再说");
    expect(hoverLine(settle(rest, T0 + 35 * MIN), T0 + 35 * MIN)).toBe("继续吧");
  });

  it("收工那一句按今天真的做了多少来说，不空喊", () => {
    expect(farewellLine(0, 0)).toBe("到这吧先");
    expect(farewellLine(0, 12)).toBe("到这吧先");
    expect(farewellLine(1, 25)).toBe("到这吧先");
    expect(farewellLine(2, 55)).toBe("到这吧先");
    expect(farewellLine(4, 100)).toBe("到这吧先");
  });

  it("「今天到这」把最后那一段记全再收：轮次清零但累计留住", () => {
    const rest = beginBreak(startFocus(IDLE, T0, 25), T0 + 25 * MIN);
    const done = settle(rest, T0 + 30 * MIN);
    const stopped = stop(done, T0 + 30 * MIN);
    expect(stopped.phase).toBe("idle");
    expect(stopped.roundsDone).toBe(0);
    // 收工话术读的是结束前的轮次 + 前后较大的分钟数
    expect(farewellLine(done.roundsDone, Math.max(
      todayFocusMinutes(done, T0 + 30 * MIN), todayFocusMinutes(stopped, T0 + 30 * MIN)))).toBe("到这吧先");
  });
});

describe("自定义专注时长（群友要 8 小时倒计时）", () => {
  it("纯数字按分钟，带小时单位按小时；读不懂或超范围返回 null", () => {
    expect(parseFocusInput("90")).toBe(90);
    expect(parseFocusInput(" 8小时 ")).toBe(480);
    expect(parseFocusInput("1.5h")).toBe(90);
    expect(parseFocusInput("45分钟")).toBe(45);
    expect(parseFocusInput("12小时")).toBe(CUSTOM_FOCUS_MAX_MINUTES);
    for (const bad of ["", "0", "13小时", "abc", "-5", "8 小时 半"]) expect(parseFocusInput(bad)).toBeNull();
  });

  it("12 档之外的时长照样开得起来、跨休息保留、存盘读回不被打回 25", () => {
    const running = startFocus(IDLE, T0, 480);
    expect(running.focusMinutes).toBe(480);
    expect(remainingMs(running, T0)).toBe(480 * MIN);
    expect(load(save(running), T0).focusMinutes).toBe(480);
    // 超范围的仍退回默认，不会开出一段 0 分钟或几天的专注
    expect(startFocus(IDLE, T0, 0).focusMinutes).toBe(DEFAULT_FOCUS_MINUTES);
    expect(remainingMs(startFocus(IDLE, T0, 9999), T0)).toBe(DEFAULT_FOCUS_MINUTES * MIN);
  });
});
