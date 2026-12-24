import { describe, expect, it } from "vitest";
import { feedbackText } from "./feedbackText";

describe("气泡和右下角共用标点规则", () => {
  it("不显示中文句号，保留两句话之间的停顿", () => {
    expect(feedbackText("完成了。请保存。")).toBe("完成了，请保存");
    expect(feedbackText("好了！")).toBe("好了！");
  });
  it("保留明确指定的整理中格式及文件、网址和版本号", () => {
    expect(feedbackText("整理中 ..")).toBe("整理中 ..");
    expect(feedbackText("a.png，https://example.com，v0.2.2")).toBe("a.png，https://example.com，v0.2.2");
  });
});
