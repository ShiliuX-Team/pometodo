export type BallCenter = { x: number; y: number };
export type FloatingGeometry = BallCenter & {
  viewportWidth: number; viewportHeight: number;
  overlay: { x: number; y: number; width: number; height: number } | null;
};
/** 贴边隐藏缩进去的那条边：左、右，或屏幕顶部（2026-10-10 加顶部）。 */
export type DockSide = "left" | "right" | "top";
type Dock = DockSide | null;

/** 画面中的按钮是几何来源；缩回时保留探头向屏内的既有可抓范围。 */
export function floatingBallHitCenter(
  box: { left: number; top: number; width: number; height: number },
  dock: Dock, peekOut: boolean, viewportWidth: number, dockPeek: number,
): BallCenter {
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  if (peekOut || !dock) return { x, y };
  if (dock === "top") return { x, y: Math.max(dockPeek, y) };
  return { x: dock === "left" ? Math.max(dockPeek, x) : Math.min(viewportWidth - dockPeek, x), y };
}

/** 至多一条 IPC 在途，后续只读取最新画面；成功应答后才记为已同步。 */
export function createFloatingGeometrySync(
  read: () => FloatingGeometry,
  send: (geometry: FloatingGeometry) => Promise<unknown>,
  onError: () => void,
) {
  let disposed = false, sending = false, pending = false, forced = false;
  let confirmed: FloatingGeometry | null = null;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;
  const flush = async () => {
    if (disposed || sending || retry !== null || !pending) return;
    pending = false;
    const center = read(), force = forced;
    forced = false;
    if (!force && confirmed && sameFloatingGeometry(confirmed, center)) return;
    sending = true;
    try {
      await send(center);
      if (disposed) return;
      confirmed = center;
      failures = 0;
    } catch {
      if (disposed) return;
      // 失败的应答不能证明原生侧是否已执行；重新测量，不能沿用旧坐标或旧缓存。
      confirmed = null;
      failures += 1;
      if (failures <= 2) {
        retry = setTimeout(() => {
          retry = null;
          pending = true;
          void flush();
        }, failures * 80);
      } else {
        pending = false;
        onError();
      }
    } finally {
      sending = false;
      if (!disposed && pending && retry === null) void flush();
    }
  };
  return {
    report(force = false) {
      if (disposed) return;
      if (failures > 2) failures = 0; // 下一次真实几何事件可以重新建立同步。
      pending = true;
      forced ||= force;
      void flush();
    },
    dispose() {
      disposed = true;
      if (retry !== null) clearTimeout(retry);
    },
  };
}

function sameFloatingGeometry(a: FloatingGeometry, b: FloatingGeometry) {
  return a.x === b.x && a.y === b.y && a.viewportWidth === b.viewportWidth && a.viewportHeight === b.viewportHeight
    && (a.overlay === b.overlay || (a.overlay !== null && b.overlay !== null
      && a.overlay.x === b.overlay.x && a.overlay.y === b.overlay.y
      && a.overlay.width === b.overlay.width && a.overlay.height === b.overlay.height));
}

/** 只在位置提交、尺寸变化或实际 CSS 过渡时测量；静止时没有前端轮询。 */
export function watchFloatingBallGeometry(
  element: HTMLElement, read: () => FloatingGeometry,
  send: (geometry: FloatingGeometry) => Promise<unknown>, onError: () => void,
) {
  const sync = createFloatingGeometrySync(read, send, onError);
  const transitions = new Set<string>();
  let frame: number | null = null;
  const report = () => {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      sync.report();
      if (transitions.size) report();
    });
  };
  const transition = (event: TransitionEvent) => {
    if (event.target !== element || !["left", "top"].includes(event.propertyName)) return;
    if (event.type === "transitionrun") transitions.add(event.propertyName);
    else transitions.delete(event.propertyName);
    report();
  };
  const resync = () => { sync.report(true); report(); };
  const observer = new ResizeObserver(resync);
  observer.observe(element);
  element.addEventListener("transitionrun", transition);
  element.addEventListener("transitionend", transition);
  element.addEventListener("transitioncancel", transition);
  window.addEventListener("resize", resync);
  window.addEventListener("focus", resync);
  sync.report(true);
  return {
    report,
    dispose() {
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
      element.removeEventListener("transitionrun", transition);
      element.removeEventListener("transitionend", transition);
      element.removeEventListener("transitioncancel", transition);
      window.removeEventListener("resize", resync);
      window.removeEventListener("focus", resync);
      sync.dispose();
    },
  };
}
