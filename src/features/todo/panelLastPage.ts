import type { WorkspaceView } from "./next/workspaceGroups";
import { DISPLAY_MODE_WORKBENCH, type DisplayMode } from "./workspaceMode";

/**
 * 双击浮球打开面板时回到「上次收起面板时所在的那一页」（2026-10-12 刘总）。
 * 两种形态各记各的，存在本机 localStorage，重启后仍在。
 * 第一次打开（没有记录）：工作台 → 总览；快捷面板 → 今日。记下的那页已不存在时同样回到这两个默认页。
 */
export const PANEL_LAST_PAGE_STORAGE_KEY = "pometodo.panel-last-page.v1";
export type PanelPage = WorkspaceView | "overview";
export type PanelLastPages = Partial<Record<DisplayMode, PanelPage>>;
type StorageLike = Pick<Storage, "getItem" | "setItem">;

const PAGES: readonly PanelPage[] = ["overview", "today", "waiting", "pending", "in-progress", "completed", "stopped"];
const isPage = (value: unknown): value is PanelPage => typeof value === "string" && (PAGES as readonly string[]).includes(value);

export function readPanelLastPages(storage: StorageLike | null | undefined): PanelLastPages {
  try {
    const raw = storage?.getItem(PANEL_LAST_PAGE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object") return {};
    const result: PanelLastPages = {};
    if (isPage(parsed.workbench)) result.workbench = parsed.workbench;
    if (isPage(parsed.quick) && parsed.quick !== "overview") result.quick = parsed.quick;
    return result;
  } catch { return {}; }
}

export function writePanelLastPage(storage: StorageLike | null | undefined, mode: DisplayMode, page: PanelPage): PanelLastPages {
  const next = { ...readPanelLastPages(storage), [mode]: page };
  try { storage?.setItem(PANEL_LAST_PAGE_STORAGE_KEY, JSON.stringify(next)); } catch { /* 存不下就只在本次会话里生效 */ }
  return next;
}

/** 该回到哪一页：exists 判断某个列表页现在还在不在（被隐藏的状态页算不在）。 */
export function resolvePanelPage(mode: DisplayMode, saved: PanelPage | undefined, exists: (view: WorkspaceView) => boolean): PanelPage {
  const fallback: PanelPage = mode === DISPLAY_MODE_WORKBENCH ? "overview" : "today";
  if (!saved) return fallback;
  if (saved === "overview") return mode === DISPLAY_MODE_WORKBENCH ? "overview" : fallback;
  return exists(saved) ? saved : fallback;
}
