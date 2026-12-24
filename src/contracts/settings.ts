import type { TodoTabKey, TodoTabLabelKey, TodoTabLabels } from "./todoTabs";

/** 设置页面与原生服务的数据接口；页面不直接调用系统或保存凭据。 */
export type SettingsTheme = "system" | "light" | "dark";
export type AppearancePalette = "default" | "blue" | "apricot" | "pink" | "sage";
export type SketchPalette = "black" | "white" | "blue" | "orange" | "green";
export type AiProvider = "deepseek" | "qwen" | "glm";
export type FloatingBallSkin = "classic" | "xiaomo";
export type FloatingBallOpenOn = "hover" | "click";
export type DirectoryKind = "data" | "screenshots" | "storage";
export interface QuickDueSetting { label: string; days: number }
export interface CustomerSetting { originalName: string; displayName: string; activeCount: number }
/** 分类的展示配置：分类本身写在任务上，这里只管显示成什么名字、要不要显示、排第几。 */
export interface CategorySetting {
  originalName: string;
  displayName: string;
  hidden: boolean;
  /** 内置分类不给删；用户自己新增的可以。 */
  builtIn: boolean;
  /** 用户选定的颜色；为空时由界面按名字算一个默认色。 */
  color: string;
  activeCount: number;
}

export type TodoSortOrder = "due" | "added";

