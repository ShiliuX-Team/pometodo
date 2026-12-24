import { QUICK_WINDOW_MIN_WIDTH, WORKBENCH_WINDOW_MIN_WIDTH, type DisplayMode, type DisplayProfile } from "../features/todo/workspaceMode";

export const INTERFACE_SCALE_STORAGE_KEY = "pometodo.interface-scale.v1";
export const INTERFACE_SCALE_SETTLED_EVENT = "pometodo:interface-scale-settled";
export const INTERFACE_SCALE_OPTIONS = [50, 60, 70, 80, 90, 100] as const;
export interface ScaleStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
export interface ScaleWindowAdapter {
  getSize(): Promise<DisplayProfile>;
  setSize(size: DisplayProfile): Promise<void>;
  setMinSize(size: DisplayProfile): Promise<void>;
  setMaxSize(size: DisplayProfile): Promise<void>;
  fitPosition?(): Promise<void>;
  setZoom(scale: number): Promise<void>;
  getWorkArea(): Promise<DisplayProfile | null>;
  restore(): Promise<boolean>;
  settle(layoutSize: DisplayProfile): Promise<void>;
}
export interface InterfaceScaleSnapshot { percent: number; busy: boolean }

export function readInterfacePercent(storage: ScaleStorage | null): number | null {
  try {
    const value = Number(storage?.getItem(INTERFACE_SCALE_STORAGE_KEY));
    return INTERFACE_SCALE_OPTIONS.some(percent => percent === value) ? value : null;
  } catch { return null; }
}

export function layoutToWindowSize(size: DisplayProfile, percent: number): DisplayProfile {
  return { width: Math.round(size.width * percent / 100), height: Math.round(size.height * percent / 100) };
}

/** 默认快捷面板留出另一半屏幕；工作台充分使用空间。用户明确选择的比例优先。 */
export function fitInitialPercent(size: DisplayProfile, area: DisplayProfile | null, mode: DisplayMode): number {
  if (!area || area.width <= 0 || area.height <= 0) return 100;
  const widthFraction = mode === "quick" ? .5 : .96;
  const fit = Math.min(1, area.width * widthFraction / size.width, area.height * .96 / size.height);
  return Math.max(50, Math.floor((fit + .0001) * 10) * 10);
}

function fitWindowSize(size: DisplayProfile, area: DisplayProfile | null): DisplayProfile {
  if (!area || area.width <= 0 || area.height <= 0) return size;
  return { width: Math.min(size.width, Math.floor(area.width * .96)), height: Math.min(size.height, Math.floor(area.height * .96)) };
}

function minimumSize(mode: DisplayMode, percent: number, size: DisplayProfile): DisplayProfile {
  return {
    width: Math.min(Math.round((mode === "quick" ? QUICK_WINDOW_MIN_WIDTH : WORKBENCH_WINDOW_MIN_WIDTH) * percent / 100), size.width),
    height: Math.min(Math.round(480 * percent / 100), size.height),
  };
}

