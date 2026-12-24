/** 保持同一次按下的指针归属；离开球体不是结束，松手／取消／失去捕获才是。 */
export function captureFloatingPointer(
  target: HTMLElement,
  pointerId: number,
  handlers: { move: (event: PointerEvent) => void; end: (event: PointerEvent) => void; cancel: () => void },
): () => void {
  let finished = false;
  const finish = (event?: PointerEvent) => {
    if (finished) return;
    finished = true;
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", end);
    target.removeEventListener("pointercancel", cancel);
    target.removeEventListener("lostpointercapture", cancel);
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
    if (event) handlers.end(event);
    else handlers.cancel();
  };
  const move = (event: PointerEvent) => { if (event.pointerId === pointerId) handlers.move(event); };
  const end = (event: PointerEvent) => { if (event.pointerId === pointerId) finish(event); };
  const cancel = (event: PointerEvent) => { if (event.pointerId === pointerId) finish(); };
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", end);
  target.addEventListener("pointercancel", cancel);
  target.addEventListener("lostpointercapture", cancel);
  try { target.setPointerCapture(pointerId); }
  catch { finish(); }
  return () => finish();
}
