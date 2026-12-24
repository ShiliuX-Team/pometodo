/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import StatusBar, { formatBottomStatusText } from "./StatusBar";

describe("共用底栏", () => {
  it("只保留温馨提示和错误两类，并使用对应 SVG", () => {
    const hint = renderToStaticMarkup(<StatusBar placeholder="试试 Ctrl+N 新增" message={{ tone: "hint", text: "已搁置" }} />);
    expect(hint).toContain("pome-status-message hint");
    expect(hint).toContain("class=\"pome-status-icon\"");
    expect(hint).toContain("src=\"data:image/svg+xml");
    expect(hint).toContain("已搁置");
    expect(hint).not.toContain("试试 Ctrl+N 新增");

    const error = renderToStaticMarkup(<StatusBar message={{ tone: "error", text: "删除失败" }} />);
    expect(error).toContain("pome-status-message error");
    expect(error).toContain("role=\"alert\"");
    expect(error).toContain("class=\"pome-status-icon\"");
    expect(error).toContain("src=\"data:image/svg+xml");
  });
  it("支持设置页默认的感叹号风格通知，并可点击执行检查更新", () => {
    let clicks = 0;
    const html = renderToStaticMarkup(
      <StatusBar
        placeholder="PomeTodo 0.1.4 · 点击检查更新"
        placeholderTone="notice"
        onPlaceholderClick={() => { clicks += 1; }}
      />,
    );
    expect(html).toContain("pome-status-message notice");
    expect(html).toContain("pome-status-action");
    expect(html).toContain("PomeTodo 0.1.4 · 点击检查更新");
    expect(clicks).toBe(0);
  });
  it("无消息时显示默认温馨提示，有消息时替换并不渲染左右内容", () => {
    const quiet = renderToStaticMarkup(<StatusBar placeholder="Ctrl+N 新增　Ctrl+V 一键整理" />);
    expect(quiet).toContain("pome-status-message hint");
    expect(quiet).toContain("pome-status-placeholder");
    expect(quiet).toContain("Ctrl+N 新增　Ctrl+V 一键整理");
    expect(quiet).not.toContain("pome-statusbar-hint");

    const withMessage = renderToStaticMarkup(<StatusBar placeholder="试试 Ctrl+N 新增" message={{ tone: "hint", text: "处理完成" }} />);
    expect(withMessage).toContain("pome-status-message-text");
    expect(withMessage).toContain("处理完成");
    expect(withMessage).not.toContain("pome-status-placeholder");
    expect(withMessage).not.toContain("试试 Ctrl+N 新增");
  });
  it("提示悬浮居中于底栏，不参与布局，出现与消失不引起面板跳动", () => {
    const css = readFileSync(fileURLToPath(new URL("./statusBar.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.pome-status-message \{[^}]*position: absolute/);
    expect(css).toMatch(/\.pome-statusbar \{ [^}]*position: relative/);
    expect(css).not.toMatch(/pome-statusbar-hint/);
    expect(css).not.toMatch(/pome-statusbar-content/);
    expect(css).not.toMatch(/pome-statusbar-version/);
  });
  it("普通提示统一中性灰，错误提示统一同一红色，不再使用多套提示颜色", () => {
    const css = readFileSync(fileURLToPath(new URL("./statusBar.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.pome-status-message\.hint \{ color: var\(--text-secondary\); \}/);
    expect(css).toMatch(/\.pome-status-message\.error \{ color: var\(--red\); \}/);
    expect(css).not.toContain("--blue");
    expect(css).not.toContain("--text-muted");
    expect(css).toMatch(/\.pome-status-message\.notice/);
  });

  it("底部提示提升视觉权重：更高区域、更大字号与图标、图标与文字间距更宽", () => {
    const css = readFileSync(fileURLToPath(new URL("./statusBar.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.pome-statusbar \{[^}]*height: 32px/);
    expect(css).toMatch(/\.pome-statusbar \{[^}]*font: 12\.5px/);
    expect(css).toMatch(/\.pome-status-icon \{[^}]*width: 15px; height: 15px/);
    expect(css).toMatch(/\.pome-status-message \{[^}]*gap: 6px/);
    expect(css).toMatch(/\.pome-status-message-text \{[^}]*font-weight: 450/);
  });

  it("Windows 和 macOS 底部提示统一去掉句末句号", () => {
    expect(formatBottomStatusText("保存失败。", "other")).toBe("保存失败");
    expect(formatBottomStatusText("保存失败.", "other")).toBe("保存失败");
    expect(formatBottomStatusText("正在整理…", "other")).toBe("正在整理…");
    expect(formatBottomStatusText("保存失败。", "macos")).toBe("保存失败");
  });

});
