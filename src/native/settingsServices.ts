import type { SettingsServices, SyncOutcomeInfo } from "../contracts/settings";
import { nativeError, type InvokeCommand } from "./todoServices";
import { exportClientDiagnostics } from "../app/clientDiagnostics";

export function createSettingsServices(invoke: InvokeCommand): SettingsServices {
  async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    try { return await invoke<T>(command, args); }
    catch (error) { throw nativeError(error); }
  }
  let syncInFlight: Promise<SyncOutcomeInfo> | null = null;
  return {
    load: () => call("pometodo_settings_load"),
    update: (patch) => call("pometodo_settings_update", { patch }),
    renameCustomer: (originalName, displayName) => call("pometodo_customer_rename", { originalName, displayName }),
    hideCustomer: (originalName) => call("pometodo_customer_hide", { originalName }),
    renameCategory: (originalName, displayName) => call("pometodo_category_rename", { originalName, displayName }),
    setCategoryHidden: (originalName, hidden) => call("pometodo_category_hide", { originalName, hidden }),
    setCategoryColor: (originalName, color) => call("pometodo_category_color", { originalName, color }),
    reorderCategories: (order) => call("pometodo_category_reorder", { order }),
    addCategory: (name) => call("pometodo_category_add", { name }),
    deleteCategory: (originalName) => call("pometodo_category_delete", { originalName }),
    saveApiKey: (provider, key) => call("pometodo_key_save", { provider, key }),
    clearApiKey: (provider) => call("pometodo_key_clear", { provider }),
    chooseDirectory: (kind) => call("pometodo_choose_directory", { kind }),
    applyDirectoryChange: (token) => call("pometodo_apply_directory", { token }),
    exportBackup: () => call("pometodo_export_backup"),
    exportMarkdown: () => call("pometodo_export_markdown"),
    exportDiagnostics: () => exportClientDiagnostics(invoke),
    backupNow: () => call("pometodo_backup_now"),
    revealFolder: (target) => call("pometodo_reveal_folder", { target }),
    openPublicRepo: () => call("pometodo_open_public_repo"),
    chooseBackupImport: () => call("pometodo_choose_backup_import"),
    importBackup: (token) => call("pometodo_import_backup", { token }),
    syncStatus: () => call("pometodo_sync_status"),
    // 自动触发与手动「立即同步」会撞在同一帧：共用这一轮在途请求，本轮结束后才允许下一轮。
    syncNow: () => {
      if (!syncInFlight) {
        syncInFlight = call<SyncOutcomeInfo>("pometodo_sync_now").finally(() => { syncInFlight = null; });
      }
      return syncInFlight;
    },
  };
}
