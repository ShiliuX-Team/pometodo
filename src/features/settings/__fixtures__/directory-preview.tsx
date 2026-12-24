/** 仅隔离回归：全部虚构资料，无原生调用、账户或本机文件读取。 */
import { createRoot } from "react-dom/client";
import "../../../app/theme.css";
import "../../../app/shell.css";
import "../../todo/next/workspace.css";
import "../../todo/next/workspace-extra.css";
import SettingsPage from "../SettingsPage";
import type { SettingsServices, SettingsSnapshot } from "../../../contracts/settings";

const snapshot: SettingsSnapshot = {
  settings: { theme: "light", panelOpacity: 100, windowLevel: "normal", pinnedToDesktop: false,
    startWithWindows: false, startMinimized: false, floatingBallEnabled: false, floatingBallSkin: "xiaomo",
    floatingBallEdgeHide: true, floatingBallOpenOn: "hover", floatingBallTalk: true, floatingBallDrop: true,
    floatingBallDoubleClick: true, closeAction: "tray", taskReminderEnabled: true, dailyReminderEnabled: false,
    dailyReminderTime: "09:00", reminderSnoozeMinutes: 10, quietHoursEnabled: false,
    quietHoursStart: "23:00", quietHoursEnd: "07:00", quickDueOptions: [], aiProvider: "deepseek",
    customerLabel: "客户", todoTabOrder: ["today", "pending", "in_progress", "completed"],
    todoTabLabels: {}, todoTabHidden: [], syncEnabled: false, autoBackupEnabled: false, lastAutoBackupAt: null },
  customers: [], categories: [], keyConfigured: { deepseek: false, qwen: false, glm: false },
  dataDirectory: "C:\\SyntheticOnly\\data", screenshotDirectory: "C:\\SyntheticOnly\\attachments",
  dataDirectoryIsDefault: true, screenshotDirectoryIsDefault: true, version: "虚构回归",
};
const query = new URLSearchParams(location.search);
if (query.get("layout") === "default") {
  snapshot.dataDirectory="C:\\Users\\SyntheticOnly\\AppData\\Local\\com.pome.todo\\data";
  snapshot.screenshotDirectory=snapshot.dataDirectory+"\\attachments";
}
if (query.get("layout") === "split") {
  snapshot.dataDirectory="D:\\SyntheticOnly\\任务资料";
  snapshot.screenshotDirectory="E:\\SyntheticOnly\\附件资料";
  snapshot.dataDirectoryIsDefault=false;
  snapshot.screenshotDirectoryIsDefault=false;
}
if (query.has("unified")) {
  snapshot.storageRoot=query.has("long") ? "D:\\SyntheticOnly\\"+"LongFolderName".repeat(10)+"\\资料" : "D:\\SyntheticOnly\\PomeTodo";
  snapshot.dataDirectory=snapshot.storageRoot+"\\数据";
  snapshot.screenshotDirectory=snapshot.storageRoot+"\\附件";
  snapshot.dataDirectoryIsDefault=false;
  snapshot.screenshotDirectoryIsDefault=false;
}
if (query.has("retention")) {
  snapshot.settings.autoBackupEnabled = true;
  snapshot.settings.autoBackupKeep = 3;
}
const longPath = "C:\\SyntheticOnly\\" + "VeryLongDirectoryNameWithoutSpaces".repeat(8) + "\\附件目录";
const counts = { choose: 0, execute: 0 };
const unsupported = async (): Promise<never> => { throw new Error("此隔离夹具不支持该操作"); };
let settle: (() => void) | undefined;
const execute = async () => {
  counts.execute++;
  await new Promise<void>(resolve => { settle = resolve; });
  if (query.get("result") !== "success") throw new Error("隔离错误：目标写入失败");
  return { snapshot, message: "隔离执行成功" };
};
Object.assign(window, { fixtureCounts: counts, finishFixture: () => settle?.() });
const services: SettingsServices = {
  load: async () => snapshot,
  update: async patch => {
    if (!query.has("retention")) return unsupported();
    Object.assign(window, { fixtureSettingsPatch: patch });
    await new Promise(resolve => setTimeout(resolve, 200));
    if (query.get("update") === "error") throw new Error("隔离错误：设置保存失败");
    snapshot.settings = { ...snapshot.settings, ...patch };
    return { ...snapshot, settings: { ...snapshot.settings } };
  },
  renameCustomer: unsupported, hideCustomer: unsupported,
  renameCategory: unsupported, setCategoryHidden: unsupported, setCategoryColor: unsupported,
  reorderCategories: unsupported, addCategory: unsupported, deleteCategory: unsupported,
  saveApiKey: unsupported, clearApiKey: unsupported, exportBackup: unsupported, exportMarkdown: unsupported,
  backupNow: async () => ({ path: "D:\\SyntheticOnly\\backup.zip", message: "备份已保存；有 3 个附件在本机缺失，详见“缺失附件清单.txt”。", missingAttachmentCount: 3 }),
  revealFolder: async target => { Object.assign(window, { fixtureRevealTarget: target }); document.body.dataset.fixtureRevealTarget=target; }, openPublicRepo: unsupported,
  chooseDirectory: async kind => {
    counts.choose++;
    if (query.get("choose") === "cancel") return null;
    if (query.get("choose") === "error") throw new Error("隔离错误：无法打开选择器");
    Object.assign(window, { fixtureChooseKind: kind });
    return { token: "synthetic-" + counts.choose, kind, source: longPath + "\n" + longPath + "-other-source", destination: longPath + "-target", message: "确认后复制本机现有数据、附件和备份到新位置，原目录副本保留。虚构目录，执行后不操作任何本机资料。" };
  },
  applyDirectoryChange: execute,
  chooseBackupImport: async () => {
    counts.choose++;
    return { token: "synthetic-import-" + counts.choose, fileName: "LongBackupFileName".repeat(14) + ".zip", taskCount: 12, attachmentCount: 25, missingAttachmentCount: query.has("missing") ? 3 : 0, message: "虚构备份" };
  },
  importBackup: execute,
  syncStatus: async () => ({ enabled: false, pendingPush: 0, lastPushAt: null }), syncNow: unsupported,
};
createRoot(document.getElementById("root")!).render(
  <div className="pometodo-shell"><SettingsPage services={services} onBack={() => {}} settingsFocusRequest={{ seq: 1, target: "dataBackup" }} /></div>,
);
