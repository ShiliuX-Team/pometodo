/**
 * 分类管理：改名、隐藏、拖拽排序、新增、删除。
 *
 * 与「状态管理」同一套交互与样式（共用 useRowDrag 的拖拽逻辑）：
 *   · 名字直接改，改过就能一键恢复；
 *   · 每行右侧常驻拖拽手柄，按住上下拖，松手立即生效；
 *   · 眼睛图标切换该分类是否显示在侧栏；
 *   · 垃圾桶只出现在用户自己新增的分类上（内置分类删不掉），删除前二次确认；
 *   · 底部可新增一个分类——先建好、之后再给任务用。
 * 改名、显隐、排序、颜色都只动显示配置，不动任务；删除是唯一会动任务的操作：
 * 该分类下的任务归到未分类，任务本身不删。
 */
import { useEffect, useLayoutEffect, useState, type CSSProperties, type ReactElement } from "react";
import { categoryExitDraft } from "../../settings/settingsExitActivity";
import { DotsSixVertical, Eye, EyeSlash, Trash } from "./icons";
import { PlusMark } from "./workspaceIcons";
import { useRowDrag } from "./useRowDrag";
import { categoryColorOf } from "./WorkspaceTaskList";
import type { CategorySetting } from "../../../contracts/settings";

export interface CategoryManagerProps {
  categories: CategorySetting[];
  saving: boolean;
  /** 内置分类没有的"未分类"入口单独列出，不参与改名与排序。 */
  onRename(original: string, display: string): void;
  onToggleHidden(original: string, hidden: boolean): void;
  onReorder(order: string[]): void;
  onAdd(name: string): void;
  /** 删除用户自建分类；调用方负责先弹二次确认。 */
  onDelete(original: string): void;
  onExitDraftChange?(dirty: boolean): void;
}

export function CategoryManager({
  categories,
  saving,
  onRename,
  onToggleHidden,
  onReorder,
  onAdd,
  onDelete,
  onExitDraftChange,
}: CategoryManagerProps): ReactElement {
  /** 改名在本地先显示，失焦/回车时才写库。 */
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    const merged: Record<string, string> = {};
    for (const row of categories) merged[row.originalName] = row.displayName;
    return merged;
  });
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [localOrder, setLocalOrder] = useState<string[] | null>(null);
  const exitDirty = categoryExitDraft(categories, drafts, adding, localOrder);
  useLayoutEffect(() => { onExitDraftChange?.(exitDirty); }, [exitDirty, onExitDraftChange]);
  useEffect(() => () => onExitDraftChange?.(false), [onExitDraftChange]);

  // 顺序：用户拖过就按本地的，否则按服务端给的。
  const names = localOrder ?? categories.map((row) => row.originalName);
  const rows = names
    .map((name) => categories.find((row) => row.originalName === name))
    .filter((row): row is CategorySetting => Boolean(row));

  const { listRef, beginDrag, shiftOf, offsetOf } = useRowDrag({
    count: rows.length,
    onReorder: (from, to) => {
      const next = rows.map((row) => row.originalName);
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      setLocalOrder(next);
      onReorder(next);
    },
  });

  function commitRename(row: CategorySetting) {
    const value = (drafts[row.originalName] ?? "").trim();
    if (!value || value === row.displayName) return;
    onRename(row.originalName, value);
  }

  function submitNew() {
    const value = newName.trim();
    if (!value) {
      setAdding(false);
      return;
    }
    onAdd(value);
    setNewName("");
    setAdding(false);
  }

  return (
    <div className="category-manager">
      <div className="category-list" ref={listRef}>
        {rows.map((row, index) => {
          const value = drafts[row.originalName] ?? row.displayName;
          const dragOffset = offsetOf(index);
          const isDragging = dragOffset !== null;
          const shift = shiftOf(index);
          const style = isDragging
            ? { transform: `translateY(${dragOffset}px)`, zIndex: 2 }
            : shift
              ? { transform: `translateY(${shift}px)` }
              : undefined;
          return (
            <div className={`managed-category${isDragging ? " is-dragging" : ""}`} key={row.originalName} style={style}>
              {/* 颜色以服务端存下的为准；没设过才回落到按名字派生的默认色。 */}
              <span className="category-dot" style={{ "--category-color": row.color || categoryColorOf(row.originalName) } as CSSProperties} aria-hidden="true" />
              <input
                aria-label={`${row.displayName}名称`}
                value={value}
                maxLength={20}
                disabled={saving}
                onChange={(event) =>
                  setDrafts((current) => ({ ...current, [row.originalName]: event.target.value }))
                }
                onBlur={() => commitRename(row)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
              <button
                className="drag-handle"
                type="button"
                aria-label={`拖动排序${row.displayName}`}
                onPointerDown={(event) => beginDrag(event, index)}
              >
                <DotsSixVertical size={18} />
              </button>
              <button
                className="icon-action visibility-toggle"
                type="button"
                aria-label={row.hidden ? `显示${row.displayName}` : `隐藏${row.displayName}`}
                aria-pressed={row.hidden}
                disabled={saving}
                onClick={() => onToggleHidden(row.originalName, !row.hidden)}
              >
                {row.hidden ? <EyeSlash size={17} /> : <Eye size={17} />}
              </button>
              {!row.builtIn && (
                <button
                  className="icon-action category-delete"
                  type="button"
                  aria-label={`删除分类${row.displayName}`}
                  disabled={saving}
                  onClick={() => onDelete(row.originalName)}
                >
                  <Trash size={17} />
                </button>
              )}
            </div>
          );
        })}
        {adding && (
          <div className="managed-category">
            <span className="category-dot" style={{ "--category-color": "rgba(0,0,0,0.16)" } as CSSProperties} aria-hidden="true" />
            <input
              aria-label="新分类名称"
              value={newName}
              maxLength={20}
              autoFocus
              placeholder="分类名称"
              onChange={(event) => setNewName(event.target.value)}
              onBlur={submitNew}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") {
                  setNewName("");
                  setAdding(false);
                }
              }}
            />
          </div>
        )}
      </div>
      <div className="manager-actions">
        <button
          className="secondary-button add-category-button"
          type="button"
          disabled={saving || adding}
          onClick={() => setAdding(true)}
        >
          <PlusMark size={18} />
          新增分类
        </button>
      </div>
    </div>
  );
}
