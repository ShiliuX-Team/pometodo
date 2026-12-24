import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFloatingClickGesture, floatingClickInterval, type FloatingClickSettings } from "./floatingClickGesture";

const origin = { x: 20, y: 30 };
const defaults: FloatingClickSettings = { enabled: true, intervalMs: 500, width: 4, height: 4 };

function setup(settings = defaults) {
  const events: string[] = [];
  const gesture = createFloatingClickGesture({ single: () => events.push("single"), double: () => events.push("double") });
  gesture.configure(settings);
  return { gesture, events };
}

describe("浮球单击与双击判定", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => { vi.useRealTimers(); });

  it("浮球单击提速至最多250ms，保留更快的系统双击节奏", () => {
    expect(floatingClickInterval(500)).toBe(250);
    expect(floatingClickInterval(900)).toBe(250);
    expect(floatingClickInterval(180)).toBe(180);
  });

  it("启用双击后先等待，只有确认是单击才打开菜单", () => {
    const { gesture, events } = setup();
    gesture.press(origin);
    gesture.click(origin);
    expect(events).toEqual([]);
    vi.advanceTimersByTime(499);
    expect(events).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(events).toEqual(["single"]);
  });

  it("原地双击只执行双击，不闪出单击菜单", () => {
    const { gesture, events } = setup();
    gesture.press(origin);
    gesture.click(origin);
    vi.advanceTimersByTime(100);
    gesture.press(origin);
    gesture.click(origin);
    vi.advanceTimersByTime(1000);
    expect(events).toEqual(["double"]);
  });

  it("关闭双击时每次单击立即响应", () => {
    const { gesture, events } = setup({ ...defaults, enabled: false });
    gesture.press(origin);
    gesture.click(origin);
    gesture.press(origin);
    gesture.click(origin);
    expect(events).toEqual(["single", "single"]);
    vi.advanceTimersByTime(1000);
    expect(events).toEqual(["single", "single"]);
  });

  it("尊重系统900毫秒双击间隔，不沿用固定短阈值", () => {
    const { gesture, events } = setup({ ...defaults, intervalMs: 900 });
    gesture.click(origin);
    vi.advanceTimersByTime(750);
    gesture.press(origin);
    gesture.click(origin);
    vi.advanceTimersByTime(1000);
    expect(events).toEqual(["double"]);
  });

  it("第二次按下及时则保持双击候选，按住跨过期限也不触发单击", () => {
    const { gesture, events } = setup();
    gesture.click(origin);
    vi.advanceTimersByTime(450);
    gesture.press(origin);
    vi.advanceTimersByTime(1000);
    expect(events).toEqual([]);
    gesture.click(origin);
    expect(events).toEqual(["double"]);
  });

  it("拖动取消后两次独立点击仍识别双击，不依赖浏览器连击计数", () => {
    const { gesture, events } = setup();
    gesture.click(origin);
    gesture.cancel();
    vi.advanceTimersByTime(50);
    gesture.press(origin);
    gesture.click(origin);
    vi.advanceTimersByTime(50);
    gesture.press(origin);
    gesture.click(origin);
    vi.advanceTimersByTime(1000);
    expect(events).toEqual(["double"]);
  });

  it("没有press的辅助点击也按落点和间隔判断", () => {
    const { gesture, events } = setup();
    gesture.click(origin);
    vi.advanceTimersByTime(100);
    gesture.click({ x: 22, y: 28 });
    vi.advanceTimersByTime(1000);
    expect(events).toEqual(["double"]);
  });

  it("键盘单击立即执行，并与待定鼠标单击分别结算", () => {
    const { gesture, events } = setup();
    gesture.click(origin);
    gesture.click({ ...origin, keyboard: true });
    expect(events).toEqual(["single", "single"]);
    vi.advanceTimersByTime(1000);
    expect(events).toEqual(["single", "single"]);
  });

  it("连续键盘点击不会组成双击", () => {
    const { gesture, events } = setup();
    gesture.click({ ...origin, keyboard: true });
    gesture.click({ ...origin, keyboard: true });
    expect(events).toEqual(["single", "single"]);
  });

  it("同值configure保留待定点击，实际设置改变才取消", () => {
    const { gesture, events } = setup();
    gesture.click(origin);
    vi.advanceTimersByTime(100);
    gesture.configure({ ...defaults });
    vi.advanceTimersByTime(400);
    expect(events).toEqual(["single"]);
    gesture.click(origin);
    gesture.configure({ ...defaults, width: 8 });
    vi.advanceTimersByTime(1000);
    expect(events).toEqual(["single"]);
  });

  it.each([false, true])("取消待定或第二次按住时不产生单击：第二次按住=%s", secondPress => {
    const { gesture, events } = setup();
    gesture.click(origin);
    if (secondPress) gesture.press(origin);
    gesture.cancel();
    vi.advanceTimersByTime(1000);
    expect(events).toEqual([]);
  });

  it.each([{ x: 23, y: 30 }, { x: 20, y: 27 }])("双击矩形之外的第二击结算旧单击，再等待新单击：%o", outside => {
    const { gesture, events } = setup();
    gesture.click(origin);
    vi.advanceTimersByTime(100);
    gesture.press(outside);
    gesture.click(outside);
    expect(events).toEqual(["single"]);
    vi.advanceTimersByTime(500);
    expect(events).toEqual(["single", "single"]);
  });

  it("超时后的新点击是新的单击候选", () => {
    const { gesture, events } = setup();
    gesture.click(origin);
    vi.advanceTimersByTime(501);
    gesture.press(origin);
    gesture.click(origin);
    expect(events).toEqual(["single"]);
    vi.advanceTimersByTime(500);
    expect(events).toEqual(["single", "single"]);
  });

  it("未配置时使用启用、500毫秒、4像素矩形的默认值", () => {
    const events: string[] = [];
    const gesture = createFloatingClickGesture({ single: () => events.push("single"), double: () => events.push("double") });
    gesture.click(origin);
    vi.advanceTimersByTime(400);
    gesture.click({ x: 22, y: 32 });
    expect(events).toEqual(["double"]);
  });

  it.each([
    { ...defaults, enabled: false },
    { ...defaults, intervalMs: 900 },
    { ...defaults, width: 8 },
    { ...defaults, height: 8 },
  ])("任一实际配置变化取消旧双击候选：%o", settings => {
    const { gesture, events } = setup();
    gesture.click(origin);
    gesture.press(origin);
    gesture.configure(settings);
    vi.advanceTimersByTime(1000);
    expect(events).toEqual([]);
    gesture.click(origin);
    if (settings.enabled) vi.advanceTimersByTime(settings.intervalMs);
    expect(events).toEqual(["single"]);
  });

  it("辅助输入位置越界也不吞前一个单击", () => {
    const { gesture, events } = setup();
    gesture.click(origin);
    gesture.click({ x: 40, y: 50 });
    expect(events).toEqual(["single"]);
    vi.advanceTimersByTime(500);
    expect(events).toEqual(["single", "single"]);
  });

  it("三次点击只组成一次双击，第三次独立等待", () => {
    const { gesture, events } = setup();
    for (let i = 0; i < 3; i++) {
      gesture.press(origin);
      gesture.click(origin);
      vi.advanceTimersByTime(50);
    }
    expect(events).toEqual(["double"]);
    vi.advanceTimersByTime(500);
    expect(events).toEqual(["double", "single"]);
  });
});
