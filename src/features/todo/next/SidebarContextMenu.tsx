/**
 * 侧栏条目的右键菜单。
 *
 * 分类：重命名 / 颜色 / 隐藏分类；状态：重命名 / 恢复默认名称。
 * 只改"显示层"——分类与状态的系统语义、筛选规则、任务数据一个字都不动。
 * 样式复用 4173 已移植的 category-context-menu（含色板那一排）。
 */
import { useEffect, useRef, type CSSProperties, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ArrowCounterClockwise, Eye, EyeSlash, PencilSimple } from "./icons";
import { TASK_CATEGORY_COLORS } from "./categoryColors";

/** 分类可选颜色：与高保真同一组，六种够用且彼此区分得开。 */
export const CATEGORY_COLORS = TASK_CATEGORY_COLORS;

export type SidebarMenuState =
  | { kind: "category"; id: string; label: string; hidden: boolean; color: string; x: number; y: number }
  | { kind: "status"; id: string; label: string; customized: boolean; x: number; y: number };

export function SidebarContextMenu({ menu, onClose, onRename, onPickColor, onToggleHidden, onResetLabel }: {
  menu: SidebarMenuState;
  onClose(): void;
  onRename(): void;
  onPickColor(color: string): void;
  onToggleHidden(hidden: boolean): void;
  onResetLabel(): void;
}): ReactElement {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [onClose]);

  useEffect(() => { menuRef.current?.querySelector("button")?.focus(); }, []);

  // 贴着鼠标弹出，但别越出窗口；高度按实际内容给一个够用的估值。
  const width = menu.kind === "category" ? 214 : 196;
  const height = menu.kind === "category" ? 172 : menu.customized ? 112 : 76;
  const left = Math.max(8, Math.min(menu.x, window.innerWidth - width - 8));
  const top = Math.max(8, Math.min(menu.y, window.innerHeight - height - 8));

  return createPortal(
    <div className="pometodo-portal">
      <div
        ref={menuRef}
        className="popover category-context-menu"
        role="menu"
        aria-label={menu.kind === "category" ? `${menu.label}分类操作` : `${menu.label}状态操作`}
        style={{ left, top }}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
      >
        <button type="button" role="menuitem" onClick={onRename}>
          <PencilSimple size={16} />
          <span>重命名</span>
        </button>
        {menu.kind === "category" ? (
          <>
            <div className="category-color-picker" role="group" aria-label="分类颜色">
              <span className="category-color-label">颜色</span>
              <div className="category-color-swatches">
                {CATEGORY_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={`category-swatch ${menu.color === color ? "is-selected" : ""}`}
                    style={{ "--swatch-color": color } as CSSProperties}
                    aria-label={`使用颜色 ${color}`}
                    aria-pressed={menu.color === color}
                    onClick={() => onPickColor(color)}
                  />
                ))}
              </div>
            </div>
            <button type="button" role="menuitem" onClick={() => onToggleHidden(!menu.hidden)}>
              {menu.hidden ? <Eye size={16} /> : <EyeSlash size={16} />}
              <span>{menu.hidden ? "显示分类" : "隐藏分类"}</span>
            </button>
          </>
        ) : (
          menu.customized && (
            <button type="button" role="menuitem" onClick={onResetLabel}>
              <ArrowCounterClockwise size={16} />
              <span>恢复默认名称</span>
            </button>
          )
        )}
      </div>
    </div>,
    document.body,
  );
}
