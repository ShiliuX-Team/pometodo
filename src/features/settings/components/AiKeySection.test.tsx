import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AiKeySection from "./AiKeySection";

describe("AiKeySection 配置状态", () => {
  it("把已保存状态收进厂商按钮和输入框，不常驻重复标题或长说明", () => {
    const html = renderToStaticMarkup(
      <AiKeySection
        provider="deepseek"
        keyConfigured={{ deepseek: true, qwen: false, glm: false }}
        busy={false}
        draft=""
        onDraftChange={() => undefined}
        onProviderChange={() => undefined}
        onSaveKey={() => undefined}
        onRequestClearKey={() => undefined}
      />,
    );

    expect(html).toContain("DeepSeek Key 已保存");
    expect(html).toContain('aria-label="DeepSeek，Key 已保存"');
    expect(html).toContain("settings-key-provider-configured");
    expect(html).not.toContain("AI 识别服务");
    expect(html).not.toContain(">API Key<");
    expect(html).not.toContain("Key 加密保存在本机");
    expect(html).not.toContain("settings-key-state");
  });

  it("未配置的当前厂商提示用户粘贴对应 Key", () => {
    const html = renderToStaticMarkup(
      <AiKeySection
        provider="qwen"
        keyConfigured={{ deepseek: false, qwen: false, glm: false }}
        busy={false}
        draft=""
        onDraftChange={() => undefined}
        onProviderChange={() => undefined}
        onSaveKey={() => undefined}
        onRequestClearKey={() => undefined}
      />,
    );

    expect(html).toContain('placeholder="粘贴 Qwen API Key"');
    expect(html).toContain('aria-label="Qwen API Key"');
    expect(html).not.toContain("Key 已保存");
  });

  it("来源切换未完成时禁用厂商、Key 输入和保存操作", () => {
    const html = renderToStaticMarkup(
      <AiKeySection
        provider="deepseek"
        keyConfigured={{ deepseek: true, qwen: false, glm: false }}
        busy
        draft="new-key"
        onDraftChange={() => undefined}
        onProviderChange={() => undefined}
        onSaveKey={() => undefined}
        onRequestClearKey={() => undefined}
      />,
    );

    expect(html.match(/disabled=""/g)).toHaveLength(6);
  });

  it("已存过 Key 且没输入新 Key 时「保存」置灰，回车也不提交；输入了新 Key 才可保存", () => {
    const props = (draft: string, configured = true, onSaveKey = () => undefined) => ({
      provider: "deepseek" as const, keyConfigured: { deepseek: configured, qwen: false, glm: false }, busy: false, draft,
      onDraftChange: () => undefined, onProviderChange: () => undefined, onSaveKey, onRequestClearKey: () => undefined,
    });
    const saveTag = (html: string) => html.match(/<button class="primary-button"[^>]*>保存<\/button>/)![0];
    expect(saveTag(renderToStaticMarkup(<AiKeySection {...props("")} />))).toContain('disabled=""');
    expect(saveTag(renderToStaticMarkup(<AiKeySection {...props("   ")} />))).toContain('disabled=""');
    expect(saveTag(renderToStaticMarkup(<AiKeySection {...props("sk-new")} />))).not.toContain("disabled");
    // 这家还没存过 Key 时保持原样（空着点保存由原来的提示说明要先粘贴）。
    expect(saveTag(renderToStaticMarkup(<AiKeySection {...props("", false)} />))).not.toContain("disabled");
    // 回车：没东西可存时不提交，有新 Key 才提交。
    type Node = { type?: unknown; props?: { children?: unknown; onKeyDown?: (event: unknown) => void } };
    const findInput = (node: unknown): Node | undefined => {
      if (Array.isArray(node)) return node.map(findInput).find(Boolean);
      const el = node as Node; if (!el || typeof el !== "object" || !el.props) return undefined;
      return el.type === "input" ? el : findInput(el.props.children);
    };
    const enter = { key: "Enter", preventDefault: () => undefined };
    const unchanged = vi.fn(); findInput(AiKeySection(props("", true, unchanged)))!.props!.onKeyDown!(enter);
    expect(unchanged).not.toHaveBeenCalled();
    const changed = vi.fn(); findInput(AiKeySection(props("sk-new", true, changed)))!.props!.onKeyDown!(enter);
    expect(changed).toHaveBeenCalledOnce();
  });

  it("厂商切换的无障碍名称用「自有 Key」", () => {
    const html = renderToStaticMarkup(<AiKeySection provider="deepseek" keyConfigured={{ deepseek: false, qwen: false, glm: false }} busy={false} draft=""
      onDraftChange={() => undefined} onProviderChange={() => undefined} onSaveKey={() => undefined} onRequestClearKey={() => undefined} />);
    expect(html).toContain('aria-label="选择自有 Key 服务商"');
    expect(html).not.toContain("自带 Key");
  });
});

describe("AiKeySection 收起式表单（v4 S5，官方版「自有 Key」行展开）", () => {
  const base = { provider: "deepseek" as const, keyConfigured: { deepseek: true, qwen: false, glm: false }, busy: false,
    onProviderChange: () => undefined, onSaveKey: () => undefined, onRequestClearKey: () => undefined };
  it("三家分段不打勾、「粘贴新的 Key」、左下「清除」、右下灰「取消」＋蓝「保存」；空着不能保存", () => {
    const html = renderToStaticMarkup(<AiKeySection {...base} draft="" onDraftChange={() => undefined} onCancel={() => undefined} />);
    expect(html).toContain('placeholder="粘贴新的 Key"');
    expect(html).not.toContain("m3 8 3 3 7-7");
    const footer = html.slice(html.indexOf("smart-arrange-key-footer"));
    const at = [">清除<", ">取消<", ">保存<"].map(part => footer.indexOf(part));
    expect(at[0]).toBeGreaterThan(-1); expect(at[1]).toBeGreaterThan(at[0]); expect(at[2]).toBeGreaterThan(at[1]);
    expect(html.match(/primary-button/g)?.length).toBe(1);
    expect(html).toMatch(/<button class="primary-button smart-arrange-key-save" type="button" disabled=""/);
    expect(renderToStaticMarkup(<AiKeySection {...base} draft="sk-new" onDraftChange={() => undefined} onCancel={() => undefined} />))
      .not.toMatch(/smart-arrange-key-save" type="button" disabled/);
  });
  it("「取消」清空输入并收起；宿主给了左下角那一项（停用自有 Key）就用它", () => {
    const onCancel = vi.fn(); const onDraftChange = vi.fn();
    type El = { type?: unknown; props?: { children?: unknown; onClick?: () => void } };
    const find = (node: unknown, label: string): El | undefined => {
      if (Array.isArray(node)) return node.map(item => find(item, label)).find(Boolean);
      const el = node as El; if (!el || typeof el !== "object" || !el.props) return undefined;
      if (el.type === "button" && el.props.children === label) return el;
      return find(el.props.children, label);
    };
    find(AiKeySection({ ...base, draft: "sk", onDraftChange, onCancel }), "取消")!.props!.onClick!();
    expect(onDraftChange).toHaveBeenCalledWith(""); expect(onCancel).toHaveBeenCalledOnce();
    const html = renderToStaticMarkup(<AiKeySection {...base} draft="" onDraftChange={() => undefined} onCancel={() => undefined} footerStart={<button type="button">停用自有 Key</button>} />);
    expect(html).toContain("停用自有 Key");
    expect(html).not.toContain(">清除<");
  });
});