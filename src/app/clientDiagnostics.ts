import type { InvokeCommand } from "../native/todoServices";

export type DiagnosticSurface = "main" | "workspace" | "floating";
export type ClientDiagnosticReason = "startup" | "sample-ready" | "font-loading-error" | "viewport-change" | "manual-export" | "floating-sync-error" | "state-change";
export interface DiagnosticUiState {
  displayMode: "quick" | "workbench" | null;
  docked: "none" | "left" | "right" | null;
  peekOut: boolean | null;
  dragging: boolean | null;
  expanded: boolean | null;
}
export interface ClientDiagnosticMetrics {
  sampleTarget: "task-title" | "floating-label" | "root";
  dpr: number | null;
  viewportWidth: number | null;
  viewportHeight: number | null;
  viewportScale: number | null;
  fontFamily: "misans" | "microsoft-yahei" | "system" | "other";
  fontSize: number | null;
  fontWeight: number | null;
  lineHeight: number | null;
  effectiveOpacity: number | null;
  configuredPanelOpacity: number | null;
  listMaskApplied: boolean;
  fontFaceSetStatus: "loading" | "loaded" | "unavailable";
  /** FontFaceSet.check 只反映固定样本的可用状态，不证明真实任务用了哪种字体。 */
  fontFaceCheck: boolean | null;
  uiState?: DiagnosticUiState;
}

function finite(value: number, max: number, min = 0): number | null {
  return Number.isFinite(value) && value >= min && value <= max ? Math.round(value * 1000) / 1000 : null;
}

function collectUiState(): DiagnosticUiState {
  const mode = document.querySelector<HTMLElement>("[data-display-mode]")?.getAttribute?.("data-display-mode");
  const classes = document.querySelector<HTMLElement>(".pome-floating-ball")?.classList;
  return {
    displayMode: mode === "quick" || mode === "workbench" ? mode : null,
    docked: classes ? classes.contains("docked-left") ? "left" : classes.contains("docked-right") ? "right" : "none" : null,
    peekOut: classes ? classes.contains("peek-out") : null,
    dragging: classes ? classes.contains("dragging") : null,
    expanded: classes ? Boolean(document.querySelector(".pome-float-panel")) : null,
  };
}

