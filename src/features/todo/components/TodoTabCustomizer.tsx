import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import type {
  TodoTabLabelKey,
  TodoTabLabels,
  TodoTabSettingsPatch,
  TodoTabSettingsUpdateResult,
} from "../../../contracts/todoTabs";
import { getTodoTabDisplayLabel, prepareTodoTabLabelsCommit, todoTabWindowMinWidth } from "../statusTabs";

interface TodoTabFilter {
  key: TodoTabLabelKey;
  label: string;
  count: number;
  active: boolean;
}

interface TodoTabCustomizerProps {
  filters: readonly TodoTabFilter[];
  /** 有归档内容时才传入；固定渲染在已完成标签左侧，与普通标签同样式、同样可编辑文字。 */
  archived?: Omit<TodoTabFilter, "key"> | null;
  searching: boolean;
  labels: TodoTabLabels;
  busy: boolean;
  onSelect(key: TodoTabLabelKey): void;
  onSave(patch: TodoTabSettingsPatch): Promise<TodoTabSettingsUpdateResult>;
  /** 标签校验或保存失败时只通知底部统一提示区，不在菜单下方显示内联红字。 */
  onError?(message: string): void;
  onEditingModeChange?(editing: boolean): void;
}

interface TodoTabEditableLabelProps {
  itemLabel: string;
  invalid: boolean;
  elementRef: RefObject<HTMLSpanElement | null>;
  onInput(value: string): void;
}

interface TodoTabCaretPoint {
  clientX: number;
  clientY: number;
}

function labelsFromFilters(filters: readonly TodoTabFilter[]): Record<TodoTabLabelKey, string> {
  return filters.reduce<Record<TodoTabLabelKey, string>>((result, item) => {
    result[item.key] = item.label;
    return result;
  }, {} as Record<TodoTabLabelKey, string>);
}

function EditIcon() {
  return <svg className="todo-tab-edit-icon" viewBox="0 0 1024 1024" fill="currentColor" aria-hidden="true">
    <path d="M481.066667 571.946667a35.797333 35.797333 0 0 1-25.386667-61.226667L846.933333 119.253333c14.08-14.08 36.693333-14.08 50.773334 0s14.08 36.906667 0 50.773334L506.453333 561.28c-6.826667 6.826667-15.786667 10.453333-25.386666 10.453333z" />
    <path d="M826.026667 917.333333H197.973333C147.626667 917.333333 106.666667 876.373333 106.666667 826.026667V197.973333C106.666667 147.626667 147.626667 106.666667 197.973333 106.666667H565.333333c19.84 0 36.053333 16.213333 36.053334 36.053333s-16 36.053333-36.053334 36.053333H197.973333c-10.666667 0-19.413333 8.746667-19.413333 19.413334v628.053333c0 10.666667 8.746667 19.413333 19.413333 19.413333h628.053334c10.666667 0 19.413333-8.746667 19.413333-19.413333V424.746667c0-19.84 16.213333-36.053333 36.053333-36.053334s36.053333 16 36.053334 36.053334v401.706666c0 50.346667-40.96 91.306667-91.306667 91.306667z" />
  </svg>;
}

function CheckIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7" /></svg>;
}

function CancelIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>;
}

/**
 * 编辑时不把 label 作为 React 子节点渲染；文字由 DOM 自己维护，避免每次输入都重置光标。
 */
