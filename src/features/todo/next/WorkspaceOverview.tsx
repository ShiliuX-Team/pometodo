import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { DotsSixVertical } from "./icons";
import { ColumnsIcon } from "./ColumnsIcon";
import { TASK_LOCATION_HIGHLIGHT_MS, WorkspaceTaskCard, type WorkspaceTaskAction } from "./WorkspaceTaskCard";
import { categoryColorOf } from "./WorkspaceTaskList";
import { beginOverviewPointerDrag } from "./overviewPointerDrag";
import { useRowDrag } from "./useRowDrag";
import type { AttachmentMeta } from "../../../contracts/todo";
import type { WorkspaceTask } from "./formalTodoAdapter";
import {
  OVERVIEW_COLUMN_IDS,
  groupOverviewTasks,
  normalizeOverviewColumns,
  normalizeOverviewOrder,
  type OverviewColumnId,
} from "./overviewModel";

export interface OverviewColumnLabels {
  pending: string;
  "in-progress": string;
  waiting: string;
  completed: string;
  stopped: string;
}

export interface OverviewColumnMenuProps {
  iconOnly?: boolean;
  columns: readonly OverviewColumnId[];
  order?: readonly OverviewColumnId[];
  labels: OverviewColumnLabels;
  onChange(columns: OverviewColumnId[], order: OverviewColumnId[]): void;
}

export interface OverviewLayoutMetrics {
  width: number;
  columns: number;
  preferredColumnWidth: number;
  gap: number;
  columnsRequiredWidth: number;
  editorRequiredWidth: number;
  compact: boolean;
  boardMinimumWidth: number;
}

export const OVERVIEW_SIDEBAR_EXPANSION_BUFFER = 260;

/**
 * 侧栏从图标轨展开后会占用约 240px；还要留出一点列间缓冲，
 * 否则按钮虽然能点开，下一次测量又会立即把它折回去。
 */
export function canExpandOverviewSidebar(
  metrics: Pick<OverviewLayoutMetrics, "width" | "columnsRequiredWidth"> | null,
): boolean {
  return Boolean(metrics && metrics.width >= metrics.columnsRequiredWidth + OVERVIEW_SIDEBAR_EXPANSION_BUFFER);
}

/**
 * 总览的空间判定只看自己的实际容器，不读取窗口宽度。
 * 舒适列宽用于侧栏让位／编辑器覆盖的判定，不是网格的硬最小宽度。
 * 看板始终保留所有已开启的列；每列不足200px时通过看板横向滚动保持可读。
 */
export function getOverviewLayoutMetrics(width: number, columnCount: number): OverviewLayoutMetrics {
  const safeColumnCount = Math.max(1, columnCount);
  // width 已经扣除了 workspace-overview 自身的水平 padding，这里不能再次加外围留白。
  const normalRequiredWidth = safeColumnCount * 280 + (safeColumnCount - 1) * 14;
  // 压缩是否必要由列数和实际容器共同决定，不能用固定窗口断点代替。
  const compact = width > 0 && width < normalRequiredWidth;
  const preferredColumnWidth = compact ? 240 : 280;
  const gap = compact ? 8 : 14;
  const columnsRequiredWidth = safeColumnCount * preferredColumnWidth + (safeColumnCount - 1) * gap;
  const boardMinimumWidth = safeColumnCount * 200 + (safeColumnCount - 1) * gap;
  const editorRequiredWidth = columnsRequiredWidth + 420 + 24;
  return {
    width,
    columns: safeColumnCount,
    preferredColumnWidth,
    gap,
    columnsRequiredWidth,
    editorRequiredWidth,
    compact,
    boardMinimumWidth,
  };
}

function labelOf(labels: OverviewColumnLabels, column: OverviewColumnId): string {
  return labels[column];
}

