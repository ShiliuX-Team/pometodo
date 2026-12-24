import { afterEach, describe, expect, it, vi } from "vitest";
import { createFloatingGeometrySync, floatingBallHitCenter, watchFloatingBallGeometry, type FloatingGeometry } from "./floatingBallGeometry";

const pointAt = (x: number, y: number): FloatingGeometry => ({ x, y, viewportWidth: 650, viewportHeight: 800, overlay: null });

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
describe("浮球几何同步", () => {
  it("球心不变但视口缩放改变时，必须上报同批视口几何", async () => {
    let geometry = { x: 1960, y: 128, viewportWidth: 2048, viewportHeight: 1114, overlay: null };
    const send = vi.fn(async () => {});
    const sync = createFloatingGeometrySync(() => geometry, send, () => {});
    sync.report();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    geometry = { ...geometry, viewportWidth: 2560, viewportHeight: 1392 };
    sync.report();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(geometry);
    sync.dispose();
  });
  it("球心不变但气泡矩形变化时，必须与视口一起同步", async () => {
    let geometry = { x: 100, y: 100, viewportWidth: 400, viewportHeight: 600, overlay: { x: 50, y: 150, width: 200, height: 40 } };
    const send = vi.fn(async () => {});
    const sync = createFloatingGeometrySync(() => geometry, send, () => {});
    sync.report();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    geometry = { ...geometry, overlay: { ...geometry.overlay, height: 80 } };
    sync.report();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(geometry);
    sync.dispose();
  });
  it("恢复、缩回、松手的左右贴边探头使用相同命中范围，动画中不跳到终点", () => {
    const box = { left: -38, top: 100, width: 64, height: 64 };
    expect(floatingBallHitCenter(box, "left", false, 650, 26)).toEqual({ x: 26, y: 132 });
    expect(floatingBallHitCenter({ ...box, left: 624 }, "right", false, 650, 26)).toEqual({ x: 624, y: 132 });
    expect(floatingBallHitCenter({ ...box, left: 4 }, "left", false, 650, 26).x).toBe(36);
    expect(floatingBallHitCenter(box, "left", true, 650, 26).x).toBe(-6);
    // 贴顶：缩进时命中圆心不高于露出的那一截（26），横向不动；滑出后按真实位置
    const top = { left: 300, top: -38, width: 64, height: 64 };
    expect(floatingBallHitCenter(top, "top", false, 650, 26)).toEqual({ x: 332, y: 26 });
    expect(floatingBallHitCenter(top, "top", true, 650, 26)).toEqual({ x: 332, y: -6 });
  });
  it("气泡收起时整批清空旧矩形，不留下不可见的挡鼠标区域", async () => {
    let geometry: FloatingGeometry = { ...pointAt(100, 100), overlay: { x: 60, y: 150, width: 200, height: 40 } };
    const send = vi.fn(async () => {});
    const sync = createFloatingGeometrySync(() => geometry, send, () => {});
    sync.report();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    geometry = { ...geometry, overlay: null };
    sync.report();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(geometry);
    sync.dispose();
  });
  it("丢首包后读取最新位置恢复，静止时不持续发送", async () => {
    vi.useFakeTimers();
    let point = pointAt(100, 100);
    const native: typeof point[] = [];
    let attempts = 0;
    const sync = createFloatingGeometrySync(() => point, async center => {
      if (++attempts === 1) throw new Error("丢首包");
      native.push(center);
    }, () => { throw new Error("不应耗尽恢复次数"); });
    sync.report();
    await vi.advanceTimersByTimeAsync(1);
    point = pointAt(300, 200);
    await vi.advanceTimersByTimeAsync(80);
    expect(native).toEqual([point]);
    await vi.advanceTimersByTimeAsync(10000);
    sync.report();
    expect(attempts).toBe(2);
    sync.dispose();
  });
  it("请求在途时合并最新位置，旧坐标不能迟到覆盖新位置", async () => {
    let point = pointAt(100, 100);
    let finish!: () => void;
    const native: typeof point[] = [];
    const sync = createFloatingGeometrySync(() => point, async center => {
      if (!native.length) await new Promise<void>(resolve => { finish = resolve; });
      native.push(center);
    }, () => {});
    sync.report();
    point = pointAt(200, 100); sync.report();
    point = { ...pointAt(300, 100), viewportWidth: 800, overlay: { x: 200, y: 140, width: 200, height: 60 } }; sync.report();
    expect(native).toEqual([]);
    finish();
    await vi.waitFor(() => expect(native).toEqual([pointAt(100, 100), point]));
    sync.dispose();
  });
  it("连续失败只有限重发，卸载后不再发送或写错误", async () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => { throw new Error("不可用"); });
    const error = vi.fn();
    const sync = createFloatingGeometrySync(() => pointAt(100, 100), send, error);
    sync.report();
    await vi.advanceTimersByTimeAsync(10000);
    expect(send).toHaveBeenCalledTimes(3);
    expect(error).toHaveBeenCalledTimes(1);
    sync.report();
    await vi.advanceTimersByTimeAsync(1);
    sync.dispose();
    await vi.advanceTimersByTimeAsync(10000);
    expect(send).toHaveBeenCalledTimes(4);
    expect(error).toHaveBeenCalledTimes(1);
  });
  it("只追踪正在过渡的帧，取消后停止，卸载后不再响应窗口事件", async () => {
    vi.useFakeTimers();
    const view = new EventTarget();
    vi.stubGlobal("window", view);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 16));
    vi.stubGlobal("cancelAnimationFrame", clearTimeout);
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect = disconnect; });
    const element = new EventTarget() as HTMLElement;
    let point = pointAt(100, 100);
    const send = vi.fn(async () => {});
    const watch = watchFloatingBallGeometry(element, () => point, send, () => {});
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    element.dispatchEvent(Object.assign(new Event("transitionrun"), { propertyName: "left" }));
    point = pointAt(120, 100);
    await vi.advanceTimersByTimeAsync(32);
    expect(send).toHaveBeenLastCalledWith(point);
    element.dispatchEvent(Object.assign(new Event("transitioncancel"), { propertyName: "left" }));
    point = pointAt(140, 100);
    await vi.advanceTimersByTimeAsync(32);
    expect(send).toHaveBeenLastCalledWith(point);
    expect(vi.getTimerCount()).toBe(0);
    view.dispatchEvent(new Event("resize"));
    await vi.advanceTimersByTimeAsync(32);
    expect(send).toHaveBeenCalledTimes(4); // 同坐标的 resize 也重新确认。
    watch.dispose();
    view.dispatchEvent(new Event("resize"));
    element.dispatchEvent(Object.assign(new Event("transitionrun"), { propertyName: "left" }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(4);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