export function TodoTabEditableLabel({
  itemLabel,
  invalid,
  elementRef,
  onInput,
}: TodoTabEditableLabelProps) {
  return (
    <span
      ref={elementRef}
      className="todo-tab-label-editing"
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={`编辑${itemLabel}`}
      aria-invalid={invalid}
      spellCheck={false}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onInput={(event) => {
        onInput(event.currentTarget.textContent?.replace(/[\r\n]+/g, " ") ?? "");
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );
}

export default function TodoTabCustomizer({
  filters,
  archived,
  searching,
  labels,
  busy,
  onSelect,
  onSave,
  onError,
  onEditingModeChange,
}: TodoTabCustomizerProps) {
  const [editingMode, setEditingMode] = useState(false);
  const [editingKey, setEditingKey] = useState<TodoTabLabelKey | null>(null);
  const [draftLabels, setDraftLabels] = useState<Record<TodoTabLabelKey, string>>(() => labelsFromFilters(filters));

  const renderFilters = useMemo(() => {
    const list = [...filters];
    if (!archived) return list;
    const completedIndex = list.findIndex((item) => item.key === "completed");
    if (completedIndex < 0) return list;
    list.splice(completedIndex, 0, { key: "archived", ...archived });
    return list;
  }, [filters, archived]);

  const filterScrollRef = useRef<HTMLDivElement | null>(null);
  const filterActionsRef = useRef<HTMLDivElement | null>(null);
  const editingLabelRef = useRef<HTMLSpanElement | null>(null);
  const pendingCaretPointRef = useRef<TodoTabCaretPoint | null>(null);
  const lastMinimumWidthRef = useRef<number | null>(null);
  const filterByKey = useMemo(() => new Map(renderFilters.map((item) => [item.key, item])), [renderFilters]);

  useLayoutEffect(() => {
    if (editingKey === null) return;
    const node = editingLabelRef.current;
    if (!node) return;
    node.textContent = draftLabels[editingKey] ?? filterByKey.get(editingKey)?.label ?? "";
    node.focus();
    const clickPoint = pendingCaretPointRef.current;
    pendingCaretPointRef.current = null;
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    const textNode = node.firstChild;
    let caretOffset = textNode?.textContent?.length ?? 0;
    if (clickPoint && textNode) {
      const documentWithCaret = document as Document & {
        caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
        caretRangeFromPoint?: (x: number, y: number) => Range | null;
      };
      const position = documentWithCaret.caretPositionFromPoint?.(clickPoint.clientX, clickPoint.clientY);
      const pointRange = position
        ? null
        : documentWithCaret.caretRangeFromPoint?.(clickPoint.clientX, clickPoint.clientY);
      if (position?.offsetNode === textNode) caretOffset = position.offset;
      else if (pointRange?.startContainer === textNode) caretOffset = pointRange.startOffset;
    }
    range.setStart(textNode ?? node, Math.min(caretOffset, textNode?.textContent?.length ?? 0));
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }, [editingKey]);

  useLayoutEffect(() => {
    const scroll = filterScrollRef.current;
    const actions = filterActionsRef.current;
    if (!scroll || !actions || typeof ResizeObserver === "undefined") return;

    const updateMinimumWidth = async () => {
      const children = Array.from(scroll.children) as HTMLElement[];
      const gap = Number.parseFloat(window.getComputedStyle(scroll).columnGap) || 0;
      const tabContentWidth = children.reduce((total, child) => total + child.offsetWidth, 0) + gap * Math.max(0, children.length - 1);
      const filterBar = scroll.parentElement;
      const pageHeader = scroll.closest<HTMLElement>(".todo-page-header");
      const filterBarStyle = filterBar ? window.getComputedStyle(filterBar) : null;
      const pageHeaderStyle = pageHeader ? window.getComputedStyle(pageHeader) : null;
      const horizontalInset = pageHeaderStyle
        ? (Number.parseFloat(pageHeaderStyle.paddingLeft) || 0) + (Number.parseFloat(pageHeaderStyle.paddingRight) || 0)
        : 0;
      const actionGap = filterBarStyle ? (Number.parseFloat(filterBarStyle.columnGap) || 0) : 0;
      const minimumWidth = todoTabWindowMinWidth(tabContentWidth, actions.offsetWidth, horizontalInset, actionGap);
      if (lastMinimumWidthRef.current === minimumWidth) return;
      try {
        const windowRef = getCurrentWindow();
        const current = await windowRef.innerSize();
        const logicalSize = current.toLogical(await windowRef.scaleFactor());
        await windowRef.setMinSize(new LogicalSize(minimumWidth, 480));
        if (logicalSize.width < minimumWidth) {
          await windowRef.setSize(new LogicalSize(minimumWidth, Math.max(480, logicalSize.height)));
        }
        lastMinimumWidthRef.current = minimumWidth;
      } catch {
        // 浏览器预览没有 Tauri 原生窗口时忽略；正式桌面版会应用该约束。
      }
    };

    updateMinimumWidth();
    const observer = new ResizeObserver(updateMinimumWidth);
    observer.observe(scroll);
    observer.observe(actions);
    return () => observer.disconnect();
  }, [draftLabels, editingKey, editingMode, renderFilters]);

  const startEditing = (key: TodoTabLabelKey, clickPoint?: TodoTabCaretPoint) => {
    if (busy) return;
    pendingCaretPointRef.current = clickPoint ?? null;
    setEditingKey(key);
  };

  const exitEditingMode = useCallback(() => {
    setEditingKey(null);
    setEditingMode(false);
    onEditingModeChange?.(false);
  }, [onEditingModeChange]);

  const commitLabels = useCallback(async (): Promise<boolean> => {
    const currentLabels = labelsFromFilters(renderFilters);
    const result = prepareTodoTabLabelsCommit(currentLabels, draftLabels, labels);
    if (!result.ok) {
      onError?.(result.error);
      return false;
    }
    if (!result.changed) return true;
    const saveResult = await onSave({ todoTabLabels: result.value });
    if (!saveResult.ok) {
      onError?.(saveResult.message);
      return false;
    }
    return true;
  }, [draftLabels, renderFilters, labels, onError, onSave]);

  const cancelEditing = () => {
    setDraftLabels(labelsFromFilters(renderFilters));
    exitEditingMode();
  };

  const toggleEditingMode = () => {
    if (busy) return;
    if (!editingMode) {
      setEditingMode(true);
      onEditingModeChange?.(true);
      return;
    }
    if (editingKey === null) {
      exitEditingMode();
      return;
    }
    void commitLabels().then((ok) => {
      if (ok) exitEditingMode();
    });
  };

  const renderTab = (item: TodoTabFilter) => {
    const isEditing = editingMode && editingKey === item.key;
    const displayLabel = getTodoTabDisplayLabel(item.label, draftLabels[item.key], editingMode);
    const labelNode = isEditing ? (
      <TodoTabEditableLabel
        itemLabel={displayLabel}
        invalid={false}
        elementRef={editingLabelRef}
        onInput={(value) => {
          setDraftLabels((current) => ({ ...current, [item.key]: value }));
        }}
      />
    ) : (
      <span
        className={editingMode ? "todo-tab-label-editable" : undefined}
        onClick={editingMode ? (event) => {
          event.stopPropagation();
          startEditing(item.key, { clientX: event.clientX, clientY: event.clientY });
        } : undefined}
      >
        {displayLabel}
      </span>
    );

    if (!editingMode) {
      return (
        <button
          key={item.key}
          className={`todo-filter-tab${!searching && item.active ? " active" : ""}`}
          type="button"
          role="tab"
          aria-selected={!searching && item.active}
          aria-label={`${displayLabel} ${item.count}`}
          onClick={() => onSelect(item.key)}
        >
          {labelNode}
          <span className="todo-chip-count"><span className="todo-control-label">{item.count}</span></span>
        </button>
      );
    }

    return (
      <div key={item.key} className="todo-filter-tab-item">
        <div
          className={`todo-filter-tab${!searching && item.active ? " active" : ""}`}
          role="tab"
          tabIndex={0}
          aria-selected={!searching && item.active}
          aria-label={`${displayLabel} ${item.count}`}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              startEditing(item.key);
            }
          }}
        >
          {labelNode}
          <span className="todo-chip-count"><span className="todo-control-label">{item.count}</span></span>
        </div>
      </div>
    );
  };

  return (
    <>
      <div
        className={`todo-filter-bar${editingMode ? " customizing" : ""}`}
      >
        <div
          ref={filterScrollRef}
          className={`todo-filter-scroll${editingMode ? " editing" : ""}`}
          role="tablist"
          aria-label="任务分类"
        >
          {renderFilters.map(renderTab)}
        </div>
        <div className="todo-filter-actions" ref={filterActionsRef}>
          {editingMode && (
            <button
              type="button"
              className="todo-tab-cancel-button"
              aria-label="取消编辑"
              title="取消编辑"
              onClick={cancelEditing}
              onMouseDown={(event) => event.preventDefault()}
              disabled={busy}
            >
              <CancelIcon />
            </button>
          )}
          <button
            type="button"
            className={`todo-tab-edit-button${editingMode ? " active" : ""}`}
            aria-label={editingMode ? "保存任务分类文字" : "编辑任务分类文字"}
            title={editingMode ? "保存编辑" : "编辑文字"}
            aria-expanded={editingMode}
            onClick={toggleEditingMode}
            disabled={busy}
          >
            {editingMode ? <CheckIcon /> : <EditIcon />}
          </button>
        </div>
      </div>
    </>
  );
}
