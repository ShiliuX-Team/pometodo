import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import BackupSection from "./BackupSection";

function renderBackup(enabled: boolean, keep = 3, busy = false, frequency: "daily" | "weekly" = "daily") {
  return renderToStaticMarkup(<BackupSection
    busy={busy} autoBackupEnabled={enabled} autoBackupKeep={keep} lastAutoBackupAt={null}
    autoBackupFrequency={frequency} onAutoBackupFrequencyChange={() => undefined}
    onAutoBackupChange={() => undefined} onAutoBackupKeepChange={() => undefined}
    onBackupNow={() => undefined} onRevealFolder={() => undefined} onExport={() => undefined}
    importPreview={null} onImportPreviewChange={() => undefined}
    onChooseImport={() => undefined} onConfirmImport={() => undefined}
    locationSlot={<span>保存位置</span>}
  />);
}

describe("自动备份保留份数", () => {
  it("开启后显示所选份数，并说清清理发生在新备份成功后", () => {
    const html = renderBackup(true, 7);
    expect(html).toContain("自动备份保留份数");
    expect(html).toContain('aria-label="自动备份保留份数"');
    expect(html).toContain("7份");
    expect(html).toContain("只保留最新的7份；新备份成功后，自动删除更早的备份");
    expect(html).not.toContain("1GB");
  });
  it("频率和份数归于自动备份，保存位置在前，手动备份在后", () => {
    const html = renderBackup(true, 3, false, "weekly");
    expect(html).toContain('aria-label="自动备份频率"');
    expect(html).toContain("每周一次");
    expect(html).toContain('aria-label="自动备份设置"');
    expect(html.indexOf("保存位置")).toBeLessThan(html.indexOf("自动备份设置"));
    expect(html.indexOf("自动备份设置")).toBeLessThan(html.indexOf("手动备份与恢复"));
    expect(renderBackup(false)).not.toContain('aria-label="自动备份频率"');
  });
  it("份数说明明确表示保留数量而非删除数量", () => {
    for (let keep = 1; keep <= 10; keep++) {
      expect(renderBackup(true, keep)).toContain(`只保留最新的${keep}份`);
    }
  });
  it("关闭时隐藏份数设置，开启后默认显示3份", () => {
    expect(renderBackup(false)).not.toContain("自动备份保留份数");
    expect(renderBackup(true)).toContain("3份");
  });
  it("保存期间禁用份数选择", () => {
    expect(renderBackup(true, 3, true)).toMatch(/aria-label="自动备份保留份数"[^>]*disabled/);
  });
});
