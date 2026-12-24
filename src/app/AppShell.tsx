import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { applyPanelPalette } from "./appearancePalette";
import { startClientDiagnostics } from "./clientDiagnostics";
import { feedbackSettingsTarget } from "./feedbackNavigation";
import { FeedbackReplyIcon } from "../components/FeedbackReplyIcon";
import { emit, listen, type Event } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { installMainEscape } from "./mainEscape";
import { hideMainPanel } from "../native/mainPanelVisibility";
import { createTodoServices, nativeError } from "../native/todoServices";
import { createSemanticSearch, createSemanticStatusProbe, createSemanticModelServices } from "../native/semanticServices";
import type { SemanticModelState } from "../native/semanticServices";
import { createSettingsServices } from "../native/settingsServices";
import { SettingsPage } from "../features/settings";
import { TodoPage } from "../features/todo";
import type { AppSettings, CategorySetting, CustomerSetting, FloatingBallSkin, QuickDueSetting, SettingsServices, SettingsSnapshot, SettingsTheme, TodoSortOrder } from "../contracts/settings";
import type { TodoTabKey, TodoTabLabelKey, TodoTabLabels, TodoTabSettingsPatch } from "../contracts/todoTabs";
import type { FloatingDropHandoff } from "../contracts/floatingDrop";
import "./shell.css";
import type { FeedbackMessage } from "../features/todo/next/WorkspaceFeedback";
import type { SmartArrangePreferences, SmartArrangeSnapshot } from "../contracts/smartArrange";
import type { SelectionShortcutDelivery, SelectionShortcutRequest, SelectionShortcutSnapshot } from "../contracts/selectionShortcut";
import type { TaskFocusRequest, TodoRecognitionResult, TodoTaskOpenIntent } from "../contracts/todo";
import { smartArrangeServing } from "../contracts/smartArrange";
import { conciseSelectionShortcutMessage, selectionShortcutBlockMessage, selectionShortcutFeedback } from "./selectionShortcutPolicy";
import { useServiceExtension } from "@pometodo/service-extension";
import { createAutoSyncForMode, type AutoSyncController } from "../features/sync/autoSync";
import { syncOutcomeText } from "../features/sync/syncOutcome";
import { createUpdateController } from "./updateController";
import { updateServices } from "../native/updateServices";
import { RELEASE_LETTER_SEEN_KEY, RELEASE_LETTER_VERSION, releaseLetterFor } from "../contracts/releaseLetter";
import ReleaseLetterDialog from "./ReleaseLetterDialog";
import { listenMediaQuery } from "./mediaQuery";
import { formatTodoHeaderDate } from "../features/todo/todoHeader";
import pometodoLogo from "../assets/pometodo-logo.png";
import { selectionResultCanOpenTodo } from "../features/todo/selectionRecognition";
import { selectionShortcutLine } from "./xiaomoCopy";
import { mainWindowScale } from "../native/mainWindowScale";
import { readDisplayMode } from "../features/todo/workspaceMode";
import { createSafeExitGate, installSafeExitInputGuard, type SafeExitActivity, type SafeExitRequest } from "./safeExit";

interface AppInfo {
  panelPalette?: AppSettings["panelPalette"];
  floatingBallPalette?: AppSettings["floatingBallPalette"];
  /** 仅原生明确声明可用才开放；旧宿主缺字段时默认停用。 */
  semanticSearchAvailable?: boolean;
  dataDirectory: string; theme: SettingsTheme; panelOpacity: number; version: string; serviceMode: "byok" | "official";
  windowLevel: "normal" | "top"; pinnedToDesktop: boolean;
  quickDueOptions: QuickDueSetting[]; todoTabOrder: TodoTabKey[]; todoTabLabels: TodoTabLabels; todoTabHidden: TodoTabLabelKey[]; customers: CustomerSetting[]; categories: CategorySetting[]; closeAction: "tray" | "exit"; floatingBallEnabled: boolean; floatingBallSkin: FloatingBallSkin; customerLabel: string; todoSortOrder?: TodoSortOrder;
}
interface OpenRequest { taskId?: string; intent?: TodoTaskOpenIntent; settings: boolean; pending?: boolean; restore?: boolean; requestId: number }
const todoServices = createTodoServices(invoke);
const settingsServices = createSettingsServices(invoke);
// 仅创建入口，不发请求；宿主按构建能力与浮球皮肤决定是否向待办页提供。
const semanticSearch = createSemanticSearch(invoke);
const semanticStatusProbe = createSemanticStatusProbe(invoke);
// 本机模型状态由宿主持有；构建能力不可用时禁止读取或准备。
const semanticModelServices = createSemanticModelServices(invoke);
/** 窗口可见时多久查一次云端：手机那边改完，电脑最迟半分钟看到。 */
const AUTO_SYNC_POLL_MS = 30000;
async function openAttachment(path: string) {
  try { await invoke("pometodo_open_attachment", { path }); }
  catch (error) { throw nativeError(error); }
}
async function importAttachment(png: string, name?: string): Promise<string> {
  try { return await invoke("pometodo_import_attachment", { png, name }); }
  catch (error) { throw nativeError(error); }
}

interface UpdateInstallActivity {
  todoBusy: boolean;
  todoEditorOpen: boolean;
  todoLoginOpen: boolean;
  accountBusy: boolean;
  settingsBusy: boolean;
  smartArrangeBusy: boolean;
  themeSaving: boolean;
  pinSaving: boolean;
  installing: boolean;
}

export function canInstallUpdate(activity: UpdateInstallActivity) {
  return !Object.values(activity).some(Boolean);
}

interface LeaveSettingsOptions {
  closeSettings(): void;
}

/**
 * 页面设置自动保存，返回时不锁住导航；各扩展自行处理离开时的清理。
 */
export function leaveSettings({ closeSettings }: LeaveSettingsOptions) {
  closeSettings();
  return true;
}

interface SettingsLeaveGateOptions {
  closeSettings(): void;
}

/** 原生打开事件长期监听同一函数；保留入口以兼容原生打开事件与设置页返回。 */
export function createSettingsLeaveGate({ closeSettings }: SettingsLeaveGateOptions) {
  return () => leaveSettings({ closeSettings });
}

