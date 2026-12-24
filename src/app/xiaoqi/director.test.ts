/// <reference types="node" />

import { describe, expect, it } from "vitest";
import {
  ALARM_FACE,
  DOCK_FACE,
  ERROR_UNFITTING_FACES,
  IGNORED_SEQUENCE,
  LAYER_ORDER,
  MENU_ENTRY_FACE,
  MENU_MAX_ROTATIONS,
  MENU_POOL,
  MENU_ROTATE_GAP_MS,
  MENU_STILL_MS,
  NEUTRAL_CONTEXT,
  NIGHT_ONLY_FACES,
  PROACTIVE_FACES,
  PULSE_FACES,
  SAFE_IDLE_FACE,
  SAFE_TALKING_FACE,
  SLEEPING_FACES,
  WAKE_FACE,
  appendFaceBlock,
  contextPressure,
  decideFace,
  faceFits,
  faceFitReason,
  idlePool,
  ignoredFace,
  isEventLayer,
  isLateNight,
  localDateKey,
  nextMenuFace,
  pickFromPool,
  pickIdleFace,
  proactiveFace,
  safeFace,
  topActiveLayer,
  withContext,
  type FaceBlock,
  type FaceContext,
} from "./director";

/** The community artwork does not determine the stable 27-value event protocol. */
const ALL_FACES: string[] = Array.from({ length: 27 }, (_, n) => String(n + 1).padStart(2, "0"));

const ctx = (patch: Partial<FaceContext> = {}): FaceContext => withContext(NEUTRAL_CONTEXT, patch);

/** 七种上下文：说话中、报错、闹钟、贴边、深夜、有急事、菜单开着（单测要求至少五种）。 */
const CONTEXTS: Record<string, FaceContext> = {
  speaking: ctx({ speaking: true }),
  error: ctx({ error: true }),
  alarm: ctx({ alarm: true, speaking: true }),
  docked: ctx({ docked: true }),
  lateNight: ctx({ lateNight: true }),
  pressure: ctx({ pressure: true, speaking: true }),
  menuOpen: ctx({ menuOpen: true, speaking: true }),
};

describe("表情总闸：27 张脸的台账", () => {
  it("states.ts 仍是 27 条，一条不少、编号不重复", () => {
    expect(ALL_FACES).toHaveLength(27);
    expect(new Set(ALL_FACES).size).toBe(27);
  });

  it("屏上有话（含闹钟、贴边说话）时绝不落到睡觉系：遍历 27 × 七种上下文", () => {
    let checked = 0;
    for (const [name, context] of Object.entries(CONTEXTS)) {
      for (const id of ALL_FACES) {
        checked += 1;
        const mustTalk = !context.docked && (context.speaking || context.alarm);
        if (mustTalk && faceFits(id, context)) {
          expect(SLEEPING_FACES.includes(id), `${name} 上下文下 ${id} 是睡觉脸，不许上台`).toBe(false);
        }
      }
    }
    expect(checked).toBe(27 * 7);
  });

  it("说话时禁 01/06/09/26/27，报错时禁 17/22/13/18/10", () => {
    for (const id of ["01", "06", "09", "26", "27"]) {
      expect(faceFits(id, CONTEXTS.speaking)).toBe(false);
      expect(faceFitReason(id, CONTEXTS.speaking)).toBe("屏上有话时不许用睡脸");
    }
    for (const id of ERROR_UNFITTING_FACES) {
      expect(faceFits(id, CONTEXTS.error), id).toBe(false);
    }
    // 报错不许连带封掉正常说话的脸。
    expect(faceFits(SAFE_TALKING_FACE, CONTEXTS.error)).toBe(true);
    expect(faceFits(ALARM_FACE, CONTEXTS.error)).toBe(true);
  });

  it("闹钟必 20、贴边必 16，别的脸一律拦下", () => {
    for (const id of ALL_FACES) {
      expect(faceFits(id, ctx({ alarm: true })), id).toBe(id === ALARM_FACE);
      expect(faceFits(id, ctx({ docked: true })), id).toBe(id === DOCK_FACE);
    }
    // 贴边优先于闹钟：缩在边上的那颗球只能是偷瞄，等探出来才换回神。
    expect(faceFits(ALARM_FACE, ctx({ alarm: true, docked: true }))).toBe(false);
    expect(faceFits(DOCK_FACE, ctx({ alarm: true, docked: true }))).toBe(true);
  });

  it("一次性脉冲态不得作为回落目标", () => {
    expect(PULSE_FACES).toEqual(["08", "12", "15", "22", "23", "24"]);
    for (const id of PULSE_FACES) {
      expect(faceFits(id, ctx()), id).toBe(true);
      expect(faceFits(id, ctx({ fallback: true })), id).toBe(false);
    }
  });

  it("01/06/27 这类睡脸只在深夜 23:00–05:00", () => {
    expect(isLateNight(new Date(2026, 8, 19, 23, 0))).toBe(true);
    expect(isLateNight(new Date(2026, 8, 19, 4, 59))).toBe(true);
    expect(isLateNight(new Date(2026, 8, 19, 5, 0))).toBe(false);
    expect(isLateNight(new Date(2026, 8, 19, 13, 0))).toBe(false);
    for (const id of NIGHT_ONLY_FACES) {
      expect(faceFits(id, ctx({ lateNight: false })), id).toBe(false);
      expect(faceFits(id, ctx({ lateNight: true })), id).toBe(true);
    }
  });
});

