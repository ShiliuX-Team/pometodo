export type SmartArrangeSummaryInput =
  | { mode: "official"; enabled: boolean; remaining: number | null }
  | { mode: "byok"; enabled: boolean; provider?: string };

/** 设置目录只显示已有状态，不为了摘要额外登录、查询或购买。 */
export function summaryForSmartArrange(input: SmartArrangeSummaryInput): string {
  // 与智能整理页同一个说法：关了就是「已关闭」；自带 Key 统一叫「自有 Key」。
  if (!input.enabled) return "已关闭";
  if (input.mode === "byok") return input.provider ? `自有 Key · ${input.provider}` : "自有 Key";
  // 侧栏那一行只给一个数：还剩多少次。谁在服务，点进智能整理页第一行就看得见。
  return input.remaining === null ? "官方服务" : `剩余 ${input.remaining} 次`;
}
