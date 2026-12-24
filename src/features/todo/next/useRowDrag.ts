/**
 * 可拖拽列表的公共逻辑：指针捕获 + 让位位移 + 落点判定。
 *
 * 状态管理和分类管理都是"一行一行按住手柄上下拖"，这段逻辑（尤其是
 * `setPointerCapture` 与落点换算）容易写错、也必须两处保持一致，
 * 所以抽在这里，两个页面共用同一份实现。
 */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {rowDisplacement,rowTargetAtOffset} from "./rowDragGeometry";

/** 让位动画的位移步长（约一行高）：只影响拖动时的视觉效果，不参与落点判定。 */
const SHIFT_STEP = 57;

export interface RowDragState {
  from: number;
  to: number;
  offset: number;
}

export function useRowDrag({ count, onReorder, rowSelector = ".managed-category", variableHeight=false }: {
  /** 可拖拽的行数（不含"固定"的行）。 */
  count: number;
  onReorder(from: number, to: number): void;
  rowSelector?: string;
  /** Steps may wrap; leave fixed status/category index conventions unchanged. */
  variableHeight?:boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<RowDragState | null>(null);
  const [settling, setSettling] = useState(false);
  useLayoutEffect(() => {
    if (!settling) return;
    // 换位后先让浏览器应用无过渡的落位样式，再恢复让位动画，
    // 否则 DOM 的新位置会叠加上一帧的 transform，松手时多跳一行。
    listRef.current?.getBoundingClientRect();
    const frame = window.requestAnimationFrame(() => setSettling(false));
    return () => window.cancelAnimationFrame(frame);
  }, [settling]);
  /** 事件回调里读它，避免闭包拿到过期的 state。 */
  const dragRef = useRef<(RowDragState & { step: number }) | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);

  function beginDrag(event: ReactPointerEvent<HTMLButtonElement>, from: number) {
    if (event.button !== 0) return;
    event.preventDefault();
    const list = listRef.current;
    if (!list) return;
    const rows = [...list.querySelectorAll<HTMLElement>(rowSelector)];
    if (rows.length < 2) return;
    // 行距从真实 DOM 量：一行的高度（含分隔线），落点判定用它换算。
    const tops = rows.map((row) => row.getBoundingClientRect().top);
    const rects=rows.map(row=>row.getBoundingClientRect());
    const scale=variableHeight&&rows[from]?.offsetHeight?rects[from].height/rows[from].offsetHeight:1;
    const step = variableHeight?rowDisplacement(rects,from)/scale:tops[1] - tops[0];
    if (!Number.isFinite(step) || step <= 0) return;
    cancelRef.current?.();
    const startY = event.clientY;
    const startScroll=list.scrollTop;
    let lastY=startY;
    const handle = event.currentTarget;
    // 指针捕获：即使鼠标移出手柄，事件也继续发到这里
    // （先前监听 document 的写法在 WebView 里收不到 pointermove，表现为拖不动）。
    handle.setPointerCapture(event.pointerId);

    const update = () => {
      const distance=lastY-startY+(variableHeight?(list.scrollTop-startScroll)*scale:0);
      const offset=distance/scale;
      const to = Math.max(0, Math.min(count - 1, variableHeight?rowTargetAtOffset(rects,from,distance):from + Math.round(offset / step)));
      const next = { from, to, step, offset };
      dragRef.current = next;
      setDrag(next);
    };
    const move = (moveEvent: PointerEvent) => {lastY=moveEvent.clientY;update();};
    const finish = (commit = true) => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", cancel);
      handle.removeEventListener("lostpointercapture", cancel);
      document.removeEventListener("keydown", keydown);
      list.removeEventListener("scroll",update);
      window.removeEventListener("resize",cancel);
      sizeObserver?.disconnect();
      cancelRef.current = null;
      const current = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      if (!commit || !current || current.to === current.from) return;
      setSettling(true);
      onReorder(current.from, current.to);
    };
    const up = () => finish();
    const cancel = () => finish(false);
    const keydown = (key: KeyboardEvent) => {
      // Always clear drag state, even if the surrounding menu has already consumed Escape.
      if (key.key === "Escape" && !key.isComposing && key.keyCode !== 229) {
        key.preventDefault();
        cancel();
      }
    };
    const sizeObserver=variableHeight&&typeof ResizeObserver!=="undefined"?new ResizeObserver(()=>{
      if(rows.some((row,index)=>Math.abs(row.getBoundingClientRect().width-rects[index].width)>.5||Math.abs(row.getBoundingClientRect().height-rects[index].height)>.5))cancel();
    }):null;
    cancelRef.current = cancel;
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", cancel);
    handle.addEventListener("lostpointercapture", cancel);
    document.addEventListener("keydown", keydown);
    if(variableHeight){list.addEventListener("scroll",update);window.addEventListener("resize",cancel);rows.forEach(row=>sizeObserver?.observe(row));}
    const initial = { from, to: from, step, offset: 0 };
    dragRef.current = initial;
    setDrag(initial);
  }

  /** 拖动中其它行的让位位移：拖动项跨过谁，谁就往反方向让一格。 */
  function shiftOf(index: number): number {
    if (!drag || index === drag.from) return 0;
    const step = dragRef.current?.step ?? SHIFT_STEP;
    if (index > drag.from && index <= drag.to) return -step;
    if (index < drag.from && index >= drag.to) return step;
    return 0;
  }

  /** 拖动项自己的位移（跟着鼠标走）。 */
  function offsetOf(index: number): number | null {
    if (!drag || drag.from !== index) return null;
    return drag.offset;
  }

  return { listRef, drag, settling, beginDrag, shiftOf, offsetOf, cancelDrag: () => cancelRef.current?.() };
}