/** 设置页写操作由宿主统一计数，更新页不需要依赖页面文案判断是否安全安装。 */
export function trackSettingsActivity(services: SettingsServices, onBusyChange: (busy: boolean) => void, onSyncedSettingsChanged?: () => void): SettingsServices {
  let active = 0;
  async function track<T>(operation: () => Promise<T>): Promise<T> {
    active++;
    if (active === 1) onBusyChange(true);
    try { return await operation(); }
    finally {
      active = Math.max(0, active - 1);
      if (active === 0) onBusyChange(false);
    }
  }
  return {
    load: () => services.load(),
    update: patch => track(async () => {
      const snapshot = await services.update(patch);
      if (["todoSortOrder", "todoTabOrder", "todoTabLabels", "todoTabHidden", "quickDueOptions"].some(key => Object.prototype.hasOwnProperty.call(patch, key))) onSyncedSettingsChanged?.();
      return snapshot;
    }),
    renameCustomer: (originalName, displayName) => track(() => services.renameCustomer(originalName, displayName)),
    hideCustomer: originalName => track(() => services.hideCustomer(originalName)),
    renameCategory: (originalName, displayName) => track(() => services.renameCategory(originalName, displayName)),
    setCategoryHidden: (originalName, hidden) => track(() => services.setCategoryHidden(originalName, hidden)),
    setCategoryColor: (originalName, color) => track(() => services.setCategoryColor(originalName, color)),
    reorderCategories: order => track(() => services.reorderCategories(order)),
    addCategory: name => track(() => services.addCategory(name)),
    deleteCategory: originalName => track(() => services.deleteCategory(originalName)),
    saveApiKey: (provider, key) => track(() => services.saveApiKey(provider, key)),
    clearApiKey: provider => track(() => services.clearApiKey(provider)),
    chooseDirectory: kind => track(() => services.chooseDirectory(kind)),
    applyDirectoryChange: token => track(() => services.applyDirectoryChange(token)),
    exportBackup: () => track(() => services.exportBackup()),
    exportMarkdown: () => track(() => services.exportMarkdown()),
    exportDiagnostics: services.exportDiagnostics ? () => track(() => services.exportDiagnostics!()) : undefined,
    backupNow: () => track(() => services.backupNow()),
    revealFolder: (target) => services.revealFolder(target),
    openPublicRepo: () => services.openPublicRepo(),
    chooseBackupImport: () => track(() => services.chooseBackupImport()),
    importBackup: token => track(() => services.importBackup(token)),
    syncStatus: () => track(() => services.syncStatus()),
    syncNow: () => track(() => services.syncNow()),
  };
}

function Icon({ kind }: { kind: "theme" | "settings" | "close" | "minimize" | "pin" | "update" }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "minimize" && <path d="M5 12h14" />}
    {kind === "pin" && <><path d="M8 3h8M9 3v6l-3 4h12l-3-4V3M12 13v8" /></>}
    {kind === "close" && <path d="m6 6 12 12M18 6 6 18" />}
    {kind === "theme" && <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>}
    {kind === "settings" && <><path d="m9 3-.7 2.2-2.2 1.3-2.3-.4L2.3 9l1.6 1.7v2.6L2.3 15l1.5 2.9 2.3-.4 2.2 1.3L9 21h6l.7-2.2 2.2-1.3 2.3.4 1.5-2.9-1.6-1.7v-2.6L21.7 9l-1.5-2.9-2.3.4-2.2-1.3L15 3Z" /><circle cx="12" cy="12" r="3" /></>}
    {kind === "update" && <><path d="M12 3v10" /><path d="m8.5 9.5 3.5 3.5 3.5-3.5" /><path d="M5 16v2.2A1.8 1.8 0 0 0 6.8 20h10.4a1.8 1.8 0 0 0 1.8-1.8V16" /></>}
  </svg>;
}

/** 草稿已打开不等于整理完成；失败时仍保留内容，只回执本次编号。 */
export function selectionShortcutOpenedFeedback(
  delivery: SelectionShortcutDelivery | null,
  requestId: number,
): { phase: "complete" | "error"; text: string } | null {
  if (!delivery || delivery.requestId !== requestId) return null;
  if (delivery.result.kind === "local" && delivery.result.failure === true) {
    return { phase: "error", text: "整理未完成，内容已保留" };
  }
  return { phase: "complete", text: selectionShortcutLine("complete") };
}

