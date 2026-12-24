import { afterEach, describe, expect, it, vi } from "vitest";
import { collectClientDiagnostics, startClientDiagnostics, exportClientDiagnostics } from "./clientDiagnostics";
import { createSettingsServices } from "../native/settingsServices";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function environment() {
  const title = { parentElement: null, get textContent(): never { throw new Error("must not read task text"); } };
  const list = {};
  const fonts = new EventTarget() as EventTarget & { check: ReturnType<typeof vi.fn>; ready: Promise<void>; status: string };
  fonts.check = vi.fn().mockReturnValue(true);
  fonts.ready = Promise.resolve();
  fonts.status = "loaded";
  const doc = { fonts, documentElement: title, querySelector: (selector: string) => selector.includes(".task-list") ? list : title };
  const win = new EventTarget() as EventTarget & { innerWidth: number; innerHeight: number; devicePixelRatio: number; visualViewport: object };
  Object.assign(win, { innerWidth: 460, innerHeight: 800, devicePixelRatio: 1.75, visualViewport: { scale: 1, width: 460, height: 800 } });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("getComputedStyle", (element: unknown) => element === list ? { maskImage: "linear-gradient(black, transparent)", webkitMaskImage: "none" } : { fontFamily: 'MiSans, "Microsoft YaHei UI", sans-serif', fontSize: "15px", fontWeight: "550", lineHeight: "21px", opacity: "0.85" });
  return { fonts, win, doc, title, list };
}

