/**
 * 下拉菜单的统一关闭行为：点击菜单之外、或按 Esc 就收起。
 *
 * 分类菜单和来源菜单是同一个交互（点开 → 选一个 / 或点到别处走开），
 * 所以共用这一段，避免两边行为不一致——来源菜单先前就因为少接了这个，
 * 点开后不会自己收起来，和分类菜单两套手感。
 */
import { useEffect, type RefObject } from "react";

export function useCloseOnOutside(open: boolean, scopeRef: RefObject<HTMLElement | null>, close: () => void): void {
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!scopeRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, scopeRef, close]);
}
