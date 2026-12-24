import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  captureShortcutFromCode,
  captureShortcutKeyDown,
  captureShortcutKeyUp,
  createShortcutCaptureState,
  formatShortcutDisplay,
  getShortcutValidation,
  getShortcutWarning,
  isModifierCode,
  keyboardCodeFromEvent,
  shortcutPlatform,
  type ShortcutCaptureState,
} from "./shortcutCapture";

interface SelectionShortcutCaptureProps {
  shortcut?: string | null;
  busy?: boolean;
  error?: string | null;
  onSetShortcut?(shortcut: string | null): Promise<void> | void;
  onError?(message: string | null): void;
  /** row：设置行右侧一段灰字「F8 ›」／「未设置 ›」，点了进入录制；录制时 Delete／Backspace 清除，Esc 取消。 */
  variant?: "field" | "row";
}

/** 快捷键捕获流程直接沿用作者自有 PomeType HotkeyCapture。 */
export default function SelectionShortcutCapture({
  shortcut = null,
  busy = false,
  error = null,
  onSetShortcut,
  onError,
  variant = "field",
}: SelectionShortcutCaptureProps) {
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const captureStateRef = useRef<ShortcutCaptureState>(createShortcutCaptureState());
  const capturedKeyCodesRef = useRef<Set<string>>(new Set());
  const capturedUnknownKeyRef = useRef(false);
  const recordingRef = useRef(recording);
  const onSetShortcutRef = useRef(onSetShortcut);
  const onErrorRef = useRef(onError);
  recordingRef.current = recording;
  onSetShortcutRef.current = onSetShortcut;
  onErrorRef.current = onError;

  function reportError(message: string | null) {
    onErrorRef.current?.(message);
  }

  function resetCaptureAttempt() {
    captureStateRef.current = createShortcutCaptureState();
    capturedKeyCodesRef.current.clear();
    capturedUnknownKeyRef.current = false;
  }

  function setCaptureRecording(active: boolean) {
    recordingRef.current = active;
    setRecording(active);
    if (!active) resetCaptureAttempt();
  }

  async function setNativeCaptureActive(active: boolean): Promise<boolean> {
    try {
      await invoke("pometodo_selection_shortcut_capture_set", { active });
      return true;
    } catch (reason) {
      reportError(reason instanceof Error ? reason.message : String(reason));
      return false;
    }
  }

  function saveShortcut(value: string | null) {
    setSaving(true);
    void Promise.resolve(onSetShortcutRef.current?.(value))
      .catch((reason: unknown) => reportError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => setSaving(false));
  }

  useEffect(() => {
    if (error) reportError(error);
  }, [error]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<{ code?: unknown }>("pometodo-selection-shortcut-captured", ({ payload }) => {
      if (disposed || !recordingRef.current) return;
      const code = typeof payload?.code === "string" ? payload.code : "";
      if (!code) return;
      captureStateRef.current.mainKeyAttempted = true;
      const candidate = captureShortcutFromCode(code, captureStateRef.current.pressedModifiers);
      if (!candidate) {
        reportError("暂不支持此按键");
        return;
      }
      void commitCapturedShortcut(candidate);
    }).then(cleanup => {
      if (disposed) cleanup();
      else unlisten = cleanup;
    }).catch(reason => reportError(reason instanceof Error ? reason.message : String(reason)));
    return () => {
      disposed = true;
      unlisten?.();
      if (recordingRef.current) {
        void invoke("pometodo_selection_shortcut_capture_set", { active: false }).catch(() => undefined);
      }
    };
  }, []);

  async function startRecording() {
    if (busy || saving || recordingRef.current) return;
    reportError(null);
    resetCaptureAttempt();
    if (!await setNativeCaptureActive(true)) return;
    setCaptureRecording(true);
    buttonRef.current?.focus();
  }

  async function stopRecording() {
    if (!recordingRef.current) return;
    setCaptureRecording(false);
    await setNativeCaptureActive(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!recordingRef.current) return;
    const physicalCode = keyboardCodeFromEvent(event);
    const hasActiveModifier = event.ctrlKey
      || event.shiftKey
      || event.altKey
      || event.metaKey
      || captureStateRef.current.pressedModifiers.length > 0;
    if (physicalCode === "Tab" && !hasActiveModifier) return;
    if (physicalCode) capturedKeyCodesRef.current.add(physicalCode);
    else capturedUnknownKeyRef.current = true;
    event.preventDefault();
    event.stopPropagation();

    if (physicalCode === "Escape" && !hasActiveModifier) {
      void stopRecording();
      return;
    }
    // 一行式没有单独的「清除」按钮：录制时按 Delete／Backspace 清除。
    if (variant === "row" && (physicalCode === "Delete" || physicalCode === "Backspace") && !hasActiveModifier) {
      void stopRecording().then(() => saveShortcut(null));
      return;
    }

    const transition = captureShortcutKeyDown(captureStateRef.current, event);
    captureStateRef.current = transition.state;
    if (transition.kind === "pending") {
      reportError(null);
      return;
    }
    if (transition.kind === "unsupported" || !transition.candidate) {
      reportError("暂不支持此按键");
      return;
    }
    void commitCapturedShortcut(transition.candidate);
  }

  function handleKeyUp(event: KeyboardEvent<HTMLButtonElement>) {
    const physicalCode = keyboardCodeFromEvent(event);
    const wasCaptured = physicalCode
      ? capturedKeyCodesRef.current.delete(physicalCode)
      : capturedUnknownKeyRef.current;
    if (!physicalCode) capturedUnknownKeyRef.current = false;

    if (recordingRef.current && physicalCode && isModifierCode(physicalCode)) {
      const transition = captureShortcutKeyUp(captureStateRef.current, physicalCode);
      captureStateRef.current = transition.state;
      if (transition.kind === "complete" && transition.candidate) {
        void commitCapturedShortcut(transition.candidate);
      }
    }
    if (!wasCaptured) return;
    event.preventDefault();
    event.stopPropagation();
  }

  async function commitCapturedShortcut(candidate: string) {
    if (!recordingRef.current) return;
    const validation = getShortcutValidation(candidate, shortcutPlatform());
    if (validation.kind !== "ok") {
      reportError(validation.message);
      return;
    }

    reportError(null);
    setCaptureRecording(false);
    if (!await setNativeCaptureActive(false)) return;
    saveShortcut(validation.normalized);
  }

  const display = shortcut ? getShortcutWarning(shortcut) || formatShortcutDisplay(shortcut, shortcutPlatform()) : null;
  if (variant === "row") return (
    <button
      ref={buttonRef}
      type="button"
      className={`smart-arrange-row-value settings-shortcut-row${recording ? " recording" : ""}`}
      aria-label={recording ? "按下新的快捷键，Esc 取消，Delete 清除" : `快捷键：${display ?? "未设置"}，点击录制`}
      disabled={busy || saving}
      onBlur={() => { void stopRecording(); }}
      onClick={() => { void startRecording(); }}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
    >
      <span>{saving ? "正在保存…" : recording ? "按下新的快捷键" : display ?? "未设置"}</span>
      {recording || saving ? null : <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg>}
    </button>
  );
  return (
    <div className="selection-shortcut-control">
      <button
        ref={buttonRef}
        type="button"
        className={`settings-input settings-shortcut-capture${recording ? " recording" : ""}`}
        aria-label="点击录制快捷键"
        data-tooltip="更改触发键"
        disabled={busy || saving}
        onBlur={() => { void stopRecording(); }}
        onClick={() => { void startRecording(); }}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
      >
        <span className="settings-shortcut-label">
          {saving ? "正在保存…" : recording ? "按下新的快捷键" : shortcut ? getShortcutWarning(shortcut) || formatShortcutDisplay(shortcut, shortcutPlatform()) : "点击录制快捷键"}
        </span>
      </button>
      {shortcut && !recording && <button
        className="text-button selection-shortcut-clear"
        type="button"
        aria-label="清除快捷键"
        disabled={busy || saving}
        onClick={() => saveShortcut(null)}
      >清除</button>}
    </div>
  );
}
