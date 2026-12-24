import type { ReactNode } from "react";
import type { FeedbackMessage } from "../features/todo/next/WorkspaceFeedback";
import type { SmartArrangeSnapshot, SmartArrangeServing } from "../contracts/smartArrange";
import type { FeedbackServices } from "../contracts/feedback";
export type SmartArrangeEntryTone = "primary" | "medium" | "secondary";

export interface ServiceExtensionContext {
  snapshot: SmartArrangeSnapshot | null;
  /** 「现在谁在服务」由宿主算这一次，扩展和设置页都读它，不允许各算各的。 */
  serving: SmartArrangeServing;
  busy: boolean;
  editorOpen: boolean;
  settingsOpen: boolean;
  onSnapshot(snapshot: SmartArrangeSnapshot): void;
  refresh(): void;
  onMessage(message: FeedbackMessage | null): void;
  openSettings(target?: string): void;
}

export interface ServiceExtension {
  mode: "byok" | "official";
  entry: { label: string; tone: SmartArrangeEntryTone };
  openEntry(): void;
  /**
   * 服务扩展往设置页里插的三块内容；没有对应扩展时整块省略。
   * 三块共用同一份服务状态，所以一起给出。
   */
  settingsPanes?: {
    /** 官方反馈服务由扩展提供，公共设置页不直接读取凭据或调用原生网络。 */
    feedback?: { services: FeedbackServices; accountKey: string; unread?: boolean; onRead?(): void };
    /** 「账户与额度」页内容。 */
    account?: ReactNode;
    /** 智能整理页的额度行。 */
    smartArrangeMetrics?: ReactNode;
    /** 智能整理页的官方服务行（绑定引导、购买与付款）。 */
    smartArrangeRows?: ReactNode;
  };
  editorContent?: ReactNode;
  settingsHint?: string;
  /** 设置目录使用的只读状态摘要；不得为生成摘要触发额外动作。 */
  settingsSummary?: string;
  /** 当时真实的官方智能整理剩余次数；没登录或读不到时为 null，界面不能编一个数字。 */
  officialRemaining?: number | null;
  /** 整理完成横幅尾部的「还剩 N 次 · 续费」；只有官方服务用官方额度时给出，开源版与自有 Key 服务时省略。 */
  arrangedRenewal?: ReactNode;
  busy: boolean;
  arrangeBusy: boolean;
  editorBusy: boolean;
}
