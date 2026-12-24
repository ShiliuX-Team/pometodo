import { describe, expect, it, vi } from "vitest";
import type { AiProvider } from "../../contracts/settings";
import type { SmartArrangePreferences } from "../../contracts/smartArrange";
import type { FeedbackMessage } from "../todo/next/WorkspaceFeedback";
import {
  smartArrangeFormFooter,
  smartArrangeNoticeAfterKeyClear,
  smartArrangeNoticeAfterKeySave,
  smartArrangeUndoNotice,
} from "./smartArrangeIntent";

const labels: Record<AiProvider, string> = { deepseek: "DeepSeek", qwen: "千问", glm: "智谱" };
const configured = (over: Partial<Record<AiProvider, boolean>> = {}): Record<AiProvider, boolean> => ({
  deepseek: false, qwen: false, glm: false, ...over,
});

describe("保存 Key 之后要做什么", () => {
  it("官网版保存成功即改用这家自带 Key，并给出可一键撤销的提示", () => {
    const onUndo = vi.fn();
    const intent = smartArrangeNoticeAfterKeySave({
      officialServicesEnabled: true,
      serving: "official",
      provider: "deepseek",
      providerLabels: labels,
      onUndo: () => onUndo(),
    });
    expect(intent?.preferences).toEqual<SmartArrangePreferences>({ enabled: true, source: "byok" });
    expect(intent?.notice.text).toBe("已切换为 DeepSeek API Key");
    expect(intent?.notice.actionLabel).toBe("改回官方服务");
    intent?.notice.onAction?.();
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it("已经在用自带 Key 时保存别的厂商，只说切到了哪家，不去改来源", () => {
    const intent = smartArrangeNoticeAfterKeySave({
      officialServicesEnabled: true, serving: "byok", provider: "qwen", providerLabels: labels, onUndo: vi.fn(),
    });
    expect(intent?.preferences).toBeUndefined();
    expect(intent?.notice.text).toBe("已改用 千问 的 API Key");
    expect(intent?.notice.actionLabel).toBe("改回官方服务");
  });

  it("开源版没有官方服务可撤销，只报一句已保存", () => {
    const intent = smartArrangeNoticeAfterKeySave({
      officialServicesEnabled: false, serving: "byok", provider: "glm", providerLabels: labels, onUndo: vi.fn(),
    });
    expect(intent?.preferences).toBeUndefined();
    expect(intent?.notice).toEqual<FeedbackMessage>({ tone: "success", text: "API Key 已保存。" });
  });
});

describe("清除 Key 之后要做什么", () => {
  it("清掉最后一个 Key 时自动回到官方服务并告知一句", () => {
    // keyConfigured 传的是清除之后原生返回的那份：三家都没有 Key 了。
    const intent = smartArrangeNoticeAfterKeyClear({
      officialServicesEnabled: true, serving: "byok", keyConfigured: configured(), provider: "deepseek",
    });
    expect(intent?.preferences).toEqual<SmartArrangePreferences>({ enabled: true, source: "official" });
    expect(intent?.notice.text).toBe("已改用官方智能整理");
  });

  it("还有别的厂商留着 Key 时不改变谁在服务", () => {
    const intent = smartArrangeNoticeAfterKeyClear({
      officialServicesEnabled: true, serving: "byok", keyConfigured: configured({ deepseek: true, qwen: true }), provider: "qwen",
    });
    expect(intent?.preferences).toBeUndefined();
    expect(intent?.notice.text).toBe("API Key 已清除。");
  });

  it("本来就在用官方服务时清除最后一个 Key，仍然只报已清除、不去改来源", () => {
    const intent = smartArrangeNoticeAfterKeyClear({
      officialServicesEnabled: true, serving: "official", keyConfigured: configured(), provider: "deepseek",
    });
    expect(intent.preferences).toBeUndefined();
    expect(intent.notice.text).toBe("API Key 已清除。");
  });

  it("开源版清除最后一个 Key 也不去改来源", () => {
    const intent = smartArrangeNoticeAfterKeyClear({
      officialServicesEnabled: false, serving: "byok", keyConfigured: configured(), provider: "deepseek",
    });
    expect(intent?.preferences).toBeUndefined();
    expect(intent?.notice.text).toBe("API Key 已清除。");
  });
});

describe("展开自带 Key 表单后末尾那一行", () => {
  it("在用自带 Key：说清当前谁在服务，给退回官方的动作", () => {
    expect(smartArrangeFormFooter({ officialServicesEnabled: true, serving: "byok", providerLabel: "DeepSeek", providerConfigured: true }))
      .toEqual({ note: "当前由 DeepSeek 提供服务，不扣官方次数", actionLabel: "改用官方服务" });
  });

  it("在用自带 Key 但选中的这家还没 Key：不说不成立的话", () => {
    expect(smartArrangeFormFooter({ officialServicesEnabled: true, serving: "byok", providerLabel: "千问", providerConfigured: false })?.note)
      .toBe("千问 还没有保存 Key");
  });

  it("切回官方服务但 Key 还在：留一个直接改回来的入口", () => {
    expect(smartArrangeFormFooter({ officialServicesEnabled: true, serving: "official", providerLabel: "DeepSeek", providerConfigured: true }))
      .toEqual({ note: "这台机器还存着 DeepSeek 的 Key", actionLabel: "改用自有 Key" });
  });

  it("官方服务＋没存过 Key：不给动作，只能填完点保存", () => {
    expect(smartArrangeFormFooter({ officialServicesEnabled: true, serving: "official", providerLabel: "千问", providerConfigured: false })).toBeNull();
  });

  it("开源版没有官方服务可退，整行都不出现", () => {
    expect(smartArrangeFormFooter({ officialServicesEnabled: false, serving: "byok", providerLabel: "DeepSeek", providerConfigured: true })).toBeNull();
  });
});

describe("撤销切换", () => {
  it("改回官方服务时说清楚回到了哪", () => {
    const { preferences, notice } = smartArrangeUndoNotice();
    expect(preferences).toEqual<SmartArrangePreferences>({ enabled: true, source: "official" });
    expect(notice.text).toBe("已改用官方智能整理");
    expect(notice.actionLabel).toBeUndefined();
  });
});
