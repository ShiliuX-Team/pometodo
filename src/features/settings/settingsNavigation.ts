import type { FloatingBallSkin } from "../../contracts/settings";

export type SettingsPaneId =
  | "general"
  | "appearance"
  | "floatingBall"
  | "reminder"
  | "dateSource"
  | "categories"
  | "statuses"
  | "smartArrange"
  | "selectionCapture"
  | "dataBackup"
  | "account"
  | "feedback"
  | "about";

export interface SettingsNavigationItem {
  id: SettingsPaneId;
  label: string;
}

export interface SettingsNavigationGroup {
  caption?: string;
  items: readonly SettingsNavigationItem[];
}

/** 设置入口按用户要完成的事情分组；智能整理是记完事就要用的一件，所以和日期标签、分类、状态同组并排在最前。 */
export const settingsNavigationGroups: readonly SettingsNavigationGroup[] = [
  {
    items: [
      { id: "general", label: "通用" },
      { id: "appearance", label: "外观" },
      { id: "floatingBall", label: "浮球" },
      { id: "reminder", label: "提醒" },
    ],
  },
  {
    caption: "任务",
    items: [
      { id: "smartArrange", label: "智能整理" },
      { id: "selectionCapture", label: "划词工具条" },
      { id: "dateSource", label: "日期标签" },
      { id: "categories", label: "分类管理" },
      { id: "statuses", label: "状态管理" },
    ],
  },
  {
    caption: "数据与账户",
    items: [{ id: "dataBackup", label: "数据与备份" }, { id: "account", label: "账户与同步" }],
  },
  // 「关于」这组只有一项，再顶一个同名标题＝让用户多读一层，标题去掉、靠间距分组。
  {
    items: [{ id: "about", label: "关于" }],
  },
] as const;

export const settingsNavigationItems = settingsNavigationGroups.flatMap((group) => group.items);

/**
 * 「账户与同步」只有官方服务壳才有（自带 Key 版没有账号与云端同步）。
 * 没有账户节点时把这一项整个摘掉，而不是留一个点进去空白的页。
 */
export function visibleSettingsGroups(hasAccountPage: boolean, hasFeedback = false): readonly SettingsNavigationGroup[] {
  if (hasAccountPage && !hasFeedback) return settingsNavigationGroups;
  return settingsNavigationGroups
    .map((group) => ({ ...group, ...(hasFeedback && group.items.some(item => item.id === "about") ? { caption: "帮助与支持" } : {}), items: group.items.flatMap((item): SettingsNavigationItem[] => {
      if (item.id === "account" && !hasAccountPage) return [];
      return item.id === "about" && hasFeedback ? [{ id: "feedback", label: "反馈与建议" }, item] : [item];
    }) }))
    .filter((group) => group.items.length > 0);
}

/** 开启浮球时说明当前选择；关闭时不在导航里留下失效的球型名称。 */
export function floatingBallSummary(enabled: boolean, skin: FloatingBallSkin | null | undefined): string | undefined {
  if (!enabled || !skin) return undefined;
  return skin === "xiaomo" ? "小沫" : "经典";
}

export function settingsNavigationSummaries(input: {
  smartArrange: string;
  syncEnabled: boolean;
  autoBackupEnabled: boolean;
  version: string;
  /** 浮球开启时显示当前球型；关闭时留空。 */
  floatingBall?: string;
}): Partial<Record<SettingsPaneId, string>> {
  return {
    ...(input.floatingBall ? { floatingBall: input.floatingBall } : null),
    smartArrange: input.smartArrange,
    // 没开的那一件右侧不写字：侧栏只报已经成立的事实，不留一排"未开启"当噪音。
    ...(input.autoBackupEnabled ? { dataBackup: "自动备份已开启" } : null),
    ...(input.syncEnabled ? { account: "自动同步已开启" } : null),
    about: input.version,
  };
}

export function isSettingsPaneId(value: string): value is SettingsPaneId {
  return value === "feedback" || settingsNavigationItems.some((item) => item.id === value);
}

export interface SettingsNavigationState {
  selectedPane: SettingsPaneId;
  /** 窄窗专用：true 表示显示设置目录，false 表示显示选中的设置页。 */
  narrowIndexOpen: boolean;
}

export function createSettingsNavigationState(wideLayout: boolean): SettingsNavigationState {
  return { selectedPane: "general", narrowIndexOpen: !wideLayout };
}

export function selectSettingsPane(
  state: SettingsNavigationState,
  selectedPane: SettingsPaneId,
): SettingsNavigationState {
  if (state.selectedPane === selectedPane && !state.narrowIndexOpen) return state;
  return { selectedPane, narrowIndexOpen: false };
}

export function showSettingsIndex(state: SettingsNavigationState): SettingsNavigationState {
  if (state.narrowIndexOpen) return state;
  return { ...state, narrowIndexOpen: true };
}

export function isSettingsPaneVisible(
  state: SettingsNavigationState,
  wideLayout: boolean,
  pane: SettingsPaneId,
): boolean {
  return state.selectedPane === pane && (wideLayout || !state.narrowIndexOpen);
}
