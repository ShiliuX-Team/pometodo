import { describe, expect, it } from "vitest";
import { statusBarHint } from "./statusHint";

const base = { dialogOpen: false, showingLogin: false, recognizing: false, smartArrangeAvailable: false };

describe("底栏动态提示", () => {
  it("列表页按智能整理状态区分引导", () => {
    expect(statusBarHint({ ...base, smartArrangeAvailable: true })).toBe("按 Ctrl+N 新增，按 Ctrl+V 一键整理");
    expect(statusBarHint(base)).toBe("按 Ctrl+N 新增");
  });
  it("新增/编辑页提示只保留整理快捷键", () => {
    expect(statusBarHint({ ...base, dialogOpen: true, smartArrangeAvailable: true })).toBe("");
    expect(statusBarHint({ ...base, dialogOpen: true })).toBe("");
    expect(statusBarHint({ ...base, dialogOpen: true, smartArrangeHintRequested: true, smartArrangeAvailable: true })).toBe("按 Ctrl+V 整理剪贴板");
    expect(statusBarHint({ ...base, dialogOpen: true, smartArrangeHintRequested: true })).toBe("请先在设置中开启智能整理，再用 Ctrl+V 整理剪贴板");
  });
  it("扫码、整理中优先于普通提示", () => {
    expect(statusBarHint({ ...base, dialogOpen: true, showingLogin: true })).toBe("请使用微信扫码确认");
    expect(statusBarHint({ ...base, dialogOpen: true, recognizing: true, smartArrangeAvailable: true })).toBe("正在整理…");
    expect(statusBarHint({ ...base, recognizing: true })).toBe("正在整理…");
  });
  it("编辑任务分类时提示最轻的操作方法", () => {
    expect(statusBarHint({ ...base, editingTabs: true })).toBe("点击文字修改　对勾保存　叉号取消");
  });
});
