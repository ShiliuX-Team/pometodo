import { cloneElement, isValidElement, useState, type ReactElement, type ReactNode } from "react";
import type { SmartArrangePreferences, SmartArrangeSnapshot, SmartArrangeServing } from "../../../contracts/smartArrange";
import type { FeedbackMessage } from "../../todo/next/WorkspaceFeedback";
import SettingsRow from "./SettingsRow";
import ToggleSwitch from "./ToggleSwitch";
import SelectionShortcutCapture from "./SelectionShortcutCapture";
import { smartArrangeFormFooter, smartArrangeUndoNotice, smartArrangeUseByokNotice } from "../smartArrangeIntent";
import { SmartArrangePageContext } from "../smartArrangePageContext";

export interface SmartArrangeSettingsProps {
  /** 整页唯一的「现在谁在服务」判定：由宿主一处算好后传下来，本组件不再自己从来源推一遍。 */
  serving: SmartArrangeServing;
  snapshot: SmartArrangeSnapshot | null;
  busy: boolean;
  /** notice 用于宿主知道该怎么说的那一刻（例如保存 Key 即切换后的撤销提示）。 */
  onChange(preferences: SmartArrangePreferences, notice?: FeedbackMessage): void;
  /** 开源版（没有官方服务的那套构建）为 false：这一页直接摊开 Key 表单，保持原样。 */
  officialServicesEnabled?: boolean;
  /** 这台机器上有没有存过任何一家的 Key；没存过的人整页都不出现「高级设置」。 */
  hasSavedKey?: boolean;
  /** 当前选中的自带 Key 厂商名，只决定表单里给谁填 Key。 */
  byokProviderLabel?: string;
  /** 当前选中这家有没有保存过 Key。 */
  byokProviderConfigured?: boolean;
  /** 自带 Key 的厂商与密钥设置。 */
  children?: ReactNode;
  /** 官方服务版提供的额度区（大数字 + 进度条 + 说明）。 */
  metrics?: ReactNode;
  /** 官方服务版提供的行（绑定引导、购买与付款）。 */
  serviceRows?: ReactNode;
  selectionShortcut?: string | null;
  selectionShortcutBusy?: boolean;
  selectionShortcutError?: string | null;
  onSetSelectionShortcut?(shortcut: string | null): Promise<void> | void;
  onSelectionShortcutError?(message: string | null): void;
}

function RowChevron({ down = false }: { down?: boolean }) {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={down ? "M3.5 6 8 10.5 12.5 6" : "M6 3.5 10.5 8 6 12.5"} />
  </svg>;
}

/** 顶部那行小灰字（设计总监清单 5）：关闭 → 自有 Key → 官方次数（由官方扩展给出）。 */
export function smartArrangeStatusText(input: { loaded: boolean; off: boolean; byokServing: boolean; providerLabel: string; providerConfigured: boolean }): string | null {
  if (!input.loaded) return "正在读取智能整理设置…";
  if (input.off) return "已关闭";
  if (input.byokServing) return input.providerConfigured ? `自有 Key · ${input.providerLabel}` : `自有 Key · ${input.providerLabel} · 还没有保存 Key`;
  return null;
}

/**
 * 智能整理页（官方版，设计总监 10-12 清单）：一行小灰字状态 → 待付／快用完卡 → 开关组（智能整理、快捷键、仅老用户的「自有 Key」）。
 * 关闭智能整理时隐藏附属行，保留配置和订单。开源版保持原来的三行。
 */
