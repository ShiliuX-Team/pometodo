/// <reference types="node" />

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import FloatingBallSection, { type FloatingBallSectionProps } from "./FloatingBallSection";

function render(overrides: Partial<FloatingBallSectionProps> = {}) {
  return renderToStaticMarkup(<FloatingBallSection
    enabled
    skin="xiaomo"
    edgeHide
    openOn="hover"
    talk
    drop
    doubleClick
    searchGuess
    semanticSearchAvailable
    busy={false}
    onEnabledChange={() => undefined}
    onSkinChange={() => undefined}
    onEdgeHideChange={() => undefined}
    onOpenOnChange={() => undefined}
    onTalkChange={() => undefined}
    onDropChange={() => undefined}
    onDoubleClickChange={() => undefined}
    onSearchGuessChange={() => undefined}
    onResetPosition={() => undefined}
    {...overrides}
  />);
}

describe("浮球设置", () => {
  it("经典预览只显示数量，菜单条数默认3且使用现有选择控件", () => {
    const html = render({ skin: "classic" });
    expect(html).not.toContain("<small>待办</small>");
    expect(html).toContain('aria-label="菜单任务数量"');
    expect(html).toContain('<span>3条</span>');
    expect(render({ enabled: false })).not.toContain('aria-label="菜单任务数量"');
  });
  it("小沫开启线框后同一行改为独立五色，关闭或切经典仍用实心配色", () => {
    const html = render({ sketch: true, sketchPalette: "orange", palette: "pink" });
    expect(html).toContain('aria-label="线框配色"');
    for (const label of ["黑", "白", "小沫蓝", "橙", "绿"]) expect(html).toContain(`aria-label="${label}"`);
    expect(html).toMatch(/aria-label="橙" aria-pressed="true"/);
    expect(html).not.toContain('aria-label="浮球配色"');
    expect(render({ sketch: false, sketchPalette: "orange", palette: "pink" })).toMatch(/aria-label="淡粉" aria-pressed="true"/);
    const classic = render({ skin: "classic", sketch: true, sketchPalette: "orange", palette: "pink" });
    expect(classic).toContain('aria-label="浮球配色"');
    expect(classic).not.toContain('aria-label="线框配色"');
  });
  it("线框模式只在启用小沫时显示，且保存状态与忙碌状态如实呈现", () => {
    const html = render({ sketch: true, busy: true });
    expect(html).toContain('aria-label="线框模式"');
    expect(html).toMatch(/aria-checked="true"[^>]*aria-label="线框模式"[^>]*disabled/);
    expect(html.indexOf("线框模式")).toBeGreaterThan(html.indexOf("浮球配色"));
    expect(render({ skin: "classic" })).not.toContain('aria-label="线框模式"');
    expect(render({ enabled: false })).not.toContain('aria-label="线框模式"');
  });
  it("配色仅随浮球启用显示，两种球共用五个预设", () => {
    for (const skin of ["classic", "xiaomo"] as const) {
      const html = render({ skin });
      expect(html).toContain('aria-label="浮球配色"');
      for (const label of ["默认", "雾蓝", "米白", "淡粉", "鼠尾草绿"]) {
        expect(html).toContain(`aria-label="${label}"`);
      }
    }
    expect(render({ enabled: false })).not.toContain("浮球配色");
  });
  it.each([false, undefined])("能力 %s 时旧开关开着也不显示语义选项或下载状态，其他设置保留", semanticSearchAvailable => {
    for (const phase of ["none", "preparing", "failed", "ready"] as const) {
      const html = render({ semanticSearchAvailable, searchGuess: true, searchGuessModelPhase: phase });
      expect(html).not.toMatch(/接管搜索框|猜你|脑子|35 兆|准备/);
      expect(html).toContain("小沫互动话语");
      expect(html).toContain("拖图成待办");
      expect(html).toContain("双击开合面板");
      expect(html.match(/settings-row-badge/g)?.length).toBe(3);
    }
  });

  it("开着浮球时给出几件真正能调的事，两档只写今天成立的差别", () => {
    const html = render();
    expect(html).toContain("启用浮球");
    expect(html).toContain("显示待办条数");
    expect(html).toContain("有表情会说话");
    expect(html).not.toContain("有独有技能");
    expect(html).toContain('class="floating-skin-label">经典</span>');
    expect(html).toContain('class="floating-skin-label">小沫</span>');
    expect(html).not.toContain("<strong>经典</strong>");
    expect(html).not.toContain("<strong>小沫</strong>");
    const css = readFileSync(new URL("../settings-next.css", import.meta.url), "utf8");
    expect(css).toMatch(/@media\s*\(max-width:\s*560px\)\s*\{[\s\S]*?\.pometodo-app\.settings-root \.floating-skin-option\s*\{[^}]*flex-direction:\s*column/);
    expect(css).toMatch(/\.pometodo-app\.settings-root \.floating-skin-copy\s*\{[^}]*text-align:\s*center/);
    expect(css).toMatch(/\.pometodo-app\.settings-root \.floating-skin-option > \.floating-skin-label\s*\{[^}]*position:\s*absolute[^}]*top:\s*0px[^}]*left:\s*0px[^}]*min-height:\s*17px[^}]*padding:\s*0 3px[^}]*border-radius:\s*11px 0 6px 0[^}]*font-size:\s*11px[^}]*font-weight:\s*400[^}]*line-height:\s*17px/);
    expect(css).toMatch(/\.pometodo-app\.settings-root \.floating-skin-option\.selected > \.floating-skin-label\s*\{[^}]*background:\s*var\(--accent\)[^}]*color:\s*#fff/);
    expect(css).toMatch(/@media\s*\(max-width:\s*560px\)\s*\{[\s\S]*?\.pometodo-app\.settings-root \.floating-skin-option\s*\{[^}]*min-height:\s*116px[^}]*padding:\s*24px 8px 8px[^}]*gap:\s*4px/);
    // 预览钉在「发呆」这一档（03），不是打盹那张闭眼脸。
    expect(html).toContain('data-state="03"');
    expect(html).toContain("双击开合面板");
    expect(html).toContain("双击浮球打开面板，再次双击隐藏面板到托盘");
    // 通用的在上、小沫独有的沉底；悬停开关同时适用于屏内和贴边。
    const order = ["启用浮球", "贴边隐藏", "鼠标划过展开列表", "双击开合面板", "浮球位置", "放回原位", "小沫互动话语"];
    for (let i = 0; i + 1 < order.length; i += 1) {
      expect(html.indexOf(order[i])).toBeLessThan(html.indexOf(order[i + 1]));
    }
    // 「放回原位」是动作、不是开关：换成现成的描边小按钮。原来那层 settings-manage-button
    // 把颜色压成灰字、静止时和上面的说明文字没两样，作者看着就是"不像按钮"。
    expect(html).toContain('class="secondary-button compact"');
    expect(html).not.toContain("settings-manage-button");
    expect(html).toContain("贴边隐藏");
    expect(html).toContain("鼠标划过展开列表");
    expect(html).toContain("鼠标停在浮球上时展开待办列表");
    // 同一行的标题与说明必须用同一个字：以前标题写「滑过」、说明写「划过」，读着像两个功能。
    // 鼠标掠过用「划过」（与 workspace-extra.css 里描述指针经过的措辞一致）。
    expect(html).not.toContain("滑过");
    // 「经典／小沫」这一行本身就是卡片（自带边框圆角），外面不许再叠上下两条分隔线（卡片套卡片）。
    expect(css).toMatch(/\.settings-row\.is-stacked \{ border-bottom: 0; \}/);
    expect(css).toMatch(/\.settings-row:has\(\+ \.settings-row\.is-stacked\) \{ border-bottom: 0; \}/);
    expect(html).toContain("小沫互动话语");
    expect(html).toContain("拖图成待办");
    expect(html).toContain("接管搜索框");
    expect(html).toContain("让小沫猜一猜你要找啥");
    expect(html).toContain("放回原位");
    expect(html).toContain('aria-checked="true"');
    // 小沫独有的能力要在标题左边挂一张小沫的脸，用户一眼知道选经典就没有这件事。
    expect(html.match(/settings-row-badge/g)?.length).toBe(4);
    expect(html).toContain('aria-label="小沫独有"');
    // 「皮肤」这个词不再出现在页面上：小沫不是皮肤，两档的差别是会不会说话、接不接拖图。
    expect(html).not.toContain("皮肤");
    // 权益闸还没接到服务端：这一页一个字都不许出现试用／开通／解锁。
    expect(html).not.toMatch(/试用|开通|解锁|付费|剩余天数/);
    expect(html).not.toContain("尺寸");
  });

  it("选了经典就不摆「主动说话」「拖图成待办」「接管搜索框」——那颗球本来不会说话、不接文件、也不接管搜索", () => {
    const html = render({ skin: "classic" });
    expect(html).not.toContain("小沫互动话语");
    expect(html).not.toContain("拖图成待办");
    expect(html).not.toContain("接管搜索框");
    expect(html).not.toContain("settings-row-badge");
    expect(html).toContain("贴边隐藏");
    // 双击开合面板两档都有：那颗经典球本来就能点开面板，不是小沫独有的能力。
    expect(html).toContain("双击开合面板");
  });

  it("关了贴边隐藏仍可设置「鼠标划过展开列表」，屏内浮球共用此开关", () => {
    const html = render({ edgeHide: false });
    expect(html).toContain("贴边隐藏");
    expect(html).toContain("鼠标划过展开列表");
    expect(html).toContain("鼠标停在浮球上时展开待办列表");
    expect(html).not.toContain("浮球贴边时鼠标划过展开待办列表");
    // 浮球本身照常用：另两行不受影响（双击开合面板与贴边无关，不能跟着消失）。
    expect(html).toContain("双击开合面板");
    expect(html).toContain("小沫互动话语");
    expect(html).toContain("放回原位");
  });

  it("关掉浮球时只剩开关一行，其余全是空谈", () => {
    const html = render({ enabled: false });
    expect(html).toContain("启用浮球");
    expect(html).not.toContain("贴边隐藏");
    expect(html).not.toContain("双击开合面板");
    expect(html).not.toContain("小沫互动话语");
    expect(html).not.toContain("放回原位");
    expect(html).not.toContain("data-skin=");
  });
});
