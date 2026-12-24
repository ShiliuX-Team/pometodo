import { useEffect, useRef, useState, type ReactNode } from "react";
import "./statusBar.css";
import statusErrorIcon from "../assets/status-error.svg";
import statusHintIcon from "../assets/status-hint.svg";
import { feedbackText } from "./feedbackText";

export type StatusTone = "hint" | "notice" | "error";
export interface StatusMessage { text: string; tone?: StatusTone; persistent?: boolean }
export interface SystemStatusProps { systemMessage?: StatusMessage | null; onDismissSystemMessage?: () => void }

export function formatBottomStatusText(text: string, _platform?: string): string {
  // 底栏是共享 UI，平台只影响宿主窗口，不改变提示文案的标点风格。
  return feedbackText(text).replace(/[.]+$/u, "");
}

function statusMessageIcon(tone: StatusTone) {
  const icon = tone === "hint" ? statusHintIcon : statusErrorIcon;
  return <img className="pome-status-icon" src={icon} alt="" aria-hidden="true" />;
}

/**
 * 列表和设置共用的单行固定底栏：只在中间区域显示通知或提示，
 * 不显示左右任何内容；无消息时可显示一条默认温馨提示（placeholder）。
 */
export default function StatusBar({ placeholder, placeholderTone = "hint", placeholderDisabled = false, onPlaceholderClick, className = "", message, onDismiss }: {
  placeholder?: ReactNode;
  placeholderTone?: StatusTone;
  placeholderDisabled?: boolean;
  onPlaceholderClick?: () => void;
  className?: string;
  message?: StatusMessage | null;
  onDismiss?: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    if (!message) { setVisible(false); return; }
    if (message.persistent) { setVisible(true); return; }
    setVisible(false);
    const frame = requestAnimationFrame(() => setVisible(true));
    // 错误/警告停留 7 秒；温馨提示 3 秒。
    const duration = message.tone === "error" ? 7000 : 3000;
    const closing = setTimeout(() => setVisible(false), duration);
    const closed = setTimeout(() => dismiss.current?.(), duration + 180);
    return () => { cancelAnimationFrame(frame); clearTimeout(closing); clearTimeout(closed); };
  }, [message]);
  const tone: StatusTone = message?.tone ?? "hint";
  const displayMessageText = message ? formatBottomStatusText(message.text) : "";
  const displayPlaceholder = typeof placeholder === "string" ? formatBottomStatusText(placeholder) : placeholder;
  return <footer className={`pome-statusbar ${className}`}>
    {message ? (
      <span className={`pome-status-message ${tone}${visible ? " visible" : ""}`} role={tone === "error" ? "alert" : "status"} aria-live="polite" aria-atomic="true" title={displayMessageText}>
        {statusMessageIcon(tone)}<span className="pome-status-message-text">{displayMessageText}</span>
      </span>
    ) : displayPlaceholder ? (
      onPlaceholderClick ? (
        <button className={`pome-status-message ${placeholderTone} pome-status-placeholder pome-status-action`} type="button" disabled={placeholderDisabled} onClick={onPlaceholderClick} aria-label={typeof displayPlaceholder === "string" ? displayPlaceholder : undefined}>
          {statusMessageIcon(placeholderTone)}<span className="pome-status-message-text">{displayPlaceholder}</span>
        </button>
      ) : (
        <span className={`pome-status-message ${placeholderTone} pome-status-placeholder`} role="status" aria-live="polite">
          {statusMessageIcon(placeholderTone)}<span className="pome-status-message-text">{displayPlaceholder}</span>
        </span>
      )
    ) : null}
  </footer>;
}
