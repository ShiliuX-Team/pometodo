import { listen } from "@tauri-apps/api/event";
import { settingsExitActivity, type SettingsExitActivity } from "./settingsExitActivity";
import { Fragment, cloneElement, isValidElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { UpdateProgress, UpdateRelease } from "../../contracts/updates";
import type {
  TodoTabKey,
  TodoTabLabelKey,
  TodoTabLabels,
  TodoTabSettingsPatch,
  TodoTabSettingsUpdateResult,
} from "../../contracts/todoTabs";
import { normalizeTodoTabOrder } from "../todo/statusTabs";
import type {
  AiProvider,
  AppSettings,
  CategorySetting,
  BackupImportPreview,
  DirectoryChangePreview,
  DirectoryKind,
  FloatingBallSkin,
  SettingsPageProps,
  SettingsSnapshot,
  SettingsTheme,
  TodoSortOrder,
} from "../../contracts/settings";
import AiKeySection from "./components/AiKeySection";
import SmartArrangeSection, { type SmartArrangeSettingsProps } from "./components/SmartArrangeSection";
import {SelectionCaptureSettings} from '../selection-capture/SelectionCaptureSettings';
import BackupSection from "./components/BackupSection";
import SyncSection from "./components/SyncSection";
import ConfirmDialog from "./components/ConfirmDialog";
import DirectorySection from "./components/DirectorySection";
import QuickDueSection, { type QuickDueEditorState } from "./components/QuickDueSection";
import AppearanceSection, { type AppearanceScaleControl } from "./components/AppearanceSection";
import FloatingBallSection from "./components/FloatingBallSection";
import { modelStatusHint, readSearchGuessEnabled, writeSearchGuessEnabled } from "../todo/searchGuess";
import type { ModelPreparePhase } from "../todo/searchGuess";
import SettingsGroup from "./components/SettingsGroup";
import SettingsRow from "./components/SettingsRow";
import { TimeSelect } from "../todo/next/TimePart";
import XiaoMoFaceIcon from "./components/XiaoMoFaceIcon";
import ToggleSwitch from "./components/ToggleSwitch";
import type { SystemStatusProps } from "../../components/StatusBar";
import { FeedbackReplyIcon } from "../../components/FeedbackReplyIcon";
import type { ServiceExtension } from "../../extensions/types";
import { WorkspaceFeedback, type FeedbackMessage } from "../todo/next/WorkspaceFeedback";
import {
  hasAnySavedKey,
  smartArrangeNoticeAfterKeyClear,
  smartArrangeNoticeAfterKeySave,
  smartArrangeUndoNotice,
} from "./smartArrangeIntent";
import {
  canRemoveQuickDueOption,
  hasUnsavedSettingsInput,
  parseReminderTimeInput,
  planQuickDueCommit,
  type QuickDueEditorTarget,
} from "./settingsModel";
import { settingsTexts } from "./settingsTexts";
import { sceneChoices, sceneValue, wordPackFor } from "../todo/wordPacks";
import { useSettingsController } from "./useSettingsController";
import { summaryForSmartArrange } from "../../extensions/settingsSummary";
import {
  createSettingsNavigationState,
  floatingBallSummary,
  isSettingsPaneId,
  isSettingsPaneVisible,
  selectSettingsPane,
  settingsNavigationGroups,
  settingsNavigationItems,
  settingsNavigationSummaries,
  showSettingsIndex,
  visibleSettingsGroups,
  type SettingsPaneId,
} from "./settingsNavigation";
import "./settings.css";
import "./settings-next.css";
import { FeedbackDialog } from "./FeedbackDialog";
import { AUTO_WORKBENCH_ENTER_MIN_WIDTH } from "../todo/workspaceMode";
import { CalendarBlank, ClipboardText, Clock, Database, Gear, Info, ListChecks, Sparkle, Sun, Tag, UserCircle } from "../todo/next/icons";
import { readDisplayMode } from "../todo/workspaceMode";
import { WorkspaceChrome, type WorkspaceWindowActions } from "../todo/next/WorkspaceChrome";
import { ResponsiveWorkspace } from "../todo/next/ResponsiveWorkspace";
import { WorkspaceSidebarFooter } from "../todo/next/WorkspaceSidebar";
import { StatusManager } from "../todo/next/StatusManager";
import { CategoryManager } from "../todo/next/CategoryManager";

/** 服务扩展提供的三块设置页内容（账户与额度页、智能整理页的指标与服务卡）。 */
type ServiceSettingsPanes = NonNullable<ServiceExtension["settingsPanes"]>;


/** 场景胶囊 → 设置值（对象字段名）的映射；设置里持久化的是字段名。 */
const sceneToCustomerLabel: Record<string, string> = { 工作: "来源", 生活: "事项", 学习: "主题" };
const aiProviderLabels: Record<AiProvider, string> = {
  deepseek: settingsTexts.aiProviderDeepseek,
  qwen: settingsTexts.aiProviderQwen,
  glm: settingsTexts.aiProviderGlm,
};

const GROUP_OPEN_STORAGE_KEY = "pometodo-settings-group-open";

function loadGroupOpenState(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(GROUP_OPEN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, boolean>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveGroupOpenState(state: Record<string, boolean>) {
  try {
    localStorage.setItem(GROUP_OPEN_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 存储不可用时保持会话内记忆即可。
  }
}

export type SettingsPageComponent = (props: SettingsPageProps) => ReactElement;

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm(): Promise<void> | void;
}

const closeActionOptions = [
  { value: "tray", label: settingsTexts.closeActionTray, hint: settingsTexts.closeActionTrayHint },
  { value: "exit", label: settingsTexts.closeActionExit, hint: settingsTexts.closeActionExitHint },
] as const;

export function isSmartArrangeInteractionBusy(settingsBusy: boolean, smartArrangeBusy: boolean): boolean {
  return settingsBusy || smartArrangeBusy;
}

export function isSettingsInteractionAllowed(settingsBusy: boolean, smartArrangeBusy: boolean): boolean {
  return !isSmartArrangeInteractionBusy(settingsBusy, smartArrangeBusy);
}

/** 输入法正在组词时，Esc 只取消候选，不应返回设置页或关闭反馈框。 */
export function shouldHandleSettingsEscape(event: Pick<KeyboardEvent, "key" | "isComposing" | "keyCode">): boolean {
  return event.key === "Escape" && !event.isComposing && event.keyCode !== 229;
}

interface StartupSettingsProps {
  startWithWindows: boolean;
  startMinimized: boolean;
  busy: boolean;
  onStartWithWindowsChange(enabled: boolean): void;
  onStartMinimizedChange(enabled: boolean): void;
}

/** “启动时最小化”依赖开机启动，关闭前置能力时不再给用户一个无效开关。 */
export function StartupSettings({
  startWithWindows,
  startMinimized,
  busy,
  onStartWithWindowsChange,
  onStartMinimizedChange,
}: StartupSettingsProps): ReactElement {
  return (
    <>
      <SettingsRow
        title={settingsTexts.startWithWindowsTitle}
        hint={settingsTexts.startWithWindowsHint}
        control={
          <ToggleSwitch
            label={settingsTexts.startWithWindowsTitle}
            checked={startWithWindows}
            disabled={busy}
            onToggle={onStartWithWindowsChange}
          />
        }
      />
      {/* 「启动时最小化到托盘」只有开了开机自动启动才有意义，没开时不显示，
          而不是摆一条灰掉的行让人猜为什么点不动。 */}
      {startWithWindows && (
        <SettingsRow
          title={settingsTexts.startMinimizedTitle}
          hint={settingsTexts.startMinimizedHint}
          control={
            <ToggleSwitch
              label={settingsTexts.startMinimizedTitle}
              checked={startMinimized}
              disabled={busy}
              onToggle={onStartMinimizedChange}
            />
          }
        />
      )}
    </>
  );
}

interface SettingsSectionCardProps {
  /** 分区标题只在标题本身带信息时才给；和下面一行的名字重复就留空。 */
  title?: string;
  children: ReactNode;
}

/** 同一张分组底板里的分段容器：分段靠分隔线，不靠再套一层白框。 */
export function SettingsSectionCard({ title, children }: SettingsSectionCardProps): ReactElement {
  return (
    <section className="settings-subsection">
      {title && <h2 className="settings-subsection-title">{title}</h2>}
      {children}
    </section>
  );
}

interface AboutSettingsProps {
  version: string;
  updateChecking: boolean;
  onCheckUpdate?: () => void;
  /** 在浏览器里打开公开仓库：地址写死在原生侧那一份，这里只递"按下了那颗图标"。 */
  onOpenRepo?: () => void;
  /** 本机这一版有信时才递进来：没有对应的信，连入口都不摆，免得点开一版空话。 */
  onOpenReleaseLetter?: () => void;
  onExportDiagnostics?: () => void;
  diagnosticsBusy?: boolean;
  update?: SettingsUpdatePanel;
}

/** 顶栏那枚更新图标点进来就是这一栏：版本、检查、下载与安装都用设置页同一套行式版式。 */
export interface SettingsUpdatePanel {
  installationMode?: "automatic" | "manual";
  actionError?: string | null;
  available: boolean;
  release: UpdateRelease | null;
  download: "idle" | "downloading" | "failed" | "ready";
  progress: UpdateProgress | null;
  installing: boolean;
  canInstall: boolean;
  onDownload(): void;
  onInstall(): void;
  onRedownload?(): void;
}

/** 有新版本时这一行的按钮从「检查更新」原地换成蓝色「立即更新」，随后换成下载进度与「立即安装」。 */
function updateRowControl(update: SettingsUpdatePanel): ReactNode {
  if (update.download === "downloading") {
    const percent = update.progress?.totalBytes ? Math.min(100, Math.round(update.progress.downloadedBytes / update.progress.totalBytes * 100)) : null;
    return (
      <div className="settings-update-progress" role="status">
        <div className="settings-update-progress-track"><span style={{ width: percent === null ? "100%" : `${percent}%` }} className={percent === null ? "indeterminate" : ""} /></div>
        <span className="settings-update-progress-text">{percent === null ? `已下载 ${formatUpdateBytes(update.progress?.downloadedBytes ?? 0)}` : `${percent}%${update.progress?.totalBytes ? ` · ${formatUpdateBytes(update.progress.downloadedBytes)} / ${formatUpdateBytes(update.progress.totalBytes)}` : ""}`}</span>
      </div>
    );
  }
  if (update.download === "ready") {
    return (
      <div className="settings-button-row">
        <button className="primary-button" type="button" disabled={!update.canInstall || update.installing} onClick={update.onInstall}>
          {update.installationMode === "manual" ? (update.installing ? "正在打开…" : "打开安装包") : (update.installing ? "正在启动安装器…" : "立即安装")}
        </button>
        {update.installationMode === "manual" && update.actionError && update.onRedownload && (
          <button className="secondary-button" type="button" disabled={update.installing} onClick={update.onRedownload}>重新下载</button>
        )}
      </div>
    );
  }
  return (
    <button className="primary-button" type="button" onClick={update.onDownload}>
      {update.download === "failed" ? "重试下载" : update.installationMode === "manual" ? "下载新版" : "立即更新"}
    </button>
  );
}

function formatUpdateBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

/** 设置行只提示版本与当前操作；详细内容由安装后的更新说明弹窗承载。 */
function updateRowHint(update: SettingsUpdatePanel, release: UpdateRelease): string {
  if (update.actionError) return update.actionError;
  if (update.download === "downloading") return `正在下载 v${release.version}…`;
  if (update.download === "ready") {
    if (!update.canInstall) return "请先保存或关闭待办，并等待当前操作结束后再安装。";
    return update.installationMode === "manual" ? "打开安装包后，退出 PomeTodo，将新版拖到原安装位置并替换，再重新打开。" : "已下载好，点「立即安装」会自动退出并重新打开。";
  }
  if (update.download === "failed") return "下载失败，可重试。";
  if (update.installing) return "正在启动安装器…";
  return `发现新版本 v${release.version}`;
}

/** 关于页只展示已经能确认的产品事实，不虚构构建渠道或客服入口。 */
export function AboutSettings({ version, updateChecking, onCheckUpdate, onOpenRepo, onOpenReleaseLetter, onExportDiagnostics, diagnosticsBusy = false, update }: AboutSettingsProps): ReactElement {
  const release = update?.available ? update.release : null;
  return (
    <>
      {/* 先回答「我装的是哪版、有没有新版」，最后才是许可与隐私说明。
          有新版本时不另起一行：标题、副标题、按钮原地换成更新态，位置与「检查更新」完全重合。 */}
      <SettingsRow title="当前版本" control={<span className="setting-value">{version}</span>} />
      {release && update ? (
        <SettingsRow
          title="软件更新"
          hint={updateRowHint(update, release)}
          control={updateRowControl(update)}
        />
      ) : (
        <SettingsRow
          title="软件更新"
          hint={updateChecking ? "正在检查更新…" : onOpenReleaseLetter ? (
            /* 回看已安装版本；收到新版本时原地换成简短版本提示。 */
            <button className="settings-release-letter-link" type="button" onClick={onOpenReleaseLetter}>
              看看这版更新了什么
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M7 17 17 7" />
                <path d="M9 7h8v8" />
              </svg>
            </button>
          ) : "从官方渠道获取新版本"}
          control={(
            <button className="secondary-button" type="button" disabled={!onCheckUpdate || updateChecking} onClick={onCheckUpdate}>
              {updateChecking ? "检查中…" : "检查更新"}
            </button>
          )}
        />
      )}
      <SettingsRow
        title="数据与隐私"
        hint="资料默认存本地。官方整理仅发送本次文字或图片至 ShiliuX；开启微信同步后，任务保存至云端。"
      />
      {onExportDiagnostics && <SettingsRow title="本地诊断" hint="只记录显示与运行环境，不含待办内容，不自动发送。" control={
        <button className="secondary-button" type="button" disabled={diagnosticsBusy} onClick={onExportDiagnostics}>导出诊断</button>
      } />}
      <SettingsRow title="开源许可" hint="经典版源码采用 GPL-3.0-only 开源；当前新版包含私有组件，与公开仓库不完全对应。"
        control={onOpenRepo ? (
          <button className="settings-repo-link" type="button" title="在浏览器中打开仓库" aria-label="在浏览器中打开仓库" onClick={onOpenRepo}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.58-1.14-.21-.18-.51-.89-.44-1.04.24-.42.94-.6 1.28-.58.39.01.67.36.83.55.5.83 1.3.59 1.62.45.05-.36.2-.59.36-.73-1.29-.15-2.64-.65-2.64-2.89 0-.64.23-1.16.6-1.57-.06-.15-.26-.75.06-1.56 0 0 .49-.16 1.61.6.47-.13.97-.2 1.47-.2s1,.07 1.47.2c1.12-.76 1.61-.6 1.61-.6.32.81.12 1.41.06 1.56.37.41.6.93.6 1.57 0 2.25-1.35 2.74-2.64 2.89.21.18.39.53.39 1.07 0 .77-.01 1.39-.01 1.58 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
          </button>
        ) : null} />
    </>
  );
}

type QuietHoursValue = { enabled: boolean; start: string; end: string };

/**
 * 「夜间不弹通知」：开关 + 起止时间（2026-10-06 作者要求，替换原先四档预设）。
 * 它只拦 Windows 系统通知（浮球提醒卡照常），也让小沫不在这段时间主动说话。
 * 时间用与「设置提醒」同一个小时/分钟下拉，选了就保存，不让手打、也就没有格式错误；跨午夜（23:00 到 07:00）合法。
 */
function QuietHoursRow({ quiet, busy, floatingBallEnabled, onChange }: {
  quiet: QuietHoursValue;
  busy: boolean;
  floatingBallEnabled: boolean;
  onChange(next: QuietHoursValue): void;
}): ReactElement {
  const start = quiet.start || "23:00";
  const end = quiet.end || "07:00";
  return (
    <>
      <SettingsRow
        title="夜间不弹通知"
        hint={floatingBallEnabled ? "这段时间只在浮球上提醒，不弹系统通知" : "这段时间到点不弹系统通知"}
        control={(
          <ToggleSwitch
            label="夜间不弹通知"
            checked={quiet.enabled}
            disabled={busy}
            onToggle={(enabled) => onChange({ enabled, start, end })}
          />
        )}
      />
      {quiet.enabled && (
        <>
          <SettingsRow
            title="开始"
            control={<TimeSelect value={start} ariaLabel="开始时间" disabled={busy} onChange={(next) => onChange({ enabled: true, start: next, end })} />}
          />
          <SettingsRow
            title="结束"
            control={<TimeSelect value={end} ariaLabel="结束时间" disabled={busy} onChange={(next) => onChange({ enabled: true, start, end: next })} />}
          />
        </>
      )}
    </>
  );
}

/** 列表排序的两档：按交付时间（默认）、按添加时间（新的在前）。 */
const todoSortChoices: { value: TodoSortOrder; label: string; notice: string }[] = [
  { value: "due", label: "交付时间", notice: "已改为按交付时间排序" },
  { value: "added", label: "添加时间", notice: "已改为按添加时间排序，新的在前" },
];

/** 稍后再提醒能选的档位（2026-10-09 群反馈：5、15 分太碎，要能推到两三个小时）；整小时说成「N 小时」更好读。 */
const SNOOZE_CHOICES = [
  { minutes: 10, label: "10分" },
  { minutes: 30, label: "30分" },
  { minutes: 60, label: "1小时" },
  { minutes: 120, label: "2小时" },
  { minutes: 180, label: "3小时" },
];

interface ReminderSettingsProps {
  floatingBallEnabled: boolean;
  dailyEnabled: boolean;
  /** 每日汇总的时间（已保存的 HH:MM）。 */
  dailyTime: string;
  busy: boolean;
  dueWord: "交付" | "完成";
  /** 「稍后再提醒」的间隔（分钟）。 */
  snoozeMinutes: number;
  quiet: QuietHoursValue;
  onSnoozeMinutesChange(minutes: number): void;
  onQuietChange(next: QuietHoursValue): void;
  onOpenFloatingBall(): void;
  onDailyEnabledChange(enabled: boolean): void;
  onDailyTimeChange(value: string): void;
}

/**
 * 只呈现用户需要决定的事；送达渠道用一句结果说明，不暴露实现结构。
 * 没有「任务到点提醒」总开关（2026-10-06 作者确认去掉）：给任务设了提醒就是要被提醒，
 * 总开关只会让人关掉后忘了、提醒全哑。后端同步不再读该字段（字段保留以兼容旧数据）。
 */
export function ReminderSettings({
  floatingBallEnabled,
  dailyEnabled,
  dailyTime,
  busy,
  dueWord,
  snoozeMinutes,
  quiet,
  onSnoozeMinutesChange,
  onQuietChange,
  onOpenFloatingBall,
  onDailyEnabledChange,
  onDailyTimeChange,
}: ReminderSettingsProps): ReactElement {
  return (
    <div className="settings-pane settings-pane-composite reminder-settings-layout">
      <SettingsSectionCard>
        <SettingsRow
          title="稍后再提醒"
          hint="提醒卡片上那个按钮往后推多久"
          control={
            <div className="settings-segment snooze-segment" role="group" aria-label="稍后再提醒的间隔">
              {SNOOZE_CHOICES.map((choice) => (
                <button
                  key={choice.minutes}
                  type="button"
                  aria-pressed={snoozeMinutes === choice.minutes}
                  disabled={busy}
                  onClick={() => onSnoozeMinutesChange(choice.minutes)}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          }
        />
        <QuietHoursRow quiet={quiet} busy={busy} floatingBallEnabled={floatingBallEnabled} onChange={onQuietChange} />
        {!floatingBallEnabled && (
          <div className="reminder-float-link">
            <span>当前仅使用 Windows 系统通知</span>
            <button type="button" className="text-button" onClick={onOpenFloatingBall}>设置浮球</button>
          </div>
        )}
      </SettingsSectionCard>
      <SettingsSectionCard>
        <SettingsRow
          title="每日任务汇总"
          hint={`每天用 Windows 系统通知汇总今天待${dueWord}任务`}
          control={(
            <ToggleSwitch
              label="启用每日任务汇总"
              checked={dailyEnabled}
              disabled={busy}
              onToggle={onDailyEnabledChange}
            />
          )}
        />
      {dailyEnabled && (
        <SettingsRow
          title={settingsTexts.reminderTimeTitle}
          hint={`每天此时通知「今天有 N 个任务待${dueWord}」`}
          control={<TimeSelect value={dailyTime} ariaLabel={settingsTexts.reminderTimeTitle} disabled={busy} onChange={onDailyTimeChange} />}
        />
      )}
      </SettingsSectionCard>
    </div>
  );
}

export default function SettingsPage({ services, workflowServices, onBack, onChanged, onExitActivityChange, floatingBallEnabled, onResetFloatingBall, systemMessage, onDismissSystemMessage, smartArrange, smartArrangeSummary, servicePanes, onCheckUpdate, updateChecking = false, update, onOpenReleaseLetter, activeTheme, active = true, settingsFocusRequest, workspaceWindow, appearanceScale, onPanelOpacityPreview, sync, categories, semanticSearchAvailable = false, searchGuessModel, todoTabOrder, todoTabLabels, todoTabHidden, todoTabSettingsBusy = false, onUpdateTodoTabSettings }: SettingsPageProps & Omit<SystemStatusProps, "systemMessage"> & { onExitActivityChange?(activity: SettingsExitActivity): void; floatingBallEnabled?: boolean; /** 设置页「放回原位」：通知浮球窗口回到默认落点。 */ onResetFloatingBall?: () => void; /** 右下角提示条的消息，允许带蓝色可点动作。 */ systemMessage?: FeedbackMessage | null; smartArrange?: SmartArrangeSettingsProps; smartArrangeSummary?: string; servicePanes?: ServiceSettingsPanes; sync?: { officialServicesEnabled: boolean }; onCheckUpdate?: () => void; updateChecking?: boolean; /** 有新版本时「关于」那一栏原地长出更新行；不另开一页。 */ update?: SettingsUpdatePanel; /** 本机这一版有那封信时才传，「关于」里才会出现回看入口。 */ onOpenReleaseLetter?: () => void; activeTheme?: SettingsTheme; active?: boolean; settingsFocusRequest?: { seq: number; target: string } | null; workspaceWindow?: WorkspaceWindowActions & { closeLabel?: string }; appearanceScale?: AppearanceScaleControl;
/** 未明确提供构建能力时不开放语义搜索，保留本机已有偏好。 */ semanticSearchAvailable?: boolean;
onPanelOpacityPreview?(value: number): void; categories?: CategorySetting[]; /** 本机语义模型的准备状态（宿主一处持有，与待办页那一格同一份）。 */ searchGuessModel?: { phase: ModelPreparePhase; reason: string | null; modelReady: boolean }; todoTabOrder?: TodoTabKey[]; todoTabLabels?: TodoTabLabels; todoTabHidden?: TodoTabLabelKey[]; todoTabSettingsBusy?: boolean; onUpdateTodoTabSettings?(patch: TodoTabSettingsPatch): Promise<TodoTabSettingsUpdateResult> }): ReactElement {
  const { core, state } = useSettingsController(services, { onSnapshotApplied: onChanged });
  // 这一页持有的是自己那份快照。浮球（专注模式自动关「贴边隐藏」）或托盘改了设置时，
  // 没人通知这里，用户就会看到"专注了开关怎么没关"——其实设置早改了，是这一页没重读。
  useEffect(() => {
    const unlisten = listen("pometodo-settings-changed", () => void core.load());
    return () => { void unlisten.then((stop) => stop()).catch(() => {}); };
  }, [core]);
  const [wideLayout, setWideLayout] = useState(() => typeof window !== "undefined" && window.innerWidth >= AUTO_WORKBENCH_ENTER_MIN_WIDTH);
  const [settingsDisplayMode, setSettingsDisplayMode] = useState(() => readDisplayMode(
    typeof window === "undefined" ? null : window.localStorage,
  ));
  useEffect(() => {
    const updateMode = () => setSettingsDisplayMode(readDisplayMode(window.localStorage));
    window.addEventListener("pometodo:display-mode-changed", updateMode);
    window.addEventListener("storage", updateMode);
    return () => {
      window.removeEventListener("pometodo:display-mode-changed", updateMode);
      window.removeEventListener("storage", updateMode);
    };
  }, []);
  const [navigation, setNavigation] = useState(() => createSettingsNavigationState(
    typeof window !== "undefined" && window.innerWidth >= AUTO_WORKBENCH_ENTER_MIN_WIDTH,
  ));
  const settingsScrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // 目录可能已滚到下方；进入实际设置页时从标题开始，保存/输入不重置滚动。
    if (!navigation.narrowIndexOpen && settingsScrollRef.current) settingsScrollRef.current.scrollTop = 0;
  }, [navigation.selectedPane, navigation.narrowIndexOpen]);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const openSettingsPane = useCallback((pane: SettingsPaneId) => {
    if (pane === "feedback") { setFeedbackOpen(true); return; }
    setNavigation((current) => selectSettingsPane(current, pane));
  }, []);

  const smartArrangeRef = useRef<HTMLElement | null>(null);
  const [smartArrangeFocusActive, setSmartArrangeFocusActive] = useState(false);
  // 分组折叠状态记忆：记录用户习惯（本机 localStorage，不入库）。
  const [groupOpenState, setGroupOpenState] = useState<Record<string, boolean>>(loadGroupOpenState);
  const groupOpen = useCallback((key: string, fallback: boolean) => groupOpenState[key] ?? fallback, [groupOpenState]);
  const setGroupOpen = useCallback((key: string, open: boolean) => {
    setGroupOpenState(current => {
      const next = { ...current, [key]: open };
      saveGroupOpenState(next);
      return next;
    });
  }, []);
  const [smartArrangeOpen, setSmartArrangeOpen] = useState(false);
  const quickDueRef = useRef<HTMLDivElement | null>(null);
  const handledFocusSeqRef = useRef(-1);
  const pendingFocusRef = useRef<{ seq: number; target: string } | null>(null);
  const glowTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (!settingsFocusRequest || settingsFocusRequest.seq <= handledFocusSeqRef.current) return;
    // 等待设置就绪（账户/快照加载完成）后再定位；未就绪挂起待 phase 变化重进。
    if (state.phase !== "ready") { pendingFocusRef.current = settingsFocusRequest; return; }
    pendingFocusRef.current = null;
    handledFocusSeqRef.current = settingsFocusRequest.seq;
    // 目标是一个分页（如「状态管理」）时，切到该分页即可，没有需要滚动到的分组。
    if (isSettingsPaneId(settingsFocusRequest.target)) {
      openSettingsPane(settingsFocusRequest.target);
      return;
    }
    setGroupOpen(settingsFocusRequest.target, true);
    setSmartArrangeFocusActive(true);
    const target = settingsFocusRequest.target === "quickDue" ? quickDueRef.current : smartArrangeRef.current;
    const scrollOnce = () => target?.scrollIntoView({ behavior: "smooth", block: "center" });
    const timerOne = window.setTimeout(scrollOnce, 250);
    const timerTwo = window.setTimeout(scrollOnce, 800);
    const timerThree = window.setTimeout(scrollOnce, 1500);
    if (glowTimerRef.current) window.clearTimeout(glowTimerRef.current);
    glowTimerRef.current = window.setTimeout(() => {
      glowTimerRef.current = null;
      setSmartArrangeFocusActive(false);
    }, 2400);
    return () => { window.clearTimeout(timerOne); window.clearTimeout(timerTwo); window.clearTimeout(timerThree); };
  }, [openSettingsPane, settingsFocusRequest, state.phase]);
  useEffect(() => () => { if (glowTimerRef.current) window.clearTimeout(glowTimerRef.current); }, []);
  const [keyDraft, setKeyDraft] = useState("");
  const [quickDueEditor, setQuickDueEditor] = useState<QuickDueEditorState | null>(null);
  const [directoryPreview, setDirectoryPreview] = useState<DirectoryChangePreview | null>(null);
  const [importPreview, setImportPreview] = useState<BackupImportPreview | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [categoryExitDirty, setCategoryExitDirty] = useState(false);
  const [statusExitDirty, setStatusExitDirty] = useState(false);
  const [workflowSettingsBusy,setWorkflowSettingsBusy]=useState(false);
  const [selectionExitBusy, setSelectionExitBusy] = useState(false);
  const [feedbackExit, setFeedbackExit] = useState<SettingsExitActivity>({ draftOpen: false, busy: false });

  const busy = state.busy;
  const interactionBusy = isSmartArrangeInteractionBusy(busy, smartArrange?.busy ?? false)||workflowSettingsBusy;
  const snapshot = state.snapshot;
  const settings = snapshot?.settings ?? null;
  /** 「现在谁在服务」由宿主一处算好后传进来，这一页只读它。 */
  const serving = smartArrange?.serving ?? "official";
  const pack = wordPackFor(settings?.customerLabel);

  const applyUpdate = useCallback(
    async (patch: Partial<AppSettings>) => {
      if (interactionBusy) return;
      await core.update(patch);
    },
    [core, interactionBusy],
  );


  const quickDueCommit = useCallback(
    async (
      label: string,
      daysText: string,
      index: number | null,
    ): Promise<{ ok: true } | { ok: false; message: string }> => {
      if (!settings) return { ok: false, message: settingsTexts.saveFailed };
      if (interactionBusy) return { ok: false, message: settingsTexts.actionBusy };
      // 编辑时用进入编辑时的原始标签确认目标未变；数组已变化时判定过期，不覆盖另一项。
      let target: QuickDueEditorTarget | null = null;
      if (index !== null) {
        if (quickDueEditor === null || quickDueEditor.index !== index) {
          return { ok: false, message: settingsTexts.quickDueStale };
        }
        target = { index, originalLabel: quickDueEditor.originalLabel };
      }
      const plan = planQuickDueCommit(settings.quickDueOptions, label, daysText, target);
      if (plan.kind !== "save") return { ok: false, message: plan.error };
      const result = await core.update({ quickDueOptions: plan.options });
      if (!result.ok) return { ok: false, message: result.message };
      setQuickDueEditor(null);
      return { ok: true };
    },
    [core, interactionBusy, quickDueEditor, settings],
  );

  const quickDueRemove = useCallback(
    (index: number) => {
      if (!settings || interactionBusy) return;
      if (quickDueEditor) return; // 编辑期间不允许改变数组的操作
      if (!canRemoveQuickDueOption(settings.quickDueOptions)) return;
      const next = settings.quickDueOptions.filter((_, item) => item !== index);
      void core.update({ quickDueOptions: next });
    },
    [core, interactionBusy, quickDueEditor, settings],
  );

  /** 删除分类会改任务上的分类字段，所以必须先二次确认；失败保留弹层以便重试。 */
  const requestDeleteCategory = useCallback(
    (category: { originalName: string; displayName: string }) => {
      if (interactionBusy) return;
      setConfirm({
        title: settingsTexts.categoryDeleteConfirmTitle,
        message: settingsTexts.categoryDeleteConfirmMessage(category.displayName),
        confirmLabel: settingsTexts.delete,
        danger: true,
        onConfirm: async () => {
          if (interactionBusy) return;
          const result = await core.deleteCategory(category.originalName);
          if (result.ok) {
            setConfirm(null);
            onChanged?.(result.value);
            core.setMessage({ tone: "success", text: settingsTexts.categoryDeleted });
          }
        },
      });
    },
    [core, interactionBusy, onChanged],
  );

  const handleProviderChange = useCallback(
    (provider: AiProvider) => {
      if (interactionBusy) return;
      setKeyDraft("");
      void applyUpdate({ aiProvider: provider });
    },
    [applyUpdate, interactionBusy],
  );

  const saveApiKey = useCallback(() => {
    if (interactionBusy) return;
    const key = keyDraft.trim();
    if (!key) {
      core.setMessage({ tone: "error", text: settingsTexts.apiKeyRequired });
      return;
    }
    void (async () => {
      const provider = settings?.aiProvider;
      if (!provider) return;
      const result = await core.saveApiKey(provider, key);
      if (!result.ok) return; // 失败保留输入便于重试；错误已显示。
      setKeyDraft("");
      const undo = smartArrangeUndoNotice();
      const intent = smartArrangeNoticeAfterKeySave({
        officialServicesEnabled: smartArrange?.officialServicesEnabled !== false,
        serving,
        provider,
        providerLabels: aiProviderLabels,
        onUndo: () => smartArrange?.onChange(undo.preferences, undo.notice),
      });
      // 要改来源时交给宿主统一回执，避免同一条提示条上挂着两条消息。
      if (intent.preferences && smartArrange) smartArrange.onChange(intent.preferences, intent.notice);
      else core.setMessage(intent.notice);
    })();
  }, [core, interactionBusy, keyDraft, serving, settings, smartArrange]);

  const requestClearApiKey = useCallback(() => {
    if (interactionBusy) return;
    setConfirm({
      title: settingsTexts.apiKeyClearConfirmTitle,
      message: settingsTexts.apiKeyClearConfirmMessage,
      confirmLabel: settingsTexts.clear,
      danger: true,
      onConfirm: async () => {
        if (interactionBusy) return;
        const provider = settings?.aiProvider;
        if (!provider) return;
        const result = await core.clearApiKey(provider);
        if (!result.ok) return;
        setKeyDraft("");
        setConfirm(null);
        // 清掉最后一个 Key 就不能留在「用自带 Key 但一个 Key 都没有」的空转态。
        const intent = smartArrangeNoticeAfterKeyClear({
          officialServicesEnabled: smartArrange?.officialServicesEnabled !== false,
          serving,
          keyConfigured: result.value.keyConfigured,
          provider,
        });
        if (intent.preferences && smartArrange) smartArrange.onChange(intent.preferences, intent.notice);
        else core.setMessage(intent.notice);
      },
    });
  }, [core, interactionBusy, serving, settings, smartArrange]);

  const browseDirectory = useCallback(
    async (kind: DirectoryKind) => {
      if (interactionBusy) return;
      const result = await core.chooseDirectory(kind);
      if (!result.ok) return; // 失败已显示
      if (result.value === null) return; // 取消选择：不进入预览，也不执行
      setDirectoryPreview(result.value);
    },
    [core, interactionBusy],
  );

  const confirmDirectoryChange = useCallback(
    async (token: string) => {
      if (interactionBusy || core.getState().busy) return;
      await core.applyDirectoryChange(token);
      // 原生执行会消费一次性 token；成功或失败都结束本次预览。
      setDirectoryPreview(null);
    },
    [core, interactionBusy],
  );

  const chooseImport = useCallback(async () => {
    if (interactionBusy) return;
    const result = await core.chooseBackupImport();
    if (!result.ok) return;
    if (result.value === null) return; // 取消选择：不做事
    setImportPreview(result.value);
  }, [core, interactionBusy]);

  const confirmImport = useCallback(
    async (token: string) => {
      if (interactionBusy || core.getState().busy) return;
      await core.importBackup(token);
      setImportPreview(null);
    },
    [core, interactionBusy],
  );

  const exportBackup = useCallback(() => {
    if (interactionBusy) return;
    void core.exportBackup();
  }, [core, interactionBusy]);

  const hasUnsavedInput = Boolean(
    statusExitDirty || settings &&
      hasUnsavedSettingsInput({
        // 每日汇总时间改成下拉后选了即保存，不存在未提交的草稿。
        reminderTimeInput: settings.dailyReminderTime,
        reminderTimeError: null,
        savedReminderTime: settings.dailyReminderTime,
        dailyReminderEnabled: settings.dailyReminderEnabled,
        apiKeyDraft: keyDraft,
        quickDueEditorOpen: quickDueEditor !== null,
      }),
  );

  const handleBack = useCallback(() => {
    if (interactionBusy) return; // 任一设置来源写入时不误退，避免响应竞态。
    if (hasUnsavedInput) {
      core.clearMessage(); // 不能让"已保存"与放弃确认同时出现
      setConfirm({
        title: "放弃未保存的更改？",
        message: "页面中有未提交或未保存的输入，返回后将丢失。",
        confirmLabel: "放弃并返回",
        danger: true,
        onConfirm: async () => {
          setConfirm(null);
          onBack();
        },
      });
      return;
    }
    onBack();
  }, [core, hasUnsavedInput, interactionBusy, onBack]);

  // Escape 先取消当前弹层/编辑，普通设置页复用返回按钮的未保存输入保护。
  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!shouldHandleSettingsEscape(event)) return;
      // 反馈弹层自行处理截图预览、更多菜单与关闭的顺序；自带 Esc 的弹层（如智能整理付款弹窗）同理。
      if (feedbackOpen || document.querySelector('[data-settings-escape="self"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (interactionBusy) return;
      if (importPreview || directoryPreview) {
        setImportPreview(null);
        setDirectoryPreview(null);
        return;
      }
      if (confirm) {
        setConfirm(null);
        return;
      }
      if (quickDueEditor) {
        setQuickDueEditor(null);
        return;
      }
      handleBack();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [active, confirm, directoryPreview, feedbackOpen, handleBack, importPreview, interactionBusy, quickDueEditor]);

  /** 透明度滑条拖动中的值：观感立刻跟着走，落盘防抖，松手再补一次。 */
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const opacityTimer = useRef<number | null>(null);
  const exitActivity = settingsExitActivity({
    keyDraft, quickDueEditor, directoryPreview, importPreview, confirm,
    categoryDraft: categoryExitDirty, statusDraft: statusExitDirty, feedback: feedbackExit,
    opacityDraft, savedOpacity: settings?.panelOpacity, opacityPending: opacityTimer.current !== null, saving: state.phase === "loading" || interactionBusy || todoTabSettingsBusy,
    selectionBusy: selectionExitBusy,
  });
  useLayoutEffect(() => { onExitActivityChange?.(exitActivity); }, [exitActivity.busy, exitActivity.draftOpen, onExitActivityChange]);
  useEffect(() => () => onExitActivityChange?.({ draftOpen: false, busy: false }), [onExitActivityChange]);
  /** 宽窗侧栏是否收起（与任务列表页同一套：收起后只剩图标）。 */
  const [navCollapsed, setNavCollapsed] = useState(false);

  useEffect(() => {
    // 宽窗左侧列出设置项、右侧只显示当前项；窄窗回退成整页可折叠清单。与工作区同一套断点。
    const onResize = () => setWideLayout(window.innerWidth >= AUTO_WORKBENCH_ENTER_MIN_WIDTH);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const paneVisible = useCallback(
    (id: SettingsPaneId) => isSettingsPaneVisible(navigation, wideLayout, id),
    [navigation, wideLayout],
  );
  /** 主题偏好：宿主给了就用宿主的（含"跟随系统"），预览等没有宿主的场合回落到设置模型。 */
  const themePreference: SettingsTheme = workspaceWindow?.themePreference ?? settings?.theme ?? "system";
  function chooseTheme(value: SettingsTheme) {
    if (value === themePreference) return;
    if (workspaceWindow?.onSetTheme) workspaceWindow.onSetTheme(value);
    else void applyUpdate({ theme: value });
  }
  /** 「接管搜索框」开关：小沫独有，存本机。关掉/经典皮肤下功能不生效，与浮球设置栏同用 skin 判定。 */
  const [searchGuessEnabled, setSearchGuessEnabled] = useState(() => readSearchGuessEnabled(typeof window === "undefined" ? null : window.localStorage));
  function changeSearchGuess(next: boolean) {
    if (!semanticSearchAvailable) return;
    writeSearchGuessEnabled(typeof window === "undefined" ? null : window.localStorage, next);
    setSearchGuessEnabled(next);
    // 待办页即时跟上（不用重开搜索）：与形态记忆共用一条本机事件通道。
    window.dispatchEvent(new CustomEvent("pometodo:search-guess-changed"));
  }
  /** 透明度滑条：拖动过程中只显示草稿值，松手或失焦才落盘。 */
  const panelOpacity = opacityDraft ?? settings?.panelOpacity ?? 100;
  /** 保存透明度：落盘防抖 180ms。早先每移动一格就写一次，写盘期间滑条被禁用，
      手感就变成"一格一格点"而不是连续拖动（作者实测）。 */
  function commitOpacity(value = opacityDraft) {
    if (opacityTimer.current !== null) {
      window.clearTimeout(opacityTimer.current);
      opacityTimer.current = null;
    }
    if (value === null || !settings || value === settings.panelOpacity) return;
    void applyUpdate({ panelOpacity: value });
  }
  function draftOpacity(value: number) {
    setOpacityDraft(value);
    onPanelOpacityPreview?.(value);
    if (opacityTimer.current !== null) window.clearTimeout(opacityTimer.current);
    opacityTimer.current = window.setTimeout(() => {
      opacityTimer.current = null;
      commitOpacity(value);
    }, 180);
  }
  useEffect(() => () => {
    if (opacityTimer.current !== null) window.clearTimeout(opacityTimer.current);
  }, []);

  /** 经典那颗球在侧栏里也只是一枚单色圆环：整列图标一律深灰，不掺一颗蓝的。 */
  const classicBallNavIcon = (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none">
      <circle cx="9" cy="9" r="5.75" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
  const navIcons: Record<SettingsPaneId, ReactNode> = {
    general: <Gear size={18} />,
    appearance: <Sun size={18} />,
    floatingBall: settings?.floatingBallSkin === "xiaomo" ? <XiaoMoFaceIcon /> : classicBallNavIcon,
    reminder: <Clock size={18} />,
    dateSource: <CalendarBlank size={18} />,
    categories: <Tag size={18} />,
    statuses: <ListChecks size={18} />,
    smartArrange: <Sparkle size={18} />,
    selectionCapture: <ClipboardText size={18} />,
    dataBackup: <Database size={18} />,
    account: <UserCircle size={18} />,
    feedback: <FeedbackReplyIcon size={18} />,
    about: <Info size={18} />,
  };
  /** 自带 Key 版没有账户节点，导航里整项摘掉。 */
  const navGroups = visibleSettingsGroups(Boolean(servicePanes?.account), Boolean(servicePanes?.feedback));
  /**
   * 「自动同步到微信小程序」这一行归账户页管（它和绑定、解绑是同一件事），
   * 但只有本页的控制器握着设置落盘入口，所以在这里造好再交给账户页放到该放的位置。
   */
  const syncRow = sync?.officialServicesEnabled ? <SyncSection
    services={services}
    enabled={settings?.syncEnabled ?? false}
    update={(patch) => core.update(patch)}
  /> : null;
  const accountPane = isValidElement(servicePanes?.account)
    ? cloneElement(servicePanes.account as ReactElement<{ syncRow?: ReactNode }>, { syncRow })
    : servicePanes?.account;
  const preferences = smartArrange?.snapshot?.preferences;
  const smartNavigationSummary = serving === "byok"
    ? summaryForSmartArrange({
      mode: "byok",
      enabled: preferences?.enabled ?? false,
      provider: settings ? aiProviderLabels[settings.aiProvider] : undefined,
    })
    : smartArrangeSummary ?? (smartArrange?.officialServicesEnabled === false
      ? summaryForSmartArrange({ mode: "byok", enabled: false })
      : summaryForSmartArrange({ mode: "official", enabled: preferences?.enabled ?? false, remaining: null }));
  const navSummaries = settingsNavigationSummaries({
    smartArrange: smartNavigationSummary,
    syncEnabled: settings?.syncEnabled ?? false,
    autoBackupEnabled: settings?.autoBackupEnabled ?? false,
    version: snapshot?.version ?? "",
    floatingBall: floatingBallSummary(
      floatingBallEnabled ?? settings?.floatingBallEnabled ?? false,
      settings?.floatingBallSkin,
    ),
  });
  const activeNavLabel = settingsNavigationItems.find((item) => item.id === navigation.selectedPane)?.label ?? settingsTexts.title;
  /** 宿主未提供窗口动作时（例如预览环境）保持顶栏可用但不做动作。 */
  /** 分类操作的统一收尾：成功通知宿主刷新、失败显示原因（与其它设置项同一处提示）。 */
  async function runCategoryAction(
    action: () => Promise<{ ok: true; value: SettingsSnapshot } | { ok: false; message: string }>,
    done: string,
  ) {
    const result = await action();
    if (!result.ok) {
      core.setMessage({ tone: "error", text: result.message });
      return;
    }
    onChanged?.(result.value);
    core.setMessage({ tone: "success", text: done });
  }

  const windowActions: WorkspaceWindowActions & { closeLabel?: string } = workspaceWindow ?? {
    theme: "light",
    pinned: false,
    onToggleTheme: () => {},
    onTogglePin: () => {},
    onMinimize: () => {},
    onMaximize: () => {},
    onClose: () => {},
  };
  const settingsNav = (
    <>
      <button className="sidebar-back" type="button" aria-label="返回" onClick={handleBack}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
        <span>返回</span>
      </button>
      {navGroups.map((group, groupIndex) => (
        <Fragment key={group.items[0].id}>
          {group.caption
            ? <div className="sidebar-label sidebar-label-secondary">{group.caption}</div>
            /* 没有标题的组靠一块独立占位分家（第一组上面没东西，不用占位）。 */
            : groupIndex > 0 ? <div className="settings-nav-group-gap" aria-hidden="true" /> : null}
          {group.items.map((item) => {
            const active = navigation.selectedPane === item.id;
            const summary = navSummaries[item.id];
            return (
              <button
                key={item.id}
                className={`sidebar-category${active ? " is-selected" : ""}${summary ? " has-summary" : ""}`}
                type="button"
                aria-pressed={active}
                data-tooltip={summary ? `${item.label} · ${summary}` : item.label}
                onClick={() => openSettingsPane(item.id)}
              >
                <span className="sidebar-item-icon">{navIcons[item.id]}</span>
                <span className="settings-nav-copy">
                  <span>{item.label}</span>
                  {summary && <small>{summary}</small>}
                </span>
                {item.id === "feedback" && servicePanes?.feedback?.unread && <i className="feedback-unread-dot" role="img" aria-label="有新回复" />}
              </button>
            );
          })}
        </Fragment>
      ))}
    </>
  );

  if (state.phase === "loading") {
    return (
      <div className="pometodo-settings" role="status">
        <span className="settings-loading">{settingsTexts.loading}</span>
      </div>
    );
  }

  if (state.phase === "loadError" || !snapshot || !settings) {
    return (
      <div className="pometodo-settings" role="alert">
        <span className="settings-loading">{state.loadError ?? settingsTexts.loadFailed}</span>
        <button className="primary-button" type="button" onClick={() => void core.load()}>
          {settingsTexts.retry}
        </button>
      </div>
    );
  }

  return (
    /* 作用域类必须包在外层：4173 的设置页规则都写成“作用域 后代”的形式。 */
    <div className="pometodo-app settings-root">
      <WorkspaceChrome
        /* 之前这里把形态**写死成 workbench**，所以无论在哪个形态下打开设置页，
           左上角按钮都显示「返回快捷面板」。改为读取真实形态。 */
        displayMode={settingsDisplayMode}
        /* logo 的职责就是切换形态，在任何页面都应当有效。
           这里广播事件交给主界面执行切换（窗口尺寸、布局都在那边）。
           不退出设置页：切完形态后设置页本身就该按新形态显示
           （工作台形态 = 左侧导航 + 右侧卡片），把用户踢回主界面并不是他要的结果。 */
        onToggleDisplayMode={() => {
          const next = settingsDisplayMode === "quick" ? "workbench" : "quick";
          window.dispatchEvent(new CustomEvent("pometodo:switch-display-mode", { detail: next }));
        }}
        window={windowActions}
        closeLabel={windowActions?.closeLabel}
      />
      <ResponsiveWorkspace
        sidebarVisible={wideLayout}
        sidebarCollapsed={navCollapsed}
        sidebarReserved={false}
        sidebar={settingsNav}
        /* 侧栏底部的两个图标（收起导航／设置）**复用任务列表页那同一个组件**，
           不另写一套；外观与行为自然保持一致。主题的入口统一在设置页里。 */
        footer={(
          <WorkspaceSidebarFooter
            sidebarCollapsed={navCollapsed}
            onToggleSidebar={() => setNavCollapsed((value) => !value)}
            onOpenSettings={() => openSettingsPane("general")}
          />
        )}
        main={(
      <div className="workspace-page">
      {/* 注意：`.settings-page` 是**盖住整个窗口的一层底**（不是"右栏"），
          它必须保持不透明，否则下面的任务列表会透出来。所以白色不挂在这里，
          而是挂在右栏的内容容器（`.settings-scroll`）上。 */}
      <main className={`mode-page settings-page main-surface${wideLayout ? "" : " is-narrow"}`} aria-busy={interactionBusy}>
      {/* 窄窗页头与 4173 完全一致：`.narrow-head` 里只有一颗靠左的「← 返回」，
          清单页回任务列表、子页回清单，不再另起一个标题。宽窗的返回在左侧导航里。 */}
      {!wideLayout ? (
        <div className="narrow-head">
          <button
            className="narrow-back"
            type="button"
            disabled={interactionBusy}
            onClick={() => (!navigation.narrowIndexOpen
              ? setNavigation((current) => showSettingsIndex(current))
              : handleBack())}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></svg>
            <span>返回</span>
          </button>
        </div>
      ) : (
        <div className="mode-header">
          <div><h1>{activeNavLabel}</h1></div>
        </div>
      )}
      <div ref={settingsScrollRef} className={`settings-scroll${wideLayout ? " is-paged" : ""}`}>

      {/* 窄窗：先给一份设置项清单，点进去再看具体内容（与 4173 的窄窗结构一致）。 */}
      {!wideLayout && navigation.narrowIndexOpen && (
        <div className="narrow-groups">
          {navGroups.map((group, groupIndex) => (
            <Fragment key={group.items[0].id}>
              {group.caption
                ? <div className="narrow-caption">{group.caption}</div>
                : groupIndex > 0 ? <div className="settings-nav-group-gap" aria-hidden="true" /> : null}
              <section className="narrow-card">
                {group.items.map((item) => {
                  const summary = navSummaries[item.id];
                  return (
                    <button className="narrow-row" type="button" key={item.id} onClick={() => openSettingsPane(item.id)}>
                      <span className="narrow-row-icon">{navIcons[item.id]}</span>
                      <span className="narrow-row-label">{item.label}</span>
                      {summary && <small className="narrow-row-summary">{summary}</small>}
                      {item.id === "feedback" && servicePanes?.feedback?.unread && <i className="feedback-unread-dot" role="img" aria-label="有新回复" />}
                      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>
                    </button>
                  );
                })}
              </section>
            </Fragment>
          ))}
        </div>
      )}

      <div className="settings-groups">

            <SettingsGroup pane hidden={!paneVisible("general")} title={settingsTexts.generalGroup} collapsible open={groupOpen("general", true)} onOpenChange={(open) => setGroupOpen("general", open)}>
          <StartupSettings
            startWithWindows={settings.startWithWindows}
            startMinimized={settings.startMinimized}
            busy={interactionBusy}
            onStartWithWindowsChange={(next) => void applyUpdate({ startWithWindows: next })}
            onStartMinimizedChange={(next) => void applyUpdate({ startMinimized: next })}
          />
          {/* 选项放在行的右侧（与高保真同一套行结构）；两个选项都保留可点，
              不像原型那样只显示当前值——那样"直接退出应用"就没有入口了。 */}
          <SettingsRow
            title={settingsTexts.closeActionGroup}
            control={(
              <div className="settings-radio-group" role="radiogroup" aria-label={settingsTexts.closeActionGroup}>
                {closeActionOptions.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    role="radio"
                    aria-checked={settings.closeAction === item.value}
                    disabled={interactionBusy}
                    title={item.hint}
                    className={`settings-radio-option${settings.closeAction === item.value ? " selected" : ""}`}
                    onClick={() => void applyUpdate({ closeAction: item.value })}
                  >
                    <span className="settings-radio-dot" aria-hidden="true" />
                    <span className="settings-radio-copy">
                      <span className="settings-radio-title">{item.label}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          />
          {/* 低频、设一次就不动（作者 2026-10-09）：放在通用里，不占列表顶部的位置。 */}
          <SettingsRow
            title="任务排序"
            hint="加急的始终在最前，已完成按完成时间"
            control={(
              <div className="settings-segment" role="group" aria-label="任务排序">
                {todoSortChoices.map((choice) => (
                  <button
                    key={choice.value}
                    type="button"
                    aria-pressed={(settings.todoSortOrder ?? "due") === choice.value}
                    disabled={interactionBusy}
                    onClick={() => {
                      if (interactionBusy || (settings.todoSortOrder ?? "due") === choice.value) return;
                      // 列表不在眼前，换了没感觉：成功后右下角说一句（作者 2026-10-10）。
                      void core.update({ todoSortOrder: choice.value }).then((result) => {
                        if (result.ok) core.setMessage({ tone: "success", text: choice.notice });
                      });
                    }}
                  >
                    {choice.label}
                  </button>
                ))}
              </div>
            )}
          />
        </SettingsGroup>

                <SettingsGroup pane hidden={!paneVisible("appearance")} title={settingsTexts.appearanceGroup} collapsible open={groupOpen("appearance", true)} onOpenChange={(open) => setGroupOpen("appearance", open)}>
          <AppearanceSection
            themePreference={themePreference}
            panelPalette={settings.panelPalette}
            onPanelPaletteChange={(next) => void applyUpdate({ panelPalette: next })}
            appearanceScale={appearanceScale}
            panelOpacity={panelOpacity}
            busy={interactionBusy || workspaceWindow?.busy === true}
            onThemeChange={chooseTheme}
            onOpacityDraft={draftOpacity}
            onOpacityCommit={() => commitOpacity()}
            pinnedToDesktop={workspaceWindow?.desktopPinned ?? settings.pinnedToDesktop}
            onPinnedToDesktop={(value) => workspaceWindow?.onSetPinnedToDesktop?.(value)}
          />
        </SettingsGroup>

        <SettingsGroup pane hidden={!paneVisible("floatingBall")} title="浮球" collapsible open={groupOpen("floatingBall", true)} onOpenChange={(open) => setGroupOpen("floatingBall", open)}>
          <FloatingBallSection
            enabled={floatingBallEnabled ?? settings.floatingBallEnabled}
            skin={settings.floatingBallSkin}
            palette={settings.floatingBallPalette}
            onPaletteChange={(next) => void applyUpdate({ floatingBallPalette: next })}
            sketch={settings.floatingBallSketch}
            onSketchChange={(next) => void applyUpdate({ floatingBallSketch: next })}
            sketchPalette={settings.floatingBallSketchPalette}
            onSketchPaletteChange={(next) => void applyUpdate({ floatingBallSketchPalette: next })}
            edgeHide={settings.floatingBallEdgeHide}
            openOn={settings.floatingBallOpenOn}
            talk={settings.floatingBallTalk}
            drop={settings.floatingBallDrop}
            doubleClick={settings.floatingBallDoubleClick}
            onDoubleClickChange={(next) => void applyUpdate({ floatingBallDoubleClick: next })}
            taskLimit={settings.floatingBallTaskLimit}
            onTaskLimitChange={(next) => void applyUpdate({ floatingBallTaskLimit: next })}
            searchGuess={searchGuessEnabled}
            semanticSearchAvailable={semanticSearchAvailable}
            searchGuessModelPhase={searchGuessModel?.phase}
            busy={interactionBusy}
            onEnabledChange={(next) => void applyUpdate({ floatingBallEnabled: next })}
            onSkinChange={(next: FloatingBallSkin) => void applyUpdate({ floatingBallSkin: next })}
            onEdgeHideChange={(next) => void applyUpdate({ floatingBallEdgeHide: next })}
            onOpenOnChange={(next) => void applyUpdate({ floatingBallOpenOn: next })}
            onTalkChange={(next) => void applyUpdate({ floatingBallTalk: next })}
            onDropChange={(next) => void applyUpdate({ floatingBallDrop: next })}
            onSearchGuessChange={changeSearchGuess}
            onResetPosition={() => onResetFloatingBall?.()}
          />
        </SettingsGroup>

        {paneVisible("reminder") && (
          <ReminderSettings
            floatingBallEnabled={floatingBallEnabled ?? settings.floatingBallEnabled}
            dailyEnabled={settings.dailyReminderEnabled}
            dailyTime={settings.dailyReminderTime}
            busy={interactionBusy}
            dueWord={pack.dueWord}
            snoozeMinutes={settings.reminderSnoozeMinutes}
            quiet={{ enabled: settings.quietHoursEnabled, start: settings.quietHoursStart, end: settings.quietHoursEnd }}
            onSnoozeMinutesChange={(minutes) => void applyUpdate({ reminderSnoozeMinutes: minutes })}
            onQuietChange={(next) => void applyUpdate({
              quietHoursEnabled: next.enabled,
              quietHoursStart: next.start || "23:00",
              quietHoursEnd: next.end || "07:00",
            })}
            onOpenFloatingBall={() => openSettingsPane("floatingBall")}
            onDailyEnabledChange={(next) => void applyUpdate({ dailyReminderEnabled: next })}
            onDailyTimeChange={(value) => void applyUpdate({ dailyReminderTime: value })}
          />
        )}

        {paneVisible("dateSource") && (
          <section className="settings-pane settings-pane-composite is-current">
            {/* 页名已经由标题承担，这里不再重复一遍「日期标签」。 */}
            <SettingsSectionCard>
              <div ref={quickDueRef}>
                <QuickDueSection
                  options={settings.quickDueOptions}
                  busy={interactionBusy}
                  onEditorChange={(editor) => { setQuickDueEditor(editor); }}
                  onCommit={quickDueCommit}
                  onRemove={quickDueRemove}
                  onError={(message) => core.setMessage({ tone: "error", text: message })}
                />
              </div>
            </SettingsSectionCard>
          </section>
        )}

        {/* 绑定、额度与购买是「我的账号」这件事，和「要不要开智能整理」分开两页。 */}
        {/* 绑定、账号ID、小程序同步、解绑都在这一页；次数与购买在智能整理页。 */}
        <SettingsGroup pane hidden={!paneVisible("account")} title="账户与同步">{accountPane}</SettingsGroup>
        <SettingsGroup pane hidden={!paneVisible("smartArrange")} title={settingsTexts.smartArrangeGroup} collapsible open={groupOpen("smartArrange", true)} onOpenChange={(open) => setGroupOpen("smartArrange", open)} highlight={smartArrangeFocusActive} groupRef={smartArrangeRef}>
          <SmartArrangeSection
            officialServicesEnabled={smartArrange?.officialServicesEnabled}
            serving={serving}
            snapshot={smartArrange?.snapshot ?? null}
            busy={interactionBusy}
            byokProviderLabel={aiProviderLabels[settings.aiProvider]}
            byokProviderConfigured={snapshot.keyConfigured[settings.aiProvider]}
            hasSavedKey={hasAnySavedKey(snapshot.keyConfigured)}
            metrics={servicePanes?.smartArrangeMetrics}
            serviceRows={servicePanes?.smartArrangeRows}
            selectionShortcut={smartArrange?.selectionShortcut}
            selectionShortcutBusy={smartArrange?.selectionShortcutBusy}
            selectionShortcutError={smartArrange?.selectionShortcutError}
            onSetSelectionShortcut={smartArrange?.onSetSelectionShortcut}
            onChange={(preferences, notice) => smartArrange?.onChange(preferences, notice)}
          >
            <AiKeySection
              provider={settings.aiProvider}
              keyConfigured={snapshot.keyConfigured}
              busy={interactionBusy}
              draft={keyDraft}
              onDraftChange={(value) => { if (!interactionBusy) setKeyDraft(value); }}
              onProviderChange={handleProviderChange}
              onSaveKey={saveApiKey}
              onRequestClearKey={requestClearApiKey}
            />
          </SmartArrangeSection>
        </SettingsGroup>

        <SettingsGroup pane hidden={!paneVisible("selectionCapture")} title="划词工具条">
          <SelectionCaptureSettings disabled={busy} onBusyChange={setSelectionExitBusy}/>
        </SettingsGroup>

        <SettingsGroup pane hidden={!paneVisible("categories")} title="分类管理" collapsible open={groupOpen("categories", true)} onOpenChange={(open) => setGroupOpen("categories", open)}>
          {/* 分类管理只有这一处实现：改名、隐藏、拖拽排序、新增、删除都在这里完成。
              改名与显隐只动显示配置；删除会把该分类下的任务归到未分类，因此走二次确认。 */}
          <CategoryManager
            onExitDraftChange={setCategoryExitDirty}
            categories={categories ?? []}
            saving={state.busy}
            onRename={(original, display) => void runCategoryAction(() => core.renameCategory(original, display), "名称已保存")}
            onToggleHidden={(original, hidden) => void runCategoryAction(() => core.setCategoryHidden(original, hidden), hidden ? "已隐藏" : "已显示")}
            onReorder={(order) => void runCategoryAction(() => core.reorderCategories(order), "新位置已保存")}
            onAdd={(name) => void runCategoryAction(() => core.addCategory(name), "已新增分类")}
            onDelete={(original) => {
              const row = (categories ?? []).find((item) => item.originalName === original);
              if (row) requestDeleteCategory({ originalName: row.originalName, displayName: row.displayName });
            }}
          />
        </SettingsGroup>

        <SettingsGroup pane hidden={!paneVisible("statuses")} title="状态管理" collapsible open={groupOpen("statuses", true)} onOpenChange={(open) => setGroupOpen("statuses", open)}>
          {/* 状态管理只有这一处实现：改名、隐藏、拖拽排序都在这里完成。
              侧栏「状态」旁的齿轮也跳到这一页，不再另开浮层。 */}
          <StatusManager
            onBusyChange={setWorkflowSettingsBusy}
            workflowServices={workflowServices}
            onExitDraftChange={setStatusExitDirty}
            order={normalizeTodoTabOrder(todoTabOrder)}
            labels={todoTabLabels ?? {}}
            hidden={todoTabHidden ?? []}
            saving={todoTabSettingsBusy ?? false}
            onSave={async (patch) => (onUpdateTodoTabSettings ? onUpdateTodoTabSettings(patch) : { ok: false as const, message: "当前版本不支持自定义状态显示。" })}
            /* 提示统一走设置页自己的通道（与"已保存"等提示同一处显示），
               组件内部不再自己渲染一行文字。 */
            onNotice={(text) => core.setMessage({ tone: "success", text })}
            onError={(message) => core.setMessage({ tone: "error", text: message })}
          />
        </SettingsGroup>

        <SettingsGroup pane hidden={!paneVisible("about")} title="关于与版本" collapsible open={groupOpen("about", true)} onOpenChange={(open) => setGroupOpen("about", open)}>
          <AboutSettings version={snapshot.version} updateChecking={updateChecking} update={update} onCheckUpdate={onCheckUpdate} onOpenReleaseLetter={onOpenReleaseLetter}
            onExportDiagnostics={!servicePanes?.feedback && services.exportDiagnostics ? () => void core.exportDiagnostics() : undefined} diagnosticsBusy={state.busy}
            onOpenRepo={() => { void services.openPublicRepo().catch(() => core.setMessage({ tone: "error", text: "未能打开浏览器" })); }} />
        </SettingsGroup>

      <SettingsGroup pane hidden={!paneVisible("dataBackup")} title={settingsTexts.dataBackupGroup} collapsible open={groupOpen("dataBackup", false)} onOpenChange={(open) => setGroupOpen("dataBackup", open)}>
          {/* 自动备份 → 备份与恢复 → 统一保存位置。 */}
          <BackupSection
            busy={interactionBusy}
            lastAutoBackupAt={snapshot.settings.lastAutoBackupAt}
            autoBackupEnabled={snapshot.settings.autoBackupEnabled}
            autoBackupKeep={snapshot.settings.autoBackupKeep ?? 3}
            autoBackupFrequency={snapshot.settings.autoBackupFrequency ?? "daily"}
            onAutoBackupChange={(enabled) => void applyUpdate({ autoBackupEnabled: enabled })}
            onAutoBackupKeepChange={(keep) => void applyUpdate({ autoBackupKeep: keep })}
            onAutoBackupFrequencyChange={(frequency) => void applyUpdate({ autoBackupFrequency: frequency })}
            onBackupNow={() => void core.backupNow()}
            onRevealFolder={(target) => void core.revealFolder(target)}
            onExport={exportBackup}
            importPreview={importPreview}
            onImportPreviewChange={setImportPreview}
            onChooseImport={() => void chooseImport()}
            onConfirmImport={(token) => void confirmImport(token)}
            locationSlot={
              <DirectorySection
                storageRoot={snapshot.storageRoot}
                dataDirectory={snapshot.dataDirectory}
                screenshotDirectory={snapshot.screenshotDirectory}
                dataDirectoryIsDefault={snapshot.dataDirectoryIsDefault}
                screenshotDirectoryIsDefault={snapshot.screenshotDirectoryIsDefault}
                busy={interactionBusy}
                preview={directoryPreview}
                onPreviewChange={setDirectoryPreview}
                onBrowse={(kind) => void browseDirectory(kind)}
                onConfirmApply={(token) => void confirmDirectoryChange(token)}
                onReveal={(kind) => void core.revealFolder(kind)}
              />
            }
          />
        </SettingsGroup>

      </div>

      </div>
      <WorkspaceFeedback
        message={systemMessage ?? (updateChecking ? { tone: "notice", text: "正在检查更新…", persistent: true } : state.actionMessage ?? null)}
        onDismiss={() => { if (systemMessage) onDismissSystemMessage?.(); else core.clearMessage(); }} />

      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          danger={confirm.danger}
          busy={interactionBusy}
          onConfirm={() => void confirm.onConfirm()}
          onCancel={() => setConfirm(null)}
        />
      )}
      </main>
      </div>
        )}
      />
      {servicePanes?.feedback && <FeedbackDialog
        onExitActivityChange={setFeedbackExit}
        open={feedbackOpen && active}
        displayMode={settingsDisplayMode}
        services={servicePanes.feedback.services}
        accountKey={servicePanes.feedback.accountKey}
        onRead={servicePanes.feedback.onRead}
        onClose={() => setFeedbackOpen(false)}
        onLogin={() => { setFeedbackOpen(false); openSettingsPane("account"); }}
        onExportDiagnostics={services.exportDiagnostics ? async () => {
          const result = await core.exportDiagnostics();
          if (!result.ok) throw new Error(result.message);
        } : undefined}
      />}
    </div>
  );
}
