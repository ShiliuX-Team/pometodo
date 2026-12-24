/**
 * 工作区框架：左侧导航栏 + 白色主面板两列结构，与 4173 完全同构。
 *
 * 负责三件事：两形态的列宽轨道（--sidebar-track）、窄轨提示气泡、
 * 编辑栏并入主面板内部的左右分栏（不再单独占一列）。任务数据全部由外部传入。
 */
import { useEffect, useRef, useState, type CSSProperties, type FocusEvent as ReactFocusEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface ResponsiveWorkspaceProps {
  /** 侧栏顶部内容；两形态共用同一个节点位置。 */
  header?: ReactNode;
  sidebar?: ReactNode;
  /** 侧栏底部工具（折叠、设置、主题）。 */
  footer?: ReactNode;
  main?: ReactNode;
  /** 主面板内右侧的编辑栏。 */
  detail?: ReactNode;
  /** 编辑栏是否展开；用于主面板的左右分栏比例。 */
  detailOpen?: boolean;
  sidebarCollapsed: boolean;
  sidebarVisible: boolean;
  sidebarReserved: boolean;
  sidebarTrack?: string;
  /** 窄轨提示气泡是否可用（窗口形态切换中关闭，避免残留）。 */
  tooltipEnabled?: boolean;
}

interface TooltipState {
  label: string;
  keys: string[];
  placement: "top" | "right";
  left: number;
  top: number;
}

export function ResponsiveWorkspace({
  header,
  sidebar,
  footer,
  main,
  detail,
  detailOpen = false,
  sidebarCollapsed,
  sidebarVisible,
  sidebarReserved,
  sidebarTrack,
  tooltipEnabled = true,
}: ResponsiveWorkspaceProps) {
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const hideTooltip = () => setTooltip(null);
  const showTooltip = (event: ReactPointerEvent<HTMLDivElement> | ReactFocusEvent<HTMLDivElement>) => {
    // 这里每一个 return 都要先把上一条提示收掉：鼠标移到没有提示的地方时，
    // 原来只是"什么都不做"，于是上一条会一直挂在原处——比如悬停过底部的按钮后，
    // 鼠标移到顶部空白，底部那条提示还留在屏幕上。
    if (!tooltipEnabled) { setTooltip(null); return; }
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLElement>("button[data-tooltip]");
    if (!button) { setTooltip(null); return; }
    if ((event as ReactPointerEvent).pointerType === "touch") { setTooltip(null); return; }
    const inFooter = Boolean(button.closest(".sidebar-utilities"));
    const brandControl = button.classList.contains("mode-switch-button") || button.classList.contains("sidebar-collapse-toggle");
    if (!sidebarVisible && !brandControl) { setTooltip(null); return; }
    if (sidebarVisible && !sidebarCollapsed && !inFooter && !brandControl) { setTooltip(null); return; }
    const rect = button.getBoundingClientRect();
    const placement = inFooter && !sidebarCollapsed ? "top" : "right";
    setTooltip({
      label: button.dataset.tooltip ?? "",
      keys: (button.dataset.tooltipKeys ?? "").split(" ").filter(Boolean),
      placement,
      left: placement === "top" ? Math.max(30, rect.left + rect.width / 2) : rect.right + 10,
      top: placement === "top" ? rect.top - 8 : Math.max(24, Math.min(window.innerHeight - 24, rect.top + rect.height / 2)),
    });
  };

  /* 鼠标跑到工作区之外时也要把提示收掉。
     顶部的品牌行、窗口边缘都在 `.workspace` 外面，那些地方不会触发工作区的
     pointerover，于是"移到没有提示的地方就清掉"这条逻辑根本不会被调用——
     表现就是提示一直挂在屏幕上，怎么点别处都不消失。 */
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const el = event.target as HTMLElement | null;
      if (!el?.closest?.(".workspace")) setTooltip(null);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onMove, true);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onMove, true);
    };
  }, []);

  /* 提示的监听范围扩到整个窗口。
     顶部的品牌按钮（形态切换）在工作区**之外**，挂在 .workspace 上的监听收不到它，
     于是它只能用浏览器原生的 title 气泡——那是系统画的，样式不受控、和其他提示两套样子。
     现在统一由这里接管：只要鼠标经过任何带 data-tooltip 的按钮，就用同一个提示框。
     但只接管**发生在自己工作区内**的事件：待办页和设置页同时挂载（切换只是隐藏），
     window 上的监听两边都会收到，不区分归属的话，悬停设置页的按钮时
     隐藏的待办页也会按自己的状态弹一条，屏幕上就同时出现两个提示框。 */
  const showRef = useRef(showTooltip);
  showRef.current = showTooltip;
  useEffect(() => {
    const onOver = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || !workspaceRef.current?.contains(target)) {
        // 鼠标不在自己的工作区里：别处的按钮不归自己管，顺手把自己已挂着的提示收掉。
        setTooltip(null);
        return;
      }
      showRef.current(event as unknown as ReactPointerEvent<HTMLDivElement>);
    };
    window.addEventListener("pointerover", onOver);
    return () => window.removeEventListener("pointerover", onOver);
  }, []);

  useEffect(() => {
    const dismiss = () => setTooltip(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  const workspaceClassName = [
    "workspace",
    sidebarCollapsed ? "is-sidebar-collapsed" : "",
    sidebarReserved ? "is-sidebar-reserved" : sidebarVisible ? "" : "is-sidebar-hidden",
    detail ? "has-detail" : "",
  ].filter(Boolean).join(" ");

  return (
    <div
      ref={workspaceRef}
      className={workspaceClassName}
      style={{ "--sidebar-track": sidebarTrack ?? (sidebarVisible ? (sidebarCollapsed ? "58px" : "240px") : "0px") } as CSSProperties}
      /* 提示的监听统一在 window 上（见上面的 useEffect），这里不再重复挂一份。 */
      onFocusCapture={showTooltip}
      onBlurCapture={hideTooltip}
      onClickCapture={hideTooltip}
    >
      <aside className="wide-sidebar" aria-label="任务状态导航" inert={!sidebarVisible} aria-hidden={!sidebarVisible}>
        <div className="sidebar-inner">
          {header}
          <div className="sidebar-navigation">
            {sidebar}
          </div>
          {footer}
        </div>
      </aside>
      {/* 编辑栏并入白色面板内部（面板内左右分栏），不再作为外层第三列。 */}
      <div className="main-surface" data-editor-open={detailOpen}>{main}{detail}</div>
      {tooltip && createPortal(
        <div className="pometodo-portal">
          <div className="sidebar-tooltip" data-placement={tooltip.placement} role="tooltip" style={{ left: tooltip.left, top: tooltip.top }}>
            {tooltip.label}
            {tooltip.keys.map((key) => <span className="tooltip-key" key={key}>{key}</span>)}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