export function AppShell() {
  useEffect(() => startClientDiagnostics(invoke), []);
  const [safeExitFrozen, setSafeExitFrozen] = useState(false);
  const safeExitFrozenRef = useRef(false);
  const safeExitGateRef = useRef<ReturnType<typeof createSafeExitGate> | null>(null);
  useEffect(() => installSafeExitInputGuard(window, () => safeExitFrozenRef.current), []);
  const [info, setInfo] = useState<AppInfo | null>(null);
  /** 「接管搜索框」的归属判定：全工程只有这一处，待办页与设置页都读它的结果，不另建第二个口。 */
  const searchGuessAllowed = info?.semanticSearchAvailable === true && info?.floatingBallSkin === "xiaomo";
  /**
   * 本机语义模型（小沫的脑子）的准备状态。状态只有宿主这一份：待办页那一格与设置页那一行读同一个值，
   * 只有原生明确提供语义能力且当前为小沫时才读取状态、按需准备一次。
   * 能力缺失/关闭或经典浮球下，状态与准备入口都不调用，旧本机开关不能绕过。
   */
  const [semanticModel, setSemanticModel] = useState<SemanticModelState>({ phase: "none", reason: null, modelReady: false });
  /** 开机那次状态读取是否已经回话（成功或失败都算回过）：没回话前不起下载，免得给早装好的机器再下一次。 */
  const [semanticStatusRead, setSemanticStatusRead] = useState(false);
  const semanticPrepareStartedRef = useRef(false);
  const startSemanticPrepare = useCallback(() => {
    if (!searchGuessAllowed) return;
    if (semanticPrepareStartedRef.current) return;
    semanticPrepareStartedRef.current = true;
    // 先进「正在准备中」：原生侧回话之前这一格也不能空着，界面因此不会闪一下。
    setSemanticModel((current) => (current.phase === "ready" ? current : { ...current, phase: "preparing", reason: null }));
    void semanticModelServices.prepare().then(setSemanticModel).catch(() => undefined);
  }, [searchGuessAllowed]);
  useEffect(() => {
    if (!searchGuessAllowed) return;
    // 能力确认可用后才读状态；不能在 app_info 返回前触碰语义原生命令。
    let alive = true;
    void semanticModelServices.read()
      .then((value) => { if (alive) { setSemanticModel(value); setSemanticStatusRead(true); } })
      .catch(() => { if (alive) setSemanticStatusRead(true); });
    return () => { alive = false; };
  }, [searchGuessAllowed]);
  useEffect(() => {
    // 悄悄装脑子：小沫浮球 + 本机确实没有 → 启动就起这一次（`startSemanticPrepare` 自己守住一个进程只起一次）。
    if (!semanticStatusRead || !searchGuessAllowed) return;
    if (semanticModel.modelReady || semanticModel.phase !== "none") return;
    startSemanticPrepare();
  }, [semanticStatusRead, searchGuessAllowed, semanticModel, startSemanticPrepare]);
  // 设置保存后先占位新版本；迟到的全量 app_info 应答只允许覆盖同版本旧值，防止快速切场景时旧值回写。
  const infoVersionRef = useRef(0);
  const [startupError, setStartupError] = useState<string | null>(null);
  const [actionError, setActionMessage] = useState<FeedbackMessage | null>(null);
  const interfaceScale = useSyncExternalStore(mainWindowScale.subscribe, mainWindowScale.getSnapshot, mainWindowScale.getSnapshot);
  const changeInterfacePercent = (percent: number) => {
    void mainWindowScale.changePercent(percent, readDisplayMode(localStorage)).catch(error => {
      setActionMessage({ tone: "error", text: `界面大小未能调整：${error instanceof Error ? error.message : "请稍后再试"}` });
    });
  };
  const setActionError = (text: string | null) => setActionMessage(text ? { text, tone: "error" } : null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 本次打开设置页需要对焦的分组请求（递增 seq）；打开设置页后由 SettingsPage 按 seq 处理，重开普通设置不再对焦。 */
  const [settingsFocusRequest, setSettingsFocusRequest] = useState<{ seq: number; target: string } | null>(null);
  const focusSeqRef = useRef(0);
  const [todoBusy, setTodoBusy] = useState(true);
  const [todoEditorOpen, setTodoEditorOpen] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsExitActivity, setSettingsExitActivity] = useState<SafeExitActivity>({ draftOpen: false, busy: false });
  const guardedSettingsServices = useMemo(() => trackSettingsActivity(settingsServices, setSettingsBusy, () => { void autoSyncRef.current?.request("resume"); }), []);
  const [smartArrange, setSmartArrange] = useState<SmartArrangeSnapshot | null>(null);
  const [smartArrangeBusy, setSmartArrangeBusy] = useState(false);
  const [selectionShortcut, setSelectionShortcut] = useState<SelectionShortcutSnapshot>({ shortcut: null, active: false, error: null });
  const [selectionShortcutBusy, setSelectionShortcutBusy] = useState(false);
  const [selectionShortcutResult, setSelectionShortcutResult] = useState<SelectionShortcutDelivery | null>(null);
  const selectionShortcutSequence = useRef(0);
  const selectionShortcutAckRef = useRef(0);
  const selectionShortcutInFlight = useRef(false);
  const todoEditorOpenRef = useRef(todoEditorOpen);
  todoEditorOpenRef.current = todoEditorOpen;
  const todoBusyRef = useRef(todoBusy);
  todoBusyRef.current = todoBusy;
  const smartArrangeRef = useRef(smartArrange);
  smartArrangeRef.current = smartArrange;
  const smartArrangeSequence = useRef(0);
  const refreshSmartArrange = useCallback(async () => {
    const sequence = ++smartArrangeSequence.current;
    try {
      const snapshot = await invoke<SmartArrangeSnapshot>("pometodo_smart_arrange_state");
      if (sequence === smartArrangeSequence.current) setSmartArrange(snapshot);
    } catch (error) {
      if (sequence === smartArrangeSequence.current) { setSmartArrange(null); setActionMessage({ tone: "error", text: nativeError(error).message }); }
    }
  }, []);
  useEffect(() => { void refreshSmartArrange(); return () => { smartArrangeSequence.current++; }; }, [refreshSmartArrange]);
  useEffect(() => {
    let alive = true;
    void invoke<SelectionShortcutSnapshot>("pometodo_selection_shortcut_get")
      .then(snapshot => {
        if (!alive) return;
        setSelectionShortcut(snapshot);
        if (snapshot.error) setActionMessage(selectionShortcutFeedback(snapshot.error, "快捷键设置失败"));
      })
      .catch(error => {
        if (!alive) return;
        const message = nativeError(error).message;
        setSelectionShortcut(current => ({ ...current, error: message }));
        setActionMessage(selectionShortcutFeedback(message, "快捷键读取失败"));
      });
    return () => { alive = false; };
  }, []);
  const setSelectionShortcutPreference = useCallback(async (shortcut: string | null) => {
    setSelectionShortcutBusy(true);
    try {
      const snapshot = await invoke<SelectionShortcutSnapshot>("pometodo_selection_shortcut_set", { shortcut });
      setSelectionShortcut(snapshot);
      setActionMessage(null);
    } finally {
      setSelectionShortcutBusy(false);
    }
  }, []);
  const reportSelectionShortcutError = useCallback((message: string | null) => {
    if (!message) {
      setActionMessage(null);
      return;
    }
    setActionMessage(selectionShortcutFeedback(message, "快捷键设置失败"));
  }, []);
  const reportSelectionShortcutOpened = useCallback((requestId: number) => {
    if (requestId !== selectionShortcutSequence.current || selectionShortcutAckRef.current === requestId) return;
    const feedback = selectionShortcutOpenedFeedback(selectionShortcutResult, requestId);
    if (!feedback) return;
    selectionShortcutAckRef.current = requestId;
    void emit("pometodo-selection-shortcut-feedback", feedback).catch(() => undefined);
  }, [selectionShortcutResult]);
  useEffect(() => {
    let alive = true;
    const revealMainWindow = () => {
      void invoke("pometodo_reveal_main").catch(() => undefined);
    };
    const handleShortcutRequest = (event: Event<SelectionShortcutRequest>) => {
      if (!alive || safeExitFrozenRef.current || selectionShortcutInFlight.current) return;
      if (!event.payload?.keyCode) return;
      const blockMessage = selectionShortcutBlockMessage({ todoEditorOpen: todoEditorOpenRef.current, todoBusy: todoBusyRef.current });
      if (blockMessage) {
        setActionMessage({ tone: "error", text: blockMessage });
        revealMainWindow();
        void emit("pometodo-selection-shortcut-feedback", { phase: "blocked", text: blockMessage }).catch(() => undefined);
        return;
      }
      const currentSmartArrange = smartArrangeRef.current;
      if (!currentSmartArrange?.preferences.enabled || !currentSmartArrange.available) {
        const message = "请先启用智能整理";
        setActionMessage({ tone: "error", text: message });
        revealMainWindow();
        void emit("pometodo-selection-shortcut-feedback", { phase: "blocked", text: message }).catch(() => undefined);
        return;
      }
      selectionShortcutInFlight.current = true;
      setActionMessage(null);
      void emit("pometodo-selection-shortcut-feedback", { phase: "start", text: selectionShortcutLine("start") }).catch(() => undefined);
      void invoke<TodoRecognitionResult>("pometodo_recognize_selection", {
        triggerKey: event.payload.keyCode,
        targetWindow: event.payload.targetWindow,
        targetProcessId: event.payload.targetProcessId,
      })
        .then(async result => {
          if (!alive) return;
          if (!selectionResultCanOpenTodo(result)) {
            const message = conciseSelectionShortcutMessage(result.message, "没有整理出可确认的待办内容");
            setActionMessage({ tone: "error", text: message });
            revealMainWindow();
            void emit("pometodo-selection-shortcut-feedback", { phase: "error", text: message }).catch(() => undefined);
            return;
          }
          setActionMessage(null);
          setSettingsOpen(false);
          await invoke("pometodo_reveal_main");
          if (!alive) return;
          setSelectionShortcutResult({ requestId: ++selectionShortcutSequence.current, result });
        })
        .catch(error => {
          if (!alive) return;
          const original = nativeError(error).message;
          const message = conciseSelectionShortcutMessage(original);
          setActionMessage(selectionShortcutFeedback(original));
          revealMainWindow();
          void emit("pometodo-selection-shortcut-feedback", { phase: "error", text: message }).catch(() => undefined);
        })
        .finally(() => {
          selectionShortcutInFlight.current = false;
          safeExitGateRef.current?.activityChanged();
        });
    };
    const subscription = listen<SelectionShortcutRequest>("pometodo-selection-shortcut-request", handleShortcutRequest);
    return () => {
      alive = false;
      void subscription.then(unlisten => unlisten()).catch(() => undefined);
    };
  }, []);
  /** 「现在谁在服务」只在这一处算，扩展、设置页与待办页都读它。 */
  const serving = smartArrangeServing(smartArrange);
  async function updateSmartArrange(preferences: SmartArrangePreferences, notice?: FeedbackMessage) {
    if (smartArrangeBusy) return;
    setSmartArrangeBusy(true);
    const sequence = ++smartArrangeSequence.current;
    try {
      const snapshot = await invoke<SmartArrangeSnapshot>("pometodo_set_smart_arrange", { preferences });
      if (sequence === smartArrangeSequence.current) setSmartArrange(snapshot);
      // 调用方更清楚这一刻该说什么（例如保存 Key 即切换后的一键撤销），有就别说通用回执。
      setActionMessage(notice ?? { tone: "hint", text: snapshot.message });
    } catch (error) { setActionMessage({ tone: "error", text: nativeError(error).message }); }
    finally { setSmartArrangeBusy(false); }
  }
  const useOfficialSmartArrange = useCallback(() => {
    void updateSmartArrange({ enabled: true, source: "official" });
  }, [smartArrangeBusy]);
  const service = useServiceExtension({
    snapshot: smartArrange, serving, busy: smartArrangeBusy, editorOpen: todoEditorOpen, settingsOpen,
    onSnapshot(snapshot) { smartArrangeSequence.current++; setSmartArrange(snapshot); },
    refresh: () => { void refreshSmartArrange(); },
    onMessage: setActionMessage,
    openSettings(target) {
      if (target) { focusSeqRef.current++; setSettingsFocusRequest({ seq: focusSeqRef.current, target }); }
      else setSettingsFocusRequest(null);
      setSettingsOpen(true);
    },
  });
  const feedbackUnread = service.settingsPanes?.feedback?.unread === true;
  const openSettingsEntry = useCallback(() => {
    const target = feedbackSettingsTarget(feedbackUnread);
    if (target) {
      focusSeqRef.current++;
      setSettingsFocusRequest({ seq: focusSeqRef.current, target });
    } else setSettingsFocusRequest(null);
    setSettingsOpen(true);
  }, [feedbackUnread]);
  // 更新：启动安静检查一次，窗口恢复焦点时检查但至少间隔 6 小时。
  const updateController = useMemo(() => createUpdateController(updateServices), []);
  const updateState = useSyncExternalStore(updateController.subscribe, updateController.getSnapshot, updateController.getSnapshot);
  useEffect(() => updateController.mount(), [updateController]);
  useEffect(() => { updateController.checkAuto(); }, [updateController]);
  useEffect(() => {
    const onFocus = () => updateController.checkAuto();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [updateController]);
  /** 云同步自动触发：官方构建才有云端账号，BYOK 拿到 null，一条同步命令都不会发出去。
      协调器随效果创建、随卸载销毁（StrictMode 双挂载后仍可用），数据变更监听通过 ref 拿当前这一个。 */
  const autoSyncRef = useRef<AutoSyncController | null>(null);
  useEffect(() => {
    // 自动同步失败过去是静默的：只等下一轮，没人知道自己已经掉线过。现在第一次失败就说一句，
    // 同一句失败不重复刷屏（30 秒一轮，刷屏比安静更糟）；缓过来必须补一句，否则他只知坏过、不知好没好。
    let lastFailure: string | null = null;
    let lastNavigationWarning: string | null = null;
    const controller = createAutoSyncForMode(service.mode, {
      status: () => guardedSettingsServices.syncStatus(),
      syncNow: () => guardedSettingsServices.syncNow(),
      onFailure(message) {
        if (lastFailure === message) return;
        lastFailure = message;
        setActionMessage({ tone: "error", text: `自动同步没成功：${message}；会自动重试` });
      },
      onSuccess(outcome) {
        const warning = outcome.navigationWarning || null;
        if (warning) {
          if (lastNavigationWarning !== warning) setActionMessage({ tone: "notice", text: syncOutcomeText("任务同步完成", outcome) });
          lastNavigationWarning = warning;
          return;
        }
        if (lastNavigationWarning !== null) {
          lastNavigationWarning = null;
          setActionMessage({ tone: "success", text: syncOutcomeText("导航同步已恢复", outcome) });
        }
        if (lastFailure === null) return;
        lastFailure = null;
        setActionMessage({ tone: "success", text: syncOutcomeText("自动同步已恢复", outcome) });
      },
    });
    autoSyncRef.current = controller;
    if (!controller) return;
    // 窗口收起（托盘、最小化）时不空跑；重新显示或重新拿到焦点时立刻补一次。
    let visible = true;
    void getCurrentWindow().isVisible().then((value) => { visible = value; }).catch(() => undefined);
    void controller.request("resume");
    const poll = window.setInterval(() => { if (visible) void controller.request("interval"); }, AUTO_SYNC_POLL_MS);
    const subscriptions = [
      listen<boolean>("pometodo-main-visibility", ({ payload }) => {
        visible = payload;
        if (payload) void controller.request("resume");
      }),
      getCurrentWindow().onFocusChanged(({ payload: focused }) => { if (focused) void controller.request("resume"); }),
    ];
    for (const promise of subscriptions) void promise.catch(() => undefined);
    return () => {
      if (autoSyncRef.current === controller) autoSyncRef.current = null;
      window.clearInterval(poll);
      for (const promise of subscriptions) void promise.then((unlisten) => unlisten()).catch(() => undefined);
      controller.dispose();
    };
  }, [service.mode, guardedSettingsServices]);
  const updateAvailable = Boolean(updateState.check?.available && updateState.check.release);
  const handleCheckUpdate = useCallback(() => {
    void updateController.checkManual().then(result => {
      if (!result.ok) setActionMessage({ tone: "error", text: result.error });
      else if (result.check.available && result.check.release) setActionMessage({ tone: "notice", text: `发现新版本 v${result.check.release.version}` });
      else setActionMessage({ tone: "notice", text: "已是最新版本" });
    });
  }, [updateController]);
  /** 每版一封信：本机这一版有信才谈弹不弹。装完首启弹一次，弹之前先把已读版本号记下，
      免得用户还没点掉就重启、下次开机又弹一遍。 */
  const letterForCurrentVersion = info ? releaseLetterFor(info.version) : null;
  const [letter, setLetter] = useState<{ version: string; text: string } | null>(null);
  const letterCheckedRef = useRef(false);
  useEffect(() => {
    if (!info || letterCheckedRef.current) return;
    letterCheckedRef.current = true;
    const text = releaseLetterFor(info.version);
    if (!text) return;
    let seen: string | null = null;
    try { seen = window.localStorage.getItem(RELEASE_LETTER_SEEN_KEY); } catch { seen = null; }
    if (seen === info.version) return;
    try { window.localStorage.setItem(RELEASE_LETTER_SEEN_KEY, info.version); } catch { /* 存不下就是下次开机再弹一次 */ }
    setLetter({ version: info.version, text });
  }, [info]);
  const [refreshRequest, setRefreshRequest] = useState(0);
  const [focusTaskRequest, setFocusTaskRequest] = useState<TaskFocusRequest>();
  const [pendingRequest, setPendingRequest] = useState(0);
  // 双击浮球打开：回到上次收起面板时那一页（各形态分开记，重启后仍在）。
  const [restoreRequest, setRestoreRequest] = useState(0);
  // 拖图进浮球：球那侧只接收，核对一律回主窗口新增页；这里只把跨窗口载荷递下去，
  // 怎么去重、挂到哪个草稿上由 TodoPage 判（它会回一句 ack，球靠这句决定要不要补话）。
  const [floatingDropRequest, setFloatingDropRequest] = useState<FloatingDropHandoff | null>(null);
  const [savingTheme, setSavingTheme] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  const [maximized, setMaximized] = useState(false);
  /** 上一次读到的最大化状态：用来判断"是用户在动窗口"还是启动时的首次同步。 */
  const lastMaximizedRef = useRef<boolean | null>(null);
  const canInstall = canInstallUpdate({
    todoBusy, todoEditorOpen, todoLoginOpen: service.editorBusy, accountBusy: service.busy, settingsBusy,
    smartArrangeBusy, themeSaving: savingTheme, pinSaving: savingPin, installing: updateState.installing,
  });
  // 安装器已经启动不代表存在待保存数据，不能用 installing 把自己的退出请求永远挡住。
  const safeExitActivity: SafeExitActivity = {
    draftOpen: todoEditorOpen || service.editorBusy || settingsExitActivity.draftOpen,
    busy: !info || todoBusy || service.busy || service.arrangeBusy || settingsBusy || settingsExitActivity.busy || smartArrangeBusy || savingTheme || savingPin || interfaceScale.busy || selectionShortcutBusy,
  };
  const safeExitActivityRef = useRef(safeExitActivity);
  safeExitActivityRef.current = safeExitActivity;
  useEffect(() => {
    const gate = createSafeExitGate({
      listen: handler => listen<SafeExitRequest>("pometodo-safe-exit-request", ({ payload }) => handler(payload)),
      pending: () => invoke<SafeExitRequest | null>("pometodo_safe_exit_pending"),
      reply: (requestId, status) => invoke("pometodo_safe_exit_reply", { requestId, status }),
      activity: () => ({
        ...safeExitActivityRef.current,
        // 原生快捷键并不保证触发 React 重渲染，因此在请求到达时实时读进行中标记。
        busy: safeExitActivityRef.current.busy || selectionShortcutInFlight.current,
        // 整理结果已经返回但编辑页尚未确认接收时，同样属于必须保留的内容。
        draftOpen: safeExitActivityRef.current.draftOpen || selectionShortcutSequence.current > selectionShortcutAckRef.current,
      }),
      freeze(value) { safeExitFrozenRef.current = value; setSafeExitFrozen(value); },
      notice(text) {
        setActionMessage({ tone: "notice", text });
        void invoke("pometodo_reveal_main").catch(() => undefined);
      },
    });
    safeExitGateRef.current = gate;
    void gate.start();
    return () => { safeExitGateRef.current = null; gate.dispose(); };
  }, []);
  useEffect(() => { safeExitGateRef.current?.activityChanged(); }, [safeExitActivity.busy, safeExitActivity.draftOpen]);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  /** 滑条拖动中的即时值：底色要立刻跟着变，落盘由设置页防抖处理。 */
  const [opacityPreview, setOpacityPreview] = useState<number | null>(null);
  /** 层级与「贴在桌面上」都走设置：以前那颗置顶按钮只改运行时窗口，重启就丢。 */
  const windowLevel = info?.windowLevel ?? "normal";
  const desktopPinned = info?.pinnedToDesktop ?? false;
  /** 置顶的实际结果：贴桌面必然置顶，单独的层级开关也置顶。窗口样式由看门狗按住这个值。 */
  const topmost = desktopPinned || windowLevel === "top";
  const settingsButton = useRef<HTMLButtonElement>(null);
  const leaveSettingsPage = useMemo(() => createSettingsLeaveGate({
    closeSettings: () => {
      setSettingsOpen(false);
      requestAnimationFrame(() => settingsButton.current?.focus());
    },
  }), []);
  const preference = info?.theme ?? "system";
  const theme = preference === "system" ? (systemDark ? "dark" : "light") : preference;

  useLayoutEffect(() => {
    applyPanelPalette(document.documentElement, info?.panelPalette);
  }, [info?.panelPalette]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const changed = () => setSystemDark(media.matches);
    return listenMediaQuery(media, changed);
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    // 换主题的那一帧关掉所有过渡：侧栏、卡片各有各的 transition，
    // 有的瞬间变、有的慢慢渐，过渡期间半深半浅，看起来像画面被撕开。
    root.classList.add("is-theme-switching");
    root.dataset.theme = theme;
    const timer = window.setTimeout(() => root.classList.remove("is-theme-switching"), 80);
    return () => window.clearTimeout(timer);
  }, [theme]);

  /** 面板透明度：整块内容统一一档（见 workspace-extra.css 末尾那段说明）。
      窗口样式要在这里再补一次：tao 显示窗口时会重写扩展样式，把启动时补的那次抹掉。 */
  useLayoutEffect(() => {
    const root = document.documentElement;
    const opacity = (opacityPreview ?? info?.panelOpacity ?? 100) / 100;
    root.style.setProperty("--panel-opacity", String(opacity));
    root.dataset.panelTranslucent = opacity < 1 ? "on" : "off";
    void invoke("pometodo_refresh_window_transparency", { opacity: Math.round(opacity * 100) }).catch(() => undefined);
  }, [opacityPreview, info?.panelOpacity, theme]);

  /** 窗口层级与锁定态：交给 Rust 那边的看门狗按住（tao 会异步重写窗口样式）。
      锁定态同时在 html 上留开关，界面用它画那一圈"我锁住了"的细描边。 */
  useLayoutEffect(() => {
    document.documentElement.dataset.panelLocked = desktopPinned ? "on" : "off";
    void invoke("pometodo_set_window_flags", { pinned: desktopPinned, topmost }).catch(() => undefined);
  }, [desktopPinned, topmost]);

  useEffect(() => {
    let active = true;
    let resizedUnlisten: (() => void) | undefined;
    const version = infoVersionRef.current;
    // 最大化状态决定右上角图标画"最大化"还是"还原"：和系统窗口按钮一样，
    // 状态从窗口本身读，而不是自己记一个可能与实际不符的布尔值。
    const syncMaximized = () => {
      void getCurrentWindow().isMaximized().then((value) => {
        if (!active) return;
        // 最大化状态变了 = 用户主动动了窗口（最大化／还原），
        // 广播出去让待办页别把它当成"切换形态途中的尺寸过渡"而跳过。
        if (lastMaximizedRef.current !== null && lastMaximizedRef.current !== value) {
          window.dispatchEvent(new CustomEvent("pometodo:window-state-changed"));
        }
        lastMaximizedRef.current = value;
        setMaximized(value);
      }).catch(() => {});
    };
    syncMaximized();
    void getCurrentWindow().onResized(syncMaximized)
      .then((unlisten) => { if (active) resizedUnlisten = unlisten; else unlisten(); })
      .catch(() => {});
    invoke<AppInfo>("pometodo_app_info").then((result) => { if (active && version === infoVersionRef.current) setInfo(result); })
      .catch((error: unknown) => { if (active) setStartupError(nativeError(error).message); });
    const subscriptions = [
      listen<string>("pometodo-system-error", ({ payload }) => { if (active) setActionError(payload); }),
      listen('pometodo-selection-open-settings',()=>{if(active && !safeExitFrozenRef.current){focusSeqRef.current++;setSettingsFocusRequest({seq:focusSeqRef.current,target:'selectionCapture'});setSettingsOpen(true);}}),
      listen<boolean>("pometodo-floating-enabled", ({ payload }) => {
        if (active) setInfo(current => current ? { ...current, floatingBallEnabled: payload } : current);
      }),
      listen<OpenRequest>("pometodo-open", ({ payload }) => {
        if (!active || safeExitFrozenRef.current) return;
        if (payload.settings) setSettingsOpen(true);
        else if (!leaveSettingsPage()) return;
        if (payload.taskId) setFocusTaskRequest({ taskId: payload.taskId, intent: payload.intent, requestId: payload.requestId });
        else if (payload.pending) setPendingRequest(payload.requestId);
        else if (payload.restore) setRestoreRequest(payload.requestId);
      }),
      // 拖图进浮球：球只负责接收，核对一律回主窗口新增页（判定与话术在球那侧的 xiaoqi/drop.ts）。
      // 这里只做"存下来交给待办页"，能不能落地、要不要回"没接住"由待办页判并向球发 ack。
      listen<FloatingDropHandoff>("pometodo-floating-drop", ({ payload }) => {
        if (active && !safeExitFrozenRef.current && payload) setFloatingDropRequest(payload);
      }),
      listen("pometodo-data-changed", () => {
        if (active) setRefreshRequest((value) => value + 1);
        // 本机一有落盘就把这一轮变更交给自动同步；协调器自己判断是否真有待上传内容。
        void autoSyncRef.current?.request("local-change");
        const infoVersion = infoVersionRef.current;
        void invoke<AppInfo>("pometodo_app_info").then((result) => { if (active && infoVersion === infoVersionRef.current) setInfo(result); })
          .catch((error: unknown) => { if (active) setActionError(nativeError(error).message); });
      }),
    ];
    for (const promise of subscriptions) void promise.catch((error: unknown) => { if (active) setActionError(nativeError(error).message); });
    return () => {
      active = false;
      resizedUnlisten?.();
      for (const promise of subscriptions) void promise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [leaveSettingsPage]);

  const onSettingsChanged = useCallback((snapshot: SettingsSnapshot) => {
    void refreshSmartArrange();
    setInfo(current => ({ serviceMode: current?.serviceMode ?? "byok", dataDirectory: snapshot.dataDirectory, theme: snapshot.settings.theme, panelOpacity: snapshot.settings.panelOpacity,
      panelPalette: snapshot.settings.panelPalette, floatingBallPalette: snapshot.settings.floatingBallPalette,
      windowLevel: snapshot.settings.windowLevel, pinnedToDesktop: snapshot.settings.pinnedToDesktop, version: snapshot.version,
      customers: snapshot.customers, categories: snapshot.categories, quickDueOptions: snapshot.settings.quickDueOptions, todoTabOrder: snapshot.settings.todoTabOrder, todoTabLabels: snapshot.settings.todoTabLabels, todoTabHidden: snapshot.settings.todoTabHidden,
      closeAction: snapshot.settings.closeAction, floatingBallEnabled: snapshot.settings.floatingBallEnabled, floatingBallSkin: snapshot.settings.floatingBallSkin, customerLabel: snapshot.settings.customerLabel, todoSortOrder: snapshot.settings.todoSortOrder }));
    setRefreshRequest((value) => value + 1);
  }, [refreshSmartArrange]);

  const updateTodoTabSettings = useCallback(async (patch: TodoTabSettingsPatch) => {
    try {
      const snapshot = await guardedSettingsServices.update(patch);
      onSettingsChanged(snapshot);
      return { ok: true as const };
    } catch (error) {
      const message = nativeError(error).message;
      setActionMessage({ tone: "error", text: message });
      return { ok: false as const, message };
    }
  }, [guardedSettingsServices, onSettingsChanged]);

  /** 侧栏分类条目的右键动作：用写回的快照刷新 info，侧栏立刻显示新名字、新颜色或收起刚隐藏的那条。 */
  const categoryActions = useMemo(() => ({
    rename: async (originalName: string, displayName: string) => {
      onSettingsChanged(await guardedSettingsServices.renameCategory(originalName, displayName));
    },
    setColor: async (originalName: string, color: string) => {
      onSettingsChanged(await guardedSettingsServices.setCategoryColor(originalName, color));
    },
    hide: async (originalName: string) => {
      onSettingsChanged(await guardedSettingsServices.setCategoryHidden(originalName, true));
    },
  }), [guardedSettingsServices, onSettingsChanged]);

  async function setTheme(value: SettingsTheme) {
    if (!info || savingTheme) return;
    setSavingTheme(true); setActionError(null);
    try {
      await invoke("pometodo_set_theme", { theme: value });
      setInfo((current) => current ? { ...current, theme: value } : current);
    } catch (error) { setActionMessage({ tone: "error", text: nativeError(error).message }); }
    finally { setSavingTheme(false); }
  }

  async function windowAction(action: "minimize" | "close" | "hide") {
    if (mainWindowScale.getSnapshot().busy) return;
    try {
      if (action === "hide") await hideMainPanel();
      else await getCurrentWindow()[action]();
    }
    catch (error) { setActionMessage({ tone: "error", text: nativeError(error).message }); }
  }

  const escapeModalRef = useRef({ letter, installing: updateState.installing });
  escapeModalRef.current = { letter, installing: updateState.installing };
  // Install before child passive capture listeners, and retain that ordering across renders.
  useLayoutEffect(() => installMainEscape(window, () => {
    const activity = safeExitActivityRef.current;
    return activity.busy || activity.draftOpen || safeExitFrozenRef.current || Boolean(escapeModalRef.current.letter) ||
      escapeModalRef.current.installing || selectionShortcutInFlight.current ||
      selectionShortcutSequence.current > selectionShortcutAckRef.current;
  }, () => { void windowAction("hide"); }), []);

  /** 改层级／贴在桌面上：先落盘，快照回来后由窗口看门狗把样式按住。 */
  async function setWindowStyle(patch: Partial<Pick<AppSettings, "windowLevel" | "pinnedToDesktop">>) {
    if (!info || savingPin) return;
    setSavingPin(true);
    setActionError(null);
    try {
      onSettingsChanged(await guardedSettingsServices.update(patch));
    } catch (error) { setActionError(nativeError(error).message); }
    finally { setSavingPin(false); }
  }

  function togglePin() {
    if (desktopPinned) return;
    void setWindowStyle({ windowLevel: topmost ? "normal" : "top" });
  }

   const closeLabel = info?.closeAction === "exit" ? "退出 PomeTodo" : "收起到托盘";
   const titlebarDate = formatTodoHeaderDate(new Date());
   /** 待办页、设置页、更新页都自带 4173 新版顶栏；宿主标题栏只留给这三页都还没出现的状态
       （数据没打开、组件不一致、还在加载）——那时窗口没有别的可拖、可最小化、可关的外框。 */
   const settingsLayerVisible = !info || Boolean(startupError) || info.serviceMode !== service.mode;
   const workspaceWindow = useMemo(() => ({
     theme: theme as "light" | "dark",
     themePreference: preference,
     pinned: topmost,
     desktopPinned,
     windowLevel,
     busy: savingTheme || savingPin || interfaceScale.busy,
     closeLabel,
     onToggleTheme: () => void setTheme(theme === "dark" ? "light" : "dark"),
     onSetTheme: (value: SettingsTheme) => void setTheme(value),
     onTogglePin: () => togglePin(),
     onSetPinnedToDesktop: (value: boolean) => void setWindowStyle({ pinnedToDesktop: value }),
     onSetWindowLevel: (value: "normal" | "top") => void setWindowStyle({ windowLevel: value }),
     feedbackUnread,
     onOpenSettings: openSettingsEntry,
     // 更新入口挂在常驻顶栏（宿主标题栏只在窗口没有页面级顶栏时才出现，把图标留在里面等于没人能进更新页）。
     // 点它不另开一页：直接落到设置页「关于」，那里同一套版式里就有版本与更新行。
     updateAvailable,
     onOpenUpdate: () => { focusSeqRef.current++; setSettingsFocusRequest({ seq: focusSeqRef.current, target: "about" }); setSettingsOpen(true); },
     onMinimize: () => void windowAction("minimize"),
     maximized,
     onMaximize: () => {
       if (mainWindowScale.getSnapshot().busy) return;
       const win = getCurrentWindow();
       void win.toggleMaximize()
         .then(() => win.isMaximized())
         .then((value) => setMaximized(value))
         .catch((error: unknown) => setActionError(nativeError(error).message));
     },
     onClose: () => void windowAction("close"),
     // info 必须进依赖：这一组回调是在 useMemo 里建的，不随每次渲染重建。
    // 少了 info，闭包就一直停在"数据还没加载"的那一版，
    // 于是点主题按钮时 setTheme 里读到的 info 是 null，直接return，
    // 表现就是"点了完全没反应"——而且时好时坏（取决于 useMemo 何时重算）。
  }), [closeLabel, desktopPinned, feedbackUnread, info, interfaceScale.busy, maximized, openSettingsEntry, savingPin, savingTheme, theme, topmost, updateAvailable, windowLevel]);
   return <div className="pometodo-shell" inert={safeExitFrozen || undefined} aria-busy={safeExitFrozen || undefined}>
     {settingsLayerVisible && <header className="pome-titlebar">
       <div className="pome-title-date" data-tauri-drag-region title={titlebarDate} aria-label={`今天 ${titlebarDate}`}>
         <img className="pome-title-logo" src={pometodoLogo} alt="PomeTodo" data-tauri-drag-region />
         <span className="pome-title-date-text" data-tauri-drag-region>{titlebarDate}</span>
       </div>
      <div className="pome-title-tools">
        <button className="pome-icon-button" aria-label="切换明暗主题" title="切换明暗主题" disabled={!info || savingTheme} onClick={() => void setTheme(theme === "dark" ? "light" : "dark")}><Icon kind="theme" /></button>
        <button ref={settingsButton} className={`pome-icon-button feedback-settings-entry${feedbackUnread ? " has-feedback-reply" : ""}`} aria-label={feedbackUnread ? "反馈有新回复" : "设置"} title={feedbackUnread ? "反馈有新回复" : "设置"} disabled={!info || settingsOpen || todoBusy} onClick={openSettingsEntry}>{feedbackUnread ? <FeedbackReplyIcon size={18} /> : <Icon kind="settings" />}</button>
        <button className="pome-icon-button" aria-label={desktopPinned ? "贴在桌面时保持置顶" : topmost ? "取消置顶" : "置顶窗口"} title={desktopPinned ? "贴在桌面时保持置顶" : topmost ? "取消置顶" : "置顶窗口"} aria-pressed={topmost} disabled={!info || savingPin || desktopPinned} onClick={togglePin}><Icon kind="pin" /></button>
        <button className="pome-icon-button" aria-label="最小化" title="最小化" onClick={() => void windowAction("minimize")}><Icon kind="minimize" /></button>
        <button className="pome-icon-button pome-close-button" aria-label={closeLabel} title={closeLabel} onClick={() => void windowAction("close")}><Icon kind="close" /></button>
      </div>
    </header>}
    <main className="pome-content">
      {startupError ? <section className="pome-startup-state" role="alert"><h1>未能打开本地数据</h1><p>{startupError}</p><p>请检查后重新启动 PomeTodo，原数据文件会保留。</p></section>
        : info && info.serviceMode !== service.mode ? <section className="pome-startup-state" role="alert"><h1>程序组件不一致</h1><p>请重新安装完整版本，原数据文件会保留。</p></section>
        : info ? <>
          <div className="pome-page" hidden={settingsOpen} inert={settingsOpen || undefined}>
            <TodoPage services={todoServices} smartArrangeAvailable={smartArrange?.available ?? false} smartArrangeLabel={service.entry.label} smartArrangeTone={service.entry.tone} onEnableSmartArrange={service.openEntry} onBusyChange={setTodoBusy} onEditorOpenChange={setTodoEditorOpen} onSelectionShortcutOpened={reportSelectionShortcutOpened}
              workspaceWindow={workspaceWindow} loginPanel={service.editorContent} systemMessage={actionError} onDismissSystemMessage={() => setActionError(null)} selectionShortcutResult={selectionShortcutResult} onOpenSettings={openSettingsEntry} onOpenStatusManager={() => { focusSeqRef.current++; setSettingsFocusRequest({ seq: focusSeqRef.current, target: "statuses" }); setSettingsOpen(true); }}
              onOpenCategoryManager={() => { focusSeqRef.current++; setSettingsFocusRequest({ seq: focusSeqRef.current, target: "categories" }); setSettingsOpen(true); }}
              onRenameCategory={categoryActions.rename} onSetCategoryColor={categoryActions.setColor} onHideCategory={categoryActions.hide}
              onOpenAttachment={openAttachment} onImportAttachment={importAttachment} pendingRequest={pendingRequest} restoreRequest={restoreRequest} floatingDropRequest={floatingDropRequest} active={!settingsOpen} refreshRequest={refreshRequest} quickDueOptions={JSON.stringify(info.quickDueOptions)} todoTabOrder={info.todoTabOrder} todoTabLabels={info.todoTabLabels} todoTabHidden={info.todoTabHidden} todoTabSettingsBusy={settingsBusy} onUpdateTodoTabSettings={updateTodoTabSettings} categorySettings={info.categories} customerSuggestions={info.customers.map((customer) => customer.displayName)} customerLabel={info.customerLabel} todoSortOrder={info.todoSortOrder} focusTaskRequest={focusTaskRequest}
              searchGuessAllowed={searchGuessAllowed} semanticSearch={searchGuessAllowed ? semanticSearch : undefined} semanticStatus={searchGuessAllowed ? semanticStatusProbe : undefined}
              semanticModelPhase={searchGuessAllowed ? semanticModel.phase : undefined}
              arrangedRenewal={service.mode === "official" && serving !== "byok" ? service.arrangedRenewal : undefined}
              />
          </div>
          {settingsOpen && <div className="pome-page">
            {/* 各设置草稿只上报活动标记，正文和凭据始终留在原组件。 */}
            <SettingsPage workflowServices={todoServices} onExitActivityChange={setSettingsExitActivity} appearanceScale={{ percent: interfaceScale.percent, busy: interfaceScale.busy, onChange: changeInterfacePercent }} workspaceWindow={workspaceWindow} semanticSearchAvailable={info.semanticSearchAvailable === true} searchGuessModel={searchGuessAllowed ? semanticModel : undefined} services={guardedSettingsServices} servicePanes={service.settingsPanes} smartArrangeSummary={service.settingsSummary} sync={{ officialServicesEnabled: service.mode === "official" }} onCheckUpdate={handleCheckUpdate} updateChecking={updateState.checking} onOpenReleaseLetter={letterForCurrentVersion && info ? () => setLetter({ version: info.version, text: letterForCurrentVersion }) : undefined} update={{ actionError: updateState.actionError, onRedownload: () => updateController.redownload(), installationMode: updateState.check?.installationMode, available: updateAvailable, release: updateState.check?.available ? updateState.check.release : null, download: updateState.download, progress: updateState.progress, installing: updateState.installing, canInstall, onDownload: () => updateController.download(), onInstall: () => updateController.install() }} activeTheme={info.theme} smartArrange={{ officialServicesEnabled: service.mode === "official", serving, snapshot: smartArrange, busy: smartArrangeBusy || service.arrangeBusy, onChange: (preferences, notice) => void updateSmartArrange(preferences, notice), selectionShortcut: selectionShortcut.shortcut, selectionShortcutBusy: selectionShortcutBusy, selectionShortcutError: selectionShortcut.error, onSetSelectionShortcut: setSelectionShortcutPreference, onSelectionShortcutError: reportSelectionShortcutError }} systemMessage={actionError} onDismissSystemMessage={() => setActionError(null)} floatingBallEnabled={info.floatingBallEnabled} onResetFloatingBall={() => { void emit("pometodo-floating-reset").catch(() => undefined); }} onChanged={onSettingsChanged} onBack={() => void leaveSettingsPage()} settingsFocusRequest={settingsFocusRequest} todoTabOrder={info.todoTabOrder} todoTabLabels={info.todoTabLabels} todoTabHidden={info.todoTabHidden} todoTabSettingsBusy={settingsBusy} onUpdateTodoTabSettings={updateTodoTabSettings} categories={info.categories} onPanelOpacityPreview={setOpacityPreview} />
          </div>}
        </> : <div className="pome-startup-state" role="status">正在打开待办…</div>}
    </main>
    {letter && <ReleaseLetterDialog version={letter.version} text={letter.text} onClose={() => setLetter(null)} />}
  </div>;
}
