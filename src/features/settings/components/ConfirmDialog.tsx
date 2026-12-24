import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { settingsIcons } from "./SettingsIcons";
import { settingsTexts } from "../settingsTexts";

interface ConfirmDialogProps {
  title: string;
  /** 纯文字说明；复杂内容（目录预览、导入信息）用 children。 */
  message?: string;
  children?: ReactNode;
  /** 不给就只剩底部一颗 cancelLabel 按钮（例如付款弹窗只留「取消」）。 */
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** 忙时禁用两个按钮，避免误取消执行中的写入。 */
  busy: boolean;
  onConfirm?(): void;
  onCancel(): void;
  /** 右上角 ×、点遮罩（以及 selfEscape 时的 Esc）走这里；不给时 × 等同 onCancel、遮罩不响应，保持原样。 */
  onClose?(): void;
  /** 只禁用底部取消按钮（例如订单还在生成）。 */
  cancelDisabled?: boolean;
  /** 同一张卡上的专用排版。 */
  className?: string;
  /** 自己处理 Esc：带上标记，设置页的全局 Esc 看到后让路，不再把整个设置页退掉。 */
  selfEscape?: boolean;
}

/** Escape 默认由页面统一按优先级处理（弹层 → 编辑表单 → 无）；selfEscape 的弹层自己处理。 */
export default function ConfirmDialog({
  title,
  message,
  children,
  confirmLabel,
  cancelLabel = settingsTexts.cancel,
  danger = false,
  busy,
  onConfirm,
  onCancel,
  onClose,
  cancelDisabled = false,
  className,
  selfEscape = false,
}: ConfirmDialogProps) {
  const close = onClose ?? onCancel;
  useEffect(() => {
    if (!selfEscape) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!busy) close();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [selfEscape, busy, close]);
  const layer = (
    <div className="settings-overlay" role="presentation" data-settings-escape={selfEscape ? "self" : undefined}
      onClick={onClose ? (event) => { if (!busy && event.target === event.currentTarget) onClose(); } : undefined}>
      <div className={`settings-dialog${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="settings-dialog-heading">
          <h3 className="settings-dialog-title">{title}</h3>
          <button
            className="settings-dialog-close"
            type="button"
            aria-label={settingsTexts.close}
            disabled={busy}
            onClick={close}
          >
            {settingsIcons.close}
          </button>
        </div>
        {message && <p className="settings-dialog-message">{message}</p>}
        {children}
        <div className="settings-dialog-actions">
          <button className="secondary-button" type="button" disabled={busy || cancelDisabled} onClick={onCancel}>
            {cancelLabel}
          </button>
          {confirmLabel && onConfirm && <button
            className={`primary-button${danger ? " is-danger" : ""}`}
            type="button"
            disabled={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>}
        </div>
      </div>
    </div>
  );
  /* 必须挂到 body 上：`.pometodo-app` 带 container-type（隐含 contain:layout），
     会让这层 position:fixed 的遮罩以那一块为基准，灰罩就只盖住半个窗口
     （作者 09-24 真机发现：解除绑定时左侧导航和顶部不灰）。
     删除任务的确认框一直是对的，因为它走的就是同一个 portal。 */
  if (typeof document === "undefined") return layer;
  return createPortal(<div className="pometodo-portal">{layer}</div>, document.body);
}