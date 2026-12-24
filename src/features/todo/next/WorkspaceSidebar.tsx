/**
 * 工作区侧栏：新增入口、状态导航、来源筛选与底部工具。
 * 状态计数来自正式控制器；来源筛选由正式 customerName 派生，不是独立分类数据。
 *
 * 条目支持右键菜单（分类：重命名／颜色／隐藏；状态：重命名／恢复默认名称）与就地重命名，
 * 只改"显示层"，不动系统语义、筛选规则与任务数据。
 */
import { Fragment, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Gear, Plus, Tag } from "./icons";
import { OverviewIcon } from "./OverviewIcon";
import { SidebarContextMenu, type SidebarMenuState } from "./SidebarContextMenu";
import { SidebarPanelIcon, DoneMark, InProgressMark, PendingMark, StoppedMark, TodayMark } from "./workspaceIcons";
import type { WorkspaceView } from "./workspaceGroups";
import {WorkflowStageIcon} from './WorkflowStageIcon';
import type {WorkflowIcon} from '../../../contracts/todo';
import { categoryKey } from "../todoModel";
import { shouldUseNativeContextMenu } from "../../../app/contextMenuPolicy";

export interface WorkspaceSource {
  id: string;
  label: string;
  color: string;
  usageCount?: number;
}

export interface WorkspaceSidebarProps {
  /** 「焦点」组的入口（今日、待回复……），同样由调用方算好。 */
  focusTabs: StatusTab[];
  /** 状态入口的顺序、名称、计数**由调用方算好传进来**。
      侧栏不再自己拼一份——之前这里写死成 today→pending→in-progress→stopped→completed，
      用户在「状态管理」里排的顺序因此永远不生效。 */
  tabs: StatusTab[];
  stageNavigation?:ReactNode;
  activeView: WorkspaceView;
  activeStageId?:string|null;
  onSelectView(view: WorkspaceView,stageId?:string): void;
  /** 总览是工作台的独立入口，不改变 WorkspaceView 的状态枚举。 */
  overviewActive?: boolean;
  overviewCount?: number;
  onSelectOverview?(): void;
  sources: WorkspaceSource[];
  activeSource: string;
  sourceCounts: Record<string, number>;
  visibleCount: number;
  onSelectSource(id: string): void;
  onNewTask(): void;
  theme: "light" | "dark";
  sidebarCollapsed: boolean;
  onOpenSettings?(): void;
  /** 「状态」「分类」标题右侧的齿轮：都跳到设置页对应的管理分页，侧栏内不再另开一套。 */
  onToggleStatusManager?(): void;
  onToggleCategoryManager?(): void;
  /** 折叠状态下要改名时先把侧栏展开——不然只能对着一个圆点在巴掌大的地方打字。 */
  onExpandSidebar?(): void;
  /** 右键菜单里的四个动作；不传即不提供该动作（例如快捷面板里的横排状态栏）。 */
  onRenameCategory?(id: string, name: string): void;
  onSetCategoryColor?(id: string, color: string): void;
  onHideCategory?(id: string): void;
  onRenameStatus?(id: string, name: string): void;
  onResetStatusLabel?(id: string): void;
  /** 已经改过名字的状态，用来决定是否显示「恢复默认名称」。 */
  customStatuses?: string[];
}

export function StatusIcon({ status, size = 18 }: { status: WorkspaceView; size?: number }): ReactElement {
  switch (status) {
    case "today":
      return <TodayMark size={size} />;
    case "pending":
      return <PendingMark size={size} />;
    case "in-progress":
      return <InProgressMark size={size} />;
    case "stopped":
      return <StoppedMark size={size} />;
    case "waiting":
      // 待回复是贴在任务上的标记，用「标签」的形状和状态圆环区分开。
      return <Tag size={size} />;
    default:
      return <DoneMark size={size} />;
  }
}

export interface StatusTab {
  id: WorkspaceView;
  stageId?:string;
  icon?:WorkflowIcon;
  label: string;
  count: number;
}

