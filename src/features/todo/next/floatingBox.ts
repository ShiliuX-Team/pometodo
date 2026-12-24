/**
 * 弹出层定位：卡片三点菜单、状态气泡等浮层统一走这里。
 * 一律挂到 body 并用 fixed 定位，避免被任务列表的 overflow 裁剪；
 * 下方空间不足且上方更宽裕时向上翻转；实测浮层尺寸后避让窗口边界。
 */

export interface FloatingBoxOptions {
  gap?: number;
  align?: "start" | "end";
  minHeight?: number;
  maxHeight?: number;
  padding?: number;
  preferUp?: boolean;
  floatingWidth?: number;
}

export interface FloatingBox {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  maxHeight: number;
  maxWidth: number;
  flip: boolean;
}

export interface ContextMenuPoint {
  x: number;
  y: number;
}

/** 右键仅更换同一菜单的锚点；按实测尺寸避让窗口，短窗由菜单内部滚动。 */
export function computeContextMenuBox(point: ContextMenuPoint, floatingWidth: number, floatingHeight: number): FloatingBox {
  const padding=12;
  const maxWidth=Math.max(0,window.innerWidth-padding*2);
  const maxHeight=Math.max(0,Math.min(360,window.innerHeight-padding*2));
  const width=Math.min(floatingWidth,maxWidth),height=Math.min(floatingHeight,maxHeight);
  return {
    left:Math.round(Math.max(padding,Math.min(point.x,window.innerWidth-padding-width))),
    top:Math.round(Math.max(padding,Math.min(point.y,window.innerHeight-padding-height))),
    maxWidth,maxHeight,flip:false,
  };
}

export function computeFloatingBox(anchor: DOMRect | null | undefined, options: FloatingBoxOptions = {}): FloatingBox | null {
  if (!anchor) return null;
  const { gap = 6, align = "end", minHeight = 140, maxHeight = 320, padding = 12, preferUp = false } = options;
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const maxWidth = Math.max(0, viewportW - padding * 2);
  const width = Math.min(options.floatingWidth ?? 0, maxWidth);
  const desiredLeft = align === "start" ? anchor.left : anchor.right - width;
  const left = Math.max(padding, Math.min(desiredLeft, viewportW - padding - width));
  const spaceBelow = viewportH - anchor.bottom - gap - padding;
  const spaceAbove = anchor.top - gap - padding;
  const flip = preferUp
    ? spaceAbove < minHeight && spaceBelow > spaceAbove
    : spaceBelow < Math.min(maxHeight, minHeight) && spaceAbove > spaceBelow;
  const height = Math.max(0, Math.min(flip ? spaceAbove : spaceBelow, maxHeight));
  return {
    top: flip ? undefined : Math.round(anchor.bottom + gap),
    bottom: flip ? Math.round(viewportH - anchor.top + gap) : undefined,
    ...(align === "end" ? { right: Math.round(viewportW - left - width) } : { left: Math.round(left) }),
    maxHeight: Math.round(height),
    maxWidth,
    flip,
  };
}
