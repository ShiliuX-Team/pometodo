/**
 * 自带 Key 与官方服务之间那几次切换，页面各自该说什么、要不要改来源，集中在这里算。
 * 右下角那条提示条是唯一的反馈出口，这些 notice 就是喂给它的（带蓝色可点动作）。
 */
import type { AiProvider } from "../../contracts/settings";
import type { SmartArrangePreferences, SmartArrangeServing } from "../../contracts/smartArrange";
import type { FeedbackMessage } from "../todo/next/WorkspaceFeedback";
import { settingsTexts } from "./settingsTexts";

export interface SmartArrangeSwitchIntent {
  /** 需要改变「谁在服务」时才给；undefined 表示这次操作不动来源。 */
  preferences?: SmartArrangePreferences;
  notice: FeedbackMessage;
}

/** 改回官方服务：撤销与兜底共用这一份措辞与偏好。 */
export function smartArrangeUndoNotice(): { preferences: SmartArrangePreferences; notice: FeedbackMessage } {
  return { preferences: { enabled: true, source: "official" }, notice: { tone: "hint", text: "已改用官方智能整理" } };
}

/** 切回官方服务后又想改回来：这台机器还存着 Key，给一个直接启用的入口。 */
export function smartArrangeUseByokNotice(providerLabel: string): { preferences: SmartArrangePreferences; notice: FeedbackMessage } {
  return { preferences: { enabled: true, source: "byok" }, notice: { tone: "hint", text: `已改用 ${providerLabel} 的 API Key` } };
}

/**
 * 展开自带 Key 表单后末尾那一行：只说当下成立的那一句，只给点了真有用的动作。
 * 官方服务＋选中的这家还没存 Key 时返回 null——那时唯一的正路是填完点保存。
 */
export function smartArrangeFormFooter(input: {
  officialServicesEnabled: boolean;
  serving: SmartArrangeServing;
  providerLabel: string;
  providerConfigured: boolean;
}): { note: string; actionLabel: string } | null {
  if (!input.officialServicesEnabled) return null;
  if (input.serving === "byok") {
    return {
      note: input.providerConfigured
        ? `当前由 ${input.providerLabel} 提供服务，不扣官方次数`
        : `${input.providerLabel} 还没有保存 Key`,
      actionLabel: "改用官方服务",
    };
  }
  if (!input.providerConfigured) return null;
  return { note: `这台机器还存着 ${input.providerLabel} 的 Key`, actionLabel: "改用自有 Key" };
}

/**
 * 保存 Key 成功即改用这家自带 Key，不再多问一步；提示条给一键撤销。
 * 来源本来就是自带 Key 时只换厂商，不动来源。开源版没有官方服务可切，沿用原来的「已保存」。
 */
export function smartArrangeNoticeAfterKeySave(input: {
  officialServicesEnabled: boolean;
  serving: SmartArrangeServing;
  provider: AiProvider;
  providerLabels: Record<AiProvider, string>;
  onUndo(): void;
}): SmartArrangeSwitchIntent {
  const label = input.providerLabels[input.provider];
  if (!input.officialServicesEnabled) return { notice: { tone: "success", text: settingsTexts.apiKeySaved } };
  if (input.serving === "byok") {
    return { notice: { tone: "success", text: `已改用 ${label} 的 API Key`, actionLabel: "改回官方服务", onAction: input.onUndo } };
  }
  return {
    preferences: { enabled: true, source: "byok" },
    notice: { tone: "success", text: `已切换为 ${label} API Key`, actionLabel: "改回官方服务", onAction: input.onUndo },
  };
}

/** 清除 Key 后还有没有别的厂商留着 Key（native 已把清掉的那家算回 false）。 */
export function hasAnySavedKey(keyConfigured: Record<AiProvider, boolean>): boolean {
  return Object.values(keyConfigured).some(Boolean);
}

/** 清掉最后一个 Key 时自动回到官方服务，不许留在「用自带 Key 但一个 Key 都没有」的空转态。 */
export function smartArrangeNoticeAfterKeyClear(input: {
  officialServicesEnabled: boolean;
  serving: SmartArrangeServing;
  keyConfigured: Record<AiProvider, boolean>;
  provider: AiProvider;
}): SmartArrangeSwitchIntent {
  if (!input.officialServicesEnabled || hasAnySavedKey(input.keyConfigured) || input.serving !== "byok") {
    return { notice: { tone: "success", text: settingsTexts.apiKeyCleared } };
  }
  return {
    preferences: { enabled: true, source: "official" },
    notice: { tone: "hint", text: "已改用官方智能整理" },
  };
}
