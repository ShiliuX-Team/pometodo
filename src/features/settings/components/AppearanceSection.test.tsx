import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AppearanceSection from "./AppearanceSection";
import SettingsRow from "./SettingsRow";
import { TimePart } from "../../todo/next/TimePart";

describe("外观中的贴桌面设置", () => {
  it("主题配色只提供五个有名称的预设，默认可恢复原色，忙碌时不可写入", () => {
    const html = renderToStaticMarkup(<AppearanceSection
      themePreference="light" panelOpacity={100} pinnedToDesktop={false} busy
      onThemeChange={() => undefined} onOpacityDraft={() => undefined} onOpacityCommit={() => undefined}
      onPinnedToDesktop={() => undefined}
    />);
    expect(html).toContain('aria-label="主题配色"');
    for (const label of ["默认", "雾蓝", "暖杏", "淡粉", "鼠尾草绿"]) {
      expect(html).toMatch(new RegExp(`<button[^>]*aria-label="${label}"[^>]*disabled`));
    }
    expect(html).toMatch(/aria-label="默认"[^>]*aria-pressed="true"/);
    expect(html).not.toContain('type="color"');
  });
  it.each([false, true])("贴桌面%s时不再重复放置顶入口", (pinnedToDesktop) => {
    const html = renderToStaticMarkup(<AppearanceSection
      themePreference="light" panelOpacity={100} pinnedToDesktop={pinnedToDesktop} busy={false}
      onThemeChange={() => undefined} onOpacityDraft={() => undefined} onOpacityCommit={() => undefined}
      onPinnedToDesktop={() => undefined}
    />);
    expect(html).not.toContain("窗口置顶");
    const button = html.match(/<button[^>]*aria-label="贴在桌面"[^>]*>/)?.[0];
    expect(button).toContain(`aria-checked="${pinnedToDesktop}"`);
  });
});

describe("两个形态共用的界面大小", () => {
  const base = {
    themePreference: "light" as const,
    panelOpacity: 100,
    pinnedToDesktop: false,
    busy: false,
    onThemeChange: () => undefined,
    onOpacityDraft: () => undefined,
    onOpacityCommit: () => undefined,
    onPinnedToDesktop: () => undefined,
  };
  type Element = { type?: unknown; props?: Record<string, unknown> & { children?: unknown } };
  function find(node: unknown, match: (element: Element) => boolean): Element | undefined {
    if (Array.isArray(node)) return node.map((child) => find(child, match)).find(Boolean);
    const element = node as Element;
    if (!element || typeof element !== "object" || !element.props) return undefined;
    if (match(element)) return element;
    return find(element.props.children, match) ?? find(element.props.control, match);
  }

  it("主题配色后提供 50% 至 100% 共用比例，未接入宿主时不显示", () => {
    const appearanceScale = { percent: 70, onChange: vi.fn() };
    const tree = AppearanceSection({ ...base, appearanceScale });
    const select = find(tree, (element) => element.type === TimePart && element.props?.ariaLabel === "界面大小");
    expect(select?.props?.options).toEqual(["50%", "60%", "70%", "80%", "90%", "100%"]);
    expect(select?.props?.value).toBe("70%");
    const html = renderToStaticMarkup(<AppearanceSection {...base} appearanceScale={appearanceScale} />);
    expect(html).toContain("两种形态一起等比例缩放");
    expect(html.indexOf("界面大小")).toBeGreaterThan(html.indexOf("主题配色"));
    expect(html.indexOf("界面大小")).toBeLessThan(html.indexOf("面板透明度"));
    expect(renderToStaticMarkup(<AppearanceSection {...base} />)).not.toContain("界面大小");
  });

  it("选择最小比例和恢复默认都交给宿主应用", () => {
    const onChange = vi.fn();
    const tree = AppearanceSection({ ...base, appearanceScale: { percent: 70, onChange } });
    const select = find(tree, (element) => element.type === TimePart && element.props?.ariaLabel === "界面大小");
    const restore = find(tree, (element) => element.type === "button" && element.props?.children === "恢复100%");
    expect(select).toBeDefined();
    expect(restore).toBeDefined();
    (select?.props?.onChange as (value: string) => void)("50%");
    (restore?.props?.onClick as () => void)();
    expect(onChange.mock.calls).toEqual([[50], [100]]);
    expect(restore?.props?.className).toBe("settings-line-action");
  });

  it.each([
    { busy: false, scaleBusy: false, percent: 100, selectDisabled: false, restoreDisabled: true },
    { busy: true, scaleBusy: false, percent: 70, selectDisabled: true, restoreDisabled: true },
    { busy: false, scaleBusy: true, percent: 70, selectDisabled: true, restoreDisabled: true },
  ])("忙碌或已是默认大小时正确禁用控件：%j", ({ busy, scaleBusy, percent, selectDisabled, restoreDisabled }) => {
    const tree = AppearanceSection({ ...base, busy, appearanceScale: { percent, busy: scaleBusy, onChange: vi.fn() } });
    expect(find(tree, (element) => element.type === SettingsRow && element.props?.title === "界面大小")).toBeDefined();
    expect(find(tree, (element) => element.type === TimePart && element.props?.ariaLabel === "界面大小")?.props?.disabled).toBe(selectDisabled);
    expect(find(tree, (element) => element.type === "button" && element.props?.children === "恢复100%")?.props?.disabled).toBe(restoreDisabled);
  });
});
