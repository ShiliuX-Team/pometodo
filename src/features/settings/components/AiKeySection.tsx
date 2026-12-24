import type { ReactNode } from "react";
import type { AiProvider } from "../../../contracts/settings";
import { settingsTexts } from "../settingsTexts";

const providerOptions: { value: AiProvider; label: string; keyLabel: string }[] = [
  { value: "deepseek", label: settingsTexts.aiProviderDeepseek, keyLabel: "DeepSeek" },
  { value: "qwen", label: settingsTexts.aiProviderQwen, keyLabel: "Qwen" },
  { value: "glm", label: settingsTexts.aiProviderGlm, keyLabel: "智谱" },
];

interface AiKeySectionProps {
  provider: AiProvider;
  keyConfigured: Record<AiProvider, boolean>;
  busy: boolean;
  /** 当前新 Key 输入；状态提升以便返回前判断未提交输入，切换服务商时清空。 */
  draft: string;
  onDraftChange(value: string): void;
  onProviderChange(provider: AiProvider): void;
  onSaveKey(): void;
  onRequestClearKey(): void;
  /** 官方版「自有 Key」行展开时由智能整理页注入：给了它就用收起式表单，「取消」调用它收起。开源版不给。 */
  onCancel?(): void;
  /** 收起式表单左下角那一项：在用自有 Key 时是「停用自有 Key」（由智能整理页给），否则是「清除」。 */
  footerStart?: ReactNode;
}

export default function AiKeySection({
  provider,
  keyConfigured,
  busy,
  draft,
  onDraftChange,
  onProviderChange,
  onSaveKey,
  onRequestClearKey,
  onCancel,
  footerStart,
}: AiKeySectionProps) {
  const configured = keyConfigured[provider];
  const currentProvider = providerOptions.find((item) => item.value === provider) ?? providerOptions[0];
  // 这家已经存过 Key、输入框又没填新的：没有可保存的东西，「保存」置灰；输入了新 Key 才可点。
  const nothingToSave = configured && draft.trim() === "";
  // 官方版「自有 Key」行展开后的样式（设计总监清单 3）：三家分段不打勾、「粘贴新的 Key」、
  // 右侧蓝「保存」灰「取消」、左下灰「清除」。开源版没有这一行，仍走下面原来的样子。
  if (onCancel) {
    const close = () => { onDraftChange(""); onCancel(); };
    return (
      <div className="settings-stack smart-arrange-key-editor">
        <div className="settings-segment settings-key-provider-segment" role="group" aria-label="选择自有 Key 服务商">
          {providerOptions.map((item) => (
            <button key={item.value} type="button" aria-pressed={provider === item.value}
              aria-label={`${item.label}${keyConfigured[item.value] ? "，Key 已保存" : ""}`}
              disabled={busy} onClick={() => onProviderChange(item.value)}><span>{item.label}</span></button>
          ))}
        </div>
        <input className="settings-input settings-input-key smart-arrange-key-input" type="password" autoComplete="off" spellCheck={false}
          placeholder="粘贴新的 Key" aria-label={`${currentProvider.keyLabel} API Key`} value={draft} disabled={busy}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); if (draft.trim()) onSaveKey(); }
            if (event.key === "Escape") { event.preventDefault(); close(); }
          }} />
        <div className="smart-arrange-key-footer">
          {footerStart ?? <button className="text-button smart-arrange-key-start" type="button" disabled={busy || !configured} onClick={onRequestClearKey}>{settingsTexts.clear}</button>}
          <button className="text-button smart-arrange-key-cancel" type="button" disabled={busy} onClick={close}>取消</button>
          <button className="primary-button smart-arrange-key-save" type="button" disabled={busy || draft.trim() === ""} onClick={onSaveKey}>{settingsTexts.save}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="settings-stack">
      <div className="settings-segment settings-key-provider-segment" role="group" aria-label="选择自有 Key 服务商">
        {providerOptions.map((item) => (
          <button
            key={item.value}
            type="button"
            className={keyConfigured[item.value] ? "settings-key-provider-configured" : undefined}
            aria-pressed={provider === item.value}
            aria-label={`${item.label}${keyConfigured[item.value] ? "，Key 已保存" : ""}`}
            title={keyConfigured[item.value] ? `${item.keyLabel} Key 已保存` : undefined}
            disabled={busy}
            onClick={() => onProviderChange(item.value)}
          >
            <span>{item.label}</span>
            {keyConfigured[item.value] && (
              <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m3 8 3 3 7-7" />
              </svg>
            )}
          </button>
        ))}
      </div>
      <div className="settings-input-row">
        <input
          className="settings-input settings-input-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={configured ? `${currentProvider.keyLabel} Key 已保存` : `粘贴 ${currentProvider.keyLabel} API Key`}
          aria-label={`${currentProvider.keyLabel} API Key`}
          value={draft}
          disabled={busy}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (!nothingToSave) onSaveKey();
            }
          }}
        />
        <button className="primary-button" type="button" disabled={busy || nothingToSave} onClick={onSaveKey}>
          {settingsTexts.save}
        </button>
        <button
          className="secondary-button"
          type="button"
          disabled={busy || !configured}
          data-unavailable={!configured || undefined}
          onClick={onRequestClearKey}
        >
          {settingsTexts.clear}
        </button>
      </div>
    </div>
  );
}