/** 状态导航：工作台为竖排，快捷面板为横排，同一份结构与样式。 */
export function StatusNav({ tabs, activeView, activeStageId, onSelect, vertical = false, overviewActive = false, children, onItemContextMenu, renaming, onRenameChange, onRenameCommit, onRenameCancel }: {
  tabs: StatusTab[];
  activeView: WorkspaceView;
  activeStageId?:string|null;
  onSelect(view: WorkspaceView,stageId?:string): void;
  vertical?: boolean;
  overviewActive?: boolean;
  /** 在同一导航容器内加入总览，不扩展任务状态枚举。 */
  children?: ReactNode;
  onItemContextMenu?(id: string, event: React.MouseEvent): void;
  renaming?: { id: string; value: string } | null;
  onRenameChange?(value: string): void;
  onRenameCommit?(): void;
  onRenameCancel?(): void;
}): ReactElement {
  return (
    <nav className={`status-nav ${vertical ? "is-vertical" : ""}`} aria-label="任务状态">
      {children}
      {tabs.map((tab) => {
        const key=tab.stageId??tab.id;
        const selected=!overviewActive&&(tab.stageId?tab.stageId===(activeStageId??(activeView==='pending'?'pending':activeView==='in-progress'?'progress':activeView==='completed'?'done':null)):!activeStageId&&activeView===tab.id);
        const entry = renaming?.id === tab.id ? (
          <input
            className="sidebar-category-rename"
            value={renaming.value}
            autoFocus
            maxLength={8}
            aria-label={`重命名${tab.label}`}
            onChange={(event) => onRenameChange?.(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); onRenameCommit?.(); }
              if (event.key === "Escape") { event.preventDefault(); onRenameCancel?.(); }
            }}
            onBlur={() => onRenameCommit?.()}
          />
        ) : (
          <button
            className={`status-tab ${selected ? "is-active" : ""}`}
            type="button"
            key={key}
            data-stage-id={tab.stageId}
            aria-current={selected ? "page" : undefined}
            aria-label={`${tab.label} ${tab.count}`}
            data-tooltip={tab.label}
            onClick={() => tab.stageId?onSelect(tab.id,tab.stageId):onSelect(tab.id)}
          >
            <span className="status-tab-icon" aria-hidden="true">{tab.stageId?<WorkflowStageIcon stage={{id:tab.stageId,icon:tab.icon}}/>:<StatusIcon status={tab.id}/>}</span>
            <span className="status-tab-label" data-text={tab.label}>{tab.label}</span>
            <span className="status-count">{tab.count}</span>
          </button>
        );
        return onItemContextMenu&&!tab.stageId
          ? <div className="sidebar-category-row" key={key} onContextMenu={(event) => onItemContextMenu(tab.id, event)}>{entry}</div>
          : <Fragment key={key}>{entry}</Fragment>;
      })}
    </nav>
  );
}

