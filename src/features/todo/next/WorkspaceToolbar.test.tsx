import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceToolbar, type WorkspaceToolbarProps } from "./WorkspaceToolbar";
import { OverviewIcon } from "./OverviewIcon";

function renderToolbar(overrides: Partial<WorkspaceToolbarProps> = {}): string {
  return renderToStaticMarkup(
    <WorkspaceToolbar
      activeView="today"
      label="总览"
      count={38}
      query=""
      queryOpen={false}
      searchRef={createRef<HTMLInputElement>()}
      sources={[{ id: "work-id", label: "工作", color: "#7fa8c9" }]}
      activeSource="all"
      onQueryChange={() => undefined}
      onToggleSearch={() => undefined}
      onClearSearch={() => undefined}
      onCollapseSearch={() => undefined}
      onSelectSource={() => undefined}
      onNewTask={() => undefined}
      isOverview
      {...overrides}
    />,
  );
}

function expectSummary(html: string, summary: string): void {
  expect(html).toContain(`<strong>${summary}</strong>`);
  expect(html).toContain(`<p title="${summary}">`);
}

describe("工作台总览工具栏标题", () => {
  it("日历和记录统一数量句式，并保留分类及搜索语义", () => {
    expectSummary(renderToolbar({overviewKind:"arrangement",count:18}), "共有 18 项安排");
    expectSummary(renderToolbar({overviewKind:"record",activeSource:"work-id",count:16}), "共有 16 条工作记录");
    expectSummary(renderToolbar({overviewKind:"record",count:0}), "共有 0 条记录");
    expectSummary(renderToolbar({overviewKind:"arrangement",query:"报价",count:2}), "找到 2 项包含「报价」的安排");
    expectSummary(renderToolbar({overviewKind:"record",query:"报价",count:1}), "找到 1 条包含「报价」的记录");
  });
  it("搜索展开状态标记在动作区，供窄面板调整新增按钮", () => {
    expect(renderToolbar()).toContain('class="toolbar-actions"');
    expect(renderToolbar({ queryOpen: true })).toContain('class="toolbar-actions is-search-open"');
  });

  it("全部分类使用共有N项待办", () => {
    expectSummary(renderToolbar(), "共有 38 项待办");
  });

  it("标题插槽支持同一总览图标的26px尺寸", () => {
    const html = renderToolbar({ icon: <OverviewIcon size={26} /> });
    const context = html.match(/<div class="list-context">[\s\S]*?<\/div>/)?.[0] ?? "";

    expect(context).toContain('width="26" height="26" viewBox="-104 -104 1232 1232" fill="currentColor"');
    expect(context).toContain('d="M376.228 1.63 81.42 1.63');
    expectSummary(html, "共有 38 项待办");
  });

  it("选择分类时使用当前显示名，不使用分类ID", () => {
    expectSummary(renderToolbar({ activeSource: "work-id", count: 12 }), "共有 12 项工作待办");
  });

  it("分类改名后直接显示自定义名称", () => {
    expectSummary(renderToolbar({
      activeSource: "work-id",
      sources: [{ id: "work-id", label: "项目协作", color: "#7fa8c9" }],
      count: 4,
    }), "共有 4 项项目协作待办");
  });

  it("隐藏分类下全部任务所在列后，零结果仍保留当前分类名和清除入口", () => {
    const html = renderToolbar({
      activeSource: "work-id",
      sources: [],
      sourceCatalog: [{ id: "work-id", label: "工作", color: "#7fa8c9" }],
      count: 0,
    });
    expectSummary(html, "共有 0 项工作待办");
    expect(html).toContain('placeholder="在「工作」里搜索…"');
    expect(html).toContain('aria-label="清除分类筛选"');
  });

  it.each([
    ["all", "共有 0 项待办"],
    ["work-id", "共有 0 项工作待办"],
  ])("零结果仍明确显示数量：%s", (activeSource, summary) => {
    expectSummary(renderToolbar({ activeSource, count: 0 }), summary);
  });

  it("空白搜索词不改变总览统计语义", () => {
    expectSummary(renderToolbar({ query: "  ", activeSource: "work-id", count: 2 }), "共有 2 项工作待办");
  });

  it.each([0, 2])("有搜索词时保留搜索语义和%s项结果", (count) => {
    expectSummary(renderToolbar({ query: "  报价  ", activeSource: "work-id", count }), `找到 ${count} 项包含「报价」的待办`);
  });

  it("普通状态页的标题不受总览文案影响", () => {
    expectSummary(renderToolbar({ isOverview: false, label: "今日", count: 3 }), "今日有 3 项待办");
  });

  it("失效的分类ID不泄露到标题", () => {
    expectSummary(renderToolbar({ activeSource: "removed-category", count: 4 }), "共有 4 项待办");
  });
});