/** 不读节点内容、账号、路径或剪贴板；CSS 字符串只归入固定枚举。 */
export function collectClientDiagnostics(): ClientDiagnosticMetrics {
  const taskTitle = document.querySelector<HTMLElement>(".task-card-content h2, .todo-card-title");
  const floatingLabel = taskTitle ? null : document.querySelector<HTMLElement>(".pome-float-classic strong");
  const title = taskTitle ?? floatingLabel ?? document.documentElement;
  const style = getComputedStyle(title);
  const firstFamily = style.fontFamily.split(",")[0]?.replace(/["']/g, "").trim().toLowerCase();
  const fontFamily = firstFamily === "misans" ? "misans" : firstFamily === "microsoft yahei ui" || firstFamily === "microsoft yahei" ? "microsoft-yahei" : ["system-ui", "sans-serif", "-apple-system", "segoe ui"].includes(firstFamily ?? "") ? "system" : "other";
  let opacity: number | null = 1;
  let ancestorMaskApplied = false;
  let ancestor: HTMLElement | null = title;
  for (let depth = 0; ancestor && depth < 16; depth += 1, ancestor = ancestor.parentElement) {
    const ancestorStyle = getComputedStyle(ancestor);
    ancestorMaskApplied ||= [ancestorStyle.maskImage, ancestorStyle.webkitMaskImage].some((value) => Boolean(value) && value !== "none");
    const part = finite(Number.parseFloat(ancestorStyle.opacity), 1);
    if (part === null) { opacity = null; break; }
    opacity *= part;
  }
  const list = document.querySelector<HTMLElement>(".task-list, .overview-column-list, .todo-list");
  const listStyle = list ? getComputedStyle(list) : null;
  const listMaskApplied = ancestorMaskApplied || [listStyle?.maskImage, listStyle?.webkitMaskImage].some((value) => Boolean(value) && value !== "none");
  const fonts = document.fonts;
  const fontSize = finite(Number.parseFloat(style.fontSize), 1000);
  const fontWeight = finite(Number.parseFloat(style.fontWeight), 1000);
  let fontFaceCheck: boolean | null = null;
  // 只检查已归入白名单的字族和固定样本，不读任务文字，也不把字体可用误当成真实字形证明。
  if (fontFamily !== "other" && fontSize !== null && fontWeight !== null) {
    const family = firstFamily === "system-ui" || firstFamily === "sans-serif" ? firstFamily : `"${firstFamily}"`;
    try { fontFaceCheck = fonts?.check(`${fontWeight} ${fontSize}px ${family}`, "待办事项 PomeTodo 0123456789") ?? null; } catch { /* 不采集浏览器异常字符串。 */ }
  }
  return {
    sampleTarget: taskTitle ? "task-title" : floatingLabel ? "floating-label" : "root",
    dpr: finite(window.devicePixelRatio, 16, 0.1),
    viewportWidth: finite(window.innerWidth, 100000),
    viewportHeight: finite(window.innerHeight, 100000),
    viewportScale: finite(window.visualViewport?.scale ?? 1, 16, 0.1),
    fontFamily,
    fontSize,
    fontWeight,
    lineHeight: finite(Number.parseFloat(style.lineHeight), 10000),
    effectiveOpacity: opacity === null ? null : finite(opacity, 1),
    configuredPanelOpacity: finite(Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue?.("--panel-opacity") ?? ""), 1),
    listMaskApplied,
    fontFaceSetStatus: fonts?.status === "loaded" ? "loaded" : fonts?.status === "loading" ? "loading" : "unavailable",
    fontFaceCheck,
    uiState: collectUiState(),
  };
}

export async function recordClientDiagnostics(invoke: InvokeCommand, reason: ClientDiagnosticReason, surface: DiagnosticSurface = "main"): Promise<void> {
  await invoke("pometodo_diagnostics_record_client", { input: { reason, surface, metrics: collectClientDiagnostics() } });
}

/** 不阻塞启动；首次字体就绪或两秒后采一次，resize 合并，卸载取消监听与定时器。 */
export function startClientDiagnostics(invoke: InvokeCommand, surface: DiagnosticSurface = "main"): () => void {
  let stopped = false;
  let started = false;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  let sampleObserver: MutationObserver | undefined;
  let sampleTimer: ReturnType<typeof setTimeout> | undefined;
  const record = (reason: ClientDiagnosticReason) => {
    if (!stopped) void recordClientDiagnostics(invoke, reason, surface).catch(() => undefined);
  };
  const startup = () => {
    if (started || stopped) return;
    started = true;
    clearTimeout(startupTimer);
    record("startup");
    // 任务异步加载时仅等第一个样式样本出现；不观察或读取任务正文，最多保留十五秒。
    if (collectClientDiagnostics().sampleTarget === "root" && typeof MutationObserver !== "undefined") {
      sampleObserver = new MutationObserver(() => {
        if (stopped) return;
        if (collectClientDiagnostics().sampleTarget === "root") return;
        sampleObserver?.disconnect();
        clearTimeout(sampleTimer);
        record("sample-ready");
      });
      sampleObserver.observe(document.documentElement, { childList: true, subtree: true });
      sampleTimer = setTimeout(() => sampleObserver?.disconnect(), 15000);
    }
  };
  const startupTimer = setTimeout(startup, 2000);
  void document.fonts?.ready.then(startup).catch(startup);
  const fontError = () => record("font-loading-error");
  const resize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => record("viewport-change"), 5000);
  };
  document.fonts?.addEventListener("loadingerror", fontError);
  window.addEventListener("resize", resize);
  window.visualViewport?.addEventListener?.("resize", resize);
  return () => {
    stopped = true;
    clearTimeout(startupTimer);
    clearTimeout(resizeTimer);
    clearTimeout(sampleTimer);
    sampleObserver?.disconnect();
    document.fonts?.removeEventListener("loadingerror", fontError);
    window.removeEventListener("resize", resize);
    window.visualViewport?.removeEventListener?.("resize", resize);
  };
}

export async function exportClientDiagnostics(invoke: InvokeCommand): Promise<{ message: string } | null> {
  await recordClientDiagnostics(invoke, "manual-export");
  return invoke("pometodo_diagnostics_export");
}