export function OverviewColumnMenu({ columns, order, labels, onChange, iconOnly = false }: OverviewColumnMenuProps): ReactElement {
  const normalized = normalizeOverviewColumns(columns);
  const fullOrder = normalizeOverviewOrder(order);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  function reorder(from: number, to: number) {
    if (to < 0 || to >= fullOrder.length || from === to) return;
    const next = [...fullOrder];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next.filter((column) => normalized.includes(column)), next);
  }
  const { listRef, settling, beginDrag, shiftOf, offsetOf } = useRowDrag({
    count: fullOrder.length,
    rowSelector: ".overview-column-row",
    onReorder: reorder,
  });

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  function toggle(column: OverviewColumnId, checked: boolean) {
    if (checked) {
      onChange(fullOrder.filter((item) => item === column || normalized.includes(item)), fullOrder);
      return;
    }
    if (normalized.length <= 1) return;
    onChange(normalized.filter((item) => item !== column), fullOrder);
  }

  return (
    <div className="overview-columns-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        className={`tool-button overview-columns-trigger${iconOnly ? " is-icon-only" : ""}`}
        type="button"
        aria-label="显示列"
        title={iconOnly ? "显示列" : undefined}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
      >
        <ColumnsIcon className="overview-columns-icon" />
        {!iconOnly && <span>显示列</span>}
      </button>
      {open && (
        <div ref={listRef} id={menuId} className={`popover overview-columns-menu${settling ? " is-settling" : ""}`} role="group" aria-label="显示列">
          {fullOrder.map((column, index) => {
            const checked = normalized.includes(column);
            const lastVisible = checked && normalized.length === 1;
            const offset = offsetOf(index);
            const shift = shiftOf(index);
            return (
              <div className={`overview-column-row${offset !== null ? " is-dragging" : ""}`} key={column}
                style={offset !== null ? { transform: `translateY(${offset}px)`, zIndex: 2 } : shift ? { transform: `translateY(${shift}px)` } : undefined}>
                <label className="overview-column-option" title={lastVisible ? "至少显示一列" : undefined}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={lastVisible}
                    aria-describedby={lastVisible ? `${menuId}-minimum` : undefined}
                    onChange={(event) => toggle(column, event.target.checked)}
                  />
                  <span>{labelOf(labels, column)}</span>
                </label>
                <button type="button" className="overview-column-sort-handle" aria-label={`拖动排序${labelOf(labels, column)}`}
                  title="拖动排序；方向键上下调整" onPointerDown={(event) => beginDrag(event, index)}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    reorder(index, index + (event.key === "ArrowUp" ? -1 : 1));
                  }}>
                  <DotsSixVertical size={16} />
                </button>
              </div>
            );
          })}
          <span id={`${menuId}-minimum`} className="visually-hidden">至少显示一列</span>
        </div>
      )}
    </div>
  );
}

export interface WorkspaceOverviewProps {
  tasks: readonly WorkspaceTask[];
  columns: readonly OverviewColumnId[];
  labels: OverviewColumnLabels;
  now: Date;
  query?: string;
  selectedTaskId: string | null;
  highlightedTaskId: string | null;
  busyTaskIds: readonly string[];
  attachmentDropBusyTaskIds?: readonly string[];
  onDropAttachments?(taskId: string, files: File[]): Promise<void>;
  categoryColors?: Record<string, string>;
  /** 附件编号 → 原名／大小，卡片附件浮层显示文件名用。 */
  attachmentMeta?: Record<string, AttachmentMeta>;
  onSelect(task: WorkspaceTask): void;
  onAction(task: WorkspaceTask, action: WorkspaceTaskAction): void;
  onToggleUrgent(task: WorkspaceTask): void;
  onToggleWaiting(task: WorkspaceTask): void;
  onDelete(task: WorkspaceTask): void;
  onOpenAttachment(path: string): void;
  onShowReminder(task: WorkspaceTask, anchor?: DOMRect): void;
  onShowDue?(task: WorkspaceTask, anchor?: DOMRect): void;
  onShowSteps?(task: WorkspaceTask): void;
  onMove(task: WorkspaceTask, from: OverviewColumnId, to: OverviewColumnId): void;
  onLayoutChange?(metrics: OverviewLayoutMetrics): void;
  stoppedLoadError?: string | null;
  onReloadStopped?(): void;
}

/**
 * 拖动高亮、键盘移动和真正落点必须共用同一套允许规则。
 * 已完成任务不能直接贴待回复标记；其它跨列动作仍交给安全写入执行器复核。
 */
export function isOverviewDropAllowed(task: WorkspaceTask, from: OverviewColumnId, to: OverviewColumnId): boolean {
  if (from === to) return false;
  if ((to === "waiting" || to === "stopped") && task.status === "completed") return false;
  return true;
}