describe("本地诊断白名单", () => {
  it("固定字体样本跟随当前系统字体和实际字号字重，不再检查旧 MiSans", () => {
    const { fonts } = environment();
    vi.stubGlobal("getComputedStyle", () => ({ fontFamily: '"Microsoft YaHei UI", system-ui, sans-serif', fontSize: "15px", fontWeight: "700", lineHeight: "22px", opacity: "1", maskImage: "none", webkitMaskImage: "none" }));
    expect(collectClientDiagnostics()).toMatchObject({ fontFamily: "microsoft-yahei", fontSize: 15, fontWeight: 700, lineHeight: 22, fontFaceCheck: true });
    expect(fonts.check).toHaveBeenCalledWith('700 15px "microsoft yahei ui"', "待办事项 PomeTodo 0123456789");
  });

  it("只读取技术样式，固定样本文字不读取待办内容", () => {
    const { fonts } = environment();
    const result = collectClientDiagnostics();
    expect(result).toMatchObject({ sampleTarget: "task-title", dpr: 1.75, viewportWidth: 460, viewportHeight: 800, viewportScale: 1, fontFamily: "misans", fontSize: 15, fontWeight: 550, lineHeight: 21, effectiveOpacity: 0.85, listMaskApplied: true, fontFaceSetStatus: "loaded", fontFaceCheck: true });
    expect(fonts.check).toHaveBeenCalledWith('550 15px "misans"', "待办事项 PomeTodo 0123456789");
    expect(JSON.stringify(result)).not.toContain("textContent");
  });

  it("无效数字和未知字族不会透传任意 CSS 或秘密字符串", () => {
    const { fonts } = environment();
    vi.stubGlobal("getComputedStyle", () => ({ fontFamily: "secret customer name", fontSize: "NaN", fontWeight: "secret", lineHeight: "normal", opacity: "NaN", maskImage: "none", webkitMaskImage: "none" }));
    (window as unknown as { devicePixelRatio: number }).devicePixelRatio = Infinity;
    expect(collectClientDiagnostics()).toMatchObject({ dpr: null, fontFamily: "other", fontSize: null, fontWeight: null, lineHeight: null, effectiveOpacity: null, listMaskApplied: false, fontFaceCheck: null });
    expect(fonts.check).not.toHaveBeenCalled();
    expect(JSON.stringify(collectClientDiagnostics())).not.toContain("secret");
  });

  it("只读取真实界面模式和浮球状态，不按窗口尺寸猜测也不读文字", () => {
    const { doc, title, list } = environment();
    const classes = new Set(["docked-right", "peek-out", "dragging"]);
    const ball = { classList: { contains: (name: string) => classes.has(name) }, get textContent(): never { throw new Error("must not read task text"); } };
    const mode = { getAttribute: (name: string) => name === "data-display-mode" ? "workbench" : null };
    let panelOpen = true;
    doc.querySelector = (selector: string) => ({
      ".pome-floating-ball": ball,
      "[data-display-mode]": mode,
      ".pome-float-panel": panelOpen ? {} : null,
    }[selector] ?? (selector.includes(".task-list") ? list : selector.includes(".task-card-content") ? title : null)) as never;
    expect(collectClientDiagnostics()).toMatchObject({ uiState: { displayMode: "workbench", docked: "right", peekOut: true, dragging: true, expanded: true } });
    classes.clear();
    panelOpen = false;
    expect(collectClientDiagnostics()).toMatchObject({ uiState: { docked: "none", peekOut: false, dragging: false, expanded: false } });
  });

  it("没有对应界面或模式非法时标未知，技术状态不接受任意字符串", () => {
    const { doc } = environment();
    doc.querySelector = (selector: string) => selector === "[data-display-mode]" ? { getAttribute: () => "customer-secret-mode" } as never : null as never;
    const metrics = collectClientDiagnostics();
    expect(metrics).toMatchObject({ uiState: { displayMode: null, docked: null, peekOut: null, dragging: null, expanded: null } });
    expect(JSON.stringify(metrics)).not.toContain("secret");
  });

  it("关于页没有任务样本时区分根节点透明度和当前面板配置", () => {
    const { doc } = environment();
    doc.querySelector = () => null as never;
    vi.stubGlobal("getComputedStyle", () => ({ fontFamily: "MiSans", fontSize: "14px", fontWeight: "400", lineHeight: "20px", opacity: "1", maskImage: "none", webkitMaskImage: "none", getPropertyValue: (name: string) => name === "--panel-opacity" ? "0.85" : "" }));
    expect(collectClientDiagnostics()).toMatchObject({ sampleTarget: "root", effectiveOpacity: 1, configuredPanelOpacity: 0.85 });
  });

  it("启动和字体异常留有限记录，缩放事件合并，清理后停止监听", async () => {
    vi.useFakeTimers();
    const { fonts, win } = environment();
    const invoke = vi.fn().mockResolvedValue(undefined);
    const stop = startClientDiagnostics(invoke, "main");
    await vi.runAllTimersAsync();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][1]).toMatchObject({ input: { reason: "startup", surface: "main" } });
    fonts.dispatchEvent(new Event("loadingerror"));
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledTimes(2);
    win.dispatchEvent(new Event("resize"));
    win.dispatchEvent(new Event("resize"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(invoke).toHaveBeenCalledTimes(3);
    stop();
    fonts.dispatchEvent(new Event("loadingerror"));
    win.dispatchEvent(new Event("resize"));
    await vi.runAllTimersAsync();
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it("导出先留当前技术快照，取消保存仍为取消且不传文件路径", async () => {
    environment();
    const invoke = vi.fn().mockResolvedValue(null);
    expect(await exportClientDiagnostics(invoke)).toBeNull();
    expect(invoke.mock.calls[0]).toEqual(["pometodo_diagnostics_record_client", { input: { reason: "manual-export", surface: "main", metrics: collectClientDiagnostics() } }]);
    expect(invoke.mock.calls[1]).toEqual(["pometodo_diagnostics_export"]);
    invoke.mockClear();
    expect(await createSettingsServices(invoke).exportDiagnostics?.()).toBeNull();
    expect(invoke.mock.calls[1]).toEqual(["pometodo_diagnostics_export"]);
  });

  it("等待任务样本的观察器卸载即停止，不留下计时器或后续采样", async () => {
    vi.useFakeTimers();
    const { doc, title } = environment();
    let ready = false;
    doc.querySelector = () => ready ? title : null as never;
    const disconnect = vi.fn();
    let callback!: () => void;
    vi.stubGlobal("MutationObserver", class { constructor(next: () => void) { callback = next; } observe() {} disconnect = disconnect; });
    const invoke = vi.fn().mockResolvedValue(undefined);
    const stop = startClientDiagnostics(invoke);
    await vi.advanceTimersByTimeAsync(0);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][1].input.metrics.sampleTarget).toBe("root");
    stop();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    ready = true;
    callback();
    await vi.runAllTimersAsync();
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
