import { describe, expect, it } from "vitest";
import { settingsExitActivity, categoryExitDraft, statusExitDraft, feedbackExitActivity } from "./settingsExitActivity";

describe("设置页退出保护", () => {
  it("普通设置和关于页空闲可退出，未保存Key和日期编辑均阻止", () => {
    expect(settingsExitActivity({})).toEqual({ busy: false, draftOpen: false });
    for (const part of [{ keyDraft: "secret fixture" }, { quickDueEditor: {} }, { categoryDraft: true }, { statusDraft: true }, { directoryPreview: {} }, { importPreview: {} }, { confirm: {} }]) {
      expect(settingsExitActivity(part).draftOpen).toBe(true);
    }
  });
  it("透明度尚未落盘视为草稿，写入进行中先等待，保存失败仍保留保护", () => {
    expect(settingsExitActivity({ opacityDraft: 75, savedOpacity: 100 })).toEqual({ busy: false, draftOpen: true });
    expect(settingsExitActivity({ opacityDraft: 75, savedOpacity: 75 })).toEqual({ busy: false, draftOpen: false });
    expect(settingsExitActivity({ saving: true, opacityDraft: 75, savedOpacity: 100 })).toEqual({ busy: true, draftOpen: true });
    expect(settingsExitActivity({ selectionBusy: true }).busy).toBe(true);
    expect(settingsExitActivity({ opacityPending: true, opacityDraft: 75, savedOpacity: 100 })).toEqual({ busy: true, draftOpen: true });
  });
  it("分类未保存改名或新增即阻止，成功反映到数据后解除", () => {
    const categories = [{ originalName: "a", displayName: "A" }];
    expect(categoryExitDraft(categories, { a: "B" }, false, null)).toBe(true);
    expect(categoryExitDraft(categories, { a: "A" }, true, null)).toBe(true);
    expect(categoryExitDraft(categories, { a: "A" }, false, null)).toBe(false);
    expect(categoryExitDraft([{ originalName: "a", displayName: "B" }], { a: "B" }, false, null)).toBe(false);
  });
  it("状态待提交文字/顺序保护，默认文字和已保存状态允许退出", () => {
    expect(statusExitDraft({ pending: "未开始" }, {}, { pending: "未开始" }, ["pending"], ["pending"])).toBe(false);
    expect(statusExitDraft({ pending: "待回复" }, {}, { pending: "未开始" }, ["pending"], ["pending"])).toBe(true);
    expect(statusExitDraft({}, {}, {}, ["in_progress", "pending"], ["pending", "in_progress"])).toBe(true);
  });
  it("反馈关闭后仍有文字或图片草稿继续保护，发送/预处理期间等待", () => {
    expect(feedbackExitActivity({ draft: "待发送", images: [], sending: false, preparingImages: false }).draftOpen).toBe(true);
    expect(feedbackExitActivity({ draft: "", images: [{}], sending: false, preparingImages: false }).draftOpen).toBe(true);
    expect(feedbackExitActivity({ draft: "", images: [], sending: true, preparingImages: false }).busy).toBe(true);
    expect(feedbackExitActivity({ draft: "", images: [], sending: false, preparingImages: false })).toEqual({ draftOpen: false, busy: false });
  });
});
