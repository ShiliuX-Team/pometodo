export type FloatingClickSettings = { enabled: boolean; intervalMs: number; width: number; height: number };

/** 兼顾单击手感；系统设置更快时仍沿用更快的判定时间。 */
export const floatingClickInterval = (systemIntervalMs: number) => Math.min(250, systemIntervalMs);

type Point = { x: number; y: number };

/** 单击先待定；第二次按下及时到达后，由松手完成双击。拖动等中断由调用方取消。 */
export function createFloatingClickGesture(actions: { single: () => void; double: () => void }) {
  let settings: FloatingClickSettings = { enabled: true, intervalMs: 500, width: 4, height: 4 };
  let pending: { point: Point; startedAt: number; secondPressed: boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stopTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const cancel = () => {
    stopTimer();
    pending = null;
  };
  const settleSingle = () => {
    const hadPending = pending !== null;
    cancel();
    if (hadPending) actions.single();
  };
  const inside = (point: Point) => pending !== null
    && Math.abs(point.x - pending.point.x) <= settings.width / 2
    && Math.abs(point.y - pending.point.y) <= settings.height / 2;
  const timely = () => pending !== null && Date.now() - pending.startedAt <= settings.intervalMs;

  return {
    configure(next: FloatingClickSettings) {
      if (settings.enabled === next.enabled && settings.intervalMs === next.intervalMs
        && settings.width === next.width && settings.height === next.height) return;
      cancel();
      settings = { ...next };
    },
    press(point: Point) {
      if (!settings.enabled || !pending) return;
      if (timely() && inside(point)) {
        stopTimer();
        pending.secondPressed = true;
      } else {
        settleSingle();
      }
    },
    click(point: Point & { keyboard?: boolean }) {
      if (!settings.enabled || point.keyboard) {
        settleSingle();
        actions.single();
        return;
      }
      if (pending) {
        if (inside(point) && (pending.secondPressed || timely())) {
          cancel();
          actions.double();
          return;
        }
        settleSingle();
      }
      const candidate = { point: { x: point.x, y: point.y }, startedAt: Date.now(), secondPressed: false };
      pending = candidate;
      timer = setTimeout(() => {
        if (pending === candidate) settleSingle();
      }, settings.intervalMs);
    },
    cancel,
  };
}
