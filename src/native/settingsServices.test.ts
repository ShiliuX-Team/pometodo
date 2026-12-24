import { describe, expect, it, vi } from "vitest";
import type { SyncOutcomeInfo } from "../contracts/settings";
import { createSettingsServices } from "./settingsServices";
import type { InvokeCommand } from "./todoServices";

describe("原生设置接口", () => {
  it("取消文件选择保持 null，确认只传原生预检 token", async () => {
    const invoke = vi.fn().mockResolvedValue(null);
    const services = createSettingsServices(invoke);
    expect(await services.chooseDirectory("screenshots")).toBeNull();
    expect(invoke).toHaveBeenLastCalledWith("pometodo_choose_directory", { kind: "screenshots" });
    await services.applyDirectoryChange("native-preview");
    expect(invoke).toHaveBeenLastCalledWith("pometodo_apply_directory", { token: "native-preview" });
    await services.importBackup("backup-preview");
    expect(invoke).toHaveBeenLastCalledWith("pometodo_import_backup", { token: "backup-preview" });
    await services.exportMarkdown();
    expect(invoke).toHaveBeenLastCalledWith("pometodo_export_markdown", undefined);
  });
  it("将原生错误作为可读失败返回，不伪装保存成功", async () => {
    const services = createSettingsServices(vi.fn().mockRejectedValue("磁盘空间不足"));
    await expect(services.update({ dailyReminderTime: "10:20" })).rejects.toThrow("磁盘空间不足");
  });

  it("同步进行中时复用同一次原生命令，结束后允许下一轮", async () => {
    const outcome: SyncOutcomeInfo = { pushed: 1, pulled: 1, appliedRemote: 1, conflicts: 0, skipped: 0 };
    let release!: (value: SyncOutcomeInfo) => void;
    const gate = new Promise<SyncOutcomeInfo>((resolve) => { release = resolve; });
    let calls = 0;
    const invoke: InvokeCommand = async <T>() => { calls += 1; return await gate as T; };
    const services = createSettingsServices(invoke);
    const first = services.syncNow();
    const second = services.syncNow();
    expect(calls).toBe(1);
    release(outcome);
    expect(await Promise.all([first, second])).toEqual([outcome, outcome]);
    await services.syncNow();
    expect(calls).toBe(2);
  });

  it("同步失败时不吞掉原因，每个等待方都收到同一个失败，下一轮可重新发起", async () => {
    const outcome: SyncOutcomeInfo = { pushed: 0, pulled: 0, appliedRemote: 0, conflicts: 0, skipped: 0 };
    let calls = 0;
    const invoke: InvokeCommand = async <T>() => {
      calls += 1;
      if (calls === 1) throw "网络已断开";
      return outcome as T;
    };
    const services = createSettingsServices(invoke);
    const first = services.syncNow();
    const second = services.syncNow();
    await expect(first).rejects.toThrow("网络已断开");
    await expect(second).rejects.toThrow("网络已断开");
    expect(calls).toBe(1);
    expect(await services.syncNow()).toEqual(outcome);
    expect(calls).toBe(2);
  });
});