/** 原生尺寸和页面比例是同一事务；模式尺寸始终以未缩放页面为基准。 */
export function createInterfaceScaleController(adapter: ScaleWindowAdapter, storage: ScaleStorage | null) {
  let preferred = readInterfacePercent(storage);
  let appliedPercent = 100;
  let lastNativeSize: DisplayProfile | null = null;
  let lastLayoutSize: DisplayProfile | null = null;
  let snapshot: InterfaceScaleSnapshot = { percent: preferred ?? 100, busy: false };
  let tail: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<InterfaceScaleSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    listeners.forEach(listener => listener());
  };
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(async () => {
      publish({ busy: true });
      try { return await operation(); }
      finally { publish({ busy: false }); }
    });
    tail = result.catch(() => undefined);
    return result;
  }
  async function apply(mode: DisplayMode, percent: number, target: DisplayProfile, previous: DisplayProfile, persist: boolean, layoutSize: DisplayProfile) {
    const oldPercent = appliedPercent;
    const oldMinimum = minimumSize(mode, oldPercent, previous);
    try {
      // 先放松旧形态/比例的限制，再同步设置内容和外框，最后恢复动态底线。
      await adapter.setMinSize({ width: 200, height: 240 });
      await adapter.setMaxSize({ width: 10000, height: 10000 });
      await adapter.setZoom(percent / 100);
      await adapter.setSize(target);
      await adapter.setMinSize(minimumSize(mode, percent, target));
      await adapter.fitPosition?.();
      await adapter.settle({ width: target.width * 100 / percent, height: target.height * 100 / percent });
      const actual = await adapter.getSize();
      if (Math.abs(actual.width - target.width) > 3 || Math.abs(actual.height - target.height) > 3) throw new Error("窗口尺寸未生效");
      if (persist) {
        storage?.setItem(INTERFACE_SCALE_STORAGE_KEY, String(percent));
        preferred = percent;
      }
      appliedPercent = percent;
      lastNativeSize = actual;
      const desired = layoutToWindowSize(layoutSize, percent);
      lastLayoutSize = desired.width === target.width && desired.height === target.height
        ? { ...layoutSize }
        : { width: target.width * 100 / percent, height: target.height * 100 / percent };
      publish({ percent });
    } catch (error) {
      try {
        if (!(await adapter.restore())) throw new Error("窗口未能还原");
        await adapter.setMinSize({ width: 200, height: 240 });
        await adapter.setZoom(oldPercent / 100);
        await adapter.setSize(previous);
        await adapter.setMinSize(oldMinimum);
        await adapter.settle({ width: previous.width * 100 / oldPercent, height: previous.height * 100 / oldPercent });
      } catch { throw new Error("界面大小未能调整，窗口恢复也未完成，请重新打开软件。"); }
      publish({ percent: oldPercent });
      throw error;
    }
  }
  return {
    getSnapshot: () => snapshot,
    async captureLayoutSize(): Promise<DisplayProfile | null> {
      const before = snapshot;
      if (before.busy) return null;
      const native = await adapter.getSize();
      if (snapshot !== before) return null;
      if (lastNativeSize && lastLayoutSize && Math.abs(native.width - lastNativeSize.width) <= 1 && Math.abs(native.height - lastNativeSize.height) <= 1) return { ...lastLayoutSize };
      const base = { width: Math.round(native.width * 100 / appliedPercent), height: Math.round(native.height * 100 / appliedPercent) };
      lastNativeSize = native;
      lastLayoutSize = base;
      return base;
    },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    changePercent(percent: number, mode: DisplayMode) {
      return enqueue(async () => {
        if (!INTERFACE_SCALE_OPTIONS.some(value => value === percent)) throw new Error("请选择50%到100%的界面大小");
        if (!(await adapter.restore())) throw new Error("窗口还原未完成，请稍后再试");
        const previous = await adapter.getSize();
        // 原生物理像素取整不反向污染页面基准；只有真实拖窗后才重新读基准。
        const unchanged = lastNativeSize && lastLayoutSize
          && Math.abs(previous.width - lastNativeSize.width) <= 1
          && Math.abs(previous.height - lastNativeSize.height) <= 1;
        const base = unchanged ? lastLayoutSize! : { width: previous.width * 100 / appliedPercent, height: previous.height * 100 / appliedPercent };
        const target = fitWindowSize(layoutToWindowSize(base, percent), await adapter.getWorkArea());
        await apply(mode, percent, target, previous, true, base);
      });
    },
    resizeMode(mode: DisplayMode, base: DisplayProfile, options: { initial?: boolean; restore?: boolean } = {}) {
      return enqueue(async () => {
        if (options.restore !== false && !(await adapter.restore())) throw new Error("窗口还原未完成");
        const area = await adapter.getWorkArea();
        const percent = options.initial && preferred === null ? fitInitialPercent(base, area, mode) : snapshot.percent;
        await apply(mode, percent, fitWindowSize(layoutToWindowSize(base, percent), area), await adapter.getSize(), false, base);
      });
    },
  };
}