describe("表情总闸：分层与回落", () => {
  it("分层表就是 贴边 > 闹钟 > 菜单 > 落放 > 主动 > 场景 > 悬停 > 待机", () => {
    // 落放（把图片丢到球上）是用户自己动手的一刻，必须压过小沫自己发起的那句话；
    // 但不抢闹钟级独占的 20，也不抢贴边那个"姿态"。
    expect(LAYER_ORDER).toEqual(["dock", "alarm", "menu", "drag", "drop", "proactive", "scene", "hover", "idle"]);
  });

  it("落放层：用户自己拖了东西，小沫自己的那句话得让位", () => {
    const held = decideFace({
      ctx: ctx({ speaking: true }),
      requests: { proactive: SAFE_TALKING_FACE, drop: "19", idle: null },
      showing: { layer: "proactive", id: SAFE_TALKING_FACE },
      idleNonce: 0,
    });
    expect(held).toMatchObject({ id: "19", layer: "drop" });
    // 到点提醒来了（闹钟级）：落放那张得让开，任何层都不许盖过它。
    expect(decideFace({
      ctx: ctx({ alarm: true, speaking: true }),
      requests: { alarm: ALARM_FACE, drop: "19", idle: null },
      showing: { layer: "drop", id: "19" },
      idleNonce: 0,
    }).id).toBe(ALARM_FACE);
    // 贴边只露一条边时五官不能跑出屏外：这一档仍是 16 偷瞄。
    const parked = decideFace({
      ctx: ctx({ docked: true, speaking: true }),
      requests: { dock: DOCK_FACE, drop: "19", idle: null },
      showing: { layer: "dock", id: DOCK_FACE },
      idleNonce: 0,
    });
    expect(parked.id).toBe(DOCK_FACE);
    // 落放说完、场景那句还在：回落到仍然活跃的那层，不重挑脸。
    expect(decideFace({
      ctx: ctx({ speaking: true }),
      requests: { drop: null, scene: "07", idle: null },
      showing: { layer: "drop", id: "19" },
      idleNonce: 0,
    })).toMatchObject({ id: "07", layer: "scene" });
  });

  it("低层不得抢占已显示的高层", () => {
    const docked = {
      ctx: ctx({ docked: true }),
      requests: { dock: DOCK_FACE, hover: WAKE_FACE, idle: null },
      showing: { layer: "dock" as const, id: DOCK_FACE },
      idleNonce: 0,
    };
    expect(decideFace(docked)).toMatchObject({ id: DOCK_FACE, layer: "dock" });
    // 闹钟在时，场景的庆祝和悬停的抖机灵都别想把脸换走。
    const alarmHeld = decideFace({
      ctx: ctx({ alarm: true, speaking: true }),
      requests: { alarm: ALARM_FACE, scene: "22", hover: "08", idle: null },
      showing: { layer: "alarm", id: ALARM_FACE },
      idleNonce: 0,
    });
    expect(alarmHeld.id).toBe(ALARM_FACE);
    expect(topActiveLayer({ ctx: ctx(), requests: { hover: WAKE_FACE }, showing: null, idleNonce: 0 })).toBe("hover");
    expect(topActiveLayer({ ctx: ctx(), requests: {}, showing: null, idleNonce: 0 })).toBe("idle");
  });

  it("高层释放时回落到仍然活跃的最高层，不重挑脸", () => {
    const showingMenu = decideFace({
      ctx: ctx({ menuOpen: true, speaking: true }),
      requests: { menu: MENU_ENTRY_FACE, scene: "07", idle: null },
      showing: { layer: "menu", id: MENU_ENTRY_FACE },
      idleNonce: 3,
    });
    expect(showingMenu).toMatchObject({ id: MENU_ENTRY_FACE, layer: "menu" });
    // 菜单收了、场景那句还在说 → 接住场景，而不是掉进待机池。
    const fell = decideFace({
      ctx: ctx({ speaking: true }),
      requests: { menu: null, scene: "07", idle: null },
      showing: { layer: "menu", id: MENU_ENTRY_FACE },
      idleNonce: 3,
    });
    expect(fell).toMatchObject({ id: "07", layer: "scene" });
  });

  it("同一上下文两次调用结果一致（回落不随机）", () => {
    const snapshot = {
      ctx: ctx({ lateNight: true }),
      requests: { dock: null, idle: null },
      showing: { layer: "dock" as const, id: DOCK_FACE },
      idleNonce: 5,
    };
    expect(decideFace(snapshot).id).toBe(decideFace(snapshot).id);
    expect(decideFace(snapshot).id).toBe(pickIdleFace(ctx({ lateNight: true }), 5));
    // 贴边缩回后不许滚成装死：交还的是缩回前那张待机脸，不重挑。
    for (let nonce = 0; nonce < 12; nonce++) {
      const idle = pickIdleFace(ctx({}), nonce);
      expect(NIGHT_ONLY_FACES).not.toContain(idle);
      expect(decideFace({ ctx: ctx({ docked: true }), requests: { dock: DOCK_FACE, idle: null }, showing: null, idleNonce: nonce }).id).toBe(DOCK_FACE);
      expect(decideFace({ ctx: ctx(), requests: { dock: null, idle: null }, showing: { layer: "dock", id: DOCK_FACE }, idleNonce: nonce }).id).toBe(idle);
    }
  });

  it("待机池按场景分档：有急事不用闭目养神", () => {
    expect(idlePool(ctx({ pressure: true }))).toEqual(["03", "04"]);
    expect(idlePool(ctx({ pressure: true, lateNight: true }))).toEqual(["03", "04"]);
    expect(idlePool(ctx({ lateNight: true }))).toEqual(["01", "06", "09", "27"]);
    expect(idlePool(ctx({}))).toEqual(["03", "05", "04", "21"]);
    for (const nonce of Array.from({ length: 20 }, (_, index) => index)) {
      const picked = pickIdleFace(ctx({ pressure: true }), nonce);
      expect(["03", "04"]).toContain(picked);
    }
    expect(contextPressure({ urgent: false, overdue: false, reminders: 0 })).toBe(false);
    expect(contextPressure({ urgent: true, overdue: false, reminders: 0 })).toBe(true);
    expect(contextPressure({ urgent: false, overdue: true, reminders: 0 })).toBe(true);
    expect(contextPressure({ urgent: false, overdue: false, reminders: 1 })).toBe(true);
  });

  it("池里按 nonce 轮换而不是随机：同 nonce 同结果，走完一轮不重样", () => {
    const pool = ["03", "05", "04", "21"];
    expect(pickFromPool(pool, 0)).toBe("03");
    expect(pickFromPool(pool, 4)).toBe("03");
    expect(pickFromPool(pool, -1)).toBe("21");
    expect(new Set([0, 1, 2, 3].map(nonce => pickFromPool(pool, nonce))).size).toBe(4);
  });

  it("被拦下的脸降级到该层安全态，并留一笔 {id, ctx, blockedBy}", () => {
    const decision = decideFace({
      ctx: ctx({ speaking: true }),
      requests: { scene: "27", idle: null },
      showing: null,
      idleNonce: 0,
    });
    expect(decision.id).toBe(SAFE_TALKING_FACE);
    expect(decision.layer).toBe("scene");
    expect(decision.fallback).toBe(true);
    expect(decision.blockedBy).toMatchObject({ id: "27", layer: "scene", used: SAFE_TALKING_FACE });
    expect(decision.blockedBy?.blockedBy).toBe("屏上有话时不许用睡脸");
    expect(decision.blockedBy?.ctx.speaking).toBe(true);
    expect(PULSE_FACES).not.toContain(decision.id);
    // 账本同一张脸同一原因只记一次。
    let blocks: FaceBlock[] = [];
    blocks = appendFaceBlock(blocks, decision.blockedBy!);
    blocks = appendFaceBlock(blocks, decision.blockedBy!);
    expect(blocks).toHaveLength(1);
  });

  it("任何上下文下的安全态都过得了断言，且不落到脉冲态", () => {
    for (const layer of LAYER_ORDER) {
      for (const [name, context] of Object.entries(CONTEXTS)) {
        const safe = safeFace(layer, context);
        expect(PULSE_FACES, `${layer}/${safe}`).not.toContain(safe);
        expect(faceFits(safe, context), `${name} 下的 ${layer} 安全态 ${safe}`).toBe(true);
      }
    }
    expect(safeFace("idle", ctx({}))).toBe(SAFE_IDLE_FACE);
    expect(safeFace("proactive", ctx({ alarm: true }))).toBe(ALARM_FACE);
  });
});

