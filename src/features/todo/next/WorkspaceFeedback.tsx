/** 底部反馈条：与 4173 同款，承载保存结果、识别结果与错误提示。
    普通提示 3.6 秒后自动收起（与高保真一致）；带操作按钮的提示停在原地等用户处理。 */
import { useEffect, useRef, type ReactElement } from "react";
import {createPortal} from "react-dom";
import { CheckCircle, Info, WarningCircle, X } from "./icons";
import { feedbackText } from "../../../components/feedbackText";
import "./feedback-overlay.css";

export type FeedbackTone = "success" | "danger" | "info" | "neutral";

export interface FeedbackMessage {
  text: string;
  tone?: "error" | "hint" | "notice" | "success" | FeedbackTone;
  actionLabel?: string;
  onAction?: () => void;
  /** 需要一直显示到被显式清掉（例如"正在检查更新…"这种进行中的状态）。 */
  persistent?: boolean;
}

function normalizeTone(tone: FeedbackMessage["tone"]): FeedbackTone {
  switch (tone) {
    case "error":
      return "danger";
    case "success":
      return "success";
    case "notice":
      return "info";
    case "danger":
    case "info":
    case "neutral":
      return tone;
    default:
      return "neutral";
  }
}

export function WorkspaceFeedback({ message, onDismiss, aboveDialog=false }: { message: FeedbackMessage | null; onDismiss(): void; aboveDialog?:boolean }): ReactElement | null {
  /** 关闭函数收进 ref：计时只该因为"提示本身换了"重来，
      不能因为宿主重渲染（每次都新建一个 message 对象）而不断重新计时——那会变成永不消失。 */
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const visible = Boolean(message);
  const text = message?.text ?? "";
  const toneKey = message?.tone ?? "";
  const hasAction = Boolean(message?.actionLabel && message?.onAction);
  const stays = Boolean(message?.persistent) || hasAction;

  useEffect(() => {
    if (!visible || stays) return;
    const timer = window.setTimeout(() => dismissRef.current(), 3600);
    return () => window.clearTimeout(timer);
  }, [visible, text, toneKey, stays]);

  if (!message) return null;
  const tone = normalizeTone(message.tone);
  const icons: Record<FeedbackTone, ReactElement> = {
    success: <CheckCircle size={18} />,
    danger: <WarningCircle size={18} />,
    info: <Info size={18} />,
    neutral: <Info size={18} />,
  };
  const content=(
    <div className={`feedback-bar ${tone}${aboveDialog?" feedback-above-dialog":""}`} role="status" aria-live="polite">
      <span>{icons[tone]}</span>
      <span>{feedbackText(message.text)}</span>
      {message.actionLabel && message.onAction && (
        <button
          className="feedback-action"
          type="button"
          onClick={() => {
            message.onAction?.();
            onDismiss();
          }}
        >
          {message.actionLabel}
        </button>
      )}
      <button className="feedback-dismiss" type="button" aria-label="关闭提示" onClick={onDismiss}><X size={15} /></button>
    </div>
  );
  return aboveDialog?createPortal(<div className="pometodo-portal">{content}</div>,document.body):content;
}
