import { describe, expect, it } from "vitest";
import {
  smartRecognitionNotice,
  smartRecognitionResultOf,
  smartRecognitionRowText,
} from "./recognitionStatus";

describe("智能整理结果文案", () => {
  it("有标题才称为已整理成待办", () => {
    expect(smartRecognitionResultOf({ title: "带狗去医院", note: "", attachmentPaths: [] })).toBe("task");
    expect(smartRecognitionRowText("task", 0)).toBe("已完成整理");
    expect(smartRecognitionRowText("task", 1)).toBe("已完成整理 · 1附件");
    expect(smartRecognitionNotice("task", 0)).toBe("整理完成，请核对后保存");
    expect(smartRecognitionNotice("task", 0, "接收日期需核对")).toBe("接收日期需核对");
  });

  it("只有内容摘要时说明已读取但没有形成待办", () => {
    expect(smartRecognitionResultOf({ title: "", note: "这是一份资料", attachmentPaths: ["a.txt"] })).toBe("content");
    expect(smartRecognitionRowText("content", 0)).toBe("已读取但未识别出待办");
    expect(smartRecognitionRowText("content", 2)).toBe("已读取但未识别出待办 · 2附件");
    expect(smartRecognitionNotice("content", 1, "没有识别到待办任务，关键信息已填入备注")).toBe("没有识别到待办任务，关键信息已填入备注");
  });

  it("只有身份证图片或表格附件时明确说仅保留附件", () => {
    const draft = { title: "", note: "", attachmentPaths: ["a.png"] };
    expect(smartRecognitionResultOf(draft)).toBe("attachment");
    expect(smartRecognitionRowText("attachment", 1)).toBe("已添加 · 1附件");
    expect(smartRecognitionNotice("attachment", 1, "没有识别到待办任务")).toBe("没有识别到待办任务");
  });

  it("识图失败和空剪贴板不冒充完成或已添加附件", () => {
    expect(smartRecognitionNotice("attachment", 1, "AI 服务连接失败")).toBe("AI 服务连接失败");
    expect(smartRecognitionRowText("attachment", 0)).toBe("未读取到可整理的内容");
    expect(smartRecognitionNotice("attachment", 0)).toBe("未读取到可整理的内容，请重新复制后重试");
  });

  it("服务失败优先于草稿内容，不误报空剪贴板或整理完成", () => {
    for (const draft of [{}, { attachmentPaths: ["synthetic-image"] }, { note: "已保留选中文字" }]) {
      expect(smartRecognitionResultOf(draft, true)).toBe("failure");
    }
    expect(smartRecognitionRowText("failure", 0)).toBe("整理未完成");
    expect(smartRecognitionNotice("failure", 1)).toBe("整理未完成，可稍后重试或手动填写");
    expect(smartRecognitionNotice("failure", 0, "智能整理服务暂不可用，可稍后重试或手动填写")).toBe("智能整理服务暂不可用，可稍后重试或手动填写");
  });
});
