/**
 * 任务工具栏：列表态的「标题 + 搜索 + 来源筛选 + 新增」，以及快捷编辑态的「返回 + 保存」。
 * 结构与类名与 4173 一致；搜索词、筛选与新增动作全部由正式控制器驱动。
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type RefObject } from "react";
import { ArrowLeft, CaretDown, Check, Funnel, MagnifyingGlass, PencilSimple, Plus, X } from "./icons";
import { StatusIcon } from "./WorkspaceSidebar";
import type { WorkspaceSource } from "./WorkspaceSidebar";
import type { WorkspaceView } from "./workspaceGroups";
export type { WorkspaceSource } from "./WorkspaceSidebar";

export interface WorkspaceToolbarProps {
  completedHistory?:boolean;
  activeView: WorkspaceView;
  label: string;
  count: number;
  query: string;
  queryOpen: boolean;
  searchRef: RefObject<HTMLInputElement | null>;
  sources: WorkspaceSource[];
  /** 完整分类目录只用于解析当前筛选，菜单仍使用 sources 候选。 */
  sourceCatalog?: WorkspaceSource[];
  activeSource: string;
  onQueryChange(value: string): void;
  onToggleSearch(): void;
  onClearSearch(): void;
  onCollapseSearch(): void;
  onSelectSource(id: string): void;
  onNewTask(): void;
  /** 总览等扩展页面的工具栏入口；不传时保持原列表工具栏。 */
  extraActions?: ReactNode;
  icon?: ReactNode;
  isOverview?: boolean;
  /** 总览视图的计数单位；历史记录不称作待办。 */
  overviewKind?: "arrangement" | "record";
}

function SourceMenu({ sources, selected, onSelect }: { sources: WorkspaceSource[]; selected: string; onSelect(id: string): void }): ReactElement {
  return (
    <div className="popover category-menu" role="menu" aria-label="来源筛选">
      <button className={selected === "all" ? "is-selected" : ""} type="button" onClick={() => onSelect("all")}>
        <span className="category-dot all-dot" />
        <span>全部分类</span>
        {selected === "all" && <Check size={16} weight="bold" />}
      </button>
      {sources.map((source) => (
        <button className={selected === source.id ? "is-selected" : ""} key={source.id} type="button" onClick={() => onSelect(source.id)}>
          <span className="category-dot" style={{ "--category-color": source.color } as CSSProperties} />
          <span>{source.label}</span>
          {selected === source.id && <Check size={16} weight="bold" />}
        </button>
      ))}
    </div>
  );
}

