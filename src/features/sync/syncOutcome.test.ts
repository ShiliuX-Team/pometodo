import { describe, expect, it } from "vitest";
import type { SyncOutcomeInfo } from "../../contracts/settings";
import { syncOutcomeText } from "./syncOutcome";

function outcome(overrides: Partial<SyncOutcomeInfo> = {}): SyncOutcomeInfo {
  return { pushed: 0, pulled: 0, appliedRemote: 0, conflicts: 0, skipped: 0, ...overrides };
}

describe("同步结果那句（三态）", () => {
  it("重复冲突保留本机内容时不声称全部采用另一端", () => {
    const text = syncOutcomeText("同步完成", outcome({
      conflicts: 2,
      repeatWarning: "重复任务的云端状态已变化，相关内容已保护；请检查后再操作",
    }));
    expect(text).toContain("2 条冲突");
    expect(text).toContain("相关内容已保护");
    expect(text).not.toContain("以另一端为准");
  });
  it("云端不支持重复时区分已保留本机和未完成云同步", () => {
    expect(syncOutcomeText("同步完成", outcome({ repeatWarning: "重复设置尚未同步，本机内容已保留" })))
      .toContain("重复设置尚未同步，本机内容已保留");
  });
  it("云端未支持步骤时说明本机步骤已保留",()=>{
    expect(syncOutcomeText("同步完成",{...outcome(),stepsWarning:"步骤尚未同步，本机内容已保留"} as SyncOutcomeInfo)).toContain("步骤尚未同步，本机内容已保留");
  });
  it("导航未成功时明确区分任务同步，不能宣称全部成功", () => {
    expect(syncOutcomeText("同步完成", outcome({ navigationWarning: "导航设置尚未同步" } as Partial<SyncOutcomeInfo>)))
      .toContain("导航设置尚未同步");
  });
  it("只有导航变化时也报告变化", () => {
    expect(syncOutcomeText("同步完成", outcome({ navigationChanged: true } as Partial<SyncOutcomeInfo>)))
      .toBe("同步完成，导航已同步");
  });
  it("什么都没动过就直说无变化，不报一串 0", () => {
    expect(syncOutcomeText("已开启自动同步", outcome())).toBe("已开启自动同步，数据无变化");
    expect(syncOutcomeText("自动同步已恢复", outcome({ appliedRemote: 4, skipped: 2 }))).toBe("自动同步已恢复，数据无变化");
  });

  it("真有条数才报数，单边有动静也报", () => {
    expect(syncOutcomeText("已开启自动同步", outcome({ pushed: 26, pulled: 3 }))).toBe("已开启自动同步：上传 26 条，接收 3 条");
    expect(syncOutcomeText("自动同步已恢复", outcome({ pushed: 1 }))).toBe("自动同步已恢复：上传 1 条，接收 0 条");
  });

  it("有冲突时把「以另一端为准」带上，别让人以为两边都在", () => {
    expect(syncOutcomeText("自动同步已恢复", outcome({ pulled: 2, conflicts: 1 })))
      .toBe("自动同步已恢复：上传 0 条，接收 2 条，1 条冲突以另一端为准");
  });
});
