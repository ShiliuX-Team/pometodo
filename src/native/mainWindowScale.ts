import { getCurrentWindow, currentMonitor, LogicalSize, PhysicalPosition } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { createInterfaceScaleController, INTERFACE_SCALE_SETTLED_EVENT, type ScaleStorage } from "../app/interfaceScale";
import { waitForWindowRestore } from "../features/todo/windowTransition";

function localScaleStorage(): ScaleStorage | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

export const mainWindowScale = createInterfaceScaleController({
  async getSize() {
    const target = getCurrentWindow();
    const size = (await target.innerSize()).toLogical(await target.scaleFactor());
    return { width: size.width, height: size.height };
  },
  setSize: size => getCurrentWindow().setSize(new LogicalSize(size.width, size.height)),
  setMinSize: size => getCurrentWindow().setMinSize(new LogicalSize(size.width, size.height)),
  setMaxSize: size => getCurrentWindow().setMaxSize(new LogicalSize(size.width, size.height)),
  setZoom: scale => getCurrentWebview().setZoom(scale),
  async fitPosition() {
    const target = getCurrentWindow();
    const monitor = await currentMonitor();
    if (!monitor) return;
    const position = await target.outerPosition();
    const size = await target.outerSize();
    const area = monitor.workArea;
    const x = Math.max(area.position.x, Math.min(position.x, area.position.x + Math.max(0, area.size.width - size.width)));
    const y = Math.max(area.position.y, Math.min(position.y, area.position.y + Math.max(0, area.size.height - size.height)));
    if (x !== position.x || y !== position.y) await target.setPosition(new PhysicalPosition(x, y));
  },
  async getWorkArea() {
    const monitor = await currentMonitor();
    if (!monitor || !(monitor.scaleFactor > 0)) return null;
    return { width: monitor.workArea.size.width / monitor.scaleFactor, height: monitor.workArea.size.height / monitor.scaleFactor };
  },
  restore: () => waitForWindowRestore(getCurrentWindow()),
  async settle(expected) {
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise<void>(resolve => globalThis.setTimeout(resolve, 16));
      if (Math.abs(window.innerWidth - expected.width) <= 3 && Math.abs(window.innerHeight - expected.height) <= 3) return;
    }
    throw new Error("界面缩放未生效");
  },
}, localScaleStorage());

let wasBusy = false;
mainWindowScale.subscribe(() => {
  const busy = mainWindowScale.getSnapshot().busy;
  if (wasBusy && !busy && typeof window !== "undefined") window.dispatchEvent(new Event(INTERFACE_SCALE_SETTLED_EVENT));
  wasBusy = busy;
});