export function WorkspaceSidebar({
  focusTabs,
  tabs,
  stageNavigation,
  activeView,
  activeStageId,
  onSelectView,
  overviewActive = false,
  overviewCount = 0,
  onSelectOverview,
  sources,
  activeSource,
  sourceCounts,
  visibleCount,
  onSelectSource,
  onNewTask,
  theme,
  sidebarCollapsed,
  onOpenSettings,
  onToggleStatusManager,
  onToggleCategoryManager,
  onExpandSidebar,
  onRenameCategory,
  onSetCategoryColor,
  onHideCategory,
  onRenameStatus,
  onResetStatusLabel,
  customStatuses,
}: WorkspaceSidebarProps): ReactElement {
  const [menu, setMenu] = useState<SidebarMenuState | null>(null);
  const [renaming, setRenaming] = useState<{ kind: "category" | "status"; id: string; original: string; value: string } | null>(null);
  /** Enter 提交后紧接着的 blur 不能再提交一次；Esc 取消后也不能被 blur 提交。 */
  const renamingRef = useRef<{ id: string; done: boolean }>({ id: "", done: true });

  function beginRename(kind: "category" | "status", id: string, label: string) {
    setMenu(null);
    // 折叠状态下条目只剩一个圆点，没法在那种宽度里改名；先把侧栏展开再进编辑。
    if (sidebarCollapsed) onExpandSidebar?.();
    renamingRef.current = { id, done: false };
    // original 记的是改之前的值：判断"改没改"要跟它比，不能跟正在编辑的值比，
    // 否则两者永远相等，改名就永远保存不了（分类条目踩过这个坑）。
    setRenaming({ kind, id, original: label, value: label });
  }

  function commitRename() {
    const state = renaming;
    if (!state || renamingRef.current.done) return;
    renamingRef.current.done = true;
    setRenaming(null);
    const value = state.value.trim();
    if (!value || value === state.original.trim()) return;
    if (state.kind === "category") onRenameCategory?.(state.id, value);
    else onRenameStatus?.(state.id, value);
  }

  function cancelRename() {
    renamingRef.current.done = true;
    setRenaming(null);
  }

  function openCategoryMenu(source: WorkspaceSource, event: React.MouseEvent) {
    if (shouldUseNativeContextMenu(event)) return;
    event.preventDefault();
    setMenu({ kind: "category", id: source.id, label: source.label, hidden: false, color: source.color, x: event.clientX, y: event.clientY });
  }

  function openStatusMenu(id: string, label: string, event: React.MouseEvent) {
    if (shouldUseNativeContextMenu(event)) return;
    event.preventDefault();
    setMenu({ kind: "status", id, label, customized: (customStatuses ?? []).includes(id), x: event.clientX, y: event.clientY });
  }

  /** 动作做完就收起菜单；改名要等条目换成输入框，所以单独先收起再进入。 */
  function runMenuAction(action: () => void) {
    setMenu(null);
    action();
  }

  /** 焦点组（今日、待回复）单独放；其余状态照用户排好的顺序留在状态列表里。 */
  const restTabs = tabs.filter((tab) => tab.id !== "today");

  /** 今日入口与状态列表共用同一套交互：选中、右键菜单、就地改名。 */
  const statusNavShared = {
    activeView,
    activeStageId,
    onSelect: onSelectView,
    vertical: true,
    overviewActive,
    onItemContextMenu: onRenameStatus || onResetStatusLabel
      ? (id: string, event: React.MouseEvent) => {
          const tab = tabs.find((item) => item.id === id);
          if (tab) openStatusMenu(id, tab.label, event);
        }
      : undefined,
    renaming: renaming?.kind === "status" ? { id: renaming.id, value: renaming.value } : null,
    onRenameChange: (value: string) => setRenaming((state) => (state ? { ...state, value } : state)),
    onRenameCommit: commitRename,
    onRenameCancel: cancelRename,
  };

  return (
    <>
      {/* 「新增待办」放在滚动区之外：它是个动作入口，不是列表内容。
          这样侧栏的滚动条只覆盖下方的导航列表，和列表页的观感一致
          （sticky 只是视觉上固定，滚动条范围仍会把它算进去）。 */}
      <div className="sidebar-pinned">
        <button className="sidebar-new-task" type="button" onClick={onNewTask}>
          <Plus size={20} weight="bold" />
          <span>新增待办</span>
          <kbd className="shortcut-key">Ctrl</kbd><kbd className="shortcut-key">N</kbd>
        </button>
      </div>
      <div className="sidebar-scroll">
      {/* 总览、今日与待回复属于关注入口，与下方的任务进度状态分组展示。 */}
      {(onSelectOverview || focusTabs.length > 0) && (
        <>
          <div className="sidebar-label sidebar-label-secondary sidebar-label-row">
            <span>焦点</span>
          </div>
          <div className="sidebar-today-entry">
            <StatusNav {...statusNavShared} tabs={focusTabs}>
              {onSelectOverview && (
                <button
                  className={`status-tab sidebar-overview-entry ${overviewActive ? "is-active" : ""}`}
                  type="button"
                  aria-current={overviewActive ? "page" : undefined}
                  aria-label={`总览 ${overviewCount}`}
                  data-tooltip="总览"
                  onClick={onSelectOverview}
                >
                  <span className="status-tab-icon" aria-hidden="true"><OverviewIcon size={18} /></span>
                  <span className="status-tab-label" data-text="总览">总览</span>
                  <span className="status-count">{overviewCount}</span>
                </button>
              )}
            </StatusNav>
          </div>
        </>
      )}
      <div className="sidebar-label sidebar-label-secondary sidebar-label-row">
        <span>状态</span>
        {onToggleStatusManager && (
          <button
            className="sidebar-label-tool"
            type="button"
            aria-label="管理状态显示"
            onClick={onToggleStatusManager}
          >
            <Gear size={15} />
          </button>
        )}
      </div>
      {stageNavigation??<StatusNav {...statusNavShared} tabs={restTabs} />}
      <>
          <div className="sidebar-label sidebar-label-secondary sidebar-label-row">
            <span>分类</span>
            {onToggleCategoryManager && (
              <button
                className="sidebar-label-tool"
                type="button"
                aria-label="管理分类显示"
                onClick={onToggleCategoryManager}
              >
                <Gear size={15} />
              </button>
            )}
          </div>
          <button
            className={`sidebar-category ${activeSource === "all" ? "is-selected" : ""}`}
            type="button"
            aria-pressed={activeSource === "all"}
            data-tooltip="全部"
            onClick={() => onSelectSource("all")}
          >
            <span className="category-dot all-dot" />
            <span>全部</span>
          </button>
          {/* 与 4173 一致：「未分类」也作为一个分类条目，当前状态下没有任务的分类不显示。 */}
          {sources.filter((source) => (sourceCounts[categoryKey(source.id)] ?? 0) > 0).map((source) => (
            <div
              className="sidebar-category-row"
              key={source.id}
              onContextMenu={source.id !== "" && onRenameCategory ? (event) => openCategoryMenu(source, event) : undefined}
            >
              {renaming?.kind === "category" && renaming.id === source.id ? (
                <input
                  className="sidebar-category-rename"
                  value={renaming.value}
                  autoFocus
                  maxLength={20}
                  aria-label={`重命名${source.label}`}
                  onChange={(event) => setRenaming((state) => (state ? { ...state, value: event.target.value } : state))}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") { event.preventDefault(); commitRename(); }
                    if (event.key === "Escape") { event.preventDefault(); cancelRename(); }
                  }}
                  onBlur={commitRename}
                />
              ) : (
                <button
                  className={`sidebar-category ${activeSource === source.id ? "is-selected" : ""}`}
                  type="button"
                  aria-pressed={activeSource === source.id}
                  data-tooltip={source.label}
                  onClick={() => onSelectSource(source.id)}
                >
                  <span className={`category-dot${source.id ? "" : " all-dot"}`} style={source.id ? ({ "--category-color": source.color } as CSSProperties) : undefined} />
                  <span>{source.label}</span>
                </button>
              )}
            </div>
          ))}
      </>
      </div>
      {menu && (
        <SidebarContextMenu
          menu={menu}
          onClose={() => setMenu(null)}
          onRename={() => {
            if (menu.kind === "category") beginRename("category", menu.id, menu.label);
            else beginRename("status", menu.id, menu.label);
          }}
          onPickColor={(color) => runMenuAction(() => onSetCategoryColor?.(menu.id, color))}
          onToggleHidden={(hidden) => runMenuAction(() => onHideCategory?.(menu.id))}
          onResetLabel={() => runMenuAction(() => onResetStatusLabel?.(menu.id))}
        />
      )}
    </>
  );
}

