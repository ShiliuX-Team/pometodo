import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceSidebar, WorkspaceSidebarFooter, type WorkspaceSidebarProps } from "./WorkspaceSidebar";

function renderSidebar(overrides: Partial<WorkspaceSidebarProps> = {}): string {
  return renderToStaticMarkup(
    <WorkspaceSidebar
      focusTabs={[{ id: "today", label: "今日", count: 3 }]}
      tabs={[{ id: "pending", label: "未开始", count: 5 }]}
      activeView="today"
      onSelectView={() => undefined}
      overviewActive
      overviewCount={8}
      onSelectOverview={() => undefined}
      sources={[]}
      activeSource="all"
      sourceCounts={{}}
      visibleCount={8}
      onSelectSource={() => undefined}
      onNewTask={() => undefined}
      theme="light"
      sidebarCollapsed={false}
      {...overrides}
    />,
  );
}

function overviewButton(html: string): string {
  return html.match(/<button\b[^>]*class="[^"]*sidebar-overview-entry[\s\S]*?<\/button>/)?.[0] ?? "";
}

describe("工作台侧栏总览入口", () => {
  it("总览位于焦点标题之后、今日之前，并使用竖排状态导航容器", () => {
    const html = renderSidebar();
    const focusIndex = html.indexOf("<span>焦点</span>");
    const overviewIndex = html.indexOf("sidebar-overview-entry");

    expect(focusIndex).toBeGreaterThan(-1);
    expect(overviewIndex).toBeGreaterThan(focusIndex);
    expect(overviewIndex).toBeLessThan(html.indexOf('aria-label="今日 3"'));
    expect(html.slice(focusIndex, overviewIndex)).toContain('class="status-nav is-vertical"');
  });

  it("没有其他焦点入口时，总览仍保留焦点分组", () => {
    const html = renderSidebar({ focusTabs: [] });

    expect(html).toContain("<span>焦点</span>");
    expect(html.indexOf("<span>焦点</span>")).toBeLessThan(html.indexOf("sidebar-overview-entry"));
  });

  it("未提供总览和其他焦点入口时，不显示空的焦点分组", () => {
    const html = renderSidebar({ focusTabs: [], onSelectOverview: undefined, overviewActive: false });

    expect(html).not.toContain("<span>焦点</span>");
    expect(html).not.toContain("sidebar-overview-entry");
  });

  it("复用普通导航的按钮、图标、标签、计数与选中态，不保留独立选中样式", () => {
    const button = overviewButton(renderSidebar());
    const classes = button.match(/class="([^"]*)"/)?.[1].split(/\s+/) ?? [];

    expect(classes).toContain("status-tab");
    expect(classes).toContain("is-active");
    expect(classes).not.toContain("is-selected");
    expect(button).toContain('class="status-tab-icon"');
    expect(button).toContain('<span class="status-tab-label" data-text="总览">总览</span>');
    expect(button).toContain('<span class="status-count">8</span>');
    expect(button).not.toContain("sidebar-overview-icon");
  });

  it("折叠后的总览有与普通状态一致的可访问名称和提示", () => {
    const button = overviewButton(renderSidebar({ sidebarCollapsed: true }));

    expect(button).toContain('aria-label="总览 8"');
    expect(button).toContain('data-tooltip="总览"');
    expect(button).toContain('aria-current="page"');
  });

  it("总览使用作者原SVG路径，并规范留白与主题取色", () => {
    const button = overviewButton(renderSidebar());
    const paths = [...button.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);

    expect(button).toContain('width="18" height="18" viewBox="-104 -104 1232 1232"');
    expect(button).toContain('fill="currentColor"');
    expect(button).toContain('aria-hidden="true" focusable="false"');
    expect(button).not.toContain("#272636");
    expect(paths).toHaveLength(1);
    // 作者最新「所有.svg」原路径指纹，防止继续沿用已替换的旧图标。
    expect(createHash("sha256").update(paths.join("\n")).digest("hex")).toBe("58abf2c4c3230cc5852d07ab1a71569eba74ec51a558a955f33736fb75049bf3");
  });

  it.each(["today", "pending"] as const)("总览选中时，原状态%s不再同时标为当前页", (activeView) => {
    const html = renderSidebar({ activeView });

    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(overviewButton(html)).toContain('aria-current="page"');
  });

  it("回到普通状态时只标记该状态，总览不再选中", () => {
    const html = renderSidebar({ overviewActive: false, activeView: "pending" });
    const button = overviewButton(html);

    expect(button).not.toContain("is-active");
    expect(button).not.toContain("aria-current");
    expect(html).toContain('class="status-tab is-active" type="button" aria-current="page" aria-label="未开始 5"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });
});

describe("工作台侧栏底部工具", () => {
  it("窄宽度且侧栏折叠时不留下无效的展开按钮", () => {
    const html = renderToStaticMarkup(
      <WorkspaceSidebarFooter
        sidebarCollapsed
        canExpandSidebar={false}
        onToggleSidebar={() => undefined}
      />,
    );

    expect(html).not.toContain("sidebar-collapse-toggle");
  });

  it("有足够空间时仍显示展开按钮", () => {
    const html = renderToStaticMarkup(
      <WorkspaceSidebarFooter
        sidebarCollapsed
        canExpandSidebar
        onToggleSidebar={() => undefined}
      />,
    );

    expect(html).toContain("sidebar-collapse-toggle");
  });
});
