export interface SmartArrangePreferences {
  enabled: boolean;
  source: "official" | "byok";
}

export interface SmartArrangeSnapshot {
  preferences: SmartArrangePreferences;
  available: boolean;
  message: string;
}

export type SmartArrangeServing = SmartArrangePreferences["source"];

/**
 * 「现在谁在服务」的唯一定义。以前来源判定在设置页算一遍（只看 source）、官方扩展又算一遍
 * （还要 enabled 与 available），标准不一致，切到没填 Key 的厂商时同一屏会同时出现
 * 「当前使用千问，不消耗官方次数」和「体验已结束 · 付费剩 488 次」两句互相打架的话。
 * 现在只准由宿主算一次往下传；厂商选择、开关与额度都不参与这个判定。
 */
export function smartArrangeServing(snapshot: SmartArrangeSnapshot | null): SmartArrangeServing {
  return snapshot?.preferences.source === "byok" ? "byok" : "official";
}