/** 侧栏底部工具：折叠、设置；固定贴在侧栏底部（4173 的 footer 位置）。
 *  「主题」不在这里——设置页里已有同一开关，全应用只保留这一个入口。 */
export function WorkspaceSidebarFooter({ sidebarCollapsed, canExpandSidebar = true, onToggleSidebar, onOpenSettings }: {
  sidebarCollapsed: boolean;
  canExpandSidebar?: boolean;
  onToggleSidebar(): void;
  onOpenSettings?(): void;
}): ReactElement {
  return (
      <div className="sidebar-utilities">
        {(!sidebarCollapsed || canExpandSidebar) && <button
          className="sidebar-collapse-toggle"
          type="button"
          aria-label={sidebarCollapsed ? "展开导航" : "收起导航"}
          data-tooltip={sidebarCollapsed ? "展开导航" : "收起导航"}
          data-tooltip-keys="Ctrl B"
          aria-expanded={!sidebarCollapsed}
          onClick={onToggleSidebar}
        >
          <SidebarPanelIcon size={15} variant={sidebarCollapsed ? "expand" : "collapse"} />
        </button>}
        {onOpenSettings && (
          <button className="sidebar-settings-toggle" type="button" aria-label="打开设置" data-tooltip="设置" onClick={onOpenSettings}>
            {/* 齿轮的图形留白多、实际墨迹少，比旁边的图标显小，加大一号补回视觉重量。 */}
            <Gear size={22} />
          </button>
        )}
      </div>
  );
}
