import { describe, expect, it } from "vitest";
import { smartArrangeServing } from "./smartArrange";

const snapshot = (source: "official" | "byok", enabled: boolean, available: boolean) => ({
  preferences: { enabled, source },
  available,
  message: "虚构状态",
});

describe("smartArrangeServing 整页唯一的「现在谁在服务」判定", () => {
  it("只看来源字段", () => {
    expect(smartArrangeServing(snapshot("byok", true, true))).toBe("byok");
    expect(smartArrangeServing(snapshot("official", true, true))).toBe("official");
  });

  it("开关关掉、Key 没填、服务暂不可用都不改变「谁在服务」", () => {
    // 这几项以前由官方侧另算一遍（enabled && available 才算自带 Key 在服务），
    // 与设置页按来源算的那份标准不一，才会同一屏出现两句互相矛盾的话。
    expect(smartArrangeServing(snapshot("byok", false, true))).toBe("byok");
    expect(smartArrangeServing(snapshot("byok", true, false))).toBe("byok");
    expect(smartArrangeServing(snapshot("official", false, false))).toBe("official");
  });

  it("状态还没读到时按官方服务处理", () => {
    expect(smartArrangeServing(null)).toBe("official");
  });
});
