import { describe, expect, it } from "vitest";
import {
  DEFAULT_DISPLAY_PROFILES,
  DISPLAY_MODE_QUICK,
  DISPLAY_MODE_WORKBENCH,
  getDisplayModeForWidth,
  getLayoutBandForWidth,
  readDisplayProfiles,
  readWorkbenchSidebarCollapsed,
  readDisplayMode,
  rememberDisplayProfile,
  writeDisplayProfiles,
  writeWorkbenchSidebarCollapsed,
  writeDisplayMode,
} from "./workspaceMode";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem(key: string) { return values.get(key) ?? null; },
    setItem(key: string, value: string) { values.set(key, value); },
  };
}

describe("正式版两种工作区形态", () => {
  it("默认快捷面板并拒绝无效保存值", () => {
    const target = storage();
    expect(readDisplayMode(target)).toBe(DISPLAY_MODE_QUICK);
    writeDisplayMode(target, DISPLAY_MODE_WORKBENCH);
    expect(readDisplayMode(target)).toBe(DISPLAY_MODE_WORKBENCH);
    target.setItem("pometodo.display-mode", "unknown");
    expect(readDisplayMode(target)).toBe(DISPLAY_MODE_QUICK);
  });

  it("920 以上进入工作台，720 以下退出，形成稳定滞回区", () => {
    expect(getDisplayModeForWidth(919, DISPLAY_MODE_QUICK)).toBe(DISPLAY_MODE_QUICK);
    expect(getDisplayModeForWidth(920, DISPLAY_MODE_QUICK)).toBe(DISPLAY_MODE_WORKBENCH);
    expect(getDisplayModeForWidth(721, DISPLAY_MODE_WORKBENCH)).toBe(DISPLAY_MODE_WORKBENCH);
    expect(getDisplayModeForWidth(720, DISPLAY_MODE_WORKBENCH)).toBe(DISPLAY_MODE_QUICK);
  });

  it("首次使用最窄快捷面板，保留已有用户记住的尺寸", () => {
    const target = storage();
    expect(readDisplayProfiles(target).quick).toEqual({ width: 400, height: 660 });
    target.setItem("pometodo.display-profiles.v4", JSON.stringify({ quick: { width: 760, height: 700 }, workbench: { width: 1250, height: 850 } }));
    expect(readDisplayProfiles(target)).toEqual({ quick: { width: 760, height: 700 }, workbench: { width: 1250, height: 850 } });
  });

  it("保存快捷面板与工作台两套独立窗口尺寸", () => {    const target = storage();
    expect(readDisplayProfiles(target)).toEqual(DEFAULT_DISPLAY_PROFILES);

    const next = rememberDisplayProfile(DEFAULT_DISPLAY_PROFILES, DISPLAY_MODE_QUICK, { width: 610, height: 790 });
    writeDisplayProfiles(target, next);
    expect(readDisplayProfiles(target)).toEqual({
      quick: { width: 610, height: 790 },
      workbench: { width: 1180, height: 820 },
    });
  });

  it("允许并记住 400 像素宽的快捷面板", () => {
    const target = storage();
    const saved = writeDisplayProfiles(target, { quick: { width: 400, height: 660 } });

    expect(saved.quick.width).toBe(400);
    expect(readDisplayProfiles(target).quick.width).toBe(400);
  });

  it("工作台侧栏记住 58/240 两种形态，并随宽度给出布局档位", () => {
    const target = storage();
    expect(readWorkbenchSidebarCollapsed(target)).toBeNull();
    writeWorkbenchSidebarCollapsed(target, true);
    expect(readWorkbenchSidebarCollapsed(target)).toBe(true);
    writeWorkbenchSidebarCollapsed(target, false);
    expect(readWorkbenchSidebarCollapsed(target)).toBe(false);
    expect(getLayoutBandForWidth(919)).toBe("narrow");
    expect(getLayoutBandForWidth(920)).toBe("icons");
    expect(getLayoutBandForWidth(1380)).toBe("full");
  });

  it("切换形态途中的中间宽度不会被记成快捷面板尺寸", () => {
    // 工作台宽度出现在快捷面板记录里时，会让“返回快捷面板”沿用宽窗口，表现为点了没反应。
    const profiles = rememberDisplayProfile(DEFAULT_DISPLAY_PROFILES, DISPLAY_MODE_QUICK, { width: 1180, height: 820 });
    expect(profiles.quick).toEqual(DEFAULT_DISPLAY_PROFILES.quick);
    expect(profiles.workbench).toEqual(DEFAULT_DISPLAY_PROFILES.workbench);
  });

  it("落在形态范围内的尺寸照旧会被记住", () => {
    const profiles = rememberDisplayProfile(DEFAULT_DISPLAY_PROFILES, DISPLAY_MODE_QUICK, { width: 640, height: 900 });
    expect(profiles.quick).toEqual({ width: 640, height: 900 });
    const wide = rememberDisplayProfile(DEFAULT_DISPLAY_PROFILES, DISPLAY_MODE_WORKBENCH, { width: 1320, height: 900 });
    expect(wide.workbench).toEqual({ width: 1320, height: 900 });
  });
});