export default function SmartArrangeSection({
  serving,
  snapshot,
  busy,
  onChange,
  children,
  officialServicesEnabled = true,
  hasSavedKey = false,
  byokProviderLabel = "当前服务商",
  byokProviderConfigured = false,
  metrics,
  serviceRows,
  selectionShortcut,
  selectionShortcutBusy = false,
  selectionShortcutError,
  onSetSelectionShortcut,
  onSelectionShortcutError,
}: SmartArrangeSettingsProps) {
  const preferences = snapshot?.preferences ?? { enabled: false, source: "official" as const };
  const byokServing = serving === "byok";
  /**
   * 展开状态跟着「谁在服务」重置一次：进入自带 Key 默认摊开，切回官方默认收起。
   * 标签和内容读同一个 keyFormOpen，不允许像 2026-09-23 那样各说各话。
   */
  const [formState, setFormState] = useState({ serving, open: byokServing });
  /** 官方版「自有 Key」一行：默认收起，点右侧「DeepSeek ›」就地展开。 */
  const [keyRowOpen, setKeyRowOpen] = useState(false);
  if (formState.serving !== serving) setFormState({ serving, open: serving === "byok" });
  const keyFormOpen = officialServicesEnabled ? formState.open : true;

  const useOfficial = smartArrangeUndoNotice();
  const useByok = smartArrangeUseByokNotice(byokProviderLabel);
  const footer = smartArrangeFormFooter({
    officialServicesEnabled, serving, providerLabel: byokProviderLabel, providerConfigured: byokProviderConfigured,
  });
  const footerNote = footer ? <p className="settings-byok-note">
    <span>{footer.note}</span>
    <button className="text-button" type="button" disabled={busy || !snapshot}
      onClick={() => onChange(byokServing ? useOfficial.preferences : useByok.preferences,
        byokServing ? useOfficial.notice : useByok.notice)}>{footer.actionLabel}</button>
  </p> : null;

  /** 还没读到设置时不算关闭；不因加载临时隐藏内容。 */
  const off = officialServicesEnabled && Boolean(snapshot) && !preferences.enabled;
  const shortcutCapture = <SelectionShortcutCapture shortcut={selectionShortcut} busy={selectionShortcutBusy || off}
    error={selectionShortcutError} onSetShortcut={onSetSelectionShortcut} onError={onSelectionShortcutError} />;

  // 开源版没有官方服务：仍是一块底板，Key 表单直接摊开，保持原样。
  if (!officialServicesEnabled) return <>
    <SettingsRow
      title="启用智能整理"
      hint={snapshot ? "开启后，粘贴文字或截图会自动填写待办" : "正在读取智能整理设置…"}
      control={<ToggleSwitch label="启用智能整理" checked={preferences.enabled} disabled={busy || !snapshot}
        onToggle={enabled => onChange({ ...preferences, enabled })} />}
    />
    <SettingsRow title="快速整理" hint="选中文字或图片后按快捷键自动整理成待办" control={shortcutCapture} />
    {keyFormOpen ? <div className="settings-key-form">{children}{footerNote}</div> : null}
  </>;

  const enabled = preferences.enabled;
  // 自有 Key 一行只给这台机器存过 Key 的老用户（或正在用自有 Key 的人）；新用户整行不渲染。
  const showKeyRow = hasSavedKey || byokServing;
  // 没绑微信、也没存过 Key：整页只有一张绑定卡，开关与快捷键等绑定后再出现（官方块实时回报）。
  const [unbound, setUnbound] = useState(false);
  const bindOnly = unbound && !showKeyRow;
  const [purchaseSlot, setPurchaseSlot] = useState<HTMLElement | null>(null);
  const statusText = smartArrangeStatusText({ loaded: Boolean(snapshot), off, byokServing, providerLabel: byokProviderLabel, providerConfigured: byokProviderConfigured });
  const shortcutRow = <SelectionShortcutCapture variant="row" shortcut={selectionShortcut} busy={selectionShortcutBusy || off}
    error={selectionShortcutError} onSetShortcut={onSetSelectionShortcut} onError={onSelectionShortcutError} />;

  // 表单由宿主传进来（AiKeySection）：注入「取消」= 收起这一行，表单据此换成收起式样子。
  // 左下角文案固定「清除」；在用自有 Key 时行为仍是原来的切回官方服务，否则表单自己的清除 Key。
  const stopByok = byokServing ? <button className="text-button smart-arrange-key-start" type="button" disabled={busy || !snapshot}
    onClick={() => { setKeyRowOpen(false); onChange(useOfficial.preferences, useOfficial.notice); }}>清除</button> : undefined;
  const keyForm = isValidElement(children) ? cloneElement(children as ReactElement<{ onCancel?(): void; footerStart?: ReactNode }>, { onCancel: () => setKeyRowOpen(false), footerStart: stopByok }) : children;

  return <SmartArrangePageContext.Provider value={{ enabled, byokServing, keyFormOpen: keyRowOpen, onUnboundChange: setUnbound, purchaseSlot }}>
    <div className={`smart-arrange-stack is-grouped${off && !bindOnly ? " is-off" : ""}`}>
      {/* 隐藏但保持控制器挂载：关闭功能不取消订单，未绑定时仍显示绑定入口。 */}
      {byokServing ? null : <div className="smart-arrange-service" hidden={off && !bindOnly} inert={(off && !bindOnly) || undefined}>{serviceRows}</div>}
      {bindOnly ? null : <div className="smart-arrange-card smart-arrange-main">
        <SettingsRow
          title="智能整理"
          hint={off ? undefined : statusText ? <span className="smart-arrange-status">{statusText}</span> : metrics}
          control={<ToggleSwitch label="启用智能整理" checked={enabled} disabled={busy || !snapshot}
            onToggle={next => onChange({ ...preferences, enabled: next })} />}
        />
        {/* 可售时常驻「购买次数」一行；待付沿用同一位置，由官方块渲染。 */}
        <div className="smart-arrange-purchase-slot" hidden={off} ref={setPurchaseSlot} inert={off || undefined} />
        {/* 保留快捷键与Key表单状态，重新开启时恢复。 */}
        <div className="smart-arrange-dependent" hidden={off} inert={off || undefined}>
          <SettingsRow title="快捷键" control={shortcutRow} />
          {showKeyRow ? <SettingsRow title="自有 Key" control={<button className="smart-arrange-row-value" type="button"
            aria-expanded={keyRowOpen} aria-label={`自有 Key：${byokProviderLabel}，点击${keyRowOpen ? "收起" : "更改"}`}
            disabled={busy || !snapshot || off} onClick={() => setKeyRowOpen(open => !open)}>
            <span>{byokProviderLabel}</span><RowChevron down={keyRowOpen} />
          </button>} /> : null}
          {showKeyRow && keyRowOpen ? <div className="settings-key-form smart-arrange-key-form">
            {keyForm}

          </div> : null}
        </div>
      </div>}
    </div>
  </SmartArrangePageContext.Provider>;
}
