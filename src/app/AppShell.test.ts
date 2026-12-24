import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { SettingsServices, SettingsSnapshot } from "../contracts/settings";
import { canInstallUpdate, createSettingsLeaveGate, leaveSettings, selectionShortcutOpenedFeedback, trackSettingsActivity } from "./AppShell";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const snapshot = {} as SettingsSnapshot;
const shellSource = readFileSync(fileURLToPath(new URL("./AppShell.tsx", import.meta.url)), "utf8");

describe("划词整理找回主窗口", () => {
  it('工具条更多设置进入独立划词页',()=>{
    const listener=shellSource.match(/listen\('pometodo-selection-open-settings',[^\n]*/)?.[0];
    expect(listener).toContain("target:'selectionCapture'");expect(listener).not.toContain("target:'smartArrange'");
  });
  it("阻止或失败提示只显窗，不发送切换任务与设置页的导航命令", () => {
    const reveal = shellSource.match(/const revealMainWindow = \(\) => \{([\s\S]*?)\n    \};/)?.[1];
    expect(reveal).toContain('invoke("pometodo_reveal_main")');
    expect(reveal).not.toContain("pometodo_open_main");
    expect(reveal).not.toContain("getCurrentWindow");
  });

  it("成功后等待原生显窗完成才交付草稿，避免绕开离屏恢复", () => {
    const success = shellSource.match(/setSettingsOpen\(false\);([\s\S]*?)setSelectionShortcutResult\(/)?.[1];
    expect(success).toContain('await invoke("pometodo_reveal_main")');
    expect(success).not.toContain("windowRef");
    expect(success).not.toContain("pometodo_open_main");
  });
});

describe("备用顶栏反馈图标", () => {
  it("有未读时使用与工作区共用的回复图标，已读恢复设置图标", () => {
    const button = shellSource.match(/<button ref=\{settingsButton\}[\s\S]*?<\/button>/)?.[0];
    expect(button).toContain('feedbackUnread ? <FeedbackReplyIcon size={18} /> : <Icon kind="settings" />');
    expect(button).not.toContain("feedback-unread-dot");
  });
  it("备用顶栏恢复置顶按钮，并在贴桌面时禁止矛盾切换", () => {
    const header = shellSource.match(/<header className="pome-titlebar"[\s\S]*?<\/header>/)?.[0];
    expect(header).toBeDefined();
    expect(header).toContain('<Icon kind="pin"');
    expect(header).toContain('aria-pressed={topmost}');
    expect(header).toContain('disabled={!info || savingPin || desktopPinned}');
  });
});

describe("选区整理草稿打开后的回执", () => {
  it("失败时保留内容并发送失败提示，不播报完成", () => {
    const delivery = { requestId: 7, result: { kind: "local" as const, draft: { note: "synthetic captured text" }, message: "服务暂不可用", failure: true } };
    expect(selectionShortcutOpenedFeedback(delivery, 7)).toEqual({ phase: "error", text: "整理未完成，内容已保留" });
  });

  it("普通结果维持完成回执，只回执匹配编号的草稿", () => {
    const delivery = { requestId: 7, result: { kind: "ai" as const, draft: { title: "虚构待办" } } };
    expect(selectionShortcutOpenedFeedback(delivery, 7)).toEqual({ phase: "complete", text: "好了！" });
    const local = { requestId: 7, result: { kind: "local" as const, draft: { attachmentPaths: ["synthetic-image"] }, message: "已保留附件" } };
    expect(selectionShortcutOpenedFeedback(local, 7)).toEqual({ phase: "complete", text: "好了！" });
    expect(selectionShortcutOpenedFeedback(delivery, 6)).toBeNull();
    expect(selectionShortcutOpenedFeedback(null, 7)).toBeNull();
  });
});
function settingsServices(overrides: Partial<SettingsServices> = {}): SettingsServices {
  return {
    load: vi.fn(async () => snapshot),
    update: vi.fn(async () => snapshot),
    renameCustomer: vi.fn(async () => snapshot),
    hideCustomer: vi.fn(async () => snapshot),
    renameCategory: vi.fn(async () => snapshot),
    setCategoryHidden: vi.fn(async () => snapshot),
    setCategoryColor: vi.fn(async () => snapshot),
    reorderCategories: vi.fn(async () => snapshot),
    deleteCategory: vi.fn(async () => snapshot),
    addCategory: vi.fn(async () => snapshot),
    saveApiKey: vi.fn(async () => snapshot),
    clearApiKey: vi.fn(async () => snapshot),
    chooseDirectory: vi.fn(async () => null),
    applyDirectoryChange: vi.fn(async () => ({ snapshot, message: "" })),
    exportBackup: vi.fn(async () => null),
    exportMarkdown: vi.fn(async () => null),
    backupNow: vi.fn(async () => "C:\fake\backups\auto-test.zip"),
    revealFolder: vi.fn(async () => undefined),
    openPublicRepo: vi.fn(async () => undefined),
    chooseBackupImport: vi.fn(async () => null),
    importBackup: vi.fn(async () => ({ snapshot, message: "" })),
    syncStatus: vi.fn(async () => ({ enabled: false, pendingPush: 0, lastPushAt: null })),
    syncNow: vi.fn(async () => ({ pushed: 0, conflicts: 0, pulled: 0, appliedRemote: 0, skipped: 0 })),
    ...overrides,
  };
}

describe("安装更新忙碌保护", () => {
  it("浮球或提醒写入正式数据后立即刷新主任务列表", () => {
    const dataChangedHandler = shellSource.match(/listen\("pometodo-data-changed", \(\) => \{([\s\S]*?)\n      \}\),/)?.[1];
    expect(dataChangedHandler).toContain("setRefreshRequest");
  });
  it("自动同步只在官方构建挂载，自带 Key 版本拿不到协调器", () => {
    expect(shellSource).toMatch(/createAutoSyncForMode\(service\.mode,/);
  });
  it("本机数据变化在刷新列表之外顺带触发自动上传", () => {
    const dataChangedHandler = shellSource.match(/listen\("pometodo-data-changed", \(\) => \{([\s\S]*?)\n      \}\),/)?.[1];
    expect(dataChangedHandler).toContain('request("local-change")');
  });
  it("启动、重新显示窗口、重新获得焦点各拉一次，可见时每 30 秒查一次远端", () => {
    const effect = shellSource.match(/const autoSyncRef = useRef[\s\S]*?\}, \[service\.mode, guardedSettingsServices\]\);/)?.[0];
    expect(effect).toBeDefined();
    // 协调器必须在效果里创建：放 useMemo 的话 StrictMode 双挂载会把唯一那台 dispose 掉。
    expect(effect).toContain("createAutoSyncForMode(service.mode");
    expect(effect).toContain('request("resume")');
    expect(effect).toContain('listen<boolean>("pometodo-main-visibility"');
    expect(effect).toContain("onFocusChanged");
    expect(effect).toContain("visible");
    expect(effect).toContain("AUTO_SYNC_POLL_MS");
    expect(shellSource).toContain("const AUTO_SYNC_POLL_MS = 30000");
    // 自动同步失败不许再静默：第一次失败要说一句、同一句不刷屏（30 秒一轮会刷满屏）、缓过来要补一句。
    expect(effect).toContain("onFailure(message)");
    expect(effect).toContain("if (lastFailure === message) return;");
    expect(effect).toContain("会自动重试");
    expect(effect).toContain("onSuccess(outcome)");
    expect(effect).toContain("自动同步已恢复");
    const cleanup = effect?.match(/return \(\) => \{([\s\S]*?)\};\s*\}, \[service\.mode/)?.[1];
    expect(cleanup).toContain("window.clearInterval(poll)");
    expect(cleanup).toContain("unlisten()");
    expect(cleanup).toContain("controller.dispose()");
    expect(cleanup).toContain("autoSyncRef.current = null");
  });
  it.each([
    "todoBusy", "todoEditorOpen", "todoLoginOpen", "accountBusy", "settingsBusy", "smartArrangeBusy", "themeSaving", "pinSaving", "installing",
  ] as const)("%s 活跃时禁止安装", blocker => {
    const state = {
      todoBusy: false, todoEditorOpen: false, todoLoginOpen: false, accountBusy: false,
      settingsBusy: false, smartArrangeBusy: false, themeSaving: false, pinSaving: false, installing: false,
      [blocker]: true,
    };
    expect(canInstallUpdate(state)).toBe(false);
  });

  it("没有草稿或请求进行时允许安装", () => {
    expect(canInstallUpdate({
      todoBusy: false, todoEditorOpen: false, todoLoginOpen: false, accountBusy: false,
      settingsBusy: false, smartArrangeBusy: false, themeSaving: false, pinSaving: false, installing: false,
    })).toBe(true);
  });

  it("设置写入从发起到落盘完成都上报忙碌", async () => {
    const saving = deferred<SettingsSnapshot>();
    const activity = vi.fn();
    const tracked = trackSettingsActivity(settingsServices({ update: vi.fn(() => saving.promise) }), activity);

    const request = tracked.update({ startWithWindows: true });
    expect(activity).toHaveBeenLastCalledWith(true);
    saving.resolve(snapshot);
    await request;
    expect(activity.mock.calls.map(call => call[0])).toEqual([true, false]);
  });

  it("排序与账号表单设置落盘后请求同步，写入失败不请求，无关设置不请求", async () => {
    const sync = vi.fn();
    const tracked = trackSettingsActivity(settingsServices(), vi.fn(), sync);
    await tracked.update({ todoSortOrder: "added" });
    expect(sync).toHaveBeenCalledTimes(1);
    await tracked.update({ theme: "dark" });
    expect(sync).toHaveBeenCalledTimes(1);
    const failing = trackSettingsActivity(settingsServices({ update: vi.fn(async () => { throw new Error("disk"); }) }), vi.fn(), sync);
    await expect(failing.update({ todoSortOrder: "due" })).rejects.toThrow("disk");
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("诊断导出对话框尚未结束时保持忙碌，取消后恢复", async () => {
    const exporting = deferred<{ message: string } | null>();
    const activity = vi.fn();
    const tracked = trackSettingsActivity(settingsServices({ exportDiagnostics: () => exporting.promise }), activity);
    expect(tracked.exportDiagnostics).toBeTypeOf("function");
    const request = tracked.exportDiagnostics!();
    expect(activity).toHaveBeenLastCalledWith(true);
    exporting.resolve(null);
    expect(await request).toBeNull();
    expect(activity.mock.calls.map(call => call[0])).toEqual([true, false]);
  });

  it("登录或付款等待都不再锁住设置页返回", () => {
    const closeSettings = vi.fn();
    const message = vi.fn();
    const blockers = {
      todoBusy: false, todoEditorOpen: false, todoLoginOpen: false, accountBusy: true,
      settingsBusy: false, smartArrangeBusy: false, themeSaving: false, pinSaving: false, installing: false,
    };

    expect(leaveSettings({ closeSettings })).toBe(true);
    expect(closeSettings).toHaveBeenCalledOnce();
    expect(canInstallUpdate(blockers)).toBe(false);
  });

  it("返回时关闭设置页", () => {
    const closeSettings = vi.fn();
    expect(leaveSettings({ closeSettings })).toBe(true);
    expect(closeSettings).toHaveBeenCalledOnce();
  });

  it("外部打开待办使用统一的返回门", () => {
    const closeSettings = vi.fn();
    const requestLeave = createSettingsLeaveGate({ closeSettings });
    expect(requestLeave()).toBe(true);
    expect(closeSettings).toHaveBeenCalledOnce();
  });


});