export function overviewDropHint(task: Pick<WorkspaceTask, "status">, to: OverviewColumnId): string {
  if (to === "waiting") return "标记待回复";
  if (to === "completed") return "标记完成";
  if (to === "stopped") return "搁置任务";
  if (task.status === "completed" || task.status === "stopped") return "重新打开";
  if (to === "pending") return "移回未开始";
  if (to === "in-progress") return "开始处理";
  return "放到这里";
}

export function WorkspaceOverview({
  tasks,
  columns,
  labels,
  now,
  query,
  selectedTaskId,
  highlightedTaskId,
  busyTaskIds,
  attachmentDropBusyTaskIds = [],
  onDropAttachments,
  categoryColors,
  attachmentMeta,
  onSelect,
  onAction,
  onToggleUrgent,
  onToggleWaiting,
  onDelete,
  onOpenAttachment,
  onShowReminder,
  onShowDue,
  onShowSteps,
  onMove,
  onLayoutChange,
  stoppedLoadError,
  onReloadStopped,
}: WorkspaceOverviewProps): ReactElement {
  const normalizedColumns = normalizeOverviewColumns(columns);
  const overviewRef = useRef<HTMLElement>(null);
  const [layoutMetrics, setLayoutMetrics] = useState<OverviewLayoutMetrics>(() => getOverviewLayoutMetrics(0, normalizedColumns.length));
  const [dragging, setDragging] = useState<{ id: string; from: OverviewColumnId } | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<OverviewColumnId | null>(null);
  const [recentlyMovedTaskIds, setRecentlyMovedTaskIds] = useState<string[]>([]);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const recentMoveTimersRef = useRef(new Map<string, number>());
  const pendingRevealRef = useRef<string[]>([]);
  const taskLocationsRef = useRef(new Map<string, OverviewColumnId>());
  const previousColumnsRef = useRef(normalizedColumns.join("|"));
  const followedSelectionRef = useRef<string | null>(null);
  const groups = useMemo(
    () => groupOverviewTasks(tasks, normalizedColumns, now),
    // Date objects are recreated by the page on each render; the local-day boundary is the meaningful input.
    [tasks, normalizedColumns.join("|"), now.getTime()],
  );

  useLayoutEffect(() => {
    // 只跟随新的选择，旧选中项不能盖过刚移动卡片的定位请求。
    if (followedSelectionRef.current === selectedTaskId) return;
    followedSelectionRef.current = selectedTaskId;
    if (selectedTaskId && normalizedColumns.some((column) => groups[column].some((task) => task.id === selectedTaskId))) {
      pendingRevealRef.current = [selectedTaskId];
    }
  }, [groups, normalizedColumns.join("|"), selectedTaskId]);

  // 以真正写入后出现的目标列为准，统一覆盖拖放、按钮和菜单。
  // 写入期间保留旧位置，等多步动作结束再定位，失败／原地操作不亮框。
  useLayoutEffect(() => {
    const columnKey = normalizedColumns.join("|");
    const columnsChanged = previousColumnsRef.current !== columnKey;
    const previous = taskLocationsRef.current;
    const current = new Map<string, OverviewColumnId>();
    const moved: string[] = [];
    // 未开启的列也要保留位置，恢复时才能识别真实移动。
    for (const column of OVERVIEW_COLUMN_IDS) {
      for (const task of groups[column]) {
        const oldColumn = previous.get(task.id);
        if (!columnsChanged && busyTaskIds.includes(task.id) && oldColumn) {
          current.set(task.id, oldColumn);
          continue;
        }
        current.set(task.id, column);
        if (!columnsChanged && oldColumn && oldColumn !== column && normalizedColumns.includes(column)) {
          moved.push(task.id);
        }
      }
    }
    previousColumnsRef.current = columnKey;
    taskLocationsRef.current = current;
    if (!moved.length) return;
    pendingRevealRef.current = moved;
    setRecentlyMovedTaskIds((ids) => [...new Set([...ids, ...moved])]);
    for (const id of moved) {
      window.clearTimeout(recentMoveTimersRef.current.get(id));
      recentMoveTimersRef.current.set(id, window.setTimeout(() => {
        setRecentlyMovedTaskIds((ids) => ids.filter((item) => item !== id));
        recentMoveTimersRef.current.delete(id);
      }, TASK_LOCATION_HIGHLIGHT_MS));
    }
  }, [groups, normalizedColumns.join("|"), busyTaskIds.join("|")]);

  useLayoutEffect(() => {
    if (!highlightedTaskId) return;
    const destination = normalizedColumns.find((column) => groups[column].some((task) => task.id === highlightedTaskId));
    if (!destination) return;
    pendingRevealRef.current = [highlightedTaskId];
  }, [highlightedTaskId]);

  useLayoutEffect(() => {
    // 横向只滚动看板，纵向只滚动目标列，不牵动整页或侧栏。
    const deferred: string[] = [];
    for (const id of pendingRevealRef.current) {
      const card = Array.from(overviewRef.current?.querySelectorAll<HTMLElement>("[data-task-id]") ?? [])
        .find((element) => element.dataset.taskId === id);
      const list = card?.closest<HTMLElement>(".overview-column-list");
      if (!card || !list || !card.getClientRects().length) {
        deferred.push(id);
        continue;
      }
      const cardRect = card.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      const viewport = card.closest<HTMLElement>(".overview-board-viewport");
      const columnRect = list.closest<HTMLElement>(".overview-column")?.getBoundingClientRect();
      if (viewport && columnRect) {
        const bounds = viewport.getBoundingClientRect();
        if (columnRect.left < bounds.left) viewport.scrollLeft += columnRect.left - bounds.left;
        else if (columnRect.right > bounds.right) viewport.scrollLeft += columnRect.right - bounds.right;
      }
      const bottomInset = (Number.parseFloat(window.getComputedStyle(list).getPropertyValue("--scroll-fade")) || 44) + 8;
      if (cardRect.top < listRect.top + 8) list.scrollTop += cardRect.top - listRect.top - 8;
      else if (cardRect.bottom > listRect.bottom - bottomInset) list.scrollTop += cardRect.bottom - listRect.bottom + bottomInset;
    }
    pendingRevealRef.current = deferred;
  }, [recentlyMovedTaskIds, highlightedTaskId, selectedTaskId, layoutMetrics.width, groups]);

  const measureLayout = useCallback(() => {
    const element = overviewRef.current;
    if (!element) return;
    const styles = window.getComputedStyle(element);
    const horizontalPadding = (Number.parseFloat(styles.paddingLeft) || 0) + (Number.parseFloat(styles.paddingRight) || 0);
    const width = Math.max(0, element.clientWidth - horizontalPadding);
    const next = getOverviewLayoutMetrics(width, normalizedColumns.length);
    setLayoutMetrics((current) => (
      current.width === next.width
      && current.columns === next.columns
      && current.preferredColumnWidth === next.preferredColumnWidth
      && current.gap === next.gap
      && current.compact === next.compact
        ? current
        : next
    ));
    onLayoutChange?.(next);
  }, [normalizedColumns.length, onLayoutChange]);

  useEffect(() => {
    const element = overviewRef.current;
    if (!element) return undefined;
    measureLayout();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measureLayout);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measureLayout]);

  useEffect(() => () => {
    dragCleanupRef.current?.();
    for (const timer of recentMoveTimersRef.current.values()) window.clearTimeout(timer);
  }, []);

  function startTaskDrag(event: React.PointerEvent<HTMLButtonElement>, task: WorkspaceTask, from: OverviewColumnId) {
    event.stopPropagation();
    if (event.button !== 0 || !event.isPrimary || busyTaskIds.includes(task.id)) return;
    const card = event.currentTarget.closest<HTMLElement>(".task-card");
    const root = overviewRef.current;
    if (!card || !root) return;
    event.preventDefault();
    dragCleanupRef.current?.();
    const allowed = (column: string | null): column is OverviewColumnId => Boolean(
      column && normalizedColumns.includes(column as OverviewColumnId)
      && isOverviewDropAllowed(task, from, column as OverviewColumnId),
    );
    dragCleanupRef.current = beginOverviewPointerDrag(event.nativeEvent, card, root, {
      onStart: () => setDragging({ id: task.id, from }),
      onTarget: (column) => {
        setDragOverColumn(allowed(column) ? column : null);
      },
      onEnd: () => { setDragging(null); setDragOverColumn(null); },
      onDrop: (column) => { if (allowed(column)) onMove(task, from, column); },
    });
  }

  function renderCard(task: WorkspaceTask, column: OverviewColumnId): ReactElement {
    const busy = busyTaskIds.includes(task.id);
    const categoryColor = categoryColors?.[task.category] || categoryColorOf(task.category);
    return (
      <div className={`overview-card-shell${dragging?.id === task.id ? " is-dragging-source" : ""}`} key={task.id}>
        <WorkspaceTaskCard
          task={task}
          query={query}
          categoryLabel={task.category || "未分类"}
          categoryColor={categoryColor}
          selected={selectedTaskId === task.id}
          busy={busy}
          attachmentDropBusy={attachmentDropBusyTaskIds.includes(task.id)}
          onDropAttachments={onDropAttachments}
          highlighted={highlightedTaskId === task.id || recentlyMovedTaskIds.includes(task.id)}
          dragHandle={(
            <button
              className="overview-drag-handle"
              type="button"
              disabled={busy}
              aria-label={`拖动${task.title}`}
              title="拖到另一列"
              onPointerDown={(event) => startTaskDrag(event, task, column)}
              onDragStart={(event) => event.preventDefault()}
            >
              <DotsSixVertical size={16} />
            </button>
          )}
          onSelect={onSelect}
          onAction={onAction}
          onToggleUrgent={onToggleUrgent}
          onToggleWaiting={onToggleWaiting}
          onDelete={onDelete}
          onOpenAttachment={onOpenAttachment}
          attachmentMeta={attachmentMeta}
          onShowReminder={onShowReminder}
          onShowDue={onShowDue}
          onShowSteps={onShowSteps}
        />
      </div>
    );
  }

  return (
    <section
      ref={overviewRef}
      className={`workspace-overview${layoutMetrics.compact ? " is-compact" : ""}`}
      aria-label="任务总览"
      data-overview-layout="multi"
    >
      <div className="overview-board-viewport" role="region" aria-label="总览看板"
        tabIndex={layoutMetrics.width > 0 && layoutMetrics.width < layoutMetrics.boardMinimumWidth ? 0 : undefined}>
        <div
          className="overview-board"
          role="list"
          aria-label="任务总览列"
          style={{ "--overview-column-count": normalizedColumns.length, "--overview-board-min-width": `${layoutMetrics.boardMinimumWidth}px` } as CSSProperties}
        >
          {normalizedColumns.map((column) => {
            const items = groups[column];
            const draggedTask = dragging ? tasks.find((task) => task.id === dragging.id) : null;
            const isDropTarget = Boolean(
              dragOverColumn === column
              && dragging
              && draggedTask
              && isOverviewDropAllowed(draggedTask, dragging.from, column),
            );
            const dropHint = isDropTarget && draggedTask && dragging
              ? overviewDropHint(draggedTask, column)
              : null;
            return (
              <section
                className={`overview-column${isDropTarget ? " is-drop-target" : ""}`}
                key={column}
                role="listitem"
                aria-label={`${labelOf(labels, column)} ${items.length} 条`}
                data-overview-column={column}
              >
                <header className="overview-column-header">
                  <span className="overview-column-dot" aria-hidden="true" />
                  <h2>{labelOf(labels, column)}</h2>
                  {dropHint ? (
                    <span
                      className="overview-drop-hint"
                      role="status"
                      title={`松手后${dropHint}；卡片按列表规则自动排序`}
                    >松手{dropHint}</span>
                  ) : <span className="overview-column-count">{items.length}</span>}
                </header>
                {column === "stopped" && stoppedLoadError && (
                  <div className="overview-load-error" role="alert">
                    <span>已搁置任务读取失败：{stoppedLoadError}</span>
                    {onReloadStopped && <button type="button" className="text-button" onClick={onReloadStopped}>重试</button>}
                  </div>
                )}
                <div className="overview-column-list" role="list" aria-label={`${labelOf(labels, column)}任务`}>
                  {items.length > 0
                    ? items.map((task) => renderCard(task, column))
                    : column === "stopped" && stoppedLoadError ? null : <div className="overview-empty-drop" aria-live="polite">暂无任务</div>}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </section>
  );
}
