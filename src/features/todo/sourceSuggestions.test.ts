import { describe, expect, it } from "vitest";
import { collectSourceSuggestions, countSourceUsage, filterSourceSuggestions, sourceOptionLabel } from "./sourceSuggestions";

it("来源数量按卡片去重，空来源不计入，长名字只缩短显示", () => {
  expect(countSourceUsage([
    { id: "1", customerName: " 项目 " }, { id: "2", customerName: "项目" },
    { id: "1", customerName: "项目" }, { id: "3", customerName: " " },
  ])).toEqual({ 项目: 2 });
  expect(sourceOptionLabel("一二三四五六七八九十一二三四")).toBe("一二三四五六七八九十一二…");
  expect(sourceOptionLabel("项目")).toBe("项目");
});

describe("collectSourceSuggestions", () => {
  it("来源输入按完整名称筛选，保留原顺序、原名和使用次数", () => {
    const sources = [{ label: " 项目 ＡＢＣ 资料 ", usageCount: 2 }, { label: "海报项目", usageCount: 8 }, { label: "ABC 客户", usageCount: 1 }];
    expect(filterSourceSuggestions(sources, "  ")).toEqual(sources);
    expect(filterSourceSuggestions(sources, "abc 资料")).toEqual([sources[0]]);
    expect(filterSourceSuggestions(sources, "项目")).toEqual(sources.slice(0, 2));
    expect(filterSourceSuggestions(sources, "新来源")).toEqual([]);
    expect(sources[0]).toEqual({ label: " 项目 ＡＢＣ 资料 ", usageCount: 2 });
  });
  it("shows saved task sources first and keeps legacy suggestions without duplicates", () => {
    expect(collectSourceSuggestions([
      { customerName: "  新项目  ", updatedAt: "2026-09-28T10:00:00Z" },
      { customerName: "旧客户", updatedAt: "2026-09-27T10:00:00Z" },
      { customerName: "新项目", updatedAt: "2026-09-26T10:00:00Z" },
      { customerName: "   ", updatedAt: "2026-09-28T11:00:00Z" },
    ], ["旧客户", "历史来源"])).toEqual(["新项目", "旧客户", "历史来源"]);
  });
});
