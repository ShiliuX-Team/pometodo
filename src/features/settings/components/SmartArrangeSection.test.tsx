/// <reference types="node" />
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SmartArrangeSnapshot, SmartArrangeServing } from "../../../contracts/smartArrange";
import SmartArrangeSection, { smartArrangeStatusText, type SmartArrangeSettingsProps } from "./SmartArrangeSection";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { vi } from "vitest";
import { smartArrangeUndoNotice } from "../smartArrangeIntent";

function snapshot(source: SmartArrangeServing, enabled = true): SmartArrangeSnapshot {
  return { preferences: { enabled, source }, available: enabled, message: "虚构状态" };
}

function render(overrides: Partial<SmartArrangeSettingsProps> = {}) {
  const props: SmartArrangeSettingsProps = {
    serving: "official",
    snapshot: snapshot("official"),
    busy: false,
    onChange: () => undefined,
    officialServicesEnabled: true,
    hasSavedKey: true,
    byokProviderLabel: "DeepSeek",
    byokProviderConfigured: true,
    metrics: <div>智能整理次数</div>,
    serviceRows: <section className="smart-arrange-card official-purchase-card">购买智能整理次数</section>,
    children: <div>自带 Key 配置表单</div>,
    ...overrides,
  };
  return renderToStaticMarkup(<SmartArrangeSection {...props} />);
}


/** 不进 DOM 也能点按钮：把元素树摊平，找出文字匹配的 button。 */
function buttons(node: ReactNode): ReactElement<{ onClick?: () => void; children?: ReactNode }>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const own = node.type === "button" ? [node as ReactElement<{ onClick?: () => void; children?: ReactNode }>] : [];
  return [...own, ...buttons(node.props.children)];
}
const text = (node: ReactNode): string => Array.isArray(node) ? node.map(text).join("") : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : node == null || typeof node === "boolean" ? "" : String(node);
const sectionSource = readFileSync(fileURLToPath(new URL("./SmartArrangeSection.tsx", import.meta.url)), "utf8");

