import { describe, expect, it } from "vitest";
import { captureFloatingPointer } from "./floatingPointerSession";

class PointerTarget extends EventTarget {
  captured: number | null = null;
  setPointerCapture(id: number) { this.captured = id; }
  hasPointerCapture(id: number) { return this.captured === id; }
  releasePointerCapture(id: number) {
    if (this.captured === id) { this.captured = null; this.send("lostpointercapture", id); }
  }
  send(type: string, pointerId = 7, buttons = 1) {
    const event = Object.assign(new Event(type), { pointerId, buttons, clientX: 900, clientY: 300 });
    this.dispatchEvent(event);
  }
}

describe("浮球指针会话", () => {
  it("快速离开球体仍继续移动，松手只结束一次并释放捕获", () => {
    const target = new PointerTarget();
    const events: string[] = [];
    captureFloatingPointer(target as unknown as HTMLElement, 7, {
      move: e => events.push(`move:${e.clientX}`),
      end: () => events.push("end"),
      cancel: () => events.push("cancel"),
    });
    target.send("pointerleave");
    target.send("pointermove");
    target.send("pointerup", 7, 0);
    target.send("pointermove");
    expect(events).toEqual(["move:900", "end"]);
    expect(target.captured).toBeNull();
  });

  it.each(["pointercancel", "lostpointercapture"])("%s 清理会话，不模拟松手完成", type => {
    const target = new PointerTarget();
    const events: string[] = [];
    const stop = captureFloatingPointer(target as unknown as HTMLElement, 7, {
      move: () => events.push("move"), end: () => events.push("end"), cancel: () => events.push("cancel"),
    });
    target.send(type);
    target.send("pointerup", 7, 0);
    stop();
    expect(events).toEqual(["cancel"]);
    expect(target.captured).toBeNull();
  });

  it("其他指针不能移动或结束当前拖动；卸载可以清理", () => {
    const target = new PointerTarget();
    const events: string[] = [];
    const stop = captureFloatingPointer(target as unknown as HTMLElement, 7, {
      move: () => events.push("move"), end: () => events.push("end"), cancel: () => events.push("cancel"),
    });
    target.send("pointermove", 9);
    target.send("pointerup", 9, 0);
    expect(events).toEqual([]);
    stop();
    expect(events).toEqual(["cancel"]);
  });
});
