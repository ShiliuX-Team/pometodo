import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { conciseSelectionShortcutMessage, selectionShortcutBlockMessage } from "./selectionShortcutPolicy";
import { selectionShortcutFeedback } from "./selectionShortcutPolicy";

describe("选中内容快捷整理拦截条件", () => {
  const permission = "使用选中内容快捷整理，需要在系统偏好设置 → 安全性与隐私 → 隐私 → 辅助功能中允许 PomeTodo；也可先复制内容再粘贴整理";

  it("浮球的辅助功能提示指向主面板，不截断授权路径", () => {
    expect(conciseSelectionShortcutMessage(permission)).toBe("需要辅助功能授权，请查看主面板");
  });

  it("主面板保留完整权限步骤并等待用户关闭", () => {
    const feedback = selectionShortcutFeedback(permission);
    expect(feedback.text).toBe(permission);
    expect(feedback.persistent).toBe(true);
    expect(selectionShortcutFeedback("快捷键注册失败，可能已被系统或其他程序占用")).toEqual({ tone: "error", text: "快捷键已被占用" });
  });

  it("设置页打开时仍允许从其他应用发起整理", () => {
    expect(selectionShortcutBlockMessage({ todoEditorOpen: false, todoBusy: false })).toBeNull();

    const appShell = readFileSync(fileURLToPath(new URL("./AppShell.tsx", import.meta.url)), "utf8");
    const guard = appShell.match(/const blockMessage = selectionShortcutBlockMessage\(\{([^}]*)\}\);/)?.[1] ?? "";
    expect(guard).toContain("todoEditorOpenRef.current");
    expect(guard).toContain("todoBusyRef.current");
    expect(guard).not.toContain("settingsOpen");
  });

  it("有待办编辑草稿时提示先保存或关闭", () => {
    expect(selectionShortcutBlockMessage({ todoEditorOpen: true, todoBusy: false })).toBe("请先保存或关闭待办");
  });

  it("待办保存或处理期间提示稍后再试", () => {
    expect(selectionShortcutBlockMessage({ todoEditorOpen: false, todoBusy: true })).toBe("正在处理，请稍后整理");
  });

  it("把错误提示收敛到右下角反馈条适合显示的短句", () => {
    expect(conciseSelectionShortcutMessage("快捷键注册失败，可能已被系统或其他程序占用：duplicate")).toBe("快捷键已被占用");
    expect(conciseSelectionShortcutMessage("选中的文字当前无法读取，因为剪贴板内容还没有准备好，请确认剪贴板后稍后重试")).toHaveLength(32);
  });
});