describe("SmartArrangeSection（官网版，设计总监 10-12 清单）", () => {
  it('不再嵌入划词设置，两种构建和智能整理开关状态都一样',()=>{
    for(const officialServicesEnabled of [true,false])for(const enabled of [true,false]){
      expect(render({officialServicesEnabled,snapshot:snapshot('official',enabled)})).not.toContain('划词工具条');
    }
  });
  it("顺序：状态小字 → 待付／快用完卡 → 开关组（智能整理、快捷键、老用户的自有 Key）", () => {
    const html = render();
    // 10-12 晚：顶部状态行取消，状态改作「智能整理」开关行的灰色副标题（同侧栏「浮球 / 小沫」）。
    expect(html.startsWith('<div class="smart-arrange-stack is-grouped"><div class="smart-arrange-service">')).toBe(true);
    const at = ["购买智能整理次数", "smart-arrange-main", "<strong>智能整理</strong><span><div>智能整理次数</div></span>", "启用智能整理", ">快捷键<", ">自有 Key<"].map(part => html.indexOf(part));
    at.forEach(value => expect(value).toBeGreaterThan(-1));
    for (let index = 1; index < at.length; index++) expect(at[index]).toBeGreaterThan(at[index - 1]);
    for (const gone of ["高级设置", "smart-arrange-advanced", "点击录制快捷键", "这台机器还存着", "改用自有 Key", "粘贴文字或截图，自动整理成待办草稿", "快速整理快捷键"]) expect(html).not.toContain(gone);
  });

  it("新用户（从没存过 Key）：没有「自有 Key」行，也没有任何 Key 表单", () => {
    const html = render({ hasSavedKey: false, byokProviderConfigured: false });
    expect(html).toContain("购买智能整理次数");
    expect(html).not.toContain(">自有 Key<");
    expect(html).not.toContain("settings-key-form");
    expect(html).not.toContain("自带 Key 配置表单");
  });

  it("老用户：「自有 Key」一行，右侧灰字「DeepSeek ›」，默认收起", () => {
    const html = render();
    expect(html).toMatch(/<strong>自有 Key<\/strong><\/div><div class="settings-control"><button class="smart-arrange-row-value" type="button" aria-expanded="false" aria-label="自有 Key：DeepSeek，点击更改"><span>DeepSeek<\/span><svg/);
    expect(html).not.toContain("settings-key-form");
    expect(sectionSource).toContain("onClick={() => setKeyRowOpen(open => !open)}");
    // 展开后的表单拿到「取消」= 收起这一行。
    expect(sectionSource).toContain("{ onCancel: () => setKeyRowOpen(false), footerStart: stopByok }");
    expect(sectionSource).toContain("onChange(useOfficial.preferences, useOfficial.notice); }}>清除</button>");
    expect(sectionSource).not.toContain("停用自有 Key");
    expect(sectionSource).toContain("keyFormOpen: keyRowOpen");
  });

  it("自有 Key 在服务：状态行讲「自有 Key · DeepSeek」，没有次数、购买与待付卡", () => {
    const html = render({ serving: "byok", snapshot: snapshot("byok") });
    expect(html).toContain('<strong>智能整理</strong><span><span class="smart-arrange-status">自有 Key · DeepSeek</span></span>');
    expect(html).not.toContain("智能整理次数");
    expect(html).not.toContain("购买智能整理次数");
    expect(html).toContain(">自有 Key<");
    expect(render({ serving: "byok", snapshot: snapshot("byok"), byokProviderConfigured: false })).toContain("自有 Key · DeepSeek · 还没有保存 Key");
  });

  it("状态小字：读取中 → 已关闭 → 自有 Key → 交给官方次数", () => {
    const base = { loaded: true, off: false, byokServing: false, providerLabel: "DeepSeek", providerConfigured: true };
    expect(smartArrangeStatusText({ ...base, loaded: false })).toBe("正在读取智能整理设置…");
    expect(smartArrangeStatusText({ ...base, off: true, byokServing: true })).toBe("已关闭");
    expect(smartArrangeStatusText({ ...base, byokServing: true })).toBe("自有 Key · DeepSeek");
    expect(smartArrangeStatusText(base)).toBeNull();
  });

  it("快捷键是一行：右侧灰字「F8 ›」，没设时「未设置 ›」，没有录制按钮和单独的清除", () => {
    const set = render({ selectionShortcut: "F8" });
    expect(set).toMatch(/<strong>快捷键<\/strong><\/div><div class="settings-control"><button type="button" class="smart-arrange-row-value settings-shortcut-row" aria-label="快捷键：F8，点击录制"><span>F8<\/span><svg/);
    expect(render({ selectionShortcut: null })).toContain("<span>未设置</span>");
    expect(set).not.toContain("selection-shortcut-clear");
    expect(set).not.toContain("settings-shortcut-capture");
  });

  it("关闭后隐藏续购、快捷键和Key，保留组件及订单，不灰显或清除配置", () => {
    const off = render({ snapshot: snapshot("official", false) });
    expect(off).toContain('<div class="smart-arrange-stack is-grouped is-off"><div class="smart-arrange-service"');
    // T1r4：右侧开关下不再写「已关闭」（侧栏摘要仍是「已关闭」）。
    expect(off).not.toContain("已关闭");
    expect(off).toContain('<strong>智能整理</strong></div>');
    expect(off).toContain('<div class="smart-arrange-service" hidden="" inert="">');
    expect(off).toContain('class="smart-arrange-purchase-slot" hidden=""');
    expect(off).toContain('<div class="smart-arrange-dependent" hidden="" inert="">');
    expect(off).toMatch(/class="smart-arrange-row-value settings-shortcut-row"[^>]*disabled=""/);
    expect(off).toMatch(/<button class="smart-arrange-row-value" type="button"[^>]*disabled=""/);
    expect(off).not.toMatch(/<button[^>]*aria-label="启用智能整理"[^>]*disabled=""/);
    expect(off).not.toContain('划词工具条');
    const css = readFileSync(fileURLToPath(new URL("../settings-next.css", import.meta.url)), "utf8");
    expect(css).toContain(".smart-arrange-stack [hidden] { display: none !important;");
    expect(css).toContain(".smart-arrange-stack.is-off [inert] { pointer-events: none;");
  });

  it("开着或还没读到设置时，什么都不 inert", () => {
    for (const html of [render(), render({ snapshot: null }), render({ serving: "byok", snapshot: snapshot("byok") })]) expect(html).not.toContain("inert");
  });

  it("不提供官方服务（开源版）时保持原样：三行、Key 表单直接摊开，没有分组与高级设置", () => {
    const html = render({
      officialServicesEnabled: false,
      hasSavedKey: false,
      byokProviderConfigured: false,
      serving: "byok",
      snapshot: { preferences: { enabled: false, source: "byok" }, available: false, message: "智能整理已关闭" },
      metrics: undefined,
      serviceRows: undefined,
    });
    expect(html).toContain("开启后，粘贴文字或截图会自动填写待办");
    expect(html).toContain("选中文字或图片后按快捷键自动整理成待办");
    expect(html).toContain('<div class="settings-key-form"><div>自带 Key 配置表单</div>');
    expect(html).not.toContain("smart-arrange-stack");
    expect(html).not.toContain("高级设置");
    expect(html).not.toContain("is-off");
    expect(html).not.toContain("官方服务");
  });

  it("整页只有设置行，不再套一层层卡片", () => {
    const html = render();
    expect(html).not.toContain("detail-card");
    expect(html).not.toContain("detail-content");
    expect(html).not.toContain("segmented-control");
  });

  it("这一页不准再自己算第二遍「谁在服务」", () => {
    for (const file of [
      new URL("./SmartArrangeSection.tsx", import.meta.url),
      new URL("../SettingsPage.tsx", import.meta.url),
    ]) {
      const source = readFileSync(fileURLToPath(file), "utf8");
      expect(source).not.toMatch(/preferences\.source\s*===/);
      expect(source).not.toMatch(/source\s*===\s*"byok"/);
    }
    const callers = ["../../../app/AppShell.tsx", "./SmartArrangeSection.tsx", "../SettingsPage.tsx"]
      .filter(path => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8").includes("smartArrangeServing("));
    expect(callers).toEqual(["../../../app/AppShell.tsx"]);
  });
});

describe("SmartArrangeSection 未绑定微信（T1r4）", () => {
  it("没存过 Key：官方块报未绑定后只剩绑定卡，开关与快捷键不出现；存过 Key 的老用户照常显示开关组", () => {
    expect(sectionSource).toContain("const bindOnly = unbound && !showKeyRow;");
    expect(sectionSource).toContain("{bindOnly ? null : <div className=\"smart-arrange-card smart-arrange-main\">");
    expect(sectionSource).toContain("onUnboundChange: setUnbound");
    expect(sectionSource).toContain("const showKeyRow = hasSavedKey || byokServing;");
  });
});