export interface AppSettings {
  theme: SettingsTheme;
  /** 旧快照缺字段时沿用默认外观；原生加载会补齐。仅保存内置配色标识。 */
  panelPalette?: AppearancePalette;
  floatingBallPalette?: AppearancePalette;
  /** 小沫专属线框外观；切换经典时保留偏好，默认关闭。 */
  floatingBallSketch?: boolean;
  /** 线框独立配色，旧设置默认小沫蓝；实心配色另行保留。 */
  floatingBallSketchPalette?: SketchPalette;
  /** 面板底色不透明度 50–100（100＝完全不透明）；只让底变淡，文字不跟着淡。 */
  panelOpacity: number;
  windowLevel: "normal" | "top";
  pinnedToDesktop: boolean;
  startWithWindows: boolean;
  startMinimized: boolean;
  floatingBallEnabled: boolean;
  floatingBallSkin: FloatingBallSkin;
  /** 贴边隐藏：拖到屏幕左右缘时缩成探头；关掉则永远整颗露着。 */
  floatingBallEdgeHide: boolean;
  /** 浮球展开方式：鼠标移上去就展开，或点一下才展开。 */
  floatingBallOpenOn: FloatingBallOpenOn;
  /** 小沫会不会主动说话（头顶那句气泡）。 */
  floatingBallTalk: boolean;
  /** 拖图成待办：把图片／文件拖到球上让小沫接住。小沫独有。 */
  floatingBallDrop: boolean;
  /** 双击浮球开合面板（主窗口）：开着收回托盘、没开就打开。默认开；单击展开列表照旧。 */
  floatingBallDoubleClick: boolean;
  /** 菜单展示的任务条数，1–10，旧设置默认3；到点提醒仍单独优先展示。 */
  floatingBallTaskLimit?: number;
  closeAction: "tray" | "exit";
  taskReminderEnabled: boolean;
  dailyReminderEnabled: boolean;
  dailyReminderTime: string;
  /** 点「稍后再提醒」往后推的分钟数；设置页给 10/30/60/120/180，旧档 5/15 照常有效。 */
  reminderSnoozeMinutes: number;
  /** 未完成任务的列表排序：按交付时间（默认）或按添加时间、新的在前。旧快照缺字段按 due。 */
  todoSortOrder?: TodoSortOrder;
  /** 免打扰时段：这段时间里到点只留在浮球，不弹系统通知。 */
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  quickDueOptions: QuickDueSetting[];
  aiProvider: AiProvider;
  /** “客户”字段的显示名（默认“客户”），仅影响界面文案。 */
  customerLabel: string;
  todoTabOrder: TodoTabKey[];
  todoTabLabels: TodoTabLabels;
  /** 侧栏里隐藏的状态键；只影响显示，筛选与统计照旧。 */
  todoTabHidden: TodoTabLabelKey[];
  /** 云同步开关：仅官方登录构建显示；旧设置缺省为关闭，不自动上传数据。 */
  syncEnabled: boolean;
  /** 本机自动备份：统一保存后写入“自动备份”子目录，旧位置保持兼容。 */
  autoBackupEnabled: boolean;
  /** 成功备份后保留的最近份数；旧设置缺省为3。 */
  autoBackupKeep?: number;
  /** 自动备份频率；旧设置缺省为每天一次。 */
  autoBackupFrequency?: "daily" | "weekly";
  /** 上次自动备份时间（程序写入，界面只读；null 表示还没备份过）。 */
  lastAutoBackupAt: string | null;
}
export interface SettingsSnapshot {
  settings: AppSettings;
  customers: CustomerSetting[];
  categories: CategorySetting[];
  keyConfigured: Record<AiProvider, boolean>;
  dataDirectory: string;
  screenshotDirectory: string;
  dataDirectoryIsDefault: boolean;
  screenshotDirectoryIsDefault: boolean;
  /** null/缺省表示仍沿用旧的分开保存位置，更新时不自动迁移。 */
  storageRoot?: string | null;
  version: string;
}
/** 预检和执行分开；token 由原生宿主管理，前端不能自行构造路径或文件内容。 */
export interface DirectoryChangePreview {
  token: string;
  kind: DirectoryKind;
  source: string;
  destination: string;
  message: string;
}
export interface BackupImportPreview {
  token: string;
  fileName: string;
  taskCount: number;
  attachmentCount: number;
  missingAttachmentCount?: number;
  message: string;
}
export interface SettingsActionResult {
  snapshot: SettingsSnapshot;
  message: string;
  missingAttachmentCount?: number;
}
/** 云同步状态（官方登录用户专用；BYOK 模式没有云端账号，不提供同步）。 */
export interface SyncStatusInfo {
  enabled: boolean;
  /** 距上次成功同步后本机有修改的任务数（含删除墓碑）。 */
  pendingPush: number;
  lastPushAt: string | null;
}
export interface SyncOutcomeInfo {
  pushed: number;
  conflicts: number;
  pulled: number;
  appliedRemote: number;
  skipped: number;
  /** 导航同步独立于任务；尚未上线或失败时不能掩盖已完成的任务同步。 */
  navigationWarning?: string | null;
  navigationChanged?: boolean;
  stepsWarning?: string | null;
  repeatWarning?: string | null;
}
export interface SettingsServices {
  load(): Promise<SettingsSnapshot>;
  /** 只传变更字段；resolve 表示系统应用及本地保存成功，reject 保留旧值并提示。 */
  update(patch: Partial<AppSettings>): Promise<SettingsSnapshot>;
  renameCustomer(originalName: string, displayName: string): Promise<SettingsSnapshot>;
  hideCustomer(originalName: string): Promise<SettingsSnapshot>;
  renameCategory(originalName: string, displayName: string): Promise<SettingsSnapshot>;
  setCategoryHidden(originalName: string, hidden: boolean): Promise<SettingsSnapshot>;
  setCategoryColor(originalName: string, color: string): Promise<SettingsSnapshot>;
  reorderCategories(order: string[]): Promise<SettingsSnapshot>;
  addCategory(name: string): Promise<SettingsSnapshot>;
  /** 删除分类：该分类下的任务归到未分类，任务本身不删。内置分类会被系统层拒绝。 */
  deleteCategory(originalName: string): Promise<SettingsSnapshot>;
  saveApiKey(provider: AiProvider, key: string): Promise<SettingsSnapshot>;
  clearApiKey(provider: AiProvider): Promise<SettingsSnapshot>;
  chooseDirectory(kind: DirectoryKind): Promise<DirectoryChangePreview | null>;
  applyDirectoryChange(token: string): Promise<SettingsActionResult>;
  exportBackup(): Promise<{ message: string; missingAttachmentCount?: number } | null>;
  exportMarkdown(): Promise<{ message: string } | null>;
  /** 自愿保存本机技术诊断；不包含任务内容，不自动发送。缺少此能力时隐藏入口。 */
  exportDiagnostics?(): Promise<{ message: string } | null>;
  /** 立即做一次本机备份；返回备份文件路径，空串表示这次没做（比如开关已关）。 */
  backupNow(): Promise<string | { path: string; message: string; missingAttachmentCount: number }>;
  /** 在系统文件管理器里打开备份文件夹或数据目录本身。 */
  revealFolder(target: "data" | "screenshots" | "backups" | "storage"): Promise<void>;
  /** 关于页那枚图标：在系统浏览器里打开公开仓库，地址写死在原生侧，前端不传 URL。 */
  openPublicRepo(): Promise<void>;
  chooseBackupImport(): Promise<BackupImportPreview | null>;
  importBackup(token: string): Promise<SettingsActionResult>;
  /** 云同步状态查询；未开启时也返回（pendingPush 恒为 0）。 */
  syncStatus(): Promise<SyncStatusInfo>;
  /** 执行一轮同步：推送本地修改并拉取远端变化。 */
  syncNow(): Promise<SyncOutcomeInfo>;
}
export interface SettingsPageProps {
  workflowServices?:import('./todo').TodoServices;
  services: SettingsServices;
  onBack(): void;
  /** 每次已确认成功后通知宿主同步主题、标签、客户联想、数据刷新。 */
  onChanged?(snapshot: SettingsSnapshot): void;
  /** 云同步分组开关：仅官方登录构建显示（BYOK 没有云端账号，不提供同步）。 */
  sync?: { officialServicesEnabled: boolean };
}