export function WorkspaceToolbar({
  completedHistory=false,
  activeView,
  label,
  count,
  query,
  queryOpen,
  searchRef,
  sources,
  sourceCatalog = sources,
  activeSource,
  onQueryChange,
  onToggleSearch,
  onClearSearch,
  onCollapseSearch,
  onSelectSource,
  onNewTask,
  extraActions,
  icon,
  isOverview = false,
  overviewKind,
}: WorkspaceToolbarProps): ReactElement {
  const sourceWrapRef = useRef<HTMLDivElement>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const selectedSource = sourceCatalog.find((source) => source.id === activeSource);
  const searchPlaceholder = selectedSource
    ? `在「${selectedSource.label}」${completedHistory?'的已完成记录':''}里搜索…`
    : completedHistory?'搜索已完成…':"搜索待办…";

  useEffect(() => {
    if (!sourceOpen) return undefined;
    const outside = (event: PointerEvent) => {
      if (!sourceWrapRef.current?.contains(event.target as Node)) setSourceOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229 && !event.repeat) {
        event.preventDefault();
        setSourceOpen(false);
        sourceWrapRef.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [sourceOpen]);

  const summary = (() => {
    if (isOverview && overviewKind) {
      const [unit, noun] = overviewKind === "record" ? ["条", "记录"] : ["项", "安排"];
      const keyword = query.trim();
      return keyword ? `找到 ${count} ${unit}包含「${keyword}」的${noun}` : `共有 ${count} ${unit}${selectedSource?.label ?? ""}${noun}`;
    }
    if (isOverview && !query.trim()) return `共有 ${count} 项${selectedSource?.label ?? ""}待办`;
    if (count === 0 && !isOverview) return [label, selectedSource?.label].filter(Boolean).join(" · ");
    // 搜索期间标题说的是"搜索结果"，不再借用当前状态的说法——
    // 否则会出现"标题写进行中、列表里却是未开始"这种自相矛盾。
    const keyword = query.trim();
    if (keyword) return `找到 ${count} 项包含「${keyword}」的待办`;
    if (activeView === "today") return `今日有 ${count} 项${selectedSource?.label ?? ""}待办`;
    if (activeView === "completed" && !selectedSource) return `累计已完成共 ${count} 项待办`;
    return `有 ${count} 项${label}的${selectedSource?.label ?? ""}待办`;
  })();

  return (
    <section className="task-toolbar" aria-label="任务列表工具栏">
      <h1 className="visually-hidden">任务列表</h1>
      <div className="list-context">
        {/* 标题过长时会截断成省略号，title 保证悬停仍能看全文。 */}
        <p title={summary}>{icon ?? <StatusIcon status={activeView} size={26} />}<strong>{summary}</strong></p>
      </div>
      <div className={`toolbar-actions${queryOpen ? " is-search-open" : ""}`}>
        <div className={`search-control ${queryOpen ? "is-open" : ""} ${query ? "has-query" : ""}`}>
          {!queryOpen && (
            <button className="tool-button tool-button-search" type="button" aria-label="展开搜索" aria-expanded={queryOpen} aria-controls="task-search" onClick={onToggleSearch}>
              <MagnifyingGlass size={21} />
              <span>搜索</span>
            </button>
          )}
          <label className="search-input-shell" onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onCollapseSearch();
          }}>
            <MagnifyingGlass size={21} />
            <input
              ref={searchRef}
                id="task-search"
                value={query}
                type="text"
                /* 关掉浏览器自带的"保存过的搜索信息"下拉：那是 Chromium 的原生控件，
                   和产品 UI 完全两套样子。真要历史记录，也该是我们自己做一条轻的。 */
                autoComplete="off"
                spellCheck={false}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing && event.keyCode !== 229 && !event.repeat) {
                  event.preventDefault();
                  if (!query.trim()) {
                    onCollapseSearch();
                    event.currentTarget.blur();
                  }
                }
              }}
            />
            {query && <button type="button" className="clear-search" aria-label="清除搜索" onMouseDown={(event) => event.preventDefault()} onClick={onClearSearch}><X size={15} /></button>}
          </label>
        </div>
        <div
            className="category-filter-wrap"
            ref={sourceWrapRef}
            style={selectedSource ? ({ "--filter-color": selectedSource.color } as CSSProperties) : undefined}
          >
            <button
              className={`tool-button ${selectedSource ? "has-category" : ""}`}
              type="button"
              aria-label="筛选来源"
              aria-expanded={sourceOpen}
              aria-haspopup="menu"
              onClick={() => setSourceOpen((open) => !open)}
            >
              <Funnel size={19} />
              <span>{selectedSource?.label ?? "分类"}</span>
              {/* 有筛选时把下拉箭头换成"清除"：不用再打开菜单找"全部分类"。 */}
              {selectedSource ? (
                /* 叉用 CSS 画（两条斜线），不用图标组件：图标在这里渲染过不可靠，
                   曾经只留下一个看不出是什么的灰圆。 */
                <span
                  className="filter-clear"
                  role="button"
                  tabIndex={-1}
                  aria-label="清除分类筛选"
                  title="清除分类筛选"
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectSource("all");
                    setSourceOpen(false);
                  }}
                />
              ) : (
                <CaretDown size={14} />
              )}
            </button>
            {sourceOpen && (
              <SourceMenu
                sources={sources}
                selected={activeSource}
                onSelect={(id) => {
                  onSelectSource(id);
                  setSourceOpen(false);
                }}
              />
            )}
          </div>
        {extraActions}
        <button className="primary-button add-button" type="button" aria-label="新增任务" onClick={onNewTask}>
          <Plus size={20} weight="bold" />
          <span className="add-label-full">新增任务</span>
          <span className="add-label-short">新增</span>
        </button>
      </div>
    </section>
  );
}

/** 编辑态工具栏：左侧「← 取消」，右侧「保存」常驻。
 * 保存始终在同一位置，第一次用的人也知道在哪儿提交；没有可保存的内容时显示为灰色不可用。
 * 不用原生 disabled（点了毫无反应，像是坏了），而用 aria-disabled 并把点击交给 onBlockedSave，
 * 由编辑页标出「任务内容」并提示要填什么。 */
export function QuickEditorToolbar({ editable, editing, onCancel, onSave, onBlockedSave }: { editable: boolean; editing: boolean; onCancel(): void; onSave(): void; onBlockedSave(): void }): ReactElement {
  return (
    <section className="task-toolbar quick-task-toolbar" aria-label={editing ? "编辑任务工具栏" : "新增任务工具栏"}>
      <button
        className="quick-toolbar-back"
        type="button"
        aria-label="取消并返回"
        title="取消并返回（不保存）· 也可按 Esc"
        onClick={onCancel}
      >
        <ArrowLeft size={18} />
        <span>取消</span>
      </button>
      <button
        className={`quick-toolbar-action ${editable ? "is-ready" : "is-placeholder"}`}
        type="button"
        aria-label="保存"
        aria-disabled={editable ? undefined : true}
        title={editable ? "保存（Ctrl+Enter）；取消请按 Esc" : editing ? "还没有修改" : "先填写任务内容"}
        onClick={editable ? onSave : onBlockedSave}
      >
        {/* 只写「保存」两字，不配对勾（2026-10-06 作者：对勾视觉权重太高）。
            可用 / 不可用内容一致，切换时按钮里不跳。 */}
        <span>保存</span>
      </button>
    </section>
  );
}
