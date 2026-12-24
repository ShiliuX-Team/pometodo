import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { readFileSync } from "node:fs";
import { hideMainPanel } from "./mainPanelVisibility";

beforeEach(() => vi.stubGlobal("window", {}));
afterEach(() => { clearMocks(); vi.unstubAllGlobals(); });

describe("Esc 收起面板到托盘", () => {
  it("隐藏当前主窗后广播不可见，不触发最小化或受退出偏好控制的 close", async () => {
    const calls: Array<{ command: string; args: unknown }> = [];
    mockWindows("main");
    mockIPC((command, args) => { calls.push({ command, args }); });
    await hideMainPanel();
    expect(calls).toEqual([
      { command: "plugin:window|hide", args: { label: "main" } },
      { command: "plugin:event|emit", args: { event: "pometodo-main-visibility", payload: false } },
    ]);
  });
  it("隐藏失败不广播成功，交回宿主显示错误", async () => {
    const calls: string[] = [];
    mockWindows("main");
    mockIPC(command => { calls.push(command); throw new Error("hide failed"); });
    await expect(hideMainPanel()).rejects.toThrow("hide failed");
    expect(calls).toEqual(["plugin:window|hide"]);
  });
  it("真实宿主 Esc 使用收起动作，保留顶栏最小化；hide 仅授予 main", () => {
    const shell = readFileSync(new URL("../app/AppShell.tsx", import.meta.url), "utf8");
    const escape = shell.slice(shell.indexOf("useLayoutEffect(() => installMainEscape"), shell.indexOf("/** 改层级"));
    expect(escape).toContain('windowAction("hide")');
    expect(shell).toContain('onMinimize: () => void windowAction("minimize")');
    const capability = JSON.parse(readFileSync(new URL("../../src-tauri/capabilities/main-hide.json", import.meta.url), "utf8"));
    expect(capability.windows).toEqual(["main"]);
    expect(capability.permissions).toEqual(["core:window:allow-hide"]);
  });
});
