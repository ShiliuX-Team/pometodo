import type { ReactNode } from "react";
import type { BackupImportPreview } from "../../../contracts/settings";
import { formatBackupTime } from "../settingsModel";
import { settingsTexts } from "../settingsTexts";
import ConfirmDialog from "./ConfirmDialog";
import SettingsRow from "./SettingsRow";
import ToggleSwitch from "./ToggleSwitch";
import { TimePart } from "../../todo/next/TimePart";

interface BackupSectionProps {
  busy: boolean;
  /** 上次自动备份时间（程序写入）；null 表示还没备份过。 */
  lastAutoBackupAt: string | null;
  autoBackupEnabled: boolean;
  autoBackupKeep?: number;
  autoBackupFrequency?: "daily" | "weekly";
  onAutoBackupChange(enabled: boolean): void;
  onAutoBackupKeepChange(keep: number): void;
  onAutoBackupFrequencyChange(frequency: "daily" | "weekly"): void;
  onBackupNow(): void;
  onRevealFolder(target: "data" | "backups"): void;
  onExport(): void;
  /** chooseBackupImport 返回的预检结果；null 表示没有待确认的导入。 */
  importPreview: BackupImportPreview | null;
  onImportPreviewChange(preview: BackupImportPreview | null): void;
  onChooseImport(): void;
  onConfirmImport(token: string): void;
  /** 统一保存位置。 */
  locationSlot?: ReactNode;
}

/**
 * 数据与备份：只回答「会不会丢、怎么拿回来」。
 * 一行一个标题一句短说明；完整文件说明放在备份包和保存目录里。
 */
export default function BackupSection({
  busy,
  lastAutoBackupAt,
  autoBackupEnabled,
  autoBackupKeep = 3,
  autoBackupFrequency = "daily",
  onAutoBackupChange,
  onAutoBackupKeepChange,
  onAutoBackupFrequencyChange,
  onBackupNow,
  onRevealFolder,
  onExport,
  importPreview,
  onImportPreviewChange,
  onChooseImport,
  onConfirmImport,
  locationSlot,
}: BackupSectionProps) {
  const lastBackup = formatBackupTime(lastAutoBackupAt);
  return (
    <div className="settings-stack settings-backup-block">
      {locationSlot}
      <div className="settings-auto-backup-group" role="group" aria-label="自动备份设置">
        <SettingsRow
          title={settingsTexts.autoBackupTitle}
          hint={lastBackup ? `上次 ${lastBackup}` : "还没备份过"}
          control={
            <div className="settings-button-row">
              <button className="settings-line-action" type="button" disabled={busy} onClick={onBackupNow}>
                {settingsTexts.backupNow}
              </button>
              <ToggleSwitch label={settingsTexts.autoBackupTitle} checked={autoBackupEnabled} disabled={busy} onToggle={onAutoBackupChange} />
            </div>
          }
        />
        {autoBackupEnabled && (
          <>
            <SettingsRow
              title="备份频率"
              hint="软件运行时执行"
              control={
                <div className="settings-backup-frequency">
                  <TimePart
                    value={autoBackupFrequency === "weekly" ? "每周一次" : "每天一次"}
                    options={["每天一次", "每周一次"]} ariaLabel="自动备份频率" disabled={busy}
                    onChange={(next) => onAutoBackupFrequencyChange(next === "每周一次" ? "weekly" : "daily")}
                  />
                </div>
              }
            />
            <SettingsRow
              title={settingsTexts.autoBackupKeepTitle}
              hint={settingsTexts.autoBackupKeepHint(autoBackupKeep)}
              control={
                <TimePart
                  value={`${autoBackupKeep}份`} options={Array.from({ length: 10 }, (_, index) => `${index + 1}份`)}
                  ariaLabel="自动备份保留份数" disabled={busy}
                  onChange={(next) => onAutoBackupKeepChange(Number.parseInt(next, 10))}
                />
              }
            />
          </>
        )}
      </div>
      <SettingsRow
        title={settingsTexts.porterTitle}
        hint={settingsTexts.porterHint}
        control={
          <div className="settings-button-row">
            <button className="settings-line-action" type="button" disabled={busy} onClick={onExport}>
              {settingsTexts.exportOne}
            </button>
            <button className="settings-line-action" type="button" disabled={busy} onClick={onChooseImport}>
              {settingsTexts.importBackup}
            </button>
          </div>
        }
      />
      {importPreview && (
        <ConfirmDialog
          title={settingsTexts.importPreviewTitle}
          confirmLabel={settingsTexts.importPreviewConfirm}
          danger
          busy={busy}
          onConfirm={() => onConfirmImport(importPreview.token)}
          onCancel={() => onImportPreviewChange(null)}
        >
          <div className="settings-preview-list">
            <p className="settings-preview-row">
              <span className="settings-preview-label">文件</span>
              <span>{importPreview.fileName}</span>
            </p>
            <p className="settings-preview-row">
              <span className="settings-preview-label">任务</span>
              <span>{importPreview.taskCount} 条</span>
            </p>
            <p className="settings-preview-row">
              <span className="settings-preview-label">附件</span>
              <span>{importPreview.attachmentCount} 个</span>
            </p>
            {(importPreview.missingAttachmentCount ?? 0) > 0 && (
              <p className="settings-dialog-message" role="alert">
                {importPreview.missingAttachmentCount} 个附件未包含在此备份中，恢复后仍会缺失；详见压缩包内的“缺失附件清单.txt”。
              </p>
            )}
            {importPreview.message && <p className="settings-dialog-message">{importPreview.message}</p>}
            <p className="settings-dialog-message">{settingsTexts.importPreviewMessage}</p>
          </div>
        </ConfirmDialog>
      )}

    </div>
  );
}
