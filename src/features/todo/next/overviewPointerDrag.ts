/**
 * 内部跨列移动采用 Pointer Events + body 悬浮层（机制参考 dnd-kit DragOverlay）。
 * 不进入系统 HTML5 拖放，避免 WebView2 的半透明影像；附件原生拖放保持独立。
 */
export function beginOverviewPointerDrag(
  event: PointerEvent,
  card: HTMLElement,
  root: HTMLElement,
  callbacks: {
    onStart(): void;
    onTarget(column: string | null): void;
    onEnd(): void;
    onDrop(column: string): void;
  },
): () => void {
  const pointerId = event.pointerId;
  const rect = card.getBoundingClientRect();
  const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  let point = { x: event.clientX, y: event.clientY };
  const origin = { ...point };
  let layer: HTMLDivElement | null = null;
  let preview: HTMLDivElement | null = null;
  let frame = 0;
  let lastFrame = 0;
  let ended = false;

  function targetAtPointer(): HTMLElement | null {
    const target = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>("[data-overview-column]");
    return target && root.contains(target) ? target : null;
  }

  function updateTarget() {
    const target = targetAtPointer();
    callbacks.onTarget(target?.dataset.overviewColumn ?? null);
    return target;
  }

  function movePreview() {
    if (!preview) return;
    const x = Math.max(8, Math.min(point.x - anchor.x, document.documentElement.clientWidth - rect.width - 8));
    const y = Math.max(8, Math.min(point.y - anchor.y, document.documentElement.clientHeight - rect.height - 8));
    preview.style.transform = `translate3d(${x}px,${y}px,0)`;
  }

  function autoScroll(time: number) {
    if (ended || !preview) return;
    if (!card.isConnected) { cleanup(); return; }
    const elapsed = lastFrame ? Math.min(32, time - lastFrame) : 16;
    lastFrame = time;
    // 参考 dnd-kit detectScrollIntent 的边缘／正交轴／滚动边界机制。
    // 我们只有看板与列列表两层滚动容器，横轴直接使用看板视口，不扫描整页祖先。
    const viewport = root.querySelector<HTMLElement>(".overview-board-viewport");
    if (viewport) {
      const bounds = viewport.getBoundingClientRect();
      if (point.y >= bounds.top && point.y <= bounds.bottom && point.x >= bounds.left && point.x <= bounds.right) {
        const edge = Math.min(48, bounds.width / 2);
        const direction = point.x < bounds.left + edge
          ? -Math.min(1, (bounds.left + edge - point.x) / edge)
          : point.x > bounds.right - edge ? Math.min(1, (point.x - bounds.right + edge) / edge) : 0;
        const maxScroll = viewport.scrollWidth - viewport.clientWidth;
        if ((direction < 0 && viewport.scrollLeft > 0) || (direction > 0 && viewport.scrollLeft < maxScroll)) {
          viewport.scrollLeft += direction * elapsed * .7;
        }
      }
    }
    // 滚动后重新命中，悬停列与松手落点都以当前可见位置为准。
    const target = updateTarget();
    const list = target?.querySelector<HTMLElement>(".overview-column-list");
    if (list) {
      const bounds = list.getBoundingClientRect();
      const edge = 48;
      const direction = point.y < bounds.top + edge
        ? -Math.min(1, (bounds.top + edge - point.y) / edge)
        : point.y > bounds.bottom - edge ? Math.min(1, (point.y - bounds.bottom + edge) / edge) : 0;
      list.scrollTop += direction * elapsed * .7;
    }
    frame = requestAnimationFrame(autoScroll);
  }

  function activate() {
    layer = document.createElement("div");
    layer.className = "pometodo-portal overview-drag-layer";
    layer.setAttribute("aria-hidden", "true");
    layer.inert = true;
    preview = document.createElement("div");
    preview.className = "workspace-overview overview-drag-preview";
    preview.style.width = `${rect.width}px`;
    const shell = document.createElement("div");
    shell.className = "overview-card-shell";
    const clone = card.cloneNode(true) as HTMLElement;
    clone.classList.remove("is-selected", "is-busy");
    clone.removeAttribute("data-task-id");
    for (const element of [clone, ...clone.querySelectorAll<HTMLElement>("[id], [tabindex], button, a, input, textarea, select")]) {
      element.removeAttribute("id");
      element.setAttribute("tabindex", "-1");
    }
    shell.appendChild(clone);
    preview.appendChild(shell);
    layer.appendChild(preview);
    document.body.appendChild(layer);
    movePreview();
    callbacks.onStart();
    frame = requestAnimationFrame(autoScroll);
  }

  function move(next: PointerEvent) {
    if (next.pointerId !== pointerId || ended) return;
    if (next.buttons === 0) { cleanup(); return; }
    next.preventDefault();
    point = { x: next.clientX, y: next.clientY };
    if (!preview && Math.hypot(point.x - origin.x, point.y - origin.y) >= 5) activate();
    movePreview();
    if (preview) updateTarget();
  }

  function finish(next: PointerEvent) {
    if (next.pointerId !== pointerId) return;
    point = { x: next.clientX, y: next.clientY };
    const target = preview ? targetAtPointer() : null;
    const column = target?.dataset.overviewColumn;
    cleanup();
    if (column) callbacks.onDrop(column);
  }

  function cancel(next: PointerEvent) { if (next.pointerId === pointerId) cleanup(); }
  function escape(next: KeyboardEvent) {
    if (next.key === "Escape") { next.preventDefault(); cleanup(); }
  }
  function cleanup() {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(frame);
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", finish);
    document.removeEventListener("pointercancel", cancel);
    document.body.removeEventListener("lostpointercapture", cancel);
    document.removeEventListener("keydown", escape, true);
    window.removeEventListener("blur", cleanup);
    if (document.body.hasPointerCapture(pointerId)) document.body.releasePointerCapture(pointerId);
    layer?.remove();
    callbacks.onEnd();
  }

  // 由稳定的 body 捕获，源卡片滚出视区也能可靠结束；命中始终按实际坐标判断。
  document.body.setPointerCapture(pointerId);
  document.addEventListener("pointermove", move, { passive: false });
  document.addEventListener("pointerup", finish);
  document.addEventListener("pointercancel", cancel);
  document.body.addEventListener("lostpointercapture", cancel);
  document.addEventListener("keydown", escape, true);
  window.addEventListener("blur", cleanup);
  return cleanup;
}
