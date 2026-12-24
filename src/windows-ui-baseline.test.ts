/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const todoCss = readFileSync(fileURLToPath(new URL("./features/todo/todo.css", import.meta.url)), "utf8");
const primitivesCss = readFileSync(fileURLToPath(new URL("./features/todo/primitives.css", import.meta.url)), "utf8");
const statusCss = readFileSync(fileURLToPath(new URL("./components/statusBar.css", import.meta.url)), "utf8");
const settingsPage = readFileSync(fileURLToPath(new URL("./features/settings/SettingsPage.tsx", import.meta.url)), "utf8");
const todoPage = readFileSync(fileURLToPath(new URL("./features/todo/TodoPage.tsx", import.meta.url)), "utf8");
const appShell = readFileSync(fileURLToPath(new URL("./app/AppShell.tsx", import.meta.url)), "utf8");
const shellCss = readFileSync(fileURLToPath(new URL("./app/shell.css", import.meta.url)), "utf8");
const todoToolbar = readFileSync(fileURLToPath(new URL("./features/todo/next/WorkspaceToolbar.tsx", import.meta.url)), "utf8");
const workspaceCss = readFileSync(fileURLToPath(new URL("./features/todo/next/workspace.css", import.meta.url)), "utf8");

describe("Windows 和 macOS 共用视觉基准", () => {
  it("卡片色条、边框和 hover 不再通过平台作用域分叉", () => {
    expect(todoCss).toContain(".pometodo-todo .todo-card {");
    expect(todoCss).toContain("border: 1px solid transparent;");
    expect(todoCss).toMatch(/\.pometodo-todo \.todo-card \.notibar\s*\{[\s\S]*?display: block;[\s\S]*?width: 1px;[\s\S]*?margin: 0;[\s\S]*?border-radius: 8px 0 0 8px;[\s\S]*?box-shadow: none;/);
    expect(todoCss).not.toContain("border-left: 1px solid var(--separator);");
    expect(todoCss).toContain("box-shadow: 0 2px 14px rgba(var(--card-hover-shadow),.16), 0 1px 2px rgba(var(--card-hover-shadow),.10);");
    expect(todoCss).toContain(".pometodo-todo .todo-card.restorable .notibar");
    expect(todoCss).toContain(".pometodo-todo .todo-filter-actions");
    expect(todoCss).toMatch(/\.pometodo-todo \.todo-tab-edit-button:not\(\.active\) svg\s*\{[\s\S]*?width: 15px;[\s\S]*?height: 15px;/);
    expect(todoCss).toContain("align-items: center;");
    expect(todoCss).not.toContain(':root[data-platform="other"] .pometodo-todo .todo-card');
    expect(primitivesCss).toContain(':root[data-platform="macos"]');
  });

  it("底栏和设置版本信息使用同一套平台无关的视觉与文案", () => {
    expect(statusCss).toMatch(/\.pome-status-message-text\s*\{[^}]*font-weight: 450/);
    expect(statusCss).not.toContain(':root[data-platform="other"]');
    expect(settingsPage).not.toContain("isMacPlatform");
    expect(settingsPage).not.toContain("· 点击检查更新");
    // 版本号移入「关于与版本」入口，不再常驻设置页底部（与 4173 一致），也不重复产品名。
    expect(settingsPage).toContain('<span className="setting-value">{version}</span>');
    expect(settingsPage).toContain("<AboutSettings version={snapshot.version}");
    expect(settingsPage).toContain("关于与版本");
    expect(settingsPage).not.toContain("settings-footer");
    expect(settingsPage).not.toContain("settings-subtitle");
  });

  it("搜索入口保留快捷键，并支持紧凑入口与展开输入框", () => {
    expect(todoPage).toContain("isTodoSearchShortcut");
    expect(todoPage).toContain("searchInputRef");
    expect(todoPage).toContain("shouldCollapseTodoSearch");
    expect(todoToolbar).toContain("search-control");
    expect(todoToolbar).toContain("search-input-shell");
    expect(todoToolbar).toContain("tool-button-search");
    expect(todoToolbar).toContain("tool-button tool-button-search");
    expect(todoToolbar).toContain("clear-search");
    expect(workspaceCss).toContain(".search-control.is-open");
  });

  it("页面标题不再重复显示日期，分组标题使用克制的灰阶", () => {
    expect(todoToolbar).toContain("list-context");
    expect(todoPage).not.toContain("formatTodoHeaderDate");
    expect(workspaceCss).toContain("--group-header-bg: #f5f5f5");
    expect(workspaceCss).toMatch(/\.pometodo-app \.group-header,[\s\S]{0,400}?background:var\(--group-header-bg\)/);
    expect(workspaceCss).toContain(".group-header .group-count");
  });

  it("标题栏去掉装饰分隔线，以低权重日期替代可见产品身份并保留原生窗口按钮", () => {
    expect(appShell).not.toContain("pome-title-divider");
    expect(appShell).toContain("formatTodoHeaderDate");
    expect(appShell).toContain("pome-title-date");
    expect(appShell).not.toContain("logoUrl");
    expect(appShell).not.toContain("pome-brand");
    expect(shellCss).toContain(".pome-title-date");
    expect(shellCss).toMatch(/\.pometodo-shell > \.pome-titlebar\s*\{[^}]*border-bottom: 0;/s);
  });

  it("今日分组圆点统一为低权重灰色，不按逾期或今日语义上色", () => {
    expect(todoCss).toMatch(/\.pometodo-todo \.todo-group-title b\s*\{[^}]*background: var\(--group-dot\);[^}]*opacity: \.8;/s);
    expect(todoCss).not.toContain(".todo-group-title.tone-overdue b");
    expect(todoCss).not.toContain(".todo-group-title.tone-today b");
    expect(todoCss).not.toContain(".todo-group-title.tone-completed b");
  });

  it("设置分组保留单层外框，附件入口不再包成胶囊", () => {
    const settingsCss = readFileSync(fileURLToPath(new URL("./features/settings/settings.css", import.meta.url)), "utf8");
    expect(settingsCss).toMatch(/\.pometodo-settings \.settings-card\s*\{[^}]*border: 1px solid var\(--settings-module-summary-border\);[^}]*border-radius: 10px;/s);
    expect(todoCss).toMatch(/\.pometodo-todo \.todo-card-attachment-badge\s*\{[^}]*border: 0;[^}]*background: transparent;/s);
  });
});
