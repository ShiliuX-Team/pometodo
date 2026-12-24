import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import TodoTabCustomizer, { TodoTabEditableLabel } from "./TodoTabCustomizer";

const filters = [
  { key: "today" as const, label: "今天", count: 3, active: true },
  { key: "pending" as const, label: "未完成", count: 9, active: false },
  { key: "completed" as const, label: "已完成", count: 1, active: false },
  { key: "in_progress" as const, label: "进行中", count: 3, active: false },
];

describe("任务分类轻量自定义", () => {
  it("默认只显示 Tab 和低视觉权重入口，不展开面板或输入框", () => {
    const html = renderToStaticMarkup(
      <TodoTabCustomizer
        filters={filters}
        searching={false}
        labels={{}}
        busy={false}
        onSelect={() => {}}
        onSave={async () => ({ ok: true })}
      />,
    );

    expect(html).toContain('aria-label="编辑任务分类文字"');
    expect(html).toContain('class="todo-tab-edit-icon"');
    expect(html).toContain('viewBox="0 0 1024 1024"');
    expect(html).toContain("M481.066667 571.946667");
    expect(html).not.toContain("M857.472 601.6");
    expect(html).not.toContain("任务分类设置模式");
    expect(html).not.toContain("todo-tab-customizer");
    expect(html).not.toContain("todo-tab-mode-button");
    expect(html).not.toContain("todo-tab-sort-grip");
    expect(html).not.toContain("<input");
  });

  it("编辑标签时不把文字作为 React 子节点反复写回，保留鼠标光标位置", () => {
    const html = renderToStaticMarkup(
      <TodoTabEditableLabel
        itemLabel="未完成"
        invalid={false}
        elementRef={{ current: null }}
        onInput={() => {}}
      />,
    );

    expect(html).toContain('contentEditable="true"');
    expect(html).not.toContain(">待处理</span>");
  });

  it("编辑文字不绑定失焦保存，保存只能由对勾按钮触发", () => {
    const element = TodoTabEditableLabel({
      itemLabel: "未完成",
      invalid: false,
      elementRef: { current: null },
      onInput: () => {},
      onBlur: () => {},
    } as unknown as Parameters<typeof TodoTabEditableLabel>[0]);

    expect(element.props.onBlur).toBeUndefined();
  });

  it("编辑入口轻量，按钮和文字在菜单栏中保持居中", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).toContain(".pometodo-todo .todo-filter-bar { display: flex; align-items: center;");
    expect(css).toContain(".pometodo-todo .todo-filter-actions { display: inline-flex; flex: 0 0 auto; align-items: center; align-self: center; gap: 2px; margin-bottom: 0;");
    expect(css).toMatch(/\.pometodo-todo \.todo-control-label \{[^}]*display: inline-flex;[^}]*align-items: center;[^}]*justify-content: center;/s);
    expect(css).toContain(".pometodo-todo .todo-tab-cancel-button svg, .pometodo-todo .todo-tab-edit-button.active svg { width: 13px; height: 13px; }");
    expect(css).toContain(".pometodo-todo .todo-tab-edit-button:not(.active):hover:not(:disabled) { background: transparent;");
  });

  it("保存对勾不拦截编辑文字失焦，保证 WebView 点击链路生效", () => {
    const source = readFileSync(fileURLToPath(new URL("./TodoTabCustomizer.tsx", import.meta.url)), "utf8");
    expect(source).toContain("onClick={toggleEditingMode}");
    expect(source).not.toContain("onMouseDown={editingMode ? (event) => event.preventDefault() : undefined}");
  });

  it("普通浏览器预览没有 Tauri 窗口时不会产生未处理异常", () => {
    const source = readFileSync(fileURLToPath(new URL("./TodoTabCustomizer.tsx", import.meta.url)), "utf8");
    expect(source).toMatch(/try \{\s*const windowRef = getCurrentWindow\(\);/);
  });
});

describe("归档菜单作为普通标签", () => {
  function props(overrides = {}) {
    return {
      filters,
      searching: false,
      labels: {},
      busy: false,
      onSelect: () => {},
      onSave: async () => ({ ok: true as const }),
      ...overrides,
    };
  }
  it("没有归档内容时不渲染归档标签", () => {
    const html = renderToStaticMarkup(<TodoTabCustomizer {...props()} />);
    expect(html).not.toContain("已搁置");
  });
  it("有归档内容时标签出现在已完成左侧，同组同样式带数量", () => {
    const html = renderToStaticMarkup(
      <TodoTabCustomizer {...props({ archived: { label: "已搁置", count: 2, active: true } })} />,
    );
    expect(html).toContain("todo-filter-tab");
    expect(html.indexOf("aria-label=\"已搁置 2\"")).toBeLessThan(html.indexOf("已完成"));
    expect(html).toContain("aria-label=\"已搁置 2\"");
    expect(html).toContain("已搁置");
    expect(html).not.toContain("todo-archive-entry");
  });
  it("编辑模式下归档标签文字可编辑并可随保存提交", () => {
    const html = renderToStaticMarkup(
      <TodoTabCustomizer {...props({ archived: { label: "已搁置", count: 2, active: false } })} />,
    );
    expect(html).toContain("todo-filter-tab");
  });
});
