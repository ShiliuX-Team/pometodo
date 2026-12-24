import { describe, expect, it } from "vitest";
import {
  attachmentBadgeAction,
  orderAttachmentPaths,
  splitAttachmentName,
} from "./attachmentFiles";

describe("卡片附件角标的行为", () => {
  it("只有一个附件时直接打开它，没有第二个可选", () => {
    expect(attachmentBadgeAction(["合同.pdf"])).toEqual({ kind: "open", path: "合同.pdf" });
  });

  it("两个以上交给用户挑，不再固定开最早添加的那一个", () => {
    // 回归：以前无论几个都开数组第 0 个，先拖 PDF 再补图片的卡片永远只能打开 PDF。
    expect(attachmentBadgeAction(["合同.pdf", "成本.txt", "截图.png"]).kind).toBe("list");
    expect(attachmentBadgeAction(["合同.pdf", "截图.png"]).kind).toBe("list");
  });
});

describe("附件浮层的顺序", () => {
  it("图片排在文件前面，两类内部保持添加顺序", () => {
    expect(orderAttachmentPaths(["合同.pdf", "截图.png", "成本.txt", "现场照片.png"])).toEqual([
      "截图.png",
      "现场照片.png",
      "合同.pdf",
      "成本.txt",
    ]);
  });

  it("没有图片时顺序不变，点开几次都是同一个样子", () => {
    expect(orderAttachmentPaths(["合同.pdf", "成本.txt"])).toEqual(["合同.pdf", "成本.txt"]);
  });
});

describe("附件名裁断", () => {
  it("拆出主体与扩展名，扩展名可以单独钉住", () => {
    expect(splitAttachmentName("电子屏合同.pdf")).toEqual({ base: "电子屏合同", extension: ".pdf" });
    expect(splitAttachmentName("九月报销单.最终.2.xlsx")).toEqual({ base: "九月报销单.最终.2", extension: ".xlsx" });
  });

  it("没有扩展名或点开头时整串都是主体，不出现空的一段", () => {
    expect(splitAttachmentName("进项成本统计")).toEqual({ base: "进项成本统计", extension: "" });
    expect(splitAttachmentName(".gitignore")).toEqual({ base: ".gitignore", extension: "" });
  });
});
