import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const configPath = fileURLToPath(new URL("../../src-tauri/tauri.conf.json", import.meta.url));
const libPath = fileURLToPath(new URL("../../src-tauri/src/lib.rs", import.meta.url));

describe("PomeTodo 桌面名称", () => {
  it("窗口标题和托盘提示只显示产品名", () => {
    const config = JSON.parse(readFileSync(configPath, "utf8")) as { app: { windows: Array<{ title: string }> } };
    // 作者 09-24 定：窗口标题不参与显示（顶栏只有那颗工作台／快捷面板切换的 logo），
    // 所以这里保持 PomeTodo，不加「泡沫清单」等任何名称后缀。
    expect(config.app.windows[0]?.title).toBe("PomeTodo Community Preview");
    expect(config.app.windows[0]?.title).not.toContain("待办");
    const lib = readFileSync(libPath, "utf8");
    expect(lib).toContain('.tooltip("PomeTodo Community Preview")');
    expect(lib).not.toContain("PomeTodo 待办");
  });
});
