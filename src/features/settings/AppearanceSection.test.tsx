import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AppearanceSection from "./components/AppearanceSection";

function render(themePreference: "system" | "light" | "dark", panelOpacity: number, busy = false, pinnedToDesktop = false) {
  return renderToStaticMarkup(
    <AppearanceSection
      themePreference={themePreference}
      panelOpacity={panelOpacity}
      pinnedToDesktop={pinnedToDesktop}
      busy={busy}
      onThemeChange={() => undefined}
      onOpacityDraft={() => undefined}
      onOpacityCommit={() => undefined}
      onPinnedToDesktop={() => undefined}
    />,
  );
}

describe("外观分页", () => {
  it("主题提供三选并只点亮当前偏好", () => {
    const html = render("system", 100);

    expect(html).toContain("跟随系统");
    expect(html).toContain("浅色");
    expect(html).toContain("深色");
    // 主题仍只有一处分段控件；独立窗口置顶在顶栏。
    const themeGroup = html.match(/aria-label="主题">([\s\S]*?)<\/div>/)?.[1] ?? "";
    expect(themeGroup.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).not.toContain("窗口层级");
  });

  it("深色偏好只点亮深色一项", () => {
    const html = render("dark", 100);
    const pressed = [...html.matchAll(/aria-pressed="(true|false)"[^>]*>([^<]+)</g)]
      .filter((match) => match[1] === "true")
      .map((match) => match[2]);

    expect(pressed).toEqual(["深色"]);
  });

  it("透明度滑条按设置显示数值，范围锁在 50%–100%", () => {
    const html = render("light", 60);

    expect(html).toContain("面板透明度");
    expect(html).toContain('type="range"');
    expect(html).toContain('min="50"');
    expect(html).toContain('max="100"');
    expect(html).toContain('step="1"');
    expect(html).toContain('value="60"');
    expect(html).toContain("60%");
  });

  it("贴在桌面：开关反映状态，描述如实写明留在最前与 Win+D 不收起", () => {
    const off = render("light", 100);
    const on = render("light", 100, false, true);

    expect(off).toContain("贴在桌面");
    expect(off).toContain('aria-checked="false"');
    expect(on).toContain('aria-checked="true"');
    // 名字耍贫，但事实要说清：它留在屏幕最前、点不着，不是垫到图标下面的背景层。
    expect(on).toContain("屏幕最前");
    expect(on).toContain("点不着");
    expect(on).toContain("Win+D");
    expect(on).toContain("Ctrl");
  });

  it("保存中主题分段禁用，但滑条保持可拖：否则拖动会一顿一顿", () => {
    const html = render("light", 100, true);

    expect(html).toContain("disabled");
    expect(html).not.toMatch(/type="range"[^>]*disabled/);
  });
});
