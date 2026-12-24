import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PANEL_LAST_PAGE_STORAGE_KEY, readPanelLastPages, resolvePanelPage, writePanelLastPage } from "./panelLastPage";

function memory(): Pick<Storage, "getItem" | "setItem"> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); } };
}
const all = () => true;

describe("双击浮球回到上次那一页", () => {
  it("第一次打开（没有记录）：工作台 → 总览，快捷面板 → 今日", () => {
    expect(resolvePanelPage("workbench", undefined, all)).toBe("overview");
    expect(resolvePanelPage("quick", undefined, all)).toBe("today");
  });
  it("两种形态各记各的，存进本机存储（重启后读得回来）", () => {
    const storage = memory();
    writePanelLastPage(storage, "workbench", "completed");
    writePanelLastPage(storage, "quick", "in-progress");
    expect(JSON.parse(storage.data.get(PANEL_LAST_PAGE_STORAGE_KEY)!)).toEqual({ workbench: "completed", quick: "in-progress" });
    const pages = readPanelLastPages(storage);
    expect(resolvePanelPage("workbench", pages.workbench, all)).toBe("completed");
    expect(resolvePanelPage("quick", pages.quick, all)).toBe("in-progress");
    writePanelLastPage(storage, "workbench", "overview");
    expect(readPanelLastPages(storage)).toEqual({ workbench: "overview", quick: "in-progress" });
  });
  it("记下的页已不存在（被隐藏、或快捷面板没有总览）就回默认页", () => {
    expect(resolvePanelPage("quick", "completed", (view) => view !== "completed")).toBe("today");
    expect(resolvePanelPage("workbench", "waiting", () => false)).toBe("overview");
    expect(resolvePanelPage("quick", "overview", all)).toBe("today");
  });
  it("存储里是坏数据或未知页名：当作没有记录", () => {
    const storage = memory();
    storage.setItem(PANEL_LAST_PAGE_STORAGE_KEY, "{oops");
    expect(readPanelLastPages(storage)).toEqual({});
    storage.setItem(PANEL_LAST_PAGE_STORAGE_KEY, JSON.stringify({ workbench: "nope", quick: "overview" }));
    expect(readPanelLastPages(storage)).toEqual({});
    expect(readPanelLastPages(null)).toEqual({});
  });
  it("只有双击浮球走这条路：原生带 restore，宿主转给待办页，其余入口仍是原来的 pending", () => {
    const rust = readFileSync(new URL("../../../src-tauri/src/floating.rs", import.meta.url), "utf8");
    expect(rust).toContain("open_main_with(app, None, false, true, None)");
    expect(rust).toContain("let pending = task_id.is_none() && !settings && !restore;");
    const shell = readFileSync(new URL("../../app/AppShell.tsx", import.meta.url), "utf8");
    expect(shell).toContain("else if (payload.restore) setRestoreRequest(payload.requestId);");
    expect(shell).toContain("restoreRequest={restoreRequest}");
    const page = readFileSync(new URL("./TodoPage.tsx", import.meta.url), "utf8");
    expect(page).toContain("resolvePanelPage(displayMode, saved, exists)");
    expect(page).toContain("writePanelLastPage(todoHintStorage(), displayMode, showOverview ? \"overview\" : activeView)");
  });
});
