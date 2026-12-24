import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import SettingsGroup from "./SettingsGroup";

describe("SettingsGroup 渲染（4173 分组结构）", () => {
  it("非折叠组始终渲染标题与内容", () => {
    const html = renderToStaticMarkup(
      <SettingsGroup title="外观">
        <p>主题选项</p>
      </SettingsGroup>,
    );

    expect(html).toContain("settings-group");
    expect(html).toContain("外观");
    expect(html).toContain("主题选项");
    expect(html).toContain("settings-group-header is-static");
    expect(html).toContain("collapse-wrap is-open");
  });

  it("可折叠组默认收起：内容保留但不参与交互", () => {
    const html = renderToStaticMarkup(
      <SettingsGroup title="高级" collapsible>
        <p>高级内容</p>
      </SettingsGroup>,
    );

    expect(html).toContain("高级");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('inert=""');
    expect(html).toContain("高级内容");
    expect(html).toContain("collapse-wrap\"");
  });

  it("可折叠组展开时渲染内容并带展开标记", () => {
    const html = renderToStaticMarkup(
      <SettingsGroup title="高级" collapsible defaultOpen>
        <p>高级内容</p>
      </SettingsGroup>,
    );

    expect(html).toContain("高级内容");
    expect(html).toContain("settings-group is-open");
    expect(html).toContain('aria-expanded="true"');
  });

  it("标题行右侧承载额外控件与折叠箭头", () => {
    const html = renderToStaticMarkup(
      <SettingsGroup title="场景" headerControl={<span>胶囊</span>}>
        <p>内容</p>
      </SettingsGroup>,
    );

    expect(html).toContain("settings-group-tail");
    expect(html).toContain("胶囊");
  });
});
