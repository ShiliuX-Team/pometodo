import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { IDLE, POMODORO_STORE_KEY, save, startFocus } from "./pomodoro";
import { ContextMenu } from "./ContextMenu";

const state = vi.hoisted(() => ({ snapshot: {} as Record<string, unknown>, calls: 0 }));
vi.mock("react", async importOriginal => ({
  ...await importOriginal<typeof import("react")>(),
  useState: () => [state.calls++ === 0 ? state.snapshot : null, vi.fn()],
}));

beforeEach(() => {
  state.calls = 0;
  state.snapshot = { id: 1, floating: true, mainVisible: true, floatingEnabled: true, theme: "light", pinnedToDesktop: false, xiaomo: false };
  vi.stubGlobal("window", { localStorage: { getItem: () => null } });
});
afterEach(() => vi.unstubAllGlobals());

describe("浮球菜单共用番茄钟", () => {
  it("经典空闲菜单提供开始专注", () => {
    const html = renderToStaticMarkup(<ContextMenu />);
    expect(html).toContain(">开始专注</button>");
    expect(html).not.toContain(">退出专注</button>");
  });
  it("经典计时中读取共用记录，提供暂停和退出专注", () => {
    const storage = new Map([[POMODORO_STORE_KEY, save(startFocus(IDLE, Date.now(), 25))]]);
    vi.stubGlobal("window", { localStorage: { getItem: (key: string) => storage.get(key) ?? null } });
    const html = renderToStaticMarkup(<ContextMenu />);
    expect(html).toContain(">暂停</button>");
    expect(html).toContain(">退出专注</button>");
  });
  it("托盘仍只提供托盘操作", () => {
    state.snapshot.floating = false;
    const html = renderToStaticMarkup(<ContextMenu />);
    expect(html).not.toContain("专注");
    expect(html).toContain(">退出应用</button>");
  });
});
