export const DISPLAY_MODE_QUICK = "quick" as const;
export const DISPLAY_MODE_WORKBENCH = "workbench" as const;
export type DisplayMode = typeof DISPLAY_MODE_QUICK | typeof DISPLAY_MODE_WORKBENCH;

export const AUTO_WORKBENCH_ENTER_MIN_WIDTH = 920;
export const AUTO_WORKBENCH_EXIT_MAX_WIDTH = 720;
export const AUTO_WORKBENCH_FULL_MIN_WIDTH = 1380;
export const QUICK_WINDOW_MIN_WIDTH = 400;
/* 快捷面板的默认宽度。宽度由用户拖动决定并被记住，不再由状态栏内容反推。 */
export const QUICK_PANEL_DEFAULT_WIDTH = QUICK_WINDOW_MIN_WIDTH;
// 之前是 960：列表 + 460 编辑栏几乎贴在一起，卡片右上的闪电图标会和日期挤在一起。
// 1120 给两栏都留出呼吸空间。
export const WORKBENCH_WINDOW_MIN_WIDTH = 1120;
export const DISPLAY_MODE_STORAGE_KEY = "pometodo.display-mode";
/* 记忆的窗口尺寸带版本号：v1 可能残留形态切换途中的中间宽度（表现为返回快捷面板后窗口仍然很宽），
   因此换用 v2 让旧记录失效，回到默认的 560×760 / 1180×820。 */
/* v3：形态与窗口宽度解耦后，旧记录里的中间宽度不再适用（工作台默认回到 1180）。
   v4：快捷面板宽度改由用户拖动决定，旧的 560 会把新默认的 760 盖住，换键让旧值失效。 */
export const DISPLAY_PROFILES_STORAGE_KEY = "pometodo.display-profiles.v4";
export const WORKBENCH_SIDEBAR_STORAGE_KEY = "pometodo.workbench-sidebar";

export interface DisplayProfile {
  width: number;
  height: number;
}

export interface DisplayProfiles {
  quick: DisplayProfile;
  workbench: DisplayProfile;
}

export const DEFAULT_DISPLAY_PROFILES: DisplayProfiles = {
  // 首次使用从最窄快捷面板开始；沿用 v4 存储键，保留已有用户记住的尺寸。
  // 宽高都由用户自己调、自己记，不再由内部内容反过来决定。
  quick: { width: QUICK_PANEL_DEFAULT_WIDTH, height: 660 },
  workbench: { width: 1180, height: 820 },
};

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function isDisplayMode(value: unknown): value is DisplayMode {
  return value === DISPLAY_MODE_QUICK || value === DISPLAY_MODE_WORKBENCH;
}

function safeDimension(value: unknown, fallback: number, minimum: number, maximum = Number.POSITIVE_INFINITY) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(number)));
}

function normalizeProfile(mode: DisplayMode, profile: Partial<DisplayProfile> | null | undefined): DisplayProfile {
  const fallback = DEFAULT_DISPLAY_PROFILES[mode];
  if (mode === DISPLAY_MODE_QUICK) {
    return {
      // 上限留到 919：再宽就该是工作台了（920 是自动进工作台的阈值）。
      width: safeDimension(profile?.width, fallback.width, QUICK_WINDOW_MIN_WIDTH, AUTO_WORKBENCH_ENTER_MIN_WIDTH - 1),
      height: safeDimension(profile?.height, fallback.height, 480),
    };
  }
  return {
    width: safeDimension(profile?.width, fallback.width, WORKBENCH_WINDOW_MIN_WIDTH),
    height: safeDimension(profile?.height, fallback.height, 560),
  };
}

export function readDisplayMode(storage: StorageLike | null | undefined): DisplayMode {
  const value = storage?.getItem(DISPLAY_MODE_STORAGE_KEY);
  return isDisplayMode(value) ? value : DISPLAY_MODE_QUICK;
}

export function writeDisplayMode(storage: StorageLike | null | undefined, mode: DisplayMode) {
  storage?.setItem(DISPLAY_MODE_STORAGE_KEY, mode);
}

export function readDisplayProfiles(storage: StorageLike | null | undefined): DisplayProfiles {
  let saved: Partial<DisplayProfiles> = {};
  try {
    saved = JSON.parse(storage?.getItem(DISPLAY_PROFILES_STORAGE_KEY) ?? "{}") as Partial<DisplayProfiles>;
  } catch {
    saved = {};
  }
  return {
    quick: normalizeProfile(DISPLAY_MODE_QUICK, saved.quick),
    workbench: normalizeProfile(DISPLAY_MODE_WORKBENCH, saved.workbench),
  };
}

export function writeDisplayProfiles(storage: StorageLike | null | undefined, profiles: Partial<DisplayProfiles>): DisplayProfiles {
  const normalized = {
    quick: normalizeProfile(DISPLAY_MODE_QUICK, profiles.quick),
    workbench: normalizeProfile(DISPLAY_MODE_WORKBENCH, profiles.workbench),
  };
  storage?.setItem(DISPLAY_PROFILES_STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

export function rememberDisplayProfile(
  profiles: DisplayProfiles,
  mode: DisplayMode,
  viewport: Partial<DisplayProfile>,
): DisplayProfiles {
  const next = {
    quick: normalizeProfile(DISPLAY_MODE_QUICK, profiles.quick),
    workbench: normalizeProfile(DISPLAY_MODE_WORKBENCH, profiles.workbench),
  };
  // 只有窗口尺寸真的落在当前形态的范围内才记住；切换形态途中的中间宽度不属于用户选择，
  // 记下来会让「返回快捷面板」沿用工作台宽度，表现为点了没有反应。
  const inModeRange = mode === DISPLAY_MODE_QUICK
    ? Number(viewport.width) < AUTO_WORKBENCH_ENTER_MIN_WIDTH
    : !Number.isFinite(Number(viewport.width)) || Number(viewport.width) >= AUTO_WORKBENCH_ENTER_MIN_WIDTH;
  if (inModeRange) next[mode] = normalizeProfile(mode, viewport);
  return next;
}

export function readWorkbenchSidebarCollapsed(storage: StorageLike | null | undefined): boolean | null {
  const value = storage?.getItem(WORKBENCH_SIDEBAR_STORAGE_KEY);
  if (value === "collapsed") return true;
  if (value === "expanded") return false;
  return null;
}

export function writeWorkbenchSidebarCollapsed(storage: StorageLike | null | undefined, collapsed: boolean): boolean {
  storage?.setItem(WORKBENCH_SIDEBAR_STORAGE_KEY, collapsed ? "collapsed" : "expanded");
  return collapsed;
}

export type WorkspaceLayoutBand = "narrow" | "icons" | "full";

export function getLayoutBandForWidth(width: number): WorkspaceLayoutBand {
  if (!Number.isFinite(width) || width < AUTO_WORKBENCH_ENTER_MIN_WIDTH) return "narrow";
  return width >= AUTO_WORKBENCH_FULL_MIN_WIDTH ? "full" : "icons";
}

export function getDisplayModeForWidth(width: number, current: DisplayMode): DisplayMode {
  if (!Number.isFinite(width)) return current;
  if (current === DISPLAY_MODE_QUICK && width >= AUTO_WORKBENCH_ENTER_MIN_WIDTH) {
    return DISPLAY_MODE_WORKBENCH;
  }
  if (current === DISPLAY_MODE_WORKBENCH && width <= AUTO_WORKBENCH_EXIT_MAX_WIDTH) {
    return DISPLAY_MODE_QUICK;
  }
  return current;
}
