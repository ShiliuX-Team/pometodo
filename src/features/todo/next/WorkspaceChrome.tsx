/**
 * 工作区顶栏：品牌标记（形态切换）+ 拖动区 + 窗口工具，与 4173 同构。
 * 窗口能力仍由宿主提供，这里只发出动作，不直接接触原生接口。
 */
import { useRef, useState, type ReactElement } from "react";
import { PomeTodoMark } from "./PomeTodoMark";
import { FeedbackReplyIcon } from "../../../components/FeedbackReplyIcon";
import { CopySimple, Gear, Minus, PushPin, Square, X } from "./icons";

export interface WorkspaceWindowActions {
  theme: "light" | "dark";
  /** 用户选的主题偏好（含"跟随系统"）；`theme` 是它解析后的实际深浅色。 */
  themePreference?: "light" | "dark" | "system";
  pinned: boolean;
  /** 窗口当前是否最大化：决定右上角画"最大化"还是"还原"，与系统窗口按钮一致。 */
  maximized?: boolean;
  /** 原生窗口动作进行中时禁用重复点击。 */
  busy?: boolean;
  onToggleTheme(): void;
  /** 三选主题（跟随系统／浅色／深色）；设置页用它，顶栏那颗按钮继续用 onToggleTheme。 */
  onSetTheme?(value: "light" | "dark" | "system"): void;
  onTogglePin(): void;
  /** 「贴在桌面上」与层级：设置页那两处开关走这里，实际窗口样式由 Rust 那边按住。 */
  desktopPinned?: boolean;
  windowLevel?: "normal" | "top";
  onSetPinnedToDesktop?(value: boolean): void;
  onSetWindowLevel?(value: "normal" | "top"): void;
  onOpenSettings?(): void;
  feedbackUnread?: boolean;
  /** 有可用新版本时，顶栏最左侧亮起这枚入口；点它直接进更新页。 */
  updateAvailable?: boolean;
  onOpenUpdate?(): void;
  onMinimize(): void;
  onMaximize(): void;
  onClose(): void;
}

export interface WorkspaceChromeProps {
  displayMode: "quick" | "workbench";
  onToggleDisplayMode(): void;
  window: WorkspaceWindowActions;
  closeLabel?: string;
}

/**
 * 品牌按钮：快捷面板与工作台之间的唯一形态切换入口。
 *
 * 提示框**自己管**，不复用工作区那套全局监听：
 * 这个按钮在顶部标题栏，属于工作区之外，挂在工作区上的监听收不到它，
 * 之前只能退回浏览器的原生 title 气泡（系统画的黑底白字，样式改不了）。
 * 这里用同一套 .sidebar-tooltip 样式自己做一份，外观与别处完全一致。
 */
function ModeSwitchButton({ displayMode, onToggle }: { displayMode: "quick" | "workbench"; onToggle(): void }) {
  const isWorkbench = displayMode === "workbench";
  const label = isWorkbench ? "返回快捷面板" : "进入工作台";
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [tipAt, setTipAt] = useState<{ left: number; top: number } | null>(null);

  const showTip = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setTipAt({ left: rect.right + 10, top: rect.top + rect.height / 2 });
  };

  return (
    <>
      <button
        ref={buttonRef}
        className="mode-switch-button"
        type="button"
        data-workspace-layout-control
        aria-label={label}
        onPointerEnter={showTip}
        onPointerLeave={() => setTipAt(null)}
        onFocus={showTip}
        onBlur={() => setTipAt(null)}
        onClick={onToggle}
      >
        <PomeTodoMark className="brand-mark" />
      </button>
      {tipAt && (
        <div className="sidebar-tooltip" data-placement="right" role="tooltip" style={{ left: tipAt.left, top: tipAt.top }}>
          {label}
        </div>
      )}
    </>
  );
}

/**
 * 「发现新版本」入口图标。
 *
 * 形状与宿主标题栏那枚完全一致（AppShell 里 `Icon kind="update"` 的第三条路径），
 * 这样老用户认得的还是同一枚图标；顶栏这套是线性图标，所以不走 phosphor 的实心路径。
 */
function UpdateArrow({ size = 20, className }: { size?: number; className?: string }): ReactElement {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 3v10" />
      <path d="m8.5 9.5 3.5 3.5 3.5-3.5" />
      <path d="M5 16v2.2A1.8 1.8 0 0 0 6.8 20h10.4a1.8 1.8 0 0 0 1.8-1.8V16" />
    </svg>
  );
}

function WindowActions({ pinned, desktopPinned = false, busy = false, onTogglePin, maximized = false, onOpenSettings, feedbackUnread = false, updateAvailable = false, onOpenUpdate, onMinimize, onMaximize, onClose, closeLabel }: WorkspaceWindowActions & { closeLabel: string }): ReactElement {
  const pinLabel = desktopPinned ? "贴在桌面时保持置顶" : pinned ? "取消置顶" : "置顶窗口";
  return (
    <div className="window-actions" data-workspace-layout-control aria-label="窗口工具">
      {/* 更新入口排在最左：它只在真有新版本时出现，出现就是这一组里第一颗。
          「设置」是常驻齿轮：它是功能入口，直接可见比收进菜单更可发现。
          「主题」不放在顶栏——设置页里已有同一开关，全应用只保留这一个入口。 */}
      {updateAvailable && onOpenUpdate && (
        <button className="chrome-icon window-update-entry" type="button" aria-label="发现新版本" title="发现新版本" onClick={onOpenUpdate}>
          <UpdateArrow size={18} />
        </button>
      )}
      {onOpenSettings && (
        <button className={`chrome-icon app-utility feedback-settings-entry${feedbackUnread ? " has-feedback-reply" : ""}`} type="button" aria-label={feedbackUnread ? "反馈有新回复" : "打开设置"} title={feedbackUnread ? "反馈有新回复" : "设置"} onClick={onOpenSettings}>
          {feedbackUnread ? <FeedbackReplyIcon size={18} /> : <Gear size={19} />}
        </button>
      )}
      <button className={`chrome-icon${pinned ? " is-active" : ""}`} type="button" aria-label={pinLabel} title={pinLabel} aria-pressed={pinned} disabled={busy || desktopPinned} onClick={onTogglePin}>
        <PushPin size={19} />
      </button>
      <button className="chrome-icon" type="button" aria-label="最小化窗口" title="最小化" onClick={onMinimize}>
        <Minus size={18} />
      </button>
      {/* 最大化后换成"还原"图标（两个叠着的小方块），和 Windows 自带的窗口按钮同一套语言。 */}
      <button
        className="chrome-icon"
        type="button"
        aria-label={maximized ? "还原窗口" : "最大化窗口"}
        title={maximized ? "还原" : "最大化"}
        disabled={busy}
        onClick={onMaximize}
      >
        {maximized ? <CopySimple size={16} /> : <Square size={15} />}
      </button>
      <button className="chrome-icon" type="button" aria-label={closeLabel} title={closeLabel} onClick={onClose}>
        <X size={18} />
      </button>
    </div>
  );
}

export function WorkspaceChrome({ displayMode, onToggleDisplayMode, window, closeLabel = "关闭窗口" }: WorkspaceChromeProps): ReactElement {
  return (
    <div className="app-topbar">
      <div className="app-topbar-brand">
        <ModeSwitchButton displayMode={displayMode} onToggle={onToggleDisplayMode} />
      </div>
      <span className="desktop-drag-region app-topbar-drag-region" data-tauri-drag-region={window.busy ? undefined : true} data-workspace-layout-control aria-hidden="true" />
      <WindowActions {...window} closeLabel={closeLabel} />
    </div>
  );
}
