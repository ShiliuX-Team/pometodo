import type { DirectoryChangePreview, DirectoryKind } from "../../../contracts/settings";
import { settingsTexts } from "../settingsTexts";
import { attachmentsSavedSeparately, formatDirectoryPath, formatDisplayPath } from "../settingsModel";
import ConfirmDialog from "./ConfirmDialog";
import SettingsRow from "./SettingsRow";

interface DirectorySectionProps {
  /** 旧资料尚未合并时为空，不能推断或自动迁移原来的两个位置。 */
  storageRoot?: string | null;
  dataDirectory: string;
  screenshotDirectory: string;
  dataDirectoryIsDefault: boolean;
  screenshotDirectoryIsDefault: boolean;
  busy: boolean;
  /** chooseDirectory 返回的预检结果；null 表示没有待确认的更换。 */
  preview: DirectoryChangePreview | null;
  onPreviewChange(preview: DirectoryChangePreview | null): void;
  onBrowse(kind: DirectoryKind): void;
  onConfirmApply(token: string): void;
  /** 在资源管理器里打开这个目录本身。 */
  onReveal(kind: DirectoryKind): void;
}

export default function DirectorySection({
  storageRoot,
  dataDirectory,
  screenshotDirectory,
  busy,
  preview,
  onPreviewChange,
  onBrowse,
  onConfirmApply,
  onReveal,
}: DirectorySectionProps) {
  const currentPath=storageRoot || dataDirectory;
  const separate=!storageRoot && attachmentsSavedSeparately(dataDirectory,screenshotDirectory);
  const pathLabel=(path:string) => (
    <span className="settings-directory-path" dir="rtl" title={formatDirectoryPath(path)}>
      {formatDisplayPath(path)}
    </span>
  );
  return (
    <div className="settings-stack settings-directory-list">
      <SettingsRow
        title={settingsTexts.dataHereTitle}
        hint={pathLabel(currentPath)}
        control={
          <div className="settings-button-row">
              <button className="settings-line-action" type="button" onClick={() => onReveal(storageRoot ? "storage" : "data")}>
                {settingsTexts.openFolder}
              </button>
            <button className="settings-line-action" type="button" disabled={busy} onClick={() => onBrowse("storage")}>
              {settingsTexts.browse}
            </button>
          </div>
        }
      />

      {separate && (
        <details className="settings-directory-details">
          <summary className="settings-line-action">
            {settingsTexts.storageDetails}
            <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="m4 6 4 4 4-4" /></svg>
          </summary>
          <SettingsRow title="数据" hint={pathLabel(dataDirectory)} control={
            <button className="settings-line-action" type="button" aria-label="打开数据文件夹" onClick={() => onReveal("data")}>{settingsTexts.openFolder}</button>
          } />
          <SettingsRow title="附件" hint={pathLabel(screenshotDirectory)} control={
            <button className="settings-line-action" type="button" aria-label="打开附件文件夹" onClick={() => onReveal("screenshots")}>{settingsTexts.openFolder}</button>
          } />
        </details>
      )}

      {preview && (
        <ConfirmDialog
          title={settingsTexts.directoryPreviewTitle}
          confirmLabel={settingsTexts.directoryPreviewConfirm}
          busy={busy}
          onConfirm={() => onConfirmApply(preview.token)}
          onCancel={() => onPreviewChange(null)}
        >
          <div className="settings-preview-list">
            <p className="settings-preview-row">
              <span className="settings-preview-label">来源</span>
              <span className="settings-preview-source">{formatDirectoryPath(preview.source)}</span>
            </p>
            <p className="settings-preview-row">
              <span className="settings-preview-label">目标</span>
              <span>{formatDirectoryPath(preview.destination)}</span>
            </p>
            {preview.message && <p className="settings-dialog-message">{preview.message}</p>}
          </div>
        </ConfirmDialog>
      )}
    </div>
  );
}
