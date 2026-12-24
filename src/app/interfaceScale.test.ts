import { describe, expect, it } from "vitest";
import { createInterfaceScaleController, fitInitialPercent, layoutToWindowSize, readInterfacePercent, type ScaleWindowAdapter } from "./interfaceScale";

function fixture(maximumHeight = Infinity, physicalScale = 1) {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  let size = { width: 400, height: 600 };
  let zoom = 1;
  let failZoom = false;
  const minima: { width: number; height: number }[] = [];
  const adapter: ScaleWindowAdapter & { setMaxSize(size: { width: number; height: number }): Promise<void> } = {
    getSize: async () => ({ ...size }),
    setSize: async next => { size = { width: Math.round(next.width * physicalScale) / physicalScale, height: Math.round(Math.min(next.height, maximumHeight) * physicalScale) / physicalScale }; },
    setMaxSize: async next => { maximumHeight = next.height; },
    setMinSize: async next => { minima.push(next); },
    setZoom: async value => { if (failZoom) { failZoom = false; throw new Error("zoom unavailable"); } zoom = value; },
    getWorkArea: async () => ({ width: 1920, height: 1040 }),
    restore: async () => true,
    settle: async () => undefined,
  };
  return { storage, adapter, minima, get size() { return size; }, get zoom() { return zoom; }, failNextZoom() { failZoom = true; } };
}

describe("两形态共用整窗比例", () => {
  it("175%系统像素取整后反复50%和100%仍保留同一基准尺寸", async () => {
    const f = fixture(Infinity, 1.75);
    const controller = createInterfaceScaleController(f.adapter, f.storage);
    await controller.resizeMode("workbench", { width: 1180, height: 820 });
    for (let round = 0; round < 4; round++) {
      await controller.changePercent(50, "workbench");
      await controller.changePercent(100, "workbench");
    }
    expect(f.size).toEqual({ width: 1180, height: 820 });
    await f.adapter.setSize({ width: 1200, height: 840 });
    await controller.changePercent(50, "workbench");
    expect(f.size).toEqual({ width: 600, height: 420 });
  });

  it("窗口记忆读取未缩放原生基准，不把WebView视口取整误差写回", async () => {
    const f = fixture(Infinity, 1.75);
    const controller = createInterfaceScaleController(f.adapter, f.storage);
    await controller.resizeMode("workbench", { width: 1180, height: 820 });
    await controller.changePercent(50, "workbench");
    expect(await controller.captureLayoutSize()).toEqual({ width: 1180, height: 820 });
    await f.adapter.setSize({ width: 600, height: 420 });
    expect(await controller.captureLayoutSize()).toEqual({ width: 1200, height: 840 });
  });
  it("释放原生旧最大高度后再恢复工作台尺寸", async () => {
    const f = fixture(720);
    await createInterfaceScaleController(f.adapter, f.storage).resizeMode("workbench", { width: 1180, height: 820 });
    expect(f.size).toEqual({ width: 1180, height: 820 });
  });
  it("50%同时缩小外框与内容，恢复100%后排版尺寸不漂移", async () => {
    const f = fixture();
    const controller = createInterfaceScaleController(f.adapter, f.storage);
    await controller.changePercent(50, "quick");
    expect(f.size).toEqual({ width: 200, height: 300 });
    expect(f.zoom).toBe(.5);
    expect(f.size.width / f.zoom).toBe(400);
    await controller.changePercent(100, "quick");
    expect(f.size).toEqual({ width: 400, height: 600 });
    expect(f.zoom).toBe(1);
    expect(readInterfacePercent(f.storage)).toBe(100);
  });

  it("模式切换使用同一比例，并可从保存偏好重开50%", async () => {
    const f = fixture();
    const controller = createInterfaceScaleController(f.adapter, f.storage);
    await controller.changePercent(50, "quick");
    await controller.resizeMode("workbench", { width: 1180, height: 820 });
    expect(f.size).toEqual({ width: 590, height: 410 });
    expect(f.zoom).toBe(.5);
    const reopened = createInterfaceScaleController(f.adapter, f.storage);
    await reopened.resizeMode("quick", { width: 400, height: 600 }, { initial: true });
    expect(f.size).toEqual({ width: 200, height: 300 });
    expect(reopened.getSnapshot().percent).toBe(50);
  });

  it("缩放失败回到原尺寸及比例，不记住失败的选择", async () => {
    const f = fixture();
    const controller = createInterfaceScaleController(f.adapter, f.storage);
    f.failNextZoom();
    await expect(controller.changePercent(50, "quick")).rejects.toThrow("zoom unavailable");
    expect(f.size).toEqual({ width: 400, height: 600 });
    expect(f.zoom).toBe(1);
    expect(controller.getSnapshot()).toMatchObject({ percent: 100, busy: false });
    expect(readInterfacePercent(f.storage)).toBe(null);
  });

  it("快速多次选择按顺序换算，不累积比例误差", async () => {
    const f = fixture();
    const controller = createInterfaceScaleController(f.adapter, f.storage);
    await Promise.all([controller.changePercent(50, "quick"), controller.changePercent(80, "quick"), controller.changePercent(100, "quick")]);
    expect(f.size).toEqual({ width: 400, height: 600 });
    expect(controller.getSnapshot().percent).toBe(100);
  });

  it("动态最小尺寸随比例变化，50%不会被400宽原生底线顶回", async () => {
    const f = fixture();
    const controller = createInterfaceScaleController(f.adapter, f.storage);
    await controller.changePercent(50, "quick");
    expect(f.minima.at(-1)).toEqual({ width: 200, height: 240 });
  });

  it("小屏默认适应，普通大屏100%保持，手动保存的100%被尊重", async () => {
    expect(fitInitialPercent({ width: 760, height: 660 }, { width: 1024, height: 700 }, "quick")).toBe(60);
    expect(fitInitialPercent({ width: 760, height: 660 }, { width: 1920, height: 1040 }, "quick")).toBe(100);
    const f = fixture();
    await createInterfaceScaleController(f.adapter, f.storage).changePercent(100, "quick");
    const smaller = { ...f.adapter, getWorkArea: async () => ({ width: 1024, height: 700 }) };
    const reopened = createInterfaceScaleController(smaller, f.storage);
    await reopened.resizeMode("quick", { width: 400, height: 600 }, { initial: true });
    expect(reopened.getSnapshot().percent).toBe(100);
  });

  it("比例和尺寸来自同一换算，拒绝无效记忆值", () => {
    expect(layoutToWindowSize({ width: 1180, height: 820 }, 50)).toEqual({ width: 590, height: 410 });
    expect(readInterfacePercent({ getItem: () => "0", setItem() {} })).toBe(null);
    expect(readInterfacePercent({ getItem: () => "NaN", setItem() {} })).toBe(null);
  });
});
