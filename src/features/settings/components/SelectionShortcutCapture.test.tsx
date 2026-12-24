import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import SelectionShortcutCapture from "./SelectionShortcutCapture";

describe("选中内容快捷整理输入框", () => {
  it("沿用 PomeType 的输入框式快捷键录制控件", () => {
    const html = renderToStaticMarkup(<SelectionShortcutCapture shortcut="ctrl+shift+a" />);

    expect(html).toContain('class="settings-input settings-shortcut-capture');
    expect(html).toContain("Left-Ctrl + Left-Shift + A");
    expect(html).not.toContain("selection-shortcut-error");
    expect(html).not.toContain("请按 Ctrl");
  });

  it("录制框复用 PomeType 原生特殊按键事件，并使用 PomeTodo 圆角输入框样式", () => {
    const component = readFileSync(fileURLToPath(new URL("./SelectionShortcutCapture.tsx", import.meta.url)), "utf8");
    const styles = readFileSync(fileURLToPath(new URL("../settings-next.css", import.meta.url)), "utf8");
    expect(component).toContain("pometodo-selection-shortcut-captured");
    expect(component).toContain("pometodo_selection_shortcut_capture_set");
    expect(styles).toMatch(/selection-shortcut-control[\s\S]*?appearance:\s*none/);
    expect(styles).toMatch(/selection-shortcut-control[\s\S]*?border-radius:\s*var\(--radius-control\)/);
  });
});
