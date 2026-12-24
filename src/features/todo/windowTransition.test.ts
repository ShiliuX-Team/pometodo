import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { waitForWindowRestore } from "./windowTransition";

describe("原生窗口还原等待", () => {
  it("原生配置允许主窗口取消最大化，且不会把新权限授予其他窗口或远程页面", () => {
    const directory = resolve(process.cwd(), "src-tauri/capabilities");
    const capabilities = readdirSync(directory).filter((name) => name.endsWith(".json"))
      .map((name) => JSON.parse(readFileSync(resolve(directory, name), "utf8")) as {
        windows: string[]; permissions: string[]; remote?: unknown;
      });
    const grants = capabilities.filter((capability) => capability.permissions.includes("core:window:allow-unmaximize"));
    expect(grants.length).toBeGreaterThan(0);
    expect(grants.every((capability) => capability.windows.length === 1 && capability.windows[0] === "main" && !capability.remote)).toBe(true);
  });

  it("最大化窗口退出后会等待原生状态真正变成还原", async () => {
    const states = [true, true, false];
    const windowRef = {
      isMaximized: vi.fn(async () => states.shift() ?? false),
      unmaximize: vi.fn(async () => undefined),
    };

    await expect(waitForWindowRestore(windowRef, { delayMs: 0, attempts: 3 })).resolves.toBe(true);
    expect(windowRef.unmaximize).toHaveBeenCalledOnce();
    expect(windowRef.isMaximized).toHaveBeenCalledTimes(3);
  });

  it("原生窗口始终没有还原时返回失败", async () => {
    const windowRef = {
      isMaximized: vi.fn(async () => true),
      unmaximize: vi.fn(async () => undefined),
    };

    await expect(waitForWindowRestore(windowRef, { delayMs: 0, attempts: 2 })).resolves.toBe(false);
    expect(windowRef.unmaximize).toHaveBeenCalledOnce();
  });
});
