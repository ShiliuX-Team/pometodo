import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("macOS 10.13 WebKit 界面兼容 fallback", () => {
  it("关键界面不依赖 Safari 11 不认识的结构选择器或 inset", () => {
    const css = [
      read("./app/shell.css"),
      read("./features/todo/todo.css"),
      read("./features/todo/primitives.css"),
      read("./features/settings/settings.css"),
      read("./app/floating.css"),
    ].join("\n");
    expect(css).not.toContain(":where(");
    expect(css).not.toContain(":is(");
    expect(css).not.toContain(":has(");
    expect(css).not.toMatch(/\binset\s*:/);
  });

  it("为旧 WebKit 的 flex gap 和旧 Mac 的模糊渲染提供明确回退", () => {
    const css = [
      read("./app/shell.css"),
      read("./features/todo/todo.css"),
      read("./features/todo/primitives.css"),
      read("./features/settings/settings.css"),
    ].join("\n");
    expect(css).toContain("@supports not (gap: 1px)");
    expect(css).toContain(':root[data-platform="macos"]');
    expect(css).toContain("backdrop-filter: none");
  });

  it("浮球窗口显式清空 html、body 与 root 背景，避免透明窗口出现白色矩形", () => {
    const floating = read("./app/floating.css");
    expect(floating).toContain("html, body, #root");
    expect(floating).toContain("background: transparent !important");
  });

  it("浮球原生窗口允许首次点击，并在旧版 WebKit 上再次清空背景", () => {
    const floating = read("../src-tauri/src/floating.rs");
    expect(floating).toContain(".accept_first_mouse(true)");
    expect(floating).toContain("set_background_color(Some((0, 0, 0, 0).into()))");
  });

  it("深色主窗口从根节点到设置页保持同一主题背景", () => {
    const shell = read("./app/shell.css");
    const settings = read("./features/settings/settings.css");
    expect(shell).toMatch(/html, body, #root \{[^}]*background: var\(--surface-bg\)/s);
    expect(shell).toContain(".pometodo-shell, .pome-content, .pome-page { background: var(--surface-bg); }");
    expect(settings).toContain("background: var(--surface-bg);");
  });

  it("任务卡的共享状态色条与完成列表绘制规则不按平台分叉", () => {
    const todo = read("./features/todo/todo.css");
    expect(todo).toContain("border: 1px solid transparent;");
    expect(todo).toMatch(/\.pometodo-todo \.todo-card \.notibar\s*\{[\s\S]*?display: block;[\s\S]*?width: 1px;/);
    expect(todo).toContain(".todo-completed-group.open .todo-completed-collapse { grid-template-rows: 1fr; opacity: 1; overflow: visible; }");
    expect(todo).toContain(".pometodo-todo .todo-completed-inner { min-height: 0; overflow: visible; }");
    expect(todo).toContain("padding: 8px 0 8px;");
    const hoverRule = todo.match(/\.pometodo-todo \.todo-card:hover \{[^}]*\}/)?.[0] ?? "";
    expect(hoverRule).toContain("rgba(var(--card-hover-shadow),.16)");
    expect(hoverRule).toContain("rgba(var(--card-hover-shadow),.10)");
    expect(todo).not.toContain(':root[data-platform="other"] .pometodo-todo .todo-card');
  });

  it("浮球点击链路不依赖事件竞态或焦点调用成功", () => {
    const component = read("./app/FloatingBall.tsx");
    const floating = read("../src-tauri/src/floating.rs");
    expect(component).toContain("setInterval");
    expect(component).not.toContain("previewOnly");
    // 并屋架构：全屏穿透窗口常驻，展开/收起只切换内容，不再操作窗口几何。
    expect(floating).toContain("set_ignore_cursor_events");
    expect(floating).toContain("pometodo_float_geometry");
    // 失焦收起保留有限宽限防焦点切换误判，但缩短为 100ms 保证"啪一下"消失的体感。
    expect(floating).toContain("const FLOATING_FOCUS_GRACE_MS: u64 = 100;");
  });

  it("浮球使用小沫矢量角色且没有空白断层", () => {
    const floating = read("./app/floating.css");
    expect(floating).toContain("width: 64px; height: 64px;");
    expect(floating).toContain(".pome-xiaoqi > svg");
    expect(floating).not.toContain(".pome-float-ring");
    expect(floating).not.toContain(".pome-float-shadow");
    expect(floating).toContain("font-family: var(--font-ui)");
  });

  it("自定义长标签时把当前窗口同步扩到内容所需宽度", () => {
    const customizer = read("./features/todo/components/TodoTabCustomizer.tsx");
    expect(customizer).toContain("const current = await windowRef.innerSize();");
    expect(customizer).toContain("windowRef.setSize(new LogicalSize(minimumWidth");
  });
});