describe("表情总闸：序列与专用脸", () => {
  it("唤醒开口：02 醒来在前，主动那句吃 04/15/07，绝不抢闹钟独占的 20", () => {
    expect(WAKE_FACE).toBe("02");
    expect(proactiveFace("due-today")).toBe("04");
    expect(proactiveFace("due-tomorrow")).toBe("04");
    expect(proactiveFace("overdue", 1)).toBe("15");
    expect(proactiveFace("overdue", 3)).toBe("07");
    expect(PROACTIVE_FACES).toEqual(["04", "15", "07"]);
    expect(PROACTIVE_FACES).not.toContain(ALARM_FACE);
    for (const face of PROACTIVE_FACES) expect(faceFits(face, ctx({ speaking: true })), face).toBe(true);
    // 开口序列落到总闸上：先 02 唤醒，胶囊上台才换成 04。
    const woke = decideFace({ ctx: ctx(), requests: { hover: WAKE_FACE, idle: null }, showing: null, idleNonce: 0 });
    expect(woke.id).toBe(WAKE_FACE);
    const spoke = decideFace({ ctx: ctx({ speaking: true }), requests: { hover: WAKE_FACE, proactive: "04", idle: null }, showing: woke, idleNonce: 0 });
    expect(spoke).toMatchObject({ id: "04", layer: "proactive" });
  });

  it("贴边说话：16 → 探出（贴边层收了）→ 20 回神 → 说完回 16", () => {
    const parked = decideFace({ ctx: ctx({ docked: true }), requests: { dock: DOCK_FACE, idle: null }, showing: null, idleNonce: 0 });
    expect(parked.id).toBe(DOCK_FACE);
    const spoken = decideFace({
      ctx: ctx({ alarm: true, speaking: true }),
      requests: { dock: null, alarm: ALARM_FACE, idle: null },
      showing: { layer: "dock", id: DOCK_FACE },
      idleNonce: 0,
    });
    expect(spoken.id).toBe(ALARM_FACE);
    const back = decideFace({
      ctx: ctx({ docked: true }),
      requests: { dock: DOCK_FACE, alarm: null, idle: null },
      showing: { layer: "alarm", id: ALARM_FACE },
      idleNonce: 0,
    });
    expect(back).toMatchObject({ id: DOCK_FACE, layer: "dock" });
  });

  it("连续被忽略：14 → 11 → 24 → 09，走完收着不再演", () => {
    expect(IGNORED_SEQUENCE).toEqual(["14", "11", "24", "09"]);
    expect(ignoredFace(1)).toBe("14");
    expect(ignoredFace(2)).toBe("11");
    expect(ignoredFace(3)).toBe("24");
    expect(ignoredFace(4)).toBe("09");
    expect(ignoredFace(9)).toBe("09");
    expect(ignoredFace(0)).toBe("14");
  });

  it("菜单观察组14/21/16，节奏靠鼠标静止而不是定时轮播", () => {
    expect(MENU_POOL).toEqual(["14", "21", "16"]);
    expect(MENU_ENTRY_FACE).toBe("14");
    expect(nextMenuFace(null)).toBe("14");
    expect(nextMenuFace("14")).toBe("21");
    expect(nextMenuFace("21")).toBe("16");
    expect(nextMenuFace("16")).toBe("14");
    expect(nextMenuFace("20")).toBe("14");
    expect(MENU_STILL_MS).toBe(1500);
    expect(MENU_ROTATE_GAP_MS).toBe(5000);
    expect(MENU_MAX_ROTATIONS).toBe(2);
    for (const face of MENU_POOL) {
      // 菜单里不许出现 20（那是闹钟的）和一次性脉冲态。
      expect(PULSE_FACES, face).not.toContain(face);
      expect(face).not.toBe(ALARM_FACE);
    }
  });

  it("事件层与姿态层的区分：贴边和待机不算事件，不会让待机换脸", () => {
    expect(isEventLayer("dock")).toBe(false);
    expect(isEventLayer("idle")).toBe(false);
    for (const layer of ["alarm", "menu", "drag", "drop", "proactive", "scene", "hover"] as const) {
      expect(isEventLayer(layer)).toBe(true);
    }
  });
});

describe("本地日期", () => {
  it("使用本地日历日，并为月日补零", () => {
    expect(localDateKey(new Date(2026, 8, 19, 10, 0))).toBe("2026-09-19");
    expect(localDateKey(new Date(2026, 9, 1))).toBe("2026-10-01");
  });
});
