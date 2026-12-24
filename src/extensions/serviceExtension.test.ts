import { describe, expect, it, vi } from "vitest";
import { useServiceExtension } from "./serviceExtension";
import { summaryForSmartArrange } from "./settingsSummary";

describe("默认服务入口", () => {
  it("未配置 Key 时直接引导到智能整理设置，不读取账号", () => {
    const openSettings = vi.fn();
    const value = useServiceExtension({ snapshot: null, serving: "official", busy: false, editorOpen: false, settingsOpen: false, onSnapshot: vi.fn(), refresh: vi.fn(), onMessage: vi.fn(), openSettings });
    expect(value.mode).toBe("byok");
    expect(value.settingsPanes).toBeUndefined();
    expect(value.editorContent).toBeUndefined();
    expect(value.settingsSummary).toBe("已关闭");
    value.openEntry();
    expect(openSettings).toHaveBeenCalledWith("smartArrange");
  });

  it("只根据已有状态生成设置摘要，不触发额外动作", () => {
    expect(summaryForSmartArrange({ mode: "official", enabled: true, remaining: 42 })).toBe("剩余 42 次");
    expect(summaryForSmartArrange({ mode: "official", enabled: false, remaining: null })).toBe("已关闭");
    expect(summaryForSmartArrange({ mode: "byok", enabled: false, provider: "DeepSeek" })).toBe("已关闭");
    expect(summaryForSmartArrange({ mode: "byok", enabled: true, provider: "DeepSeek" })).toBe("自有 Key · DeepSeek");
    expect(summaryForSmartArrange({ mode: "byok", enabled: true })).toBe("自有 Key");
  });
});
