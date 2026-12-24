import { describe, expect, it } from "vitest";
import {
  createSettingsNavigationState,
  floatingBallSummary,
  isSettingsPaneId,
  isSettingsPaneVisible,
  selectSettingsPane,
  settingsNavigationSummaries,
  settingsNavigationGroups,
  showSettingsIndex,
  visibleSettingsGroups,
} from "./settingsNavigation";

describe("设置页导航模型", () => {
  it("新回复入口能识别动态反馈分页，不把它当作旧分组", () => {
    expect(isSettingsPaneId("feedback")).toBe(true);
    expect(isSettingsPaneId("not-a-pane")).toBe(false);
  });
  it("反馈能力只在官方壳开启，与关于同组并排在其上方", () => {
    expect(visibleSettingsGroups(true, true).at(-1)).toEqual({ caption: "帮助与支持", items: [{ id: "feedback", label: "反馈与建议" }, { id: "about", label: "关于" }] });
    expect(visibleSettingsGroups(false).flatMap(group => group.items).some(item => item.id === "feedback")).toBe(false);
  });
  it("按用户任务分组：智能整理排在任务管理之前，账户与同步紧跟数据与备份", () => {
    expect(settingsNavigationGroups).toEqual([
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
        items: [
          { id: "dataBackup", label: "数据与备份" },
          { id: "account", label: "账户与同步" },
        ],
      },
      {
        items: [{ id: "about", label: "关于" }],
      },
    ]);
    // 智能整理不再单独成组：它是"记完事就要用"的那一件，和日期标签同一组、排最前。
    expect(settingsNavigationGroups.some((group) => group.caption === "智能服务")).toBe(false);
    expect(isSettingsPaneId("account")).toBe(true);
    expect(isSettingsPaneId("floatingBall")).toBe(true);
    expect(isSettingsPaneId("smartArrange")).toBe(true);
    expect(isSettingsPaneId("selectionCapture")).toBe(true);
    // 导航按"每组第一项"当 React key（早先用标题，删掉一个标题就撞出过整页空白）。
    // 所以每组都必须有第一项、且第一项不与他人重复。
    const keys = settingsNavigationGroups.map((group) => group.items[0]?.id);
    expect(keys.every(Boolean)).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("自带 Key 版没有账户节点，整项从导航里摘掉", () => {
    const ids = (hasAccount: boolean) => visibleSettingsGroups(hasAccount).flatMap((group) => group.items).map((item) => item.id);
    expect(ids(true)).toContain("account");
    expect(ids(false)).not.toContain("account");
    // 摘掉账户项不能留下只有标题没有内容的空分组。
    expect(visibleSettingsGroups(false).some((group) => group.items.length === 0)).toBe(false);
    expect(visibleSettingsGroups(false).map((group) => group.caption)).toContain("数据与账户");
  });

  it("从窄窗进入某项后，切到宽窗仍保留当前项", () => {
    const initial = createSettingsNavigationState(false);
    expect(initial).toEqual({ selectedPane: "general", narrowIndexOpen: true });

    const selected = selectSettingsPane(initial, "smartArrange");
    expect(isSettingsPaneVisible(selected, false, "smartArrange")).toBe(true);
    expect(isSettingsPaneVisible(selected, true, "smartArrange")).toBe(true);
    expect(isSettingsPaneVisible(selected, true, "general")).toBe(false);
  });

  it("划词工具条与智能整理同级，窄宽窗都能独立进入并返回目录",()=>{
    const selected=selectSettingsPane(createSettingsNavigationState(false),'selectionCapture');
    expect(isSettingsPaneVisible(selected,false,'selectionCapture')).toBe(true);
    expect(isSettingsPaneVisible(selected,true,'smartArrange')).toBe(false);
    expect(isSettingsPaneVisible(showSettingsIndex(selected),false,'selectionCapture')).toBe(false);
  });

  it("窄窗返回目录时隐藏内容，但保留上次选中的项目", () => {
    const selected = selectSettingsPane(createSettingsNavigationState(false), "dataBackup");
    const index = showSettingsIndex(selected);

    expect(index).toEqual({ selectedPane: "dataBackup", narrowIndexOpen: true });
    expect(isSettingsPaneVisible(index, false, "dataBackup")).toBe(false);
    expect(isSettingsPaneVisible(index, true, "dataBackup")).toBe(true);
  });

  it("只给能从真实状态得出的入口增加摘要", () => {
    // 两项都没开：右侧一律不写字，只留版本号这种恒成立的事实。
    expect(settingsNavigationSummaries({
      smartArrange: "剩 42 次",
      syncEnabled: false,
      autoBackupEnabled: false,
      version: "0.2.0",
    })).toEqual({
      smartArrange: "剩 42 次",
      about: "0.2.0",
    });

    // 开了才报那一项；备份与同步各说各的，不互相代答。
    expect(settingsNavigationSummaries({
      smartArrange: "剩 42 次",
      syncEnabled: true,
      autoBackupEnabled: false,
      version: "0.2.0",
    })).toEqual({ smartArrange: "剩 42 次", account: "自动同步已开启", about: "0.2.0" });
    expect(settingsNavigationSummaries({
      smartArrange: "自有 Key · DeepSeek",
      syncEnabled: true,
      autoBackupEnabled: true,
      version: "0.2.0",
    })).toMatchObject({ dataBackup: "自动备份已开启", account: "自动同步已开启" });

    // 开启时标出当前球型；关闭浮球时整行摘要留空。
    expect(floatingBallSummary(true, "classic")).toBe("经典");
    expect(floatingBallSummary(true, "xiaomo")).toBe("小沫");
    expect(floatingBallSummary(false, "xiaomo")).toBeUndefined();
    expect(settingsNavigationSummaries({
      smartArrange: "剩 42 次", syncEnabled: false, autoBackupEnabled: false, version: "0.2.0", floatingBall: "经典",
    }).floatingBall).toBe("经典");
    expect(settingsNavigationSummaries({
      smartArrange: "剩 42 次", syncEnabled: false, autoBackupEnabled: false, version: "0.2.0",
    })).not.toHaveProperty("floatingBall");
  });
});
