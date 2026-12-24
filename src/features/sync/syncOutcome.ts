import type { SyncOutcomeInfo } from "../../contracts/settings";

/**
 * 同步结果三态（作者 09-24 定）：没动过数据就直说「无变化」，别把「上传 0 条，接收 0 条」
 * 当成一句结果糊在人脸上；真有条数才报数，有冲突再补一句。
 * 开关那一轮与后台自动同步共用这一句写法，两处不许各拼一份。
 */
export function syncOutcomeText(prefix: string, outcome: SyncOutcomeInfo): string {
  const navigation = (outcome.navigationWarning ? `；${outcome.navigationWarning}` : outcome.navigationChanged ? "，导航已同步" : "")
    + (outcome.stepsWarning ? `；${outcome.stepsWarning}` : "")
    + (outcome.repeatWarning ? `；${outcome.repeatWarning}` : "");
  if (outcome.pushed === 0 && outcome.pulled === 0 && outcome.conflicts === 0) return `${prefix}${navigation || "，数据无变化"}`;
  const conflicts = outcome.conflicts > 0
    ? `，${outcome.conflicts} 条冲突${outcome.repeatWarning ? "" : "以另一端为准"}` : "";
  return `${prefix}：上传 ${outcome.pushed} 条，接收 ${outcome.pulled} 条${conflicts}${navigation}`;
}
