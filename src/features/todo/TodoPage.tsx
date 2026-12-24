/**
 * 待办主页：4173 高保真工作区的正式实现。
 *
 * 展示层全部走 next/ 目录下的移植组件（顶栏、侧栏、工具栏、任务卡、编辑页），
 * 数据与动作仍然只经过正式 TodoServices 与 useTodoController；
 * 两种形态（快捷面板／工作台）共用同一份草稿、搜索、选中任务与滚动位置。
 */
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { TaskNextIcon } from "../../components/TaskActionIcons";
import type { AttachmentMeta, TaskFocusRequest, TodoPageProps, TodoRecognitionDraft, TodoFilter, TodoTask } from "../../contracts/todo";
import type { SelectionShortcutDelivery } from "../../contracts/selectionShortcut";
import type { TodoTabKey, TodoTabLabelKey, TodoTabLabels, TodoTabSettingsPatch, TodoTabSettingsUpdateResult } from "../../contracts/todoTabs";
import type { CategorySetting } from "../../contracts/settings";
import type { TodoDraftFields, TodoWorkflowAction } from "./todoModel";
import {
  TODO_BATCH_SIZE,
  appendTodoRecognitionAttachments,
  applyTodoRecognitionDraft,
  isTodoInToday,
  parseTodoQuickDueOptions,
  dueWordsFor,
  toTodoDateInputValue,
  toTodoDateTimeInputValue,
  toTodoIsoDate,
  toTodoIsoDateTime,
} from "./todoModel";
import { todoTexts } from "./todoTexts";
import { wordPackFor, type TodoWordPack } from "./wordPacks";
import { useTodoController } from "./useTodoController";
import { TASK_ACTION_FEEDBACK_EVENT, type TaskActionFeedback } from "../../contracts/taskActionFeedback";
import { TaskStepsDialog } from "./next/TaskStepsDialog";
import { isValidRepeatRule, rememberRepeatRule } from "./next/repeatPresentation";
import { repeatForSave } from "./repeatDraft";
import { repeatCompletionText } from "./repeatFeedback";
import type { RepeatRule } from "../../contracts/todo";

function notifyFloatingTaskAction(action: TaskActionFeedback) {
  void emitTo("floating", TASK_ACTION_FEEDBACK_EVENT, { action }).catch(() => undefined);
}
import "./primitives.css";
import "./next/workspace.css";
import "./next/workspace-overview.css";
import { importAttachment } from "./importAttachment";
import { getTodoRecognitionSource, type TodoRecognitionTrigger } from "./recognitionSource";
import { clipboardIntent, hasTodoDraftContent } from "./smartArrange";
import { newTaskCategory, rememberNewTaskCategory } from "./newTaskCategory";
import { isTodoSearchDismissKey, isTodoSearchShortcut } from "./searchState";
import { applyFieldHits, applyGuessHits, conditionNoteFor, createGuessSearchRunner, guessHintFor, prepareNoteFor, readSearchGuessEnabled } from "./searchGuess";
import type { GuessOutcome, ModelPreparePhase } from "./searchGuess";
import type { SearchGuessNote } from "./next/WorkspaceTaskList";
import { shouldCollapseTodoSearch, TODO_SEARCH_COMPACT_MEDIA_QUERY } from "./searchLayout";
import { VIEW_TO_TAB_KEY, customizedViews, type LabeledView, getTodoTabLabel, isTodoTabVisible, normalizeTodoTabHidden, normalizeTodoTabLabels, normalizeTodoTabOrder, withTabLabel, withoutTabLabel } from "./statusTabs";
import type { SmartArrangeEntryTone } from "../../extensions/types";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { mainWindowScale } from "../../native/mainWindowScale";
import { INTERFACE_SCALE_SETTLED_EVENT } from "../../app/interfaceScale";
import { emitTo } from "@tauri-apps/api/event";
import type { FloatingDropAck, FloatingDropHandoff } from "../../contracts/floatingDrop";
import {
  AUTO_WORKBENCH_FULL_MIN_WIDTH,
  DISPLAY_MODE_QUICK,
  DISPLAY_MODE_WORKBENCH,
  DEFAULT_DISPLAY_PROFILES,
  getDisplayModeForWidth,
  getLayoutBandForWidth,
  readDisplayProfiles,
  readDisplayMode,
  readWorkbenchSidebarCollapsed,
  rememberDisplayProfile,
  writeDisplayProfiles,
  writeDisplayMode,
  writeWorkbenchSidebarCollapsed,
  type DisplayProfiles,
  type DisplayMode,
} from "./workspaceMode";
import {
  beginTemporaryWorkbench,
  createWorkspaceSession,
  recordWorkspaceIntent,
  resolveWorkspaceEditorExit,
} from "./workspaceSession";
import { WorkspaceChrome, type WorkspaceWindowActions } from "./next/WorkspaceChrome";
import { ResponsiveWorkspace } from "./next/ResponsiveWorkspace";
import { WorkspaceSidebar, WorkspaceSidebarFooter, StatusNav, type StatusTab, type WorkspaceSource } from "./next/WorkspaceSidebar";
import { WorkspaceToolbar } from "./next/WorkspaceToolbar";
import { WorkspaceTaskList, collectCategories, categoryColorOf } from "./next/WorkspaceTaskList";
import { WorkspaceEditor, type SmartStage, type WorkspaceDraft } from "./next/WorkspaceEditor";
import { TaskDateQuickDialog } from "./next/TaskDateQuickDialog";
import { applyTaskDateQuickPatch, taskDateQuickBlockedReason, type TaskDateQuickPatch } from "./next/taskDateQuickEdit";
import { TASK_LOCATION_HIGHLIGHT_MS } from "./next/WorkspaceTaskCard";
import {usePanelFileDrop} from "./next/panelFileDrop";
import {Paperclip} from "./next/icons";
import "./next/panel-file-drop.css";
import { WorkspaceFeedback, type FeedbackMessage } from "./next/WorkspaceFeedback";
import { smartRecognitionNotice, smartRecognitionResultOf, type SmartRecognitionResult } from "./recognitionStatus";
import { toWorkspaceTask, type WorkspaceTask } from "./next/formalTodoAdapter";
import { getWorkspaceGroups, type WorkspaceView } from "./next/workspaceGroups";
import { readPanelLastPages, resolvePanelPage, writePanelLastPage } from "./panelLastPage";
import { canExpandOverviewSidebar, WorkspaceOverview, OverviewColumnMenu, type OverviewColumnLabels, type OverviewLayoutMetrics } from "./next/WorkspaceOverview";
import { createOverviewActionRunner, type OverviewActionResult } from "./next/overviewActions";
import {
  filterOverviewTasks,
  groupOverviewTasks,
  readOverviewPreferences,
  writeOverviewPreferences,
  type OverviewColumnId,
  type OverviewPreferences,
} from "./next/overviewModel";
import { OverviewIcon } from "./next/OverviewIcon";
import { ColumnsIcon } from "./next/ColumnsIcon";
import { categoryKey, countTasksByCategory, filterWaitingTasks, getTodoDueInfo, taskMatchesCategory } from "./todoModel";
import { resolveSearchMatcher, searchConditionLabel } from "./conditionQuery";
import { collectSourceSuggestions, countSourceUsage } from "./sourceSuggestions";
import { selectionResultCanOpenTodo } from "./selectionRecognition";
import {WorkRecordList,WorkCalendar} from './next/WorkRecordViews';
import './next/work-records-integration.css';
import {useCalendarScheduleDrag} from './next/useCalendarScheduleDrag';
import {calendarScheduleDraft,calendarUndoDraft,readCalendarScheduleUndo,type CalendarScheduleUndo} from './calendarSchedule';
import {defaultWorkflow,workflowTaskPresentation} from './workflowPresentation';
import {buildWorkflowNavigation,filterWorkflowStage} from './workflowNavigation';
import type {WorkflowDefinition} from '../../contracts/todo';
import {selectRecordTasks,type RecordDateBasis,type RecordRange} from './next/workRecordViewsModel';
import {WorkspaceTaskCard} from './next/WorkspaceTaskCard';
import {WorkflowOverview,groupWorkflowOverview} from './next/WorkflowOverview';
import {DotsSixVertical,Check,ArrowCounterClockwise,CalendarBlank,ListChecks,DotsThree} from './next/icons';

type HostedTodoPageProps = TodoPageProps & {
  onOpenAttachment?: (path: string) => Promise<void>;
  onImportAttachment?: (png: string, name?: string) => Promise<string>;
  pendingRequest?: number;
  /** 双击浮球打开：回到上次收起面板时那一页（按形态各记一份）。 */
  restoreRequest?: number;
  /** 拖图进浮球带过来的那一张：由宿主把原生事件原样递下来，本页决定挂到哪、要不要回 ack。 */
  floatingDropRequest?: FloatingDropHandoff | null;
  smartArrangeAvailable?: boolean;
  smartArrangeLabel?: string;
  /** 整理完成横幅尾部的续费入口，由官方扩展给出；缺省时横幅保持原样。 */
  arrangedRenewal?: ReactNode;
  smartArrangeTone?: SmartArrangeEntryTone;
  onEnableSmartArrange?: () => void;
  onOpenSettings?: () => void;
  /** 打开设置页的「状态管理」分页（侧栏齿轮的落点）。 */
  onOpenStatusManager?: () => void;
  /** 打开设置页的「分类管理」分页（「分类」标题旁齿轮的落点）。 */
  onOpenCategoryManager?: () => void;
  /** 侧栏分类条目的右键动作：改的是展示配置，任务数据不受影响。 */
  onRenameCategory?(originalName: string, displayName: string): Promise<void>;
  onSetCategoryColor?(originalName: string, color: string): Promise<void>;
  onHideCategory?(originalName: string): Promise<void>;
  /** 分类的展示配置（显示名、是否隐藏、顺序）；侧栏与筛选以它为准。 */
  categorySettings?: CategorySetting[];
  loginPanel?: ReactNode;
  onEditorOpenChange?: (open: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  customerLabel?: string;
  /** 设置里的列表排序；没传按交付时间。 */
  todoSortOrder?: "due" | "added";
  todoTabOrder?: TodoTabKey[];
  todoTabLabels?: TodoTabLabels;
  todoTabHidden?: TodoTabLabelKey[];
  todoTabSettingsBusy?: boolean;
  onUpdateTodoTabSettings?(patch: TodoTabSettingsPatch): Promise<TodoTabSettingsUpdateResult>;
  /** 宿主提供的顶栏窗口动作；测试环境可省略。 */
  workspaceWindow?: WorkspaceWindowActions & { closeLabel?: string };
  /** 宿主注入的右下角消息（与页面内提示合并展示）。 */
  systemMessage?: FeedbackMessage | null;
  onDismissSystemMessage?: () => void;
  /** 自带 Key 正在服务时整理失败的退路：当时的官方剩余次数与改用官方服务的动作。开源版没有官方服务，不传。 */
  /**
   * 「接管搜索框」的归属判定：宿主按 `floatingBallSkin === "xiaomo"` 传入，与设置页同一份原生设置。
   * 为假（经典浮球、或宿主没给）时整条功能不生效——不是只藏开关，而是一次向量查询都不发。
   */
  searchGuessAllowed?: boolean;
  /**
   * 语义检索入口（Rust 侧真模型）：一次查询返回**两组已判完的 id**（字段等值命中／猜的），
   * 判据与条数上限都在 Rust 那一份，这里不接受 limit。没有模型文件／推理失败会 reject，
   * 界面据此静默退回关键字。
   */
  semanticSearch?: (query: string) => Promise<GuessOutcome>;
  /** 探测本机模型是否就绪；就绪前不发任何查询，避免「没装模型」的用户看到一行闪一下的提示。 */
  semanticStatus?: () => Promise<boolean>;
  /**
   * 本机模型的准备状态（装脑子由宿主在程序启动时就在后台悄悄起），由宿主一处持有、设置页共用同一份。
   * 这里只读不用作判定：是否开启仍只看 `searchGuessAllowed` 与那个开关；起不起下载也不归这里判。
   */
  semanticModelPhase?: ModelPreparePhase;
  selectionShortcutResult?: SelectionShortcutDelivery | null;
};
export type TodoPageComponent = (props: HostedTodoPageProps) => ReactElement;

/** 只有桌面运行时有原生窗口；浏览器预览靠 CSS 按视口展示同一工作区。 */
function isDesktopRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * 按形态调整原生窗口尺寸。返回是否成功，失败时由调用方给出可见提示，
 * 不再静默吞掉——否则会出现“形态切了但窗口没变”的错乱界面。
 */

function profilesHeightFallback(): number {
  return DEFAULT_DISPLAY_PROFILES.quick.height;
}

/** 两种形态保留各自的页面尺寸，原生窗口统一应用主窗比例。 */
async function resizeWorkspaceWindow(mode: DisplayMode, profiles: DisplayProfiles = DEFAULT_DISPLAY_PROFILES, exitMaximized = true, initial = false): Promise<boolean> {
  if (!isDesktopRuntime()) return false;
  try {
    const windowRef = getCurrentWindow();
    if (!exitMaximized && await windowRef.isMaximized()) return true;
    await mainWindowScale.resizeMode(mode, profiles[mode], { initial, restore: exitMaximized });
    return true;
  } catch (error) {
    console.error("切换形态时调整窗口尺寸失败：", error);
    return false;
  }
}

/** 展示视图到正式筛选键的映射。 */
const WORKSPACE_FILTER: Record<WorkspaceView, TodoFilter> = {
  today: "today",
  pending: "pending",
  "in-progress": "in_progress",
  completed: "completed",
  stopped: "today",
  // 待回复不是状态，不参与 controller 的状态筛选；进这个视图时不碰 status。
  waiting: "today",
};

/** 高保真里常用的几个分类；任务的分类仍是自由文本，这里只作为候选项。 */

function createEmptyDraft(): WorkspaceDraft {
  return {
    repeat: null,
    customerName: "",
    category: "",
    title: "",
    note: "",
    receivedAt: toTodoDateInputValue(new Date().toISOString()),
    startDate: "",
    startTime: "",
    dueDate: "",
    dueTime: "",
    reminderAt: "",
    attachmentPaths: [],
  };
}

function draftFromTask(task: TodoTask): WorkspaceDraft {
  const dueInput = toTodoDateInputValue(task.dueAt);
  const reminderInput = toTodoDateTimeInputValue(task.reminderAt);
  return {
    repeat: task.repeat ? structuredClone(task.repeat) : null,
    customerName: task.customerName,
    category: (task.category ?? "").trim(),
    title: task.title,
    note: task.note,
    receivedAt: toTodoDateInputValue(task.receivedAt),
    startDate: task.startAt ? toTodoDateInputValue(task.startAt) : "",
    startTime: task.startAt ? toTimeInput(task.startAt) : "",
    dueDate: dueInput,
    dueTime: dueInput && task.dueAt ? toTimeInput(task.dueAt) : "",
    reminderAt: reminderInput,
    attachmentPaths: [...task.attachmentPaths],
    steps: (task.steps ?? []).map(step=>({...step})),
  };
}

function toTimeInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** 开始日期 + 时间合成为正式 startAt；时间为空表示当天 00:00。 */
function composeStartAt(draft: WorkspaceDraft): string | null {
  if (!draft.startDate) return null;
  const [hours, minutes] = (draft.startTime || "00:00").split(":").map(Number);
  const [year, month, day] = draft.startDate.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day, Number.isFinite(hours) ? hours : 0, Number.isFinite(minutes) ? minutes : 0).toISOString();
}

/** 交付日期 + 时间合成为正式 dueAt；时间为空表示当天 00:00。 */
function composeDueAt(draft: WorkspaceDraft): string | null {
  if (!draft.dueDate) return null;
  if (!draft.dueTime) return toTodoIsoDate(draft.dueDate);
  const [hours, minutes] = draft.dueTime.split(":").map(Number);
  const [year, month, day] = draft.dueDate.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day, Number.isFinite(hours) ? hours : 0, Number.isFinite(minutes) ? minutes : 0).toISOString();
}

function todoHintStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export default function TodoPage({
  services,
  onOpenAttachment,
  onImportAttachment,
  systemMessage,
  onDismissSystemMessage,
  pendingRequest = 0,
  restoreRequest = 0,
  floatingDropRequest = null,
  focusTaskRequest,
  active = true,
  refreshRequest = 0,
  customerSuggestions = [],
  customerLabel = "来源",
  quickDueOptions,
  smartArrangeAvailable = false,
  smartArrangeLabel,
  arrangedRenewal,
  onEnableSmartArrange,
  onOpenSettings,
  onOpenStatusManager,
  onOpenCategoryManager,
  onRenameCategory,
  onSetCategoryColor,
  onHideCategory,
  categorySettings,
  loginPanel,
  onEditorOpenChange,
  onBusyChange,
  todoSortOrder = "due",
  todoTabOrder,
  todoTabLabels,
  todoTabHidden,
  todoTabSettingsBusy = false,
  onUpdateTodoTabSettings,
  workspaceWindow,
  searchGuessAllowed = false,
  semanticSearch,
  semanticStatus,
  semanticModelPhase = "none",
  selectionShortcutResult = null,
  onSelectionShortcutOpened,
}: HostedTodoPageProps): ReactElement {
  const wordPack: TodoWordPack = wordPackFor(customerLabel);
  const dueWords = dueWordsFor(wordPack.dueWord);
  const showingLogin = Boolean(loginPanel);
  const { core, state, initialLoadSettled } = useTodoController(services, notifyFloatingTaskAction);
  const [workflow,setWorkflow]=useState<WorkflowDefinition>(defaultWorkflow);
  const configuredWorkflow=workflow.stages.length!==3||workflow.stages.some((stage,index)=>stage.id!==defaultWorkflow.stages[index]?.id||stage.name!==defaultWorkflow.stages[index]?.name);
  const [hiddenWorkflowStages,setHiddenWorkflowStages]=useState<string[]>(()=>{try{const value=JSON.parse(todoHintStorage()?.getItem('pometodo.workflow-hidden-columns.v1')??'[]');return Array.isArray(value)?value.filter((id):id is string=>typeof id==='string'&&id.length<=80).slice(0,20):[];}catch{return [];}});
  useEffect(()=>{try{todoHintStorage()?.setItem('pometodo.workflow-hidden-columns.v1',JSON.stringify(hiddenWorkflowStages));}catch{/* 列显隐保存失败不影响任务。 */}},[hiddenWorkflowStages]);
  useEffect(()=>{if(workflow.stages.every(stage=>hiddenWorkflowStages.includes(stage.id)))setHiddenWorkflowStages(ids=>ids.filter(id=>id!==workflow.stages[0]?.id));},[workflow,hiddenWorkflowStages]);
  const [workflowStageFilter,setWorkflowStageFilter]=useState<string|null>(null);
  const [revealedWorkflowStage,setRevealedWorkflowStage]=useState<string|null>(null);
  const [workflowLoadError,setWorkflowLoadError]=useState('');
  const [workflowReady,setWorkflowReady]=useState(!services.getWorkflow),[workflowRetry,setWorkflowRetry]=useState(0);
  const workflowNavigationReady=!!services.getWorkflow&&workflowReady;
  useEffect(()=>{if(!services.getWorkflow)return;let current=true;services.getWorkflow().then(value=>{if(current){setWorkflow(value);setWorkflowReady(true);setWorkflowLoadError('');}}).catch(error=>{if(current){setWorkflowReady(false);setWorkflowLoadError(error instanceof Error?error.message:'状态流转读取失败');}});return()=>{current=false;};},[services,state.tasks,workflowRetry]);
  const [overviewView,setOverviewView]=useState<'board'|'calendar'|'records'>('board');
  const [recordMonth,setRecordMonth]=useState(()=>toTodoDateInputValue(new Date().toISOString()).slice(0,7));
  const [recordBasis,setRecordBasis]=useState<RecordDateBasis>('completedAt');
  const [recordRange,setRecordRange]=useState<RecordRange>('month');
  const [recordFrom,setRecordFrom]=useState(()=>`${toTodoDateInputValue(new Date().toISOString()).slice(0,7)}-01`);
  const [recordTo,setRecordTo]=useState(()=>toTodoDateInputValue(new Date().toISOString()));
  const [recordOnlyCompleted,setRecordOnlyCompleted]=useState(false);
  const [calendarDay,setCalendarDay]=useState<string|null>(null);
  const [calendarUndo,setCalendarUndo]=useState<CalendarScheduleUndo|null>(()=>{try{return readCalendarScheduleUndo(todoHintStorage()?.getItem('pometodo.calendar-undo.v1')??null);}catch{return null;}});
  useEffect(()=>{try{const storage=todoHintStorage();if(calendarUndo)storage?.setItem('pometodo.calendar-undo.v1',JSON.stringify(calendarUndo));else storage?.removeItem('pometodo.calendar-undo.v1');}catch{/* 浏览器偏好不可写不影响原生排期，当前会话仍可撤销。 */}},[calendarUndo]);
  const [boardMore,setBoardMore]=useState(false);
  const boardMoreRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(!boardMore)return;const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setBoardMore(false);boardMoreRef.current?.querySelector<HTMLButtonElement>('button')?.focus();}};const outside=(event:PointerEvent)=>{if(!boardMoreRef.current?.contains(event.target as Node))setBoardMore(false);};document.addEventListener('keydown',key,true);document.addEventListener('pointerdown',outside);return()=>{document.removeEventListener('keydown',key,true);document.removeEventListener('pointerdown',outside);};},[boardMore]);
  useEffect(() => { core.setSortOrder(todoSortOrder); }, [core, todoSortOrder]);
  const overviewActionRunner = useMemo(() => createOverviewActionRunner(core), [core]);

  /** 附件编号 → 原名／大小：非图片附件靠它显示"用户认得出的文件名"。 */
  const refreshAttachmentMeta = useCallback(async () => {
    try {
      setAttachmentMeta(await core.getAttachmentMeta());
    } catch {
      // 对照表只是展示用的附加信息，读不到就退回显示编号，不影响附件本身。
    }
  }, [core]);

  const [displayMode, setDisplayMode] = useState<DisplayMode>(() => readDisplayMode(todoHintStorage()));
  // 切换形态期间把内容藏起来：窗口尺寸是通过进程间通信设置的，要几十毫秒才生效，
  // 这期间 React 已经按新形态渲染完了——中间那几帧就是肉眼看到的闪。
  const [modeSwitching, setModeSwitching] = useState(false);
  const [displayProfiles, setDisplayProfiles] = useState<DisplayProfiles>(() => readDisplayProfiles(todoHintStorage()));
  const displayProfilesRef = useRef(displayProfiles);
  const [viewportWidth, setViewportWidth] = useState(() => typeof window === "undefined" ? 560 : window.innerWidth);
  // 与 4173 一致：有记忆用记忆，没有记忆时按当前宽度档位推导（拉宽到 1380 以上自动展开）。
  const [sidebarPreference, setSidebarPreference] = useState<boolean | null>(() => readWorkbenchSidebarCollapsed(todoHintStorage()));
  /** 总览空间不足时的临时图标栏状态；不写入侧栏偏好，离开总览即恢复。 */
  const [overviewAutoCollapse, setOverviewAutoCollapse] = useState(false);
  const overviewAutoCollapseRef = useRef(false);
  const sidebarCollapsed = sidebarPreference
    ?? getLayoutBandForWidth(viewportWidth) !== "full";
  const displayModeRef = useRef(displayMode);
  const autoResizePauseUntilRef = useRef(0);
  /** 拖动结束后的形态判定定时器：拖动过程中不判定，停稳了再决定是否换形态。 */
  const autoSwitchTimerRef = useRef(0);
  /** 窗口正在向某个形态的目标尺寸过渡；期间不记录尺寸、也不反向判定形态。 */
  const pendingResizeRef = useRef<{ width: number; until: number } | null>(null);
  const resizeSampleRef = useRef(0);
  const workspaceSessionRef = useRef(createWorkspaceSession());

  const switchDisplayMode = useCallback((nextMode: DisplayMode, source: "manual" | "auto-resize" | "temporary-editor" | "programmatic-resize", resize = true) => {
    workspaceSessionRef.current = recordWorkspaceIntent(workspaceSessionRef.current, { source, nextMode });
    displayModeRef.current = nextMode;
    setDisplayMode(nextMode);
    writeDisplayMode(todoHintStorage(), nextMode);
    window.dispatchEvent(new CustomEvent("pometodo:display-mode-changed", { detail: nextMode }));
    if (resize) {
      // 过渡保护只覆盖"窗口尺寸正在被改写"的这一小段。
      // 原来写 2500ms 太长：用户在这段里手动最大化/还原会被当成过渡而跳过，
      // 表现为"点了还原，界面卡几秒才变"。
      pendingResizeRef.current = { width: displayProfilesRef.current[nextMode].width, until: Date.now() + 1100 };
      autoResizePauseUntilRef.current = Date.now() + 600;
      setModeSwitching(true);
      // 自动切换（拖动宽度触发）不动最大化状态，其余来源都要退出最大化才能按形态设尺寸。
      void resizeWorkspaceWindow(nextMode, displayProfilesRef.current, source !== "auto-resize").then((ok) => {
        setModeSwitching(false);
        if (!ok && isDesktopRuntime()) {
          showNotice({ tone: "error", text: "窗口尺寸没有自动调整成功，请拖动窗口边缘手动调整大小。" });
        }
      });
    }
  }, []);

  useEffect(() => {
    displayModeRef.current = displayMode;
  }, [displayMode]);

  const appliedInitialSizeRef = useRef(false);
  useEffect(() => {
    // 形态变化本身已经由 switchDisplayMode 调整一次；这里仅负责首次挂载，避免两条异步
    // setSize 路径同时操作原生窗口，尤其不能让两个 unmaximize 竞态。
    if (!appliedInitialSizeRef.current) {
      appliedInitialSizeRef.current = true;
      void resizeWorkspaceWindow(displayMode, displayProfilesRef.current, true, true).then(ok => {
        if (!ok && isDesktopRuntime()) showNotice({ tone: "error", text: "窗口大小未能调整，请在设置中重新选择界面大小。" });
      });
    }
    /** 拖动停稳后的形态判定：宽度跨过阈值就换形态，中间有 200px 死区。 */
    const scheduleModeCheck = (delay: number) => {
      window.clearTimeout(autoSwitchTimerRef.current);
      autoSwitchTimerRef.current = window.setTimeout(() => {
        if (mainWindowScale.getSnapshot().busy) return;
        if (Date.now() < autoResizePauseUntilRef.current) return;
        const next = getDisplayModeForWidth(window.innerWidth, displayModeRef.current);
        if (next !== displayModeRef.current) switchDisplayMode(next, "auto-resize");
      }, delay);
    };
    const handleResize = () => {
      // 缩放事务中网页与外框尚未同步，不记忆中间尺寸，也不反向切形态。
      if (mainWindowScale.getSnapshot().busy) return;
      setViewportWidth(window.innerWidth);
      const pending = pendingResizeRef.current;
      if (pending && Date.now() < pending.until && Math.abs(window.innerWidth - pending.width) > 40) {
        // 尺寸还在过渡：此时的宽度既不能当作该形态的用户尺寸，也不能用来反推形态，
        // 否则会把「返回快捷面板」误判成「进入工作台」，出现点了没反应或来回跳。
        // 但"被跳过"不能等于"永远不判断"——用户可能在这段窗口里手动最大化/还原，
        // 之后就再没有新的 resize 事件了。所以过渡期一结束就补一次判定。
        scheduleModeCheck(pending.until - Date.now() + 60);
        return;
      }
      pendingResizeRef.current = null;
      // 两种形态都记住用户拖出来的宽高（快捷面板宽度上限 919，再宽就该是工作台）。
      const sampleId = ++resizeSampleRef.current;
      const modeAtSample = displayModeRef.current;
      const rememberSize = (size: { width: number; height: number } | null) => {
        if (!size || sampleId !== resizeSampleRef.current || modeAtSample !== displayModeRef.current || mainWindowScale.getSnapshot().busy) return;
        const nextProfiles = rememberDisplayProfile(displayProfilesRef.current, modeAtSample, size);
        displayProfilesRef.current = nextProfiles;
        setDisplayProfiles(nextProfiles);
        writeDisplayProfiles(todoHintStorage(), nextProfiles);
      };
      if (isDesktopRuntime()) void mainWindowScale.captureLayoutSize().then(rememberSize).catch(() => undefined);
      else rememberSize({ width: window.innerWidth, height: window.innerHeight });
      // 拖动停稳后按宽度决定要不要换形态：快捷面板拉宽到 920 以上就是想要工作台，
      // 工作台压到 720 以下就是想要快捷面板。中间有 200px 的死区，
      // 加上 420ms 防抖，拖动过程中不会来回跳（切换后另有 600ms 静默）。
      scheduleModeCheck(420);
    };
    const handleScaleSettled = () => {
      resizeSampleRef.current++;
      window.clearTimeout(autoSwitchTimerRef.current);
      pendingResizeRef.current = null;
      setViewportWidth(window.innerWidth);
    };
    if (!isDesktopRuntime()) handleResize();
    window.addEventListener("resize", handleResize);
    window.addEventListener(INTERFACE_SCALE_SETTLED_EVENT, handleScaleSettled);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener(INTERFACE_SCALE_SETTLED_EVENT, handleScaleSettled);
      window.clearTimeout(autoSwitchTimerRef.current);
    };
  }, [displayMode, switchDisplayMode]);

  useEffect(() => {
    displayProfilesRef.current = displayProfiles;
  }, [displayProfiles]);

  const lastRefresh = useRef(refreshRequest);
  useEffect(() => {
    if (!active || lastRefresh.current === refreshRequest) return;
    lastRefresh.current = refreshRequest;
    void core.loadTasks();
    void core.loadArchived();
    void refreshAttachmentMeta();
  }, [active, core, refreshRequest, refreshAttachmentMeta]);

  useEffect(() => {
    void core.loadArchived();
    // 附件对照表只在启动时读一次，之后每次导入附件都会补读。
    void refreshAttachmentMeta();
  }, [core, refreshAttachmentMeta]);

  /** 编辑态：快捷面板是全页编辑页，工作台是右侧覆盖编辑栏。 */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [quickDateSession, setQuickDateSession] = useState<{ id: string; kind: "due" | "reminder"; anchor?: DOMRect } | null>(null);
  /** 卡片提醒标签的请求号：编辑页据此在打开时弹出提醒设置；关掉编辑页即作废。 */
  const [remindRequest, setRemindRequest] = useState(0);
  const [draftState, setDraftState] = useState<{ draft: WorkspaceDraft; failureBaseline: WorkspaceDraft | null; editVersion: number }>(
    () => ({ draft: createEmptyDraft(), failureBaseline: null, editVersion: 0 }),
  );
  const draft = draftState.draft;
  // 同一事件内新建清理后即可发起识别；版本在调用时分配，状态更新本身保持纯函数。
  const draftEditVersionRef = useRef(0);
  // 识别之外的所有草稿写入都交回用户所有；改回原文也不能重新取得覆盖权限。
  const setDraft = useCallback((update: WorkspaceDraft | ((current: WorkspaceDraft) => WorkspaceDraft)) => {
    const editVersion = ++draftEditVersionRef.current;
    setDraftState(current => ({
      draft: typeof update === "function" ? update(current.draft) : update,
      failureBaseline: null,
      editVersion,
    }));
  }, []);
  const [editorOriginalDraft, setEditorOriginalDraft] = useState<WorkspaceDraft | null>(null);
  const attachmentPathsRef = useRef<string[]>([]);
  attachmentPathsRef.current = draft.attachmentPaths;
  /** 剪贴板意图判断需要读到最新草稿，但不让每次输入都重绑 document paste 监听。 */
  const draftHasContentRef = useRef(false);
  draftHasContentRef.current = hasTodoDraftContent(draft, draftState.failureBaseline);
  const [titleError, setTitleError] = useState(false);
  const [recognitionError, setRecognitionError] = useState(false);
  const [recognitionDone, setRecognitionDone] = useState(false);
  /** 最近一次整理是生成待办、只读出内容，还是只保留了附件。 */
  const [recognitionResult, setRecognitionResult] = useState<SmartRecognitionResult | null>(null);
  /** 顶部状态显示本次操作新增的附件数，不把已有附件总数冒充成本次新增量。 */
  const [recognitionAttachmentCount, setRecognitionAttachmentCount] = useState(0);
  const [openedSelectionShortcutRequestId, setOpenedSelectionShortcutRequestId] = useState<number | null>(null);
  const [notice, setNoticeState] = useState<FeedbackMessage | null>(null);
  const [stepsSession,setStepsSession] = useState<{kind:"draft"}|{kind:"task";id:string;editing:boolean}|null>(null);
  /** 自动消失由 WorkspaceFeedback 统一负责（设置页也用同一条提示条，
      计时写在两处的话，总有一边会漏掉——设置页的「已保存」就一直挂在右下角）。
      这里只负责换内容。 */
  const showNotice = useCallback((next: FeedbackMessage | null) => {
    setNoticeState(next);
  }, []);
  const [activeView, setActiveView] = useState<WorkspaceView>("today");
  const quickCompleted=displayMode===DISPLAY_MODE_QUICK&&activeView==='completed';
  const listBatchSize=quickCompleted?20:TODO_BATCH_SIZE;
  const [overviewPreferences, setOverviewPreferences] = useState<OverviewPreferences>(() => readOverviewPreferences(todoHintStorage()));
  const [overviewLayoutMetrics, setOverviewLayoutMetrics] = useState<OverviewLayoutMetrics | null>(null);
  const [overviewBusyTaskIds, setOverviewBusyTaskIds] = useState<string[]>([]);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [visibleLimit, setVisibleLimit] = useState(TODO_BATCH_SIZE);
  const [attachmentThumbs, setAttachmentThumbs] = useState<Record<string, string>>({});
  const [deleteTaskId, setDeleteTaskId] = useState<string | null>(null);
  const [taskHighlight, setTaskHighlight] = useState<{ id: string } | null>(null);
  const highlightedTaskId = taskHighlight?.id ?? null;
  const [revealedTaskView, setRevealedTaskView] = useState<LabeledView | null>(null);
  // 每次保存／定位都是独立请求：连续保存同一卡片也要重新开始完整停留时间。
  const setHighlightedTaskId = useCallback((id: string | null) => setTaskHighlight(id ? { id } : null), []);
  const [queuedFocusTaskRequest, setQueuedFocusTaskRequest] = useState<TodoPageProps["focusTaskRequest"]>();
  const [searchOpen, setSearchOpen] = useState(false);
  const [importingAttachments, setImportingAttachments] = useState(false);
  const [attachmentMeta, setAttachmentMeta] = useState<Record<string, AttachmentMeta>>({});
  const importingRef = useRef(false);
  const cardImportsRef=useRef(new Set<string>());
  const [cardImportIds,setCardImportIds]=useState<string[]>([]);

  useEffect(() => {
    if (state.loadError && state.tasks.length > 0) showNotice({ tone: "error", text: state.loadError });
  }, [state.loadError]);

  const busy = state.saving || state.recognizing || state.addingAttachment || importingAttachments;
  useLayoutEffect(() => { onBusyChange?.(!initialLoadSettled || state.loading || busy || cardImportIds.length>0 || Boolean(deleteTaskId)); }, [initialLoadSettled, state.loading, busy, cardImportIds, deleteTaskId, onBusyChange]);
  useLayoutEffect(() => { onEditorOpenChange?.(editorOpen || Boolean(stepsSession) || Boolean(quickDateSession)); }, [editorOpen, stepsSession, quickDateSession, onEditorOpenChange]);
  // 提醒请求是一次性的：编辑页一关就作废，否则下次编辑别的任务会无故弹出提醒设置。
  useEffect(() => {
    if (!editorOpen) setRemindRequest(0);
  }, [editorOpen]);

  const listRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const editorOverlayRef = useRef<HTMLDivElement>(null);
  const editorFocusTaskIdRef = useRef<string | null>(null);
  const attachmentThumbsRef = useRef<Record<string, string>>({});
  const recognitionSeqRef = useRef(0);
  const lastSelectionShortcutRequestRef = useRef(0);
  /** 宿主给的退路每次渲染都是新对象：收进 ref，别塞进 runRecognize 的依赖让整页重订阅。 */
  const lastFocusRequestIdRef = useRef<number | null>(null);
  const latestFocusTaskRequestRef = useRef(focusTaskRequest);
  latestFocusTaskRequestRef.current = focusTaskRequest;
  const focusTaskBlocked = !active || showingLogin || editorOpen || Boolean(quickDateSession || stepsSession || deleteTaskId) || busy || !initialLoadSettled;
  const focusTaskBlockedRef = useRef(focusTaskBlocked);
  focusTaskBlockedRef.current = focusTaskBlocked;

  // 工作台及快捷完成历史覆盖编辑，保持背后的历史列表与滚动位置。
  const sidebarVisibleForLayout = displayMode === DISPLAY_MODE_WORKBENCH;
  const inlineEditing = editorOpen && (sidebarVisibleForLayout||quickCompleted);
  const fullPageEditing = editorOpen && !inlineEditing;

  const beginTemporaryEditorIfNeeded = useCallback(() => {
    if (displayModeRef.current !== DISPLAY_MODE_QUICK) return;
    const snapshot = core.getState();
    workspaceSessionRef.current = beginTemporaryWorkbench({
      status: snapshot.status,
      search: snapshot.search,
      scrollTop: listRef.current?.scrollTop ?? 0,
    });
    switchDisplayMode(DISPLAY_MODE_WORKBENCH, "temporary-editor");
  }, [core, switchDisplayMode]);

  const finishWorkspaceEditor = useCallback((exited: boolean) => {
    const result = resolveWorkspaceEditorExit(workspaceSessionRef.current, { exited });
    workspaceSessionRef.current = result.session;
    if (!result.targetMode || !result.returnContext) return;
    core.setStatus(result.returnContext.status);
    core.setSearch(result.returnContext.search);
    setActiveView(result.returnContext.status as WorkspaceView);
    switchDisplayMode(result.targetMode, "programmatic-resize");
    const scrollTop = result.returnContext.scrollTop;
    window.setTimeout(() => {
      if (listRef.current) listRef.current.scrollTop = scrollTop;
    }, 80);
  }, [core, switchDisplayMode]);

  const renderNow = new Date();
  const renderDay = renderNow.toDateString();
  // 分组和状态计数按天就够了；只有提醒角标需要分钟粒度（见 workspaceTasks）。
  const renderMinute = renderNow.toISOString().slice(0, 16);
  const searching = Boolean(state.search.trim());
  const showOverview = (!searching||overviewView!=='board') && displayMode === DISPLAY_MODE_WORKBENCH && overviewPreferences.lastEntry === "overview";

  /* ===== 「接管搜索框」（小沫独有，原型修订 65）=====
     字面命中那条链一个笔画都不改：Rust 返回的两组 id 只出现在渲染末尾追加的两段里，
     都不进 visibleTasks、不进状态计数、不进顶栏「有 N 项」。两组的区别只有一处——
     字段等值命中（分类名／状态词）按普通条目显示、不挂小沫角标、不吃那三条预算；
     猜的那组才挂角标、最多 3 条。只有「小沫皮肤 + 开关开 + 本机模型就绪」三条齐全才发
     向量查询；任何一条缺失，行为与没有这个功能的今天逐条相同（不报错、不弹提示）。
     异步口径：停顿 180ms 才发请求；在途请求遇搜索词变化/开关关闭/皮肤切走按序号立即作废。 */
  const [guessSettingOn, setGuessSettingOn] = useState(() => readSearchGuessEnabled(todoHintStorage()));
  const [guessModelReady, setGuessModelReady] = useState(false);
  useEffect(() => {
    // 开关存本机；设置页改动与形态记忆共用一条事件通道，回到本页即时生效。
    const sync = () => setGuessSettingOn(readSearchGuessEnabled(todoHintStorage()));
    sync();
    window.addEventListener("pometodo:search-guess-changed", sync);
    return () => window.removeEventListener("pometodo:search-guess-changed", sync);
  }, []);
  useEffect(() => {
    if (!searchGuessAllowed || !semanticStatus) {
      setGuessModelReady(false);
      return;
    }
    let alive = true;
    void semanticStatus()
      .then((ready) => { if (alive) setGuessModelReady(ready); })
      .catch(() => { if (alive) setGuessModelReady(false); });
    return () => { alive = false; };
    // active 也进依赖：模型是后补到本机（启动那次后台下载完成）时，从设置页回来就能跟上。
    // semanticModelPhase 进依赖：后台那次下载结束（成功或失败）后这里立刻跟上，不用重开程序。
    // 起不起那次下载不归这里判：宿主在程序启动时就按「当前是小沫浮球」悄悄起好（见 AppShell）。
  }, [searchGuessAllowed, semanticStatus, guessSettingOn, active, semanticModelPhase]);
  const guessRunner = useMemo(() => createGuessSearchRunner({
    // 条数与判据都不从这里传：Rust 那侧一次查询返回两组已判完的 id，界面没有改预算的入口。
    request: (query) => (semanticSearch ? semanticSearch(query) : Promise.resolve({ fieldIds: [], guessIds: [] })),
  }), [semanticSearch]);
  useEffect(() => () => guessRunner.dispose(), [guessRunner]);
  // 快捷完成历史沿高保真使用范围内普通查找，不让全库语义Top-K挤掉完成记录。
  const guessActive = searchGuessAllowed && guessSettingOn && guessModelReady && Boolean(semanticSearch) && searching && !showOverview && !quickCompleted;
  useEffect(() => {
    guessRunner.setEnabled(guessActive);
    guessRunner.onQuery(state.search);
  }, [guessRunner, guessActive, state.search]);
  const guessSnapshot = useSyncExternalStore(
    useCallback((listener) => guessRunner.subscribe(listener), [guessRunner]),
    useCallback(() => guessRunner.getSnapshot(), [guessRunner]),
    useCallback(() => guessRunner.getSnapshot(), [guessRunner]),
  );
  const guessPool = useMemo<TodoTask[]>(() => {const pool=[...state.tasks,...state.archivedTasks];return quickCompleted?pool.filter(task=>task.status==='completed'&&!task.archivedAt):pool;}, [state.tasks,state.archivedTasks,quickCompleted]);
  const guessArchivedIds = useMemo(() => new Set(state.archivedTasks.map((task) => task.id)), [state.archivedTasks]);
  const settledGuess = guessActive && guessSnapshot.phase === "settled";
  const guessVisibleIds = useMemo(() => new Set(state.visibleTasks.map((task) => task.id)), [state.visibleTasks]);
  /**
   * 腿 1：分类名／状态词的等值命中。它是**确定的**结果，所以按普通条目接进列表——
   * 不挂小沫角标、不吃「最多 3 条」那笔预算（预算只约束猜的那组），也不改动字面命中的顺序。
   */
  const fieldTasks = useMemo(() => {
    if (!settledGuess || guessSnapshot.fieldIds.length === 0) return [];
    return applyFieldHits({
      fieldIds: guessSnapshot.fieldIds,
      pool: guessPool,
      visibleIds: guessVisibleIds,
      categoryFilter: sourceFilter,
    });
  }, [settledGuess, guessSnapshot.fieldIds, guessPool, guessVisibleIds, sourceFilter]);
  const guessedTasks = useMemo(() => {
    if (!settledGuess || guessSnapshot.guessIds.length === 0) return [];
    return applyGuessHits({
      hitIds: guessSnapshot.guessIds,
      pool: guessPool,
      visibleIds: guessVisibleIds,
      query: guessSnapshot.query,
      categoryFilter: sourceFilter,
    });
  }, [settledGuess, guessSnapshot, guessPool, guessVisibleIds, sourceFilter]);
  /** 两组都用同一套卡片渲染口径（含归档标记与提醒角标），区别只在猜的那组多一枚角标。 */
  const toGuessView = useCallback(
    (task: TodoTask) => toWorkspaceTask(task, { archived: guessArchivedIds.has(task.id), now: renderNow, words: dueWords, workflow }),
    // 提醒角标按分钟粒度重算，与 workspaceTasks 同一口径。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [guessArchivedIds, renderMinute, dueWords, workflow],
  );
  const fieldWorkspaceTasks = useMemo<WorkspaceTask[]>(() => fieldTasks.map(toGuessView), [fieldTasks, toGuessView]);
  const guessedWorkspaceTasks = useMemo<WorkspaceTask[]>(() => guessedTasks.map(toGuessView), [guessedTasks, toGuessView]);
  // 搜索条件门：一次解析、逐条判定（列表、「去哪找」提示都问它），并给那一格一句人话。
  const searchMatcher = useMemo(() => resolveSearchMatcher(state.search), [state.search]);
  const conditionLabel = useMemo(() => searchConditionLabel(state.search), [state.search]);
  const conditionNote = useMemo(() => conditionNoteFor(conditionLabel), [conditionLabel]);
  const guessNote: SearchGuessNote | null = quickCompleted?null:guessActive
    ? guessHintFor({
        phase: guessSnapshot.phase,
        guessCount: guessedWorkspaceTasks.length,
        // 「什么都没翻到」按全部字面命中判（跨状态视图），与顶栏计数同一份池子；
        // 字段等值命中并进这一项——它和关键字命中一样是确定的，不该被说成「没找到」。
        literalCount: (quickCompleted?state.visibleTasks.filter(task=>task.status==='completed'&&!task.archivedAt).length:state.visibleTasks.length) + fieldWorkspaceTasks.length,
        conditionLabel,
      })
    // 模型还在后台下（或上次没装上）：同一格说一句话，用已经定稿的那套灰字样式。
    // 条件句排在它前面——经典浮球没有语义这条路，但条件命中一样需要有人解释为什么多出这几条。
    : conditionNote ?? prepareNoteFor({
        allowed: searchGuessAllowed,
        settingOn: guessSettingOn,
        searching,
        modelReady: guessModelReady,
        phase: semanticModelPhase,
      });

  const handleOverviewLayoutChange = useCallback((metrics: OverviewLayoutMetrics) => {
    setOverviewLayoutMetrics((current) => (
      current
      && current.width === metrics.width
      && current.columns === metrics.columns
      && current.preferredColumnWidth === metrics.preferredColumnWidth
      && current.gap === metrics.gap
      && current.columnsRequiredWidth === metrics.columnsRequiredWidth
      && current.editorRequiredWidth === metrics.editorRequiredWidth
      && current.compact === metrics.compact
      && current.boardMinimumWidth === metrics.boardMinimumWidth
        ? current
        : metrics
    ));
  }, []);

  useEffect(() => {
    overviewAutoCollapseRef.current = overviewAutoCollapse;
  }, [overviewAutoCollapse]);

  /**
   * 总览空间不足时只临时切到图标栏，不改写用户保存的侧栏偏好；
   * 自动折叠也带退出滞后，避免在临界宽度来回跳动。
   */
  useEffect(() => {
    if (!showOverview) {
      if (overviewAutoCollapseRef.current) {
        overviewAutoCollapseRef.current = false;
        setOverviewAutoCollapse(false);
      }
      return;
    }
    if (!overviewLayoutMetrics || overviewLayoutMetrics.width <= 0) return;
    setOverviewAutoCollapse((current) => {
      const shouldCollapse = !current && overviewLayoutMetrics.width < overviewLayoutMetrics.columnsRequiredWidth;
      const shouldRelease = current && canExpandOverviewSidebar(overviewLayoutMetrics);
      const next = shouldCollapse || (current && !shouldRelease);
      overviewAutoCollapseRef.current = next;
      return next === current ? current : next;
    });
  }, [overviewLayoutMetrics, showOverview, sidebarPreference]);

  const canExpandSidebar = !showOverview || canExpandOverviewSidebar(overviewLayoutMetrics);
  const layoutSidebarCollapsed = sidebarCollapsed || (showOverview && overviewAutoCollapse);

  const toggleWorkbenchSidebar = useCallback(() => {
    // 当前布局明确没有足够空间时，Ctrl+B 也不能写入一次必然被自动折回的展开状态。
    if (layoutSidebarCollapsed && !canExpandSidebar) return;
    if (overviewAutoCollapseRef.current) {
      overviewAutoCollapseRef.current = false;
      setOverviewAutoCollapse(false);
      setSidebarPreference(writeWorkbenchSidebarCollapsed(todoHintStorage(), false));
      return;
    }
    setSidebarPreference((current) => {
      const base = current ?? (getLayoutBandForWidth(window.innerWidth) !== "full");
      return writeWorkbenchSidebarCollapsed(todoHintStorage(), !base);
    });
  }, [canExpandSidebar, layoutSidebarCollapsed]);

  /** 明确地展开侧栏（不是切换）：折叠状态下改名、或其它需要看清侧栏的操作前先调它。 */
  const expandWorkbenchSidebar = useCallback(() => {
    if (!canExpandSidebar) return;
    overviewAutoCollapseRef.current = false;
    setOverviewAutoCollapse(false);
    setSidebarPreference(writeWorkbenchSidebarCollapsed(todoHintStorage(), false));
  }, [canExpandSidebar]);

  const focusTaskCard = useCallback((taskId: string | null) => {
    if (!taskId) return;
    const focus = () => {
      const card = Array.from(document.querySelectorAll<HTMLElement>(".task-card[data-task-id]"))
        .find((item) => item.dataset.taskId === taskId);
      card?.focus();
    };
    // 让编辑器先完成卸载，再把焦点还给原卡片；延后一个短任务也覆盖工作区
    // 等编辑覆盖层卸载后返回原卡片（浏览器后台页签可能暂停 requestAnimationFrame）。
    window.setTimeout(focus, 80);
  }, []);

  useEffect(() => {
    if (!inlineEditing) return;
    const frame = window.requestAnimationFrame(() => {
      const firstFocusable = editorOverlayRef.current?.querySelector<HTMLElement>(
        "button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])",
      );
      firstFocusable?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [inlineEditing]);

  useEffect(() => {
    if (editorOpen) return;
    const taskId = editorFocusTaskIdRef.current;
    if (!taskId) return;
    editorFocusTaskIdRef.current = null;
    focusTaskCard(taskId);
  }, [editorOpen, focusTaskCard]);

  useEffect(() => {
    if (state.search.trim()) setSearchOpen(true);
  }, [state.search]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia(TODO_SEARCH_COMPACT_MEDIA_QUERY);
    const syncSearchLayout = () => {
      if (shouldCollapseTodoSearch(mediaQuery.matches, state.search, document.activeElement === searchInputRef.current)) setSearchOpen(false);
    };
    syncSearchLayout();
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", syncSearchLayout);
      return () => mediaQuery.removeEventListener("change", syncSearchLayout);
    }
    mediaQuery.addListener(syncSearchLayout);
    return () => mediaQuery.removeListener(syncSearchLayout);
  }, [state.search]);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisibleLimit(listBatchSize), 0);
    return () => window.clearTimeout(timer);
  }, [state.search, activeView, sourceFilter,listBatchSize]);

  /** 状态栏计数：始终与列表看到的范围一致——由"当前分类筛选 + 当前搜索"共同决定。
      否则会出现"列表只有 5 条、状态栏还写着未开始 14"这种数字对不上的误导。
      计数池：搜索时是全部命中结果（跨状态），否则是全部任务。 */
  const scopedTasks = useMemo(() => {
    const pool = searching ? state.visibleTasks : state.tasks;
    if (sourceFilter === "all") return pool;
    return pool.filter((task) => taskMatchesCategory(task, sourceFilter));
  }, [searching, sourceFilter, state.tasks, state.visibleTasks]);

  /** 总览从完整活动与搁置池取数；显隐只决定展示范围，不影响侧栏入口。 */
  const overviewSearchTasks = useMemo(
    () => filterOverviewTasks([...state.tasks, ...state.archivedTasks], state.search, "all", renderNow),
    [state.search, state.tasks, state.archivedTasks, renderDay],
  );
  /** 分类筛选只影响总览卡片；搜索后的基础范围仍保留，用于分类选项和「全部」计数。 */
  const overviewFilteredTasks = useMemo(
    () => sourceFilter === "all"
      ? overviewSearchTasks
      : overviewSearchTasks.filter((task) => taskMatchesCategory(task, sourceFilter)),
    [overviewSearchTasks, sourceFilter],
  );
  const overviewSearchWorkspaceTasks = useMemo<WorkspaceTask[]>(
    () => overviewSearchTasks.map((task) => toWorkspaceTask(task, { archived: Boolean(task.archivedAt), now: renderNow, words: dueWords, workflow })),
    [dueWords, overviewSearchTasks, renderMinute, workflow],
  );
  const overviewWorkspaceTasks = useMemo<WorkspaceTask[]>(
    () => overviewFilteredTasks.map((task) => toWorkspaceTask(task, { archived: Boolean(task.archivedAt), now: renderNow, words: dueWords, workflow })),
    [dueWords, overviewFilteredTasks, renderMinute, workflow],
  );
  const overviewBaseGroups = useMemo(
    () => groupOverviewTasks(overviewSearchWorkspaceTasks, overviewPreferences.columns, renderNow),
    [overviewPreferences.columns, overviewSearchWorkspaceTasks, renderDay],
  );
  const overviewGroups = useMemo(
    () => groupOverviewTasks(overviewWorkspaceTasks, overviewPreferences.columns, renderNow),
    [overviewPreferences.columns, overviewWorkspaceTasks, renderDay],
  );
  /** 搜索后的总览基础范围：尊重当前列开关和「今天完成」，但不受当前分类筛选影响。 */
  const overviewBaseScopeTasks = useMemo(() => {
    const result: TodoTask[] = [];
    const seen = new Set<string>();
    for (const column of overviewPreferences.columns) {
      for (const task of overviewBaseGroups[column]) {
        if (seen.has(task.id)) continue;
        seen.add(task.id);
        result.push(task.task);
      }
    }
    return result;
  }, [overviewBaseGroups, overviewPreferences.columns]);
  /** 卡片与列计数：叠加当前分类筛选；分类选项和「全部」计数使用上面的基础范围。 */
  const overviewScopeTasks = useMemo(() => {
    const result: TodoTask[] = [];
    const seen = new Set<string>();
    for (const column of overviewPreferences.columns) {
      for (const task of overviewGroups[column]) {
        if (seen.has(task.id)) continue;
        seen.add(task.id);
        result.push(task.task);
      }
    }
    return result;
  }, [overviewGroups, overviewPreferences.columns]);

  const viewCounts = useMemo(() => {
    const record: Record<WorkspaceView, number> = { today: 0, waiting: 0, pending: 0, "in-progress": 0, completed: 0, stopped: 0 };
    // 左侧状态导航是正式任务入口，不能被总览的列开关或「今天完成」口径裁掉。
    // 总览隐藏「进行中」后，进行中入口仍应保留；更早完成和归档也必须可达。
    const countScope = scopedTasks;
    for (const task of countScope) {
      if (task.archivedAt) { record.stopped += 1; continue; }
      if (isTodoInToday(task, renderNow)) record.today += 1;
      if (task.status === "pending") record.pending += 1;
      else if (task.status === "in_progress") record["in-progress"] += 1;
      else if (task.status === "completed") record.completed += 1;
    }
    // 待回复：任务上贴了标记且还没结束的。它跨状态统计，和「今日」一样属于焦点视角。
    record.waiting = filterWaitingTasks(countScope.filter(task => !task.archivedAt)).length;
    // 搜索的搁置数量已从全局命中池计算；普通列表则使用完整归档池。
    if (!searching) record.stopped = (sourceFilter === "all"
        ? state.archivedTasks.length
        : state.archivedTasks.filter((task) => taskMatchesCategory(task, sourceFilter)).length);
    return record;
    // renderNow 按天粒度，避免同一渲染周期内重复计算。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedTasks, searching, sourceFilter, state.archivedTasks, renderDay]);


  /** 搜索直接展示全部命中，不再次套用进入搜索前的状态列表；清空查询后恢复原视图。 */
  const baseTasks = useMemo(() => {
    if(quickCompleted)return selectRecordTasks((searching?state.visibleTasks:state.tasks).filter(task=>task.status==='completed'&&!task.archivedAt),{basis:'completedAt',range:'all',month:recordMonth});
    if (searching) return state.visibleTasks;
    // 待回复跨状态：从当前范围的池子里挑贴了标记、还没结束的
    // （已完成的任务谈不上"还在等谁"，和加急同一套口径）。
    if (activeView === "waiting") {
      return filterWaitingTasks(state.tasks);
    }
    if (activeView === "stopped") return state.archivedTasks;
    return state.visibleTasks;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeView, searching, state.archivedTasks, state.visibleTasks,state.tasks,quickCompleted,recordMonth, renderDay]);

  const dueDateShortcuts = useMemo(() => parseTodoQuickDueOptions(quickDueOptions ?? ""), [quickDueOptions]);
  const workspaceTasksForOptions = useMemo(() => state.tasks.map((task) => toWorkspaceTask(task)), [state.tasks]);
  /* 分类**以设置里的展示配置为准**（显示名、是否隐藏、顺序），任务数据只用来算条数。
     之前这里是自己"默认五项 + 从任务聚合"拼一份，于是「分类管理」里改名或排序都不生效——
     同一个东西有两条来源，就又对不上了。 */
  const sources = useMemo<WorkspaceSource[]>(() => {
    const configured = (categorySettings ?? [])
      .filter((row) => !row.hidden)
      .map((row) => ({
        id: row.originalName,
        label: row.displayName,
        color: row.color || categoryColorOf(row.originalName),
      }));
    // 设置还没读到的那一刻退回聚合结果，避免分类区空一帧。
    if (configured.length === 0) return collectCategories(workspaceTasksForOptions, []);
    return [{ id: "", label: "未分类", color: "rgba(0, 0, 0, 0.16)" }, ...configured];
  }, [categorySettings, workspaceTasksForOptions]);
  /** 分类颜色：设置里定过的优先，卡片色条、侧栏圆点与筛选菜单因此始终是同一个颜色。 */
  const categoryColors = useMemo(() => {
    const map: Record<string, string> = {};
    for (const row of categorySettings ?? []) if (row.color) map[row.originalName] = row.color;
    return map;
  }, [categorySettings]);
  /** 来源候选：保存过的待办自动进入列表；旧版候选保留，避免升级后消失。 */
  const sourceSuggestions = useMemo<WorkspaceSource[]>(
    () => {
      const allTasks = [...state.tasks, ...state.archivedTasks];
      const counts = countSourceUsage(allTasks);
      return collectSourceSuggestions(allTasks, customerSuggestions)
        .map((name) => ({ id: name, label: name, color: "rgba(0,0,0,0.16)", usageCount: counts[name] ?? 0 }));
    },
    [customerSuggestions, state.archivedTasks, state.tasks],
  );
  /** 侧栏与筛选按钮都用同一份分类（含未分类）。 */
  const categories = sources;
  const sourceCounts = useMemo(
    () => countTasksByCategory(showOverview ? overviewBaseScopeTasks : baseTasks),
    [baseTasks, overviewBaseScopeTasks, showOverview],
  );

  /** 筛选菜单只列当前状态里出现过的分类（与 4173 的 availableCategories 同口径）。 */
  const availableCategories = useMemo(
    () => categories.filter((item) => (sourceCounts[categoryKey(item.id)] ?? 0) > 0),
    [categories, sourceCounts],
  );

  const filteredTasks = useMemo(
    () => filterWorkflowStage(sourceFilter === "all" ? baseTasks : baseTasks.filter((task) => taskMatchesCategory(task, sourceFilter)),searching||quickCompleted?null:workflowStageFilter,workflow),
    [baseTasks, sourceFilter,workflowStageFilter,workflow,searching,quickCompleted],
  );

  const workspaceTasks = useMemo<WorkspaceTask[]>(() => {
    return filteredTasks.map((task) => toWorkspaceTask(task, { archived: Boolean(task.archivedAt), now: renderNow, words: dueWords, workflow }));
    // 提醒精确到分钟，所以这里按分钟粒度重算：只按天的话，提醒到点之后卡片会整天
    // 挂着「13:50 提醒」不去翻成铃铛，非得用户保存/删除点什么或等跨天才变。
  }, [activeView, filteredTasks, searching, renderMinute, dueWords,workflow]);

  const groups = useMemo(
    () => quickCompleted?(workspaceTasks.length?[{key:'completed-history',label:'',tone:'plain' as const,collapsible:false,defaultExpanded:true,tasks:workspaceTasks}]:[]):getWorkspaceGroups(workspaceTasks, activeView, searching, renderNow),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeView, searching, workspaceTasks, renderDay,quickCompleted],
  );

  // 编辑中这条提醒"真正会响"的时间：用户点过「10分钟后再提醒」时它晚于草稿里的规则，
  // 提醒弹窗要把这个差别说出来。草稿里存的是规则，不能拿它冒充生效时间。
  const editingReminderNextAt = useMemo(() => {
    if (!editingId) return null;
    const source = [...state.visibleTasks, ...state.archivedTasks].find((task) => task.id === editingId);
    return source?.reminderNextAt ?? null;
  }, [editingId, state.visibleTasks, state.archivedTasks]);

  const overviewVisibleCount = overviewPreferences.columns.reduce((total, column) => total + overviewGroups[column].length, 0);
  const calendarTasks = overviewFilteredTasks.filter(task=>!task.archivedAt);
  const recordsTasks = calendarTasks.filter(task=>!recordOnlyCompleted||task.status==='completed');
  const totalVisible = showOverview ? overviewView==='board'?(configuredWorkflow?Object.entries(groupWorkflowOverview(overviewWorkspaceTasks,workflow,renderNow)).filter(([id])=>!hiddenWorkflowStages.includes(id)).reduce((sum,[,tasks])=>sum+tasks.length,0):overviewVisibleCount):overviewView==='calendar'?selectRecordTasks(calendarTasks,{basis:'dueAt',range:'month',month:recordMonth}).length:selectRecordTasks(recordsTasks,{basis:recordBasis,range:recordRange,month:recordMonth,from:recordFrom,to:recordTo}).length : workspaceTasks.length;
  const hasMore = !showOverview && totalVisible > visibleLimit;

  const tabLabels: Record<WorkspaceView, string> = useMemo(() => {
    const normalizedLabels = normalizeTodoTabLabels(todoTabLabels);
    return {
      today: getTodoTabLabel("today", normalizedLabels, wordPack.todayWord),
      pending: getTodoTabLabel("pending", normalizedLabels, wordPack.todayWord),
      "in-progress": getTodoTabLabel("in_progress", normalizedLabels, wordPack.todayWord),
      completed: getTodoTabLabel("completed", normalizedLabels, wordPack.todayWord),
      // 侧栏的「已搁置」在设置里就是 archived 标签，两边改名要落到同一个键上。
      stopped: getTodoTabLabel("archived", normalizedLabels, wordPack.todayWord),
      // 待回复是标记不是状态：名字固定，不参与「状态管理」里的改名。
      waiting: "待回复",
    };
  }, [todoTabLabels, wordPack.todayWord]);

  const overviewColumnLabels: OverviewColumnLabels = useMemo(() => ({
    pending: tabLabels.pending,
    "in-progress": tabLabels["in-progress"],
    waiting: "待回复",
    completed: `${tabLabels.completed} · 今天`,
    stopped: tabLabels.stopped,
  }), [tabLabels]);

  const statusTabs: StatusTab[] = useMemo(() => {
    if(workflowNavigationReady)return buildWorkflowNavigation(workflow,scopedTasks,{today:viewCounts.today,stopped:viewCounts.stopped,todayLabel:tabLabels.today,stoppedLabel:tabLabels.stopped,hidden:normalizeTodoTabHidden(todoTabHidden),revealStage:revealedWorkflowStage});
    const order = normalizeTodoTabOrder(todoTabOrder);
    // 被用户在「状态管理」里隐藏的状态不进侧栏；任务本身不受影响，只是不再列这一项。
    const hiddenKeys = normalizeTodoTabHidden(todoTabHidden);
    const tabs: StatusTab[] = [];
    for (const key of order) {
      const view: WorkspaceView = key === "in_progress" ? "in-progress" : (key as WorkspaceView);
      if (!isTodoTabVisible(key, hiddenKeys, viewCounts[view], revealedTaskView)) continue;
      // 计数统一用"当前筛选范围内"的数字，和列表保持一致。
      tabs.push({ id: view, label: tabLabels[view], count: viewCounts[view] });
    }
    if (isTodoTabVisible("archived", hiddenKeys, viewCounts.stopped, revealedTaskView)) {
      const stoppedAt = tabs.findIndex((tab) => tab.id === "completed");
      const stoppedTab: StatusTab = { id: "stopped", label: tabLabels.stopped, count: viewCounts.stopped };
      if (stoppedAt >= 0) tabs.splice(stoppedAt, 0, stoppedTab);
      else tabs.push(stoppedTab);
    }
    // 定位中的隐藏状态即使还在等待任务载入，也先保留入口，避免切页保护把目标送走。
    return tabs;
  }, [tabLabels, todoTabOrder, todoTabHidden, viewCounts, revealedTaskView,workflowNavigationReady,workflow,scopedTasks,revealedWorkflowStage]);

  /** 「焦点」组：今日 + 待回复。待回复没有任务时不占位置，
      但正在看这个视图时必须留着，否则会把自己切走、回不去。 */
  const focusTabs: StatusTab[] = useMemo(() => {
    const list: StatusTab[] = [];
    const today = statusTabs.find((tab) => tab.id === "today");
    if (today) list.push(today);
    if (viewCounts.waiting > 0 || activeView === "waiting") {
      list.push({ id: "waiting", label: "待回复", count: viewCounts.waiting });
    }
    return list;
  }, [statusTabs, viewCounts.waiting, activeView]);

  // 隐藏的正好是当前正在看的状态时，切到第一个还显示着的状态——

  // 否则侧栏没有选中项、列表却还在列那一类任务，看着像坏了。

  useEffect(() => {

    if (!active || searching || statusTabs.length === 0 || workflowNavigationReady&&workflowStageFilter) return;

    // 待回复是贴在任务上的标记，不属于「可被隐藏的状态」，永远保留这个视图。
    if (activeView === "waiting") return;
    if (activeView === revealedTaskView) return;
    if (statusTabs.some((tab) => tab.id === activeView)) return;
    if (focusTabs.some((tab) => tab.id === activeView)) return;

    setActiveView(statusTabs[0].id);

  }, [active, searching, activeView, focusTabs, statusTabs, revealedTaskView,workflowNavigationReady,workflowStageFilter]);



  const countsForSidebar = useMemo(() => {
    const record: Record<WorkspaceView, number> = { today: 0, waiting: 0, pending: 0, "in-progress": 0, completed: 0, stopped: 0 };
    for (const tab of statusTabs) record[tab.id] += tab.count;
    // 待回复不在状态列表里，必须单独补：缺了它，下面「当前视图空就跳走」的
    // effect 会把这个视图当成空的，刚点进去就被送去今日。
    record.waiting = viewCounts.waiting;
    return record;
  }, [statusTabs, viewCounts.waiting]);

  const updateOverviewPreferences = useCallback((patch: Partial<OverviewPreferences>) => {
    setOverviewPreferences((current) => writeOverviewPreferences(todoHintStorage(), { ...current, ...patch }));
  }, []);

  const selectOverview = useCallback(() => {
    setRevealedWorkflowStage(null);
    setWorkflowStageFilter(null);
    panelPageTouched.current = true;
    setHighlightedTaskId(null);
    setRevealedTaskView(null);
    setRecordOnlyCompleted(false);
    updateOverviewPreferences({ lastEntry: "overview" });
  }, [updateOverviewPreferences]);

  const selectView = useCallback((view: WorkspaceView, options: { rememberEntry?: boolean; revealHiddenTarget?: boolean;stageId?:string } = {}) => {
    setRevealedWorkflowStage(options.revealHiddenTarget?options.stageId??null:null);
    setWorkflowStageFilter(workflowNavigationReady?(options.stageId??(view==='pending'?'pending':view==='in-progress'?'progress':view==='completed'?'done':null)):null);
    if(view==='completed'&&displayMode===DISPLAY_MODE_WORKBENCH){setActiveView(view);core.setStatus('completed');setOverviewView('records');setRecordBasis('completedAt');setRecordRange('all');setRecordOnlyCompleted(true);updateOverviewPreferences({lastEntry:'overview'});panelPageTouched.current=true;return;}
    // core.setStatus 会同步通知列表订阅者；先放开目标入口，避免中间渲染把隐藏状态切走。
    setRevealedTaskView(options.revealHiddenTarget && view !== "waiting" && normalizeTodoTabHidden(todoTabHidden).includes(VIEW_TO_TAB_KEY[view]) ? view : null);
    if (options.rememberEntry !== false) { updateOverviewPreferences({ lastEntry: "list" }); panelPageTouched.current = true; }
    setActiveView(view);
    // 这里**不动**分类筛选：分类和状态是两个独立的筛子，
    // 在"工作"分类下切到"进行中"应该继续只看工作，而不是把分类悄悄清掉。
    setHighlightedTaskId(null);
    // 展示用的 in-progress 与正式筛选值 in_progress 不同，必须显式映射，
    // 否则「进行中」会拿不到任何任务。
    // 已搁置与待回复都不改状态筛选：前者取自归档列表，后者是任务上的标记。
    if (view !== "stopped" && view !== "waiting") core.setStatus(WORKSPACE_FILTER[view]);
  }, [core, todoTabHidden, updateOverviewPreferences,displayMode,workflowNavigationReady]);
  const selectNavigationView=useCallback((view:WorkspaceView,stageId?:string)=>selectView(view,{stageId}),[selectView]);
  // 切形态保留当前语义：快捷完成历史进入工作台时，沿用点击侧栏完成的记录入口。
  // 在绘制前归一，避免先闪出旧折叠列表；普通总览记录仍保留用户自己的日期选择。
  const completedEntryModeRef=useRef(displayMode);
  useLayoutEffect(()=>{
    const enteredMode=completedEntryModeRef.current!==displayMode;
    completedEntryModeRef.current=displayMode;
    if(displayMode===DISPLAY_MODE_WORKBENCH&&activeView==='completed'&&(enteredMode||overviewPreferences.lastEntry==='list'))selectView('completed');
  },[displayMode,activeView,overviewPreferences.lastEntry,selectView]);
  // 删除空阶段后回到仍存在的进行中入口，连同底层筛选一起更新。
  useEffect(()=>{
    if(active&&workflowNavigationReady&&workflowStageFilter){const stage=workflow.stages.find(stage=>stage.id===workflowStageFilter);if(!stage)selectView('in-progress',{stageId:'progress',rememberEntry:false});else if(stage.id==='progress'&&stage.hidden&&revealedWorkflowStage!==stage.id)selectView('pending',{rememberEntry:false});}
  },[active,workflowNavigationReady,workflowStageFilter,workflow,selectView,revealedWorkflowStage]);

  // 当前状态的任务清空后自动跳到还有任务的状态，避免出现「列表空、且没有任何状态高亮」。
  useEffect(() => {
    if (searching || showOverview || workflowNavigationReady) return;
    if (activeView === revealedTaskView) return;
    if (activeView === "stopped") {
      if (state.archivedTasks.length === 0 && countsForSidebar.pending + countsForSidebar.today > 0) {
        selectView(countsForSidebar.today > 0 ? "today" : "pending");
      }
      return;
    }
    if (countsForSidebar[activeView] > 0) return;
    const next = (["today", "pending", "in-progress", "completed", "stopped"] as WorkspaceView[])
      .find((view) => countsForSidebar[view] > 0);
    if (next) selectView(next, { rememberEntry: false });
  }, [activeView, countsForSidebar, searching, selectView, showOverview, state.archivedTasks.length, revealedTaskView,workflowNavigationReady]);

  const narrowNavRef = useRef<HTMLDivElement>(null);

  // 用户最大化／还原窗口时，清掉"尺寸过渡保护"。
  // 那套保护是为了忽略"切换形态时程序自己改尺寸"的事件；而最大化/还原是明确的用户操作，
  // 若被保护期吞掉，界面就会停在"形态没跟上窗口"的中间态里等过期（用户看到的卡顿）。
  useEffect(() => {
    const onWindowStateChanged = () => {
      pendingResizeRef.current = null;
      autoResizePauseUntilRef.current = 0;
    };
    window.addEventListener("pometodo:window-state-changed", onWindowStateChanged);
    return () => window.removeEventListener("pometodo:window-state-changed", onWindowStateChanged);
  }, []);

  // 接收来自其他页面（例如设置页）的形态切换请求。
  // logo 的职责就是切换形态，它在哪个页面被点，都应该由主界面来执行。
  useEffect(() => {
    const onSwitch = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (detail === DISPLAY_MODE_QUICK || detail === DISPLAY_MODE_WORKBENCH) {
        switchDisplayMode(detail, "manual");
      }
    };
    window.addEventListener("pometodo:switch-display-mode", onSwitch);
    return () => window.removeEventListener("pometodo:switch-display-mode", onSwitch);
  }, [switchDisplayMode]);

  const closeEditor = useCallback(() => {
    if (core.getState().saving) return;
    recognitionSeqRef.current += 1;
    const returnFocusTaskId = editingId;
    if (returnFocusTaskId) {
      editorFocusTaskIdRef.current = returnFocusTaskId;
      focusTaskCard(returnFocusTaskId);
    }
    setEditorOpen(false);
    setTitleError(false);
    setRecognitionError(false);
    setRecognitionDone(false);
    setRecognitionResult(null);
    setRecognitionAttachmentCount(0);
    // 新增态取消=放弃本次编辑：清空草稿（含附件），避免残留旧图被下次识别误用。
    if (!editingId) setDraft(createEmptyDraft());
    // 选中高亮（selectedTaskId）直接来自 editingId，全流程没有第二处清它的地方；
    // 不在这里清，取消/保存后那张卡片会一直挂着蓝色选中背景，快捷面板的
    // 悬停反馈也被它压住——看起来就像"还在编辑"。
    setEditingId(null);
    setEditorOriginalDraft(null);
    finishWorkspaceEditor(true);
  }, [core, editingId, finishWorkspaceEditor, focusTaskCard]);

  const lastPendingRequest = useRef(0);
  useEffect(() => {
    if (!active || showingLogin || !pendingRequest || lastPendingRequest.current === pendingRequest) return;
    lastPendingRequest.current = pendingRequest;
    // 从浮球跳回来时，编辑中的现场一律不动：原生侧已经把窗口带到前台，
    // 这里再 closeEditor 会把用户输入到一半的草稿（含刚挂上的附件）静默丢掉，
    // 还会顺手重置筛选和搜索。定位某条任务走 focusTaskRequest，不靠这段。
    if (editorOpen || core.getState().saving) return;
    closeEditor();
    setSourceFilter("all");
    setSearchOpen(false);
    core.setSearch("");
    selectView("pending");
  }, [active, showingLogin, pendingRequest, closeEditor, core, selectView, editorOpen]);

  // 记下「现在在哪一页」，按形态分开存：只在用户真的选过页（或双击回到过某页）之后才写，
  // 免得刚启动时默认的「今日」把上次记下的那页盖掉。收起面板只是隐藏，最后写下的就是收起时那一页。
  const panelPageTouched = useRef(false);
  useEffect(() => {
    if (!panelPageTouched.current || searching) return;
    writePanelLastPage(todoHintStorage(), displayMode, showOverview ? "overview" : activeView);
  }, [displayMode, showOverview, activeView, searching]);

  const lastRestoreRequest = useRef(0);
  useEffect(() => {
    if (!active || showingLogin || !restoreRequest || lastRestoreRequest.current === restoreRequest) return;
    lastRestoreRequest.current = restoreRequest;
    // 编辑中的现场照旧不动（同上：不丢草稿）。
    if (editorOpen || core.getState().saving) return;
    const saved = readPanelLastPages(todoHintStorage())[displayMode];
    const exists = (view: WorkspaceView) => view === "waiting" ? viewCounts.waiting > 0
      : statusTabs.some((tab) => tab.id === view) || focusTabs.some((tab) => tab.id === view);
    const page = resolvePanelPage(displayMode, saved, exists);
    panelPageTouched.current = true;
    if (page === "overview") selectOverview();
    else selectView(page);
  }, [active, showingLogin, restoreRequest, core, editorOpen, displayMode, viewCounts.waiting, statusTabs, focusTabs, selectOverview, selectView]);

  const applyRecognition = useCallback((recognized: TodoRecognitionDraft, mode: "replace" | "append-attachments" = "replace", failure = false, requestEditVersion?: number) => {
    setDraftState((currentState) => {
      const current = currentState.draft;
      const currentFields: TodoDraftFields = {
        customerName: current.customerName,
        title: current.title,
        note: current.note,
        receivedAt: current.receivedAt,
        dueAt: current.dueDate,
        reminderAt: current.reminderAt,
        attachmentPaths: current.attachmentPaths,
      };
      // 保护放在异步结果落地的最后一层：即使识别开始时草稿为空，
      // 用户等待期间手动填了内容，也不能被稍后返回的结果覆盖。
      const editedWhileRecognizing = requestEditVersion !== undefined && currentState.editVersion !== requestEditVersion;
      const appendOnly = editedWhileRecognizing || mode === "append-attachments" || hasTodoDraftContent(current, currentState.failureBaseline);
      const next = appendOnly
        ? appendTodoRecognitionAttachments(currentFields, recognized)
        : applyTodoRecognitionDraft(currentFields, recognized);
      const nextDraft: WorkspaceDraft = {
        ...current,
        customerName: next.customerName,
        title: next.title,
        note: next.note,
        receivedAt: toTodoDateInputValue(next.receivedAt),
        dueDate: toTodoDateInputValue(next.dueAt),
        attachmentPaths: next.attachmentPaths,
      };
      // 仅附件的自动合并也不算用户编辑：后续成功整理仍可替换未编辑的失败原文。
      const keepFailureBaseline = (failure && !appendOnly) || (appendOnly && current === currentState.failureBaseline);
      return { draft: nextDraft, failureBaseline: keepFailureBaseline ? nextDraft : null, editVersion: currentState.editVersion };
    });
    setTitleError(false);
  }, []);

  const showRecognitionFailure = useCallback((message?: string) => {
    showNotice({ tone: "error", text: message || todoTexts.recognizeClipboardFailure });
  }, [showNotice]);

  /** 识别剪贴板；表单关闭或切换后，较早的异步结果不再覆盖新表单。 */
  const runRecognize = useCallback(async (trigger: TodoRecognitionTrigger = "attachment") => {
    if (!smartArrangeAvailable || importingRef.current || core.getState().addingAttachment || core.getState().recognizing || core.getState().saving) return;
    const seq = recognitionSeqRef.current + 1;
    recognitionSeqRef.current = seq;
    const requestEditVersion = draftEditVersionRef.current;
    setRecognitionError(false);
    setRecognitionDone(false);
    setRecognitionResult(null);
    setRecognitionAttachmentCount(0);

    const source = getTodoRecognitionSource(trigger, attachmentPathsRef.current);
    const outcome = source.kind === "attachment"
      ? await core.recognizeAttachment(source.id)
      : await core.recognizeClipboard();
    if (!outcome || seq !== recognitionSeqRef.current) return;

    if (outcome.kind === "ai" || outcome.kind === "local") {
      const result = smartRecognitionResultOf(outcome.draft, outcome.kind === "local" && outcome.failure === true);
      const existingAttachments = new Set(attachmentPathsRef.current);
      const attachmentCount = new Set(
        (outcome.draft.attachmentPaths ?? [])
          .map((path) => path?.trim() ?? "")
          .filter((path) => path.length > 0 && !existingAttachments.has(path)),
      ).size;
      applyRecognition(outcome.draft, result === "attachment" ? "append-attachments" : "replace", result === "failure", requestEditVersion);
      setRecognitionResult(result);
      setRecognitionAttachmentCount(attachmentCount);
      setRecognitionError(result === "failure");
      setRecognitionDone(result !== "failure");
      const noticeText = smartRecognitionNotice(result, attachmentCount, outcome.message);
      if (result === "failure") showRecognitionFailure(noticeText);
      else showNotice(noticeText ? { tone: "info", text: noticeText } : null);
      return;
    }
    if (outcome.kind === "empty") {
      setRecognitionResult(null);
      setRecognitionAttachmentCount(0);
      showNotice({ tone: "neutral", text: outcome.message || todoTexts.noClipboardContent });
      return;
    }
    setRecognitionResult(null);
    setRecognitionAttachmentCount(0);
    setRecognitionError(true);
    showRecognitionFailure(outcome.message);
  }, [applyRecognition, core, smartArrangeAvailable, showRecognitionFailure]);

  const openCreateEditor = useCallback((options?: { recognizeClipboard?: boolean }): boolean => {
    const current = core.getState();
    if (quickDateSession || current.saving || current.recognizing || current.addingAttachment || importingRef.current) return false;
    recognitionSeqRef.current += 1;
    showNotice(null);
    setEditingId(null);
    setEditorOriginalDraft(null);
    // 带过来的是**分类**，不是来源：这两者早已拆成独立字段，
    // 之前把分类名塞进 customerName，新增页的来源会莫名其妙显示成"客户对接"。
    const availableCategories = categorySettings
      ? categorySettings.filter(row => !row.hidden).map(row => row.originalName)
      : sources.map(row => row.id);
    setDraft({ ...createEmptyDraft(), category: newTaskCategory(todoHintStorage(), sourceFilter, availableCategories) });
    setTitleError(false);
    setRecognitionError(false);
    setRecognitionDone(false);
    setRecognitionResult(null);
    setRecognitionAttachmentCount(0);
    // 新增不改变形态：快捷面板保持整页新增页，工作台使用右侧覆盖编辑栏。
    setEditorOpen(true);
    if (options?.recognizeClipboard) {
      window.setTimeout(() => {
        void runRecognize("clipboard");
      }, 0);
    }
    return true;
  }, [core, runRecognize, sourceFilter, categorySettings, sources, quickDateSession]);

  useEffect(() => {
    const delivery = selectionShortcutResult;
    if (!active || !delivery || delivery.requestId <= lastSelectionShortcutRequestRef.current) return;
    const outcome = delivery.result;
    if (outcome.kind === "empty") {
      lastSelectionShortcutRequestRef.current = delivery.requestId;
      showNotice({ tone: "error", text: outcome.message });
      return;
    }
    if (!selectionResultCanOpenTodo(outcome)) {
      lastSelectionShortcutRequestRef.current = delivery.requestId;
      showNotice({ tone: "error", text: outcome.message || "没有整理出可确认的待办内容" });
      return;
    }
    if (editorOpen || quickDateSession || busy || deleteTaskId) {
      showNotice({ tone: "info", text: outcome.kind === "local" && outcome.failure
        ? "已保留选中内容，当前操作结束后会自动打开新草稿。"
        : "选中内容已整理好，当前操作结束后会自动打开新草稿。" });
      return;
    }

    if (!openCreateEditor()) return;
    lastSelectionShortcutRequestRef.current = delivery.requestId;
    const result = smartRecognitionResultOf(outcome.draft, outcome.kind === "local" && outcome.failure === true);
    applyRecognition(outcome.draft, "replace", result === "failure");
    setOpenedSelectionShortcutRequestId(delivery.requestId);
    const attachments = new Set((outcome.draft.attachmentPaths ?? []).filter(path => typeof path === "string" && path.trim()));
    setRecognitionError(result === "failure");
    setRecognitionDone(result !== "failure");
    setRecognitionResult(result);
    setRecognitionAttachmentCount(attachments.size);
    const noticeText = smartRecognitionNotice(result, attachments.size, outcome.message);
    if (result === "failure") {
      showRecognitionFailure(noticeText);
      return;
    }
    showNotice({
      tone: outcome.kind === "ai" ? "success" : "info",
      text: noticeText,
    });
  }, [active, selectionShortcutResult, editorOpen, quickDateSession, busy, deleteTaskId, core, openCreateEditor, applyRecognition, showRecognitionFailure]);

  useEffect(() => {
    const delivery = selectionShortcutResult;
    if (!active || !editorOpen || !delivery || openedSelectionShortcutRequestId !== delivery.requestId) return;
    onSelectionShortcutOpened?.(delivery.requestId);
    setOpenedSelectionShortcutRequestId(null);
  }, [active, editorOpen, selectionShortcutResult, openedSelectionShortcutRequestId, onSelectionShortcutOpened]);

  useEffect(() => {
    if (!loginPanel || editorOpen) return;
    openCreateEditor();
  }, [loginPanel, editorOpen, openCreateEditor]);

  /** 只追加、只去重，绝不整体替换草稿的附件：用户自己挂上去的东西不能被冲掉。 */
  const appendEditorAttachmentPaths = useCallback((paths: string[]) => {
    const incoming = paths.filter(path => (path ?? "").trim().length > 0);
    if (!incoming.length) return false;
    setDraft(current => {
      const add = incoming.filter(path => !current.attachmentPaths.includes(path));
      return add.length ? { ...current, attachmentPaths: [...current.attachmentPaths, ...add] } : current;
    });
    // 非图片附件靠对照表才显示得出原名，不刷新的话附件栏里只剩一串编号。
    void refreshAttachmentMeta();
    return true;
  }, [refreshAttachmentMeta]);

  /** 把球递来的那一张挂到界面上。返回 true＝已经挂上，球据此不再补"没接住"；false＝没挂上。 */
  const applyFloatingDrop = useCallback((handoff: FloatingDropHandoff): boolean => {
    const busy = state.saving || state.recognizing || state.addingAttachment;
    // 正编辑着某一条时，不管球当次报的是哪种，都只往这一条上追加：
    // 新建或跳转会打断他手上的活，其他字段一个都不许碰（作者定的编辑态优先）。
    if (handoff.mode === "append-attachment" || (editorOpen && editingId)) {
      if (!editorOpen || !editingId || busy) return false;
      if (handoff.taskId && handoff.taskId !== editingId) return false;
      if (!appendEditorAttachmentPaths(handoff.attachmentPaths)) return false;
      // 这条路只挂附件、不填字段（正在编辑的那条不能被动他的内容）。
      // 所以球那句"整理好了"在这里不能照念——念了就是界面承诺了程序没做的事。
      // 附件没整理时那句讲的是"已落入附件／未扣次数"，那句是真的，照念。
      if (!handoff.draft) showNotice({ tone: "neutral", text: handoff.notice });
      return true;
    }
    if (!editorOpen) {
      if (busy) return false;
      openCreateEditor();
    }
    // 整理成功才填字段；applyRecognition 只补空、不覆盖已填，正好不碰输入到一半的东西。
    if (handoff.draft) applyRecognition(handoff.draft);
    const attached = appendEditorAttachmentPaths(handoff.attachmentPaths);
    if (!attached && !handoff.draft) return false;
    setRecognitionError(false);
    setRecognitionDone(true);
    setRecognitionResult(handoff.draft ? smartRecognitionResultOf(handoff.draft) : "attachment");
    setRecognitionAttachmentCount(new Set([...(editorOpen ? draft.attachmentPaths : []), ...(handoff.draft?.attachmentPaths ?? []), ...handoff.attachmentPaths]).size);
    showNotice({ tone: handoff.arranged ? "info" : "neutral", text: handoff.notice });
    return true;
  }, [appendEditorAttachmentPaths, applyRecognition, draft.attachmentPaths, editingId, editorOpen, openCreateEditor, showNotice, state.addingAttachment, state.recognizing, state.saving]);

  const lastFloatingDropRequest = useRef(0);
  useEffect(() => {
    const handoff = floatingDropRequest;
    if (!handoff || lastFloatingDropRequest.current === handoff.requestId) return;
    // 待办页被设置页压着或登录面板挡着时不去重，等它回到前台这一条还能补做；
    // 一直回不去就是球那边 5 秒超时补一句"没接住"，不静默。
    if (!active || showingLogin) return;
    lastFloatingDropRequest.current = handoff.requestId;
    const ok = applyFloatingDrop(handoff);
    const ack: FloatingDropAck = { requestId: handoff.requestId, ok };
    emitTo("floating", "pometodo-floating-drop-ack", ack)
      .catch(() => { /* 球那侧本来就按超时兜底，回音送不出去不算错误 */ });
  }, [active, showingLogin, floatingDropRequest, applyFloatingDrop]);

  // 把"正在编辑哪一条"报给球：它靠这句决定拖进来的文件是追加到这条、还是新建一张。
  // 保存中／识别中／加附件中不改报，免得球把文件塞进一条正在被重写的任务。
  const lastEditorReport = useRef<string | null>(null);
  useEffect(() => {
    if (state.saving || state.recognizing || state.addingAttachment) return;
    const reported = editorOpen ? editingId : null;
    if (lastEditorReport.current === reported) return;
    lastEditorReport.current = reported;
    emitTo("floating", "pometodo-editor-task", { taskId: reported })
      .catch(() => { /* 球没开着，下一次变化再报 */ });
  }, [editorOpen, editingId, state.saving, state.recognizing, state.addingAttachment]);

  const openEditTask = useCallback((task: TodoTask, options?: { remind?: boolean }) => {
    if (quickDateSession || core.getState().saving || core.getState().recognizing || core.getState().addingAttachment || importingRef.current) return;
    recognitionSeqRef.current += 1;
    editorFocusTaskIdRef.current = task.id;
    setEditingId(task.id);
    const taskDraft = draftFromTask(task);
    setEditorOriginalDraft(taskDraft);
    setDraft(taskDraft);
    setTitleError(false);
    setRecognitionError(false);
    setRecognitionDone(false);
    setRecognitionResult(null);
    setRecognitionAttachmentCount(0);
    // 保持形态；快捷完成页与工作台复用覆盖编辑。
    setEditorOpen(true);
    // 点卡片的提醒标签进来时多带一个请求号，编辑页挂载后直接把提醒设置打开。
    if (options?.remind) setRemindRequest((value) => value + 1);
  }, [core, quickDateSession]);

  const loadMoreTasks = useCallback(() => {
    setVisibleLimit((value) => Math.min(totalVisible, value + listBatchSize));
  }, [totalVisible,listBatchSize]);

  useEffect(() => {
    if (!hasMore) return;
    const root = listRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel) return;
    if (typeof IntersectionObserver === "undefined") {
      const onScroll = () => {
        if (root.scrollTop + root.clientHeight >= root.scrollHeight - 120) loadMoreTasks();
      };
      root.addEventListener("scroll", onScroll);
      onScroll();
      return () => root.removeEventListener("scroll", onScroll);
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) loadMoreTasks();
      },
      { root, rootMargin: "120px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadMoreTasks]);

  const openAttachment = useCallback(
    async (path: string) => {
      if (!path) return;
      try {
        if (!onOpenAttachment) throw new Error("请在桌面软件里打开附件");
        await onOpenAttachment(path);
      } catch (error) {
        showNotice({ tone: "error", text: error instanceof Error ? error.message : "这个附件打不开" });
      }
    },
    [onOpenAttachment],
  );

  const loadAttachmentThumbnails = useCallback(
    async (paths: string[]) => {
      const missingPaths = paths.filter((path) => !attachmentThumbsRef.current[path]);
      if (missingPaths.length === 0) return;
      const entries = await Promise.all(
        missingPaths.map(async (path) => {
          try {
            const dataUrl = await core.getAttachmentDataUrl(path);
            return [path, dataUrl] as const;
          } catch (error) {
            console.error("Failed to load todo attachment thumbnail:", error);
            return null;
          }
        }),
      );
      setAttachmentThumbs((current) => {
        const next = { ...current };
        for (const entry of entries) {
          if (entry) next[entry[0]] = entry[1];
        }
        return next;
      });
    },
    [core],
  );

  useEffect(() => {
    attachmentThumbsRef.current = attachmentThumbs;
  }, [attachmentThumbs]);

  useEffect(() => {
    if (editorOpen && draft.attachmentPaths.length > 0) {
      const timer = window.setTimeout(() => loadAttachmentThumbnails(draft.attachmentPaths), 0);
      return () => window.clearTimeout(timer);
    }
  }, [editorOpen, draft.attachmentPaths, loadAttachmentThumbnails]);

  const removeEditorAttachment = useCallback((path: string) => {
    setDraft((current) => ({ ...current, attachmentPaths: current.attachmentPaths.filter((item) => item !== path) }));
    setAttachmentThumbs((current) => {
      const next = { ...current };
      delete next[path];
      return next;
    });
  }, []);

  const addClipboardAttachment = useCallback(async () => {
    if (importingRef.current || core.getState().saving || core.getState().recognizing) return;
    const seq = recognitionSeqRef.current;
    const result = await core.saveClipboardAttachment();
    if (seq !== recognitionSeqRef.current) return;
    if (!result.ok) {
      showNotice({ tone: "error", text: result.message });
      return;
    }
    if (result.paths.length === 0) {
      showNotice({ tone: "neutral", text: todoTexts.clipboardNoImage });
      return;
    }
    const existingAttachments = new Set(attachmentPathsRef.current);
    const addedPaths = [...new Set(result.paths.filter((path) => path && !existingAttachments.has(path)))];
    appendEditorAttachmentPaths(result.paths);
    if (addedPaths.length > 0) {
      setRecognitionError(false);
      setRecognitionDone(true);
      setRecognitionResult("attachment");
      setRecognitionAttachmentCount(addedPaths.length);
      // 顶部已经说明本次添加了附件，不再在右下角重复播报。
      showNotice(null);
    }
  }, [appendEditorAttachmentPaths, core]);

  const importAttachments = useCallback(async (files: File[]) => {
    if (importingRef.current || core.getState().addingAttachment || core.getState().saving || !files.length) return;
    if (!onImportAttachment) {
      showNotice({ tone: "error", text: "请在桌面客户端中添加本地附件" });
      return;
    }
    const seq = recognitionSeqRef.current;
    importingRef.current = true;
    setImportingAttachments(true);
    let added = 0;
    try {
      const failed: string[] = [];
      for (const file of files) {
        if (seq !== recognitionSeqRef.current) break;
        try {
          const path=await importAttachment(file,{image:onImportAttachment,file:core.importAttachmentFile});
          if (seq !== recognitionSeqRef.current) break;
          setDraft((current) => ({ ...current, attachmentPaths: [...current.attachmentPaths, path] }));
          added += 1;
          // 名字／大小随附件一起写在对照表里，显示时才能认出是哪个文件。
          void refreshAttachmentMeta();
        } catch (error) {
          // 单个文件失败不打断整批：其余文件照常添加，最后统一说明哪几个没成。
          failed.push(`${file.name}（${error instanceof Error ? error.message : "添加失败"}）`);
        }
      }
      if (seq === recognitionSeqRef.current) {
        // 只有"部分没加上"才提示：那是用户看不见的信息（少了一个文件他未必发现）。
        // 全部成功时缩略图就在输入框里，再弹一句"已添加 N 个附件"只是噪音。
        if (failed.length) {
          showNotice({ tone: "error", text: `${added ? `已添加 ${added} 个；` : ""}以下没加上：${failed.join("、")}` });
        }
      }
    } catch (error) {
      if (seq === recognitionSeqRef.current) {
        showNotice({ tone: "error", text: error instanceof Error ? error.message : "附件添加失败，请重试" });
      }
    } finally {
      importingRef.current = false;
      setImportingAttachments(false);
    }
  }, [core, onImportAttachment, refreshAttachmentMeta]);

  const addCardAttachments=useCallback(async(taskId:string,files:File[])=>{
    if(!files.length||cardImportsRef.current.has(taskId))return;
    if(editorOpen&&editingId===taskId){showNotice({tone:"hint",text:"请先保存或取消当前任务编辑，再添加附件"});return;}
    if(!onImportAttachment){showNotice({tone:"error",text:"请在桌面客户端中添加本地附件"});return;}
    if(!core.getTaskById(taskId)){showNotice({tone:"error",text:"任务已不存在，未添加附件"});return;}
    cardImportsRef.current.add(taskId);setCardImportIds([...cardImportsRef.current]);
    const paths:string[]=[],failed:string[]=[];
    try {
      for(const file of files) {
        try {paths.push(await importAttachment(file,{image:onImportAttachment,file:core.importAttachmentFile}));}
        catch(error) {failed.push(`${file.name}（${error instanceof Error?error.message:"添加失败"}）`);}
      }
      if(!paths.length){showNotice({tone:"error",text:`以下没加上：${failed.join("、")}`});return;}
      const result=await core.appendTaskAttachments(taskId,paths);
      if(!result.ok){showNotice({tone:"error",text:`附件未添加到任务：${result.message}`});return;}
      void refreshAttachmentMeta();
      showNotice(failed.length
        ? {tone:"error",text:`已添加 ${paths.length} 个；以下没加上：${failed.join("、")}`}
        : {tone:"success",text:paths.length===1?"已添加附件":`已添加 ${paths.length} 个附件`});
    } finally {cardImportsRef.current.delete(taskId);setCardImportIds([...cardImportsRef.current]);}
  },[core,onImportAttachment,refreshAttachmentMeta,showNotice,editorOpen,editingId]);

  const panelDrop=usePanelFileDrop({
    editing:editorOpen,
    blocked:!active||showingLogin||busy||cardImportIds.length>0||Boolean(deleteTaskId||stepsSession||quickDateSession),
    onFiles:async(files,route)=>{
      if(route==="new"&&!openCreateEditor())return;
      await importAttachments(files);
    },
  });

  const reopenStepsTask = useCallback(async (id:string) => {
    const result=await core.setTaskStatus(id,"pending");
    if(result.ok){setStepsSession(null);const saved=core.getTaskById(id);if(!showOverview) selectView(saved?.status==="in_progress"?"in-progress":"pending",{stageId:saved?workflowTaskPresentation(saved,workflow).stageId:undefined});setHighlightedTaskId(id);showNotice({tone:"info",text:"已撤回完成，之前完成的步骤已保留"});}
    else showNotice({tone:"error",text:result.message});
    return result;
  },[core,selectView,showOverview,setHighlightedTaskId,showNotice,workflow]);

  const showRepeatCompleted = useCallback((task: TodoTask) => showNotice({
    tone: "success",
    text: repeatCompletionText(task, task.repeatCompletion ? core.getTaskById(task.repeatCompletion.childId) : undefined),
    actionLabel: "撤回",
    onAction: () => { void core.setTaskStatus(task.id, "pending").then(result => {
      if (!result.ok) showNotice({ tone: "error", text: result.message });
      else { showNotice({ tone: "info", text: "已撤回本次完成" }); setHighlightedTaskId(task.id); }
    }); },
  }), [core, showNotice, setHighlightedTaskId]);

  const showStepsCompleted = useCallback((task:TodoTask)=>{
    if(task.repeat){showRepeatCompleted(task);return;}
    showNotice({tone:"success",text:"任务已完成",actionLabel:"撤回",onAction:()=>void reopenStepsTask(task.id)});
  },[reopenStepsTask,showNotice,showRepeatCompleted]);

  const saveTask = useCallback(async () => {
    if (importingRef.current || core.getState().addingAttachment || core.getState().recognizing) return;
    const title = draft.title.trim();
    if (!title) {
      setTitleError(true);
      showNotice({ tone: "error", text: todoTexts.titleRequired });
      return;
    }
    if (draft.repeat && (!draft.dueDate || !isValidRepeatRule(draft.repeat, draft.dueDate))) {
      showNotice({ tone: "error", text: "请检查重复间隔、交付日期和重复截止日期" });
      return;
    }
    const payload = {
      repeat: repeatForSave(draft.repeat, editorOriginalDraft?.repeat, Boolean(editingId)),
      customerName: draft.customerName.trim(),
      category: draft.category,
      title,
      note: draft.note.trim(),
      receivedAt: toTodoIsoDate(draft.receivedAt) ?? new Date().toISOString(),
      startAt: composeStartAt(draft),
      dueAt: composeDueAt(draft),
      reminderAt: toTodoIsoDateTime(draft.reminderAt),
      attachmentPaths: draft.attachmentPaths,
      steps: !editingId || JSON.stringify(draft.steps??[]) !== JSON.stringify(editorOriginalDraft?.steps??[]) ? draft.steps : undefined,
      completedStepId: draft.completedStepId,
    };

    const taskIdsBeforeSave = new Set(core.getState().tasks.map((task) => task.id));
    const result = editingId
      ? await core.updateTask(editingId, payload)
      : await core.createTask(payload);
    if (!result.ok) {
      // 保存失败保留输入，不清空草稿。
      showNotice({ tone: "error", text: result.message });
      return;
    }

    rememberRepeatRule(draft.repeat ?? null);
    if (!editingId) rememberNewTaskCategory(todoHintStorage(), draft.category);

    const latest = core.getState();
    const savedTask = editingId
      ? core.getTaskById(editingId)
      : latest.tasks.find((task) => !taskIdsBeforeSave.has(task.id));
    showNotice({ tone: "success", text: "任务已保存。" });
    if(savedTask?.stepCompletion&&savedTask.status==="completed") showStepsCompleted(savedTask);
    closeEditor();
    if (savedTask) setHighlightedTaskId(savedTask.id);
  }, [closeEditor, core, draft, editingId, editorOriginalDraft, setHighlightedTaskId, showStepsCompleted]);

  const archiveEditingTask = useCallback(async () => {
    if (!editingId || core.getState().saving) return;
    const title = draft.title.trim();
    if (!title) {
      setTitleError(true);
      return;
    }
    if (draft.repeat && (!draft.dueDate || !isValidRepeatRule(draft.repeat, draft.dueDate))) {
      showNotice({ tone: "error", text: "请检查重复间隔、交付日期和重复截止日期" });
      return;
    }
    const saved = await core.updateTask(editingId, {
      repeat: repeatForSave(draft.repeat, editorOriginalDraft?.repeat, true),
      customerName: draft.customerName.trim(),
      category: draft.category,
      title,
      note: draft.note.trim(),
      receivedAt: toTodoIsoDate(draft.receivedAt) ?? new Date().toISOString(),
      startAt: composeStartAt(draft),
      dueAt: composeDueAt(draft),
      reminderAt: toTodoIsoDateTime(draft.reminderAt),
      attachmentPaths: draft.attachmentPaths,
      steps: JSON.stringify(draft.steps??[]) !== JSON.stringify(editorOriginalDraft?.steps??[]) ? draft.steps : undefined,
    });
    if (!saved.ok) {
      showNotice({ tone: "error", text: saved.message });
      return;
    }
    const archived = await core.archiveTask(editingId);
    if (!archived.ok) {
      showNotice({ tone: "error", text: archived.message });
      return;
    }
    closeEditor();
    showNotice({ tone: "info", text: todoTexts.archiveSuccess });
  }, [closeEditor, core, draft, editingId, editorOriginalDraft]);

  const openQuickDate = useCallback((task: WorkspaceTask, kind: "due" | "reminder", anchor?: DOMRect) => {
    if (editorOpen || stepsSession || core.getState().saving || core.getState().recognizing) return;
    const blocked=taskDateQuickBlockedReason(task.task);
    if(blocked){showNotice({tone:"info",text:blocked});return;}
    setQuickDateSession({ id: task.id, kind, anchor });
  }, [core, editorOpen, stepsSession, showNotice]);

  const saveQuickDate = useCallback(async (patch: TaskDateQuickPatch) => {
    if (!quickDateSession) throw new Error("请重新打开日期设置");
    const latest = core.getTaskById(quickDateSession.id);
    if (!latest) throw new Error("任务已不存在，请关闭后重新查看");
    const result = await core.updateTask(latest.id, applyTaskDateQuickPatch(latest, patch), latest.updatedAt);
    if (!result.ok) throw new Error(result.message);
    setQuickDateSession(null);
    showNotice({ tone: "success", text: patch.kind === "due" ? "交付日期已更新" : "提醒已更新" });
  }, [core, quickDateSession, showNotice]);

  useEffect(() => {
    if (!quickDateSession) return;
    const latest=core.getTaskById(quickDateSession.id);
    const blocked=latest?taskDateQuickBlockedReason(latest):null;
    if(latest&&!blocked)return;
    setQuickDateSession(null);
    showNotice({ tone: "info", text: blocked??"任务已不存在，日期设置已关闭" });
  }, [core, quickDateSession, state.tasks, state.archivedTasks, showNotice]);

  const handleSetUrgent = useCallback(
    async (task: WorkspaceTask) => {
      const next = !task.urgent;
      const result = await core.setTaskUrgent(task.id, next);
      if (!result.ok) {
        showNotice({ tone: "error", text: result.message });
        return;
      }
      // 加急会把卡片挪到列表最前面，原位置就空了；取消加急又把它放回去。
      // 改动发生在别处，说一句用户才知道它去哪了。加急顺带说明"已置顶"这个后果。
      showNotice({ tone: "info", text: next ? "已加急，任务已置顶" : "已取消加急" });
    },
    [core, showNotice],
  );

  const handleToggleWaiting = useCallback(
    async (task: WorkspaceTask) => {
      const next = !task.waiting;
      const result = await core.setTaskWaiting(task.id, next);
      if (!result.ok) {
        showNotice({ tone: "error", text: result.message });
        return;
      }
      // 卡片本身不动位置（任务状态没变），但它在「待回复」里会出现或消失，说一句更清楚。
      showNotice(showOverview ? null : { tone: "info", text: next ? "已标记待回复，等对方回音" : "已取消待回复" });
    },
    [core, showNotice, showOverview],
  );

  const runTaskAction = useCallback(
    async (task: WorkspaceTask, action: "start" | "complete" | "complete-now" | "reopen" | "stop" | "restore") => {
      if(!workflowReady&&action!=='stop'&&action!=='restore'){showNotice({tone:'error',text:'状态流转尚未读取，请先重试读取设置'});return;}
      const result = action === "stop"
        ? await core.archiveTask(task.id)
        : action === "restore"
          ? await core.restoreTask(task.id)
          : action === "complete-now" ? await core.setTaskStatus(task.id,"completed")
          : services.advanceTask&&services.undoTask
            ? await core.runWorkflow(task.id,action==='reopen'?'undo':'advance')
            : await core.setTaskStatus(task.id, action === "start" ? "in_progress" : action === "complete" ? "completed" : "pending");
      if (!result.ok) {
        showNotice({ tone: "error", text: result.message });
        return;
      }
      if (action === "stop") showNotice({ tone: "info", text: todoTexts.archiveSuccess });
      if (action === "restore") showNotice({ tone: "info", text: todoTexts.resumeSuccess });
      const saved = core.getTaskById(task.id);
      if ((action === "complete" || action === "complete-now") && saved?.repeat && saved.status === "completed") showRepeatCompleted(saved);
    },
    [core, showNotice, showRepeatCompleted,services,workflowReady],
  );

  const applyOverviewActionResult = useCallback((result: OverviewActionResult) => {
    if (!result.ok) {
      showNotice({ tone: "error", text: result.message });
      return;
    }
    if (result.noop) return;
    showNotice(result.text ? { tone: "info", text: result.text } : null);
  }, [showNotice]);

  const handleOverviewMove = useCallback(async (task: WorkspaceTask, from: OverviewColumnId, to: OverviewColumnId) => {
    setOverviewBusyTaskIds((current) => current.includes(task.id) ? current : [...current, task.id]);
    try {
      const result = await overviewActionRunner.move(task, from, to);
      applyOverviewActionResult(result);
      const saved = core.getTaskById(task.id);
      if (result.ok && !result.noop && from !== "completed" && to === "completed" && saved?.repeat && saved.status === "completed") showRepeatCompleted(saved);
    } finally {
      setOverviewBusyTaskIds((current) => current.filter((id) => id !== task.id));
    }
  }, [applyOverviewActionResult, overviewActionRunner, core, showRepeatCompleted]);

  const handleOverviewCardAction = useCallback((task: WorkspaceTask, action: "start" | "complete" | "complete-now" | "reopen" | "stop" | "restore") => {
    if(services.advanceTask&&action!=='stop'&&action!=='restore'){void runTaskAction(task,action);return;}
    const from: OverviewColumnId = task.status === "completed"
      ? "completed"
      : task.status === "stopped"
        ? "stopped"
      : task.waiting && overviewPreferences.columns.includes("waiting")
        ? "waiting"
        : task.status === "in-progress" ? "in-progress" : "pending";
    const to: OverviewColumnId = action === "stop"
      ? "stopped"
      : action === "start"
      ? "in-progress"
      : action === "complete"
        ? "completed"
        : "pending";
    void handleOverviewMove(task, from, to);
  }, [handleOverviewMove, overviewPreferences.columns,services,runTaskAction]);

  const handleCalendarSchedule=useCallback(async(id:string,day:string)=>{
    if(editorOpen||stepsSession||quickDateSession||busy)return;
    try{const latest=(await services.listTasks()).find(t=>t.id===id);if(!latest)throw new Error('任务已不存在');
      const {draft,undo}=calendarScheduleDraft(latest,day);const result=await core.updateTask(id,draft,latest.updatedAt);if(!result.ok)throw new Error(result.message);
      setCalendarUndo(undo);showNotice({tone:'success',text:`已安排至${Number(day.slice(5,7))}月${Number(day.slice(8))}日`});
    }catch(e){showNotice({tone:'error',text:e instanceof Error?e.message:'排期未保存'});}
  },[core,services,showNotice,editorOpen,stepsSession,quickDateSession,busy]);
  const calendarDrag=useCalendarScheduleDrag((id,day)=>void handleCalendarSchedule(id,day));
  const undoCalendarSchedule=useCallback(async()=>{
    if(!calendarUndo)return;
    try{const latest=(await services.listTasks()).find(t=>t.id===calendarUndo.id);if(!latest)throw new Error('任务已不存在');
      const result=await core.updateTask(latest.id,calendarUndoDraft(latest,calendarUndo),latest.updatedAt);if(!result.ok)throw new Error(result.message);
      setCalendarUndo(null);showNotice({tone:'success',text:'已撤销排期'});
    }catch(e){showNotice({tone:'error',text:e instanceof Error?e.message:'撤销未保存'});}
  },[calendarUndo,services,core,showNotice]);

  const deleteTaskTarget = useMemo(
    () => [...state.tasks, ...state.archivedTasks].find((task) => task.id === deleteTaskId) ?? null,
    [deleteTaskId, state.archivedTasks, state.tasks],
  );

  const confirmDelete = useCallback(async () => {
    if (!deleteTaskTarget) return;
    const result = await core.deleteTask(deleteTaskTarget.id);
    if (!result.ok) {
      showNotice({ tone: "error", text: result.message });
      return;
    }
    setDeleteTaskId(null);
    if (editingId === deleteTaskTarget.id) closeEditor();
    // 删除是列表里唯一不可逆的动作：卡片直接消失，去哪了、能不能找回来都看不见。
    // 已经在确认框里问过一次，这里给的是"确实做完了"的回执——没这句，用户不确定是删掉了还是界面卡了。
    showNotice({ tone: "info", text: "任务已删除" });
  }, [closeEditor, core, deleteTaskTarget, editingId, showNotice]);

  const locateExistingTask = useCallback(async (request: TaskFocusRequest, isCurrent: () => boolean) => {
    const task = await core.ensureTask(request.taskId);
    // A lookup may finish after another request arrived or the user started editing.
    // Leave its queue entry intact until it can safely apply to the current surface.
    if (!isCurrent() || focusTaskBlockedRef.current) return;
    setQueuedFocusTaskRequest(current => current?.requestId === request.requestId ? undefined : current);
    if (!task) { showNotice({ tone: "info", text: "任务已不存在，请重新查看" }); return; }
    setSearchOpen(false);
    core.setSearch("");
    setSourceFilter("all");
    const view: LabeledView = task.archivedAt ? "stopped" : task.status === "in_progress" ? "in-progress" : task.status;
    selectView(view, { revealHiddenTarget: true,stageId:task.archivedAt?undefined:workflowTaskPresentation(task,workflow).stageId });
    setHighlightedTaskId(task.id);
    if (request.intent === "steps") setStepsSession({ kind: "task", id: task.id, editing: !task.steps?.some(step => step.text.trim()) });
    else if (request.intent === "edit") openEditTask(task);
    else if (request.intent === "due" || request.intent === "reminder") openQuickDate(toWorkspaceTask(task), request.intent);
  }, [core, selectView, openEditTask, openQuickDate, showNotice,workflow]);

  useEffect(() => {
    if (!focusTaskRequest) return;
    if (lastFocusRequestIdRef.current === focusTaskRequest.requestId) return;
    lastFocusRequestIdRef.current = focusTaskRequest.requestId;
    if (editorOpen && editingId === focusTaskRequest.taskId && !focusTaskRequest.intent) return;
    setQueuedFocusTaskRequest(focusTaskRequest);
    if (editorOpen || quickDateSession || stepsSession) {
      if (editingId !== focusTaskRequest.taskId || focusTaskRequest.intent) {
        // 触发来源可能是提醒到点，也可能是在浮球菜单里点了某条任务，所以不写「提醒已到」；
        // 只说接下来会发生什么：当前编辑收尾后自动跳过去（见下方排队定位）。
        showNotice({ tone: "neutral", text: "保存或取消后，自动跳到这条任务" });
      }
    }
  }, [editorOpen, quickDateSession, stepsSession, editingId, focusTaskRequest, showNotice]);

  useEffect(() => {
    if (focusTaskBlocked || !queuedFocusTaskRequest) return;
    const request = queuedFocusTaskRequest;
    let cancelled = false;
    const isCurrent = () => !cancelled && latestFocusTaskRequestRef.current?.requestId === request.requestId;
    void locateExistingTask(request, isCurrent);
    return () => { cancelled = true; };
  }, [focusTaskBlocked, locateExistingTask, queuedFocusTaskRequest]);

  useEffect(() => {
    if (!highlightedTaskId || showOverview) return;
    const index = groups.flatMap((group) => group.tasks).findIndex((task) => task.id === highlightedTaskId);
    if (index >= 0) setVisibleLimit((current) => Math.max(current, index + 1));
    const timer = window.setTimeout(() => {
      listRef.current?.querySelector<HTMLElement>(`[data-task-id="${highlightedTaskId}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [taskHighlight, groups, showOverview]);

  useEffect(() => {
    if (!taskHighlight) return;
    const timer = window.setTimeout(() => setTaskHighlight(null), TASK_LOCATION_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [taskHighlight]);

  useEffect(() => {
    if (!active || showingLogin || (!editorOpen && !deleteTaskId)) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape" || event.isComposing || event.keyCode === 229 || event.repeat) return;
      event.preventDefault();
      if (deleteTaskId) {
        setDeleteTaskId(null);
        return;
      }
      closeEditor();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [active, showingLogin, closeEditor, deleteTaskId, editorOpen]);

  useEffect(() => {
    if (!active || showingLogin) return;
    const handleSearchShortcut = (event: KeyboardEvent) => {
      if (!isTodoSearchShortcut(event) || editorOpen || deleteTaskId || stepsSession || quickDateSession) return;
      event.preventDefault();
      setSearchOpen(true);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    };
    document.addEventListener("keydown", handleSearchShortcut);
    return () => document.removeEventListener("keydown", handleSearchShortcut);
  }, [active, showingLogin, deleteTaskId, editorOpen, stepsSession, quickDateSession]);

  useEffect(() => {
    if (!active || showingLogin || !searchOpen || editorOpen || deleteTaskId) return;
    const handleSearchDismiss = (event: KeyboardEvent) => {
      if (!isTodoSearchDismissKey(event)) return;
      event.preventDefault();
      if (state.search.trim()) return;
      setSearchOpen(false);
      searchInputRef.current?.blur();
    };
    document.addEventListener("keydown", handleSearchDismiss);
    return () => document.removeEventListener("keydown", handleSearchDismiss);
  }, [active, showingLogin, deleteTaskId, editorOpen, searchOpen, state.search]);

  // Ctrl+V：非输入区域快速识别；输入框保留正常粘贴，避免误触 AI。
  // 拖入文件时阻止 WebView 直接打开图片；编辑器内由它自己的 drop 处理接管。
  useEffect(() => {
    const blockFileDrop = (event: DragEvent) => {
      if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
      event.preventDefault();
    };
    document.addEventListener("dragover", blockFileDrop);
    document.addEventListener("drop", blockFileDrop);
    return () => {
      document.removeEventListener("dragover", blockFileDrop);
      document.removeEventListener("drop", blockFileDrop);
    };
  }, []);

  useEffect(() => {
    if (!active || showingLogin) return;
    const handleTodoClipboardShortcut = (event: ClipboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      const hasFiles = Array.from(event.clipboardData?.items ?? []).some((item) => item.kind === "file");
      const intent = clipboardIntent({
        editorOpen,
        // 输入框里的纯文字粘贴保持浏览器原生行为；剪贴板里带图片或文件时必须由程序接管，
        // 否则 WebView 会把图片当成页面内容铺开，既不识别也进不了附件。
        // paste 的 target 可能是 document 等没有 closest 的对象，这里用可选调用避免抛错。
        editable: Boolean(target?.closest?.("input, textarea, [contenteditable]:not([contenteditable='false'])")) && !hasFiles,
        available: smartArrangeAvailable,
        busy: Boolean(deleteTaskId || stepsSession || quickDateSession || core.getState().recognizing || core.getState().saving || core.getState().addingAttachment || importingRef.current),
        editing: editingId !== null,
        draftHasContent: draftHasContentRef.current,
      });
      if (intent === "native") return;
      event.preventDefault();
      if (intent === "ignore") return;
      if (!editorOpen) openCreateEditor();
      if (intent === "arrange") void runRecognize("clipboard");
      else void addClipboardAttachment();
    };
    document.addEventListener("paste", handleTodoClipboardShortcut);
    return () => document.removeEventListener("paste", handleTodoClipboardShortcut);
  }, [active, showingLogin, deleteTaskId, editorOpen, editingId, stepsSession, quickDateSession, smartArrangeAvailable, core, addClipboardAttachment, openCreateEditor, runRecognize]);

  useEffect(() => {
    if (!active || showingLogin) return;
    const handleNewTask = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !event.ctrlKey || event.altKey || event.shiftKey || event.key.toLowerCase() !== "n") return;
      event.preventDefault();
      if (!editorOpen && !deleteTaskId && !stepsSession && !quickDateSession) openCreateEditor();
    };
    document.addEventListener("keydown", handleNewTask);
    return () => document.removeEventListener("keydown", handleNewTask);
  }, [active, showingLogin, deleteTaskId, editorOpen, stepsSession, quickDateSession, openCreateEditor]);

  const changeDraftField = useCallback((field: keyof WorkspaceDraft, value: string | string[] | RepeatRule | null) => {
    setDraft((current) => ({ ...current, [field]: value, ...(field === "dueDate" && value === "" ? { repeat: null } : {}) }));
    if (field === "title" && typeof value === "string" && value.trim()) setTitleError(false);
  }, []);

  const smartStage: SmartStage = !smartArrangeAvailable
    ? "idle"
    : state.recognizing
      ? "processing"
      : recognitionError
        ? "error"
        : recognitionDone
          ? "complete"
          : "idle";

  const editor = (
    <WorkspaceEditor
      /* 切换任务时重置编辑器弹层；改动基准独立保留在本页会话中。 */
      key={editingId ?? "new"}
      variant={inlineEditing ? "full" : "quick"}
      editing={editingId !== null}
      draft={draft}
      originalDraft={editorOriginalDraft}
      reminderNextAt={editingReminderNextAt}
      titleError={titleError}
      saving={state.saving}
      attachmentMeta={attachmentMeta}
      addingAttachment={state.addingAttachment || importingAttachments}
      smartStage={smartStage}
      smartArrangeAvailable={smartArrangeAvailable}
      smartLabel={smartArrangeLabel ?? "智能整理完成"} arrangedRenewal={arrangedRenewal}
      smartRecognitionResult={recognitionResult}
      smartRecognitionAttachmentCount={recognitionAttachmentCount}
      thumbnails={attachmentThumbs}
      sources={sourceSuggestions}
      categories={categories}
      quickDueOptions={dueDateShortcuts}
      onChange={changeDraftField}
      onOpenAttachment={(path) => void openAttachment(path)}
      onSave={() => void saveTask()}
      onCancel={closeEditor}
      onOpenFullEditor={beginTemporaryEditorIfNeeded}
      onStartSmartArrange={() => onEnableSmartArrange?.()}
      onRetrySmartArrange={() => void runRecognize("attachment")}
      onPasteScreenshot={() => void runRecognize("clipboard")}
      onAddAttachments={(files) => void importAttachments(files)}
      onRemoveAttachment={removeEditorAttachment}
      onArchive={editingId ? () => void archiveEditingTask() : undefined}
      onDelete={editingId ? () => setDeleteTaskId(editingId) : undefined}
      accountPanel={loginPanel}
      remindRequest={remindRequest}
      onNotice={(text) => showNotice({ tone: "info", text })}
      onOpenSteps={()=>setStepsSession({kind:"draft"})}
    />
  );

  const windowActions: WorkspaceWindowActions & { closeLabel?: string } = workspaceWindow ?? {
    theme: "light",
    pinned: false,
    onToggleTheme: () => {},
    onTogglePin: () => {},
    onMinimize: () => {},
    onMaximize: () => {},
    onClose: () => {},
  };

  const feedback: FeedbackMessage | null = systemMessage ?? notice;
  const stepsTarget=stepsSession?.kind==="task"?core.getTaskById(stepsSession.id):editingId?core.getTaskById(editingId):undefined;

  const renderRecordCard=(task:TodoTask,handle?:ReactNode)=>{
    const shown=toWorkspaceTask(task,{now:renderNow,words:dueWords,workflow});
    return <WorkspaceTaskCard task={shown} query={state.search} categoryLabel={task.category??''} categoryColor={categoryColors?.[task.category??'']||categoryColorOf(task.category??'')} selected={editingId===task.id} busy={!workflowReady||state.busyTaskIds.includes(task.id)} dragHandle={handle}
      onSelect={()=>openEditTask(task)} onAction={runTaskAction} onToggleUrgent={handleSetUrgent} onToggleWaiting={handleToggleWaiting} onDelete={()=>setDeleteTaskId(task.id)} onOpenAttachment={path=>void openAttachment(path)} attachmentMeta={attachmentMeta}
      onShowDue={(_,anchor)=>openQuickDate(shown,'due',anchor)} onShowReminder={(_,anchor)=>openQuickDate(shown,'reminder',anchor)} onShowSteps={()=>setStepsSession({kind:'task',id:task.id,editing:!task.steps?.some(s=>s.text.trim())})} onDropAttachments={addCardAttachments}/>;
  };
  const recordsView=<WorkRecordList taskColor={task=>categoryColors?.[task.category??'']||categoryColorOf(task.category??'')} tasks={recordsTasks} month={recordMonth} onMonth={setRecordMonth} basis={recordBasis} onBasis={setRecordBasis} range={recordRange} onRange={setRecordRange} from={recordFrom} to={recordTo} onFrom={setRecordFrom} onTo={setRecordTo} onEdit={openEditTask} selectedTaskId={editingId} busyTaskIds={workflowReady?state.busyTaskIds:state.tasks.map(task=>task.id)} statusLabel={task=>workflowTaskPresentation(task,workflow).label} renderAction={task=>{
    const info=workflowTaskPresentation(task,workflow),shown=toWorkspaceTask(task,{workflow});const undo=task.status==='completed';
    return <div className="wr-record-actions"><button type="button" className="wr-record-action" aria-label={`${undo?info.undoLabel:info.advanceLabel} ${task.title}`} title={undo?info.undoTitle:info.advanceTitle} disabled={!workflowReady||state.busyTaskIds.includes(task.id)} onClick={()=>void runTaskAction(shown,undo?'reopen':task.status==='pending'?'start':'complete')}>{undo?<ArrowCounterClockwise size={18}/>:task.status==='pending'?<span aria-hidden="true">▷</span>:info.advanceKind==='next'?<TaskNextIcon size={18}/>:<Check size={18}/>}</button>{!undo&&info.canUndo&&<button type="button" aria-label={`${info.undoLabel} ${task.title}`} title={info.undoTitle} disabled={!workflowReady||state.busyTaskIds.includes(task.id)} onClick={()=>void core.runWorkflow(task.id,'undo').then(result=>{if(!result.ok)showNotice({tone:'error',text:result.message});})}><ArrowCounterClockwise size={17}/></button>}</div>;
  }}/>;
  const calendarView=<><WorkCalendar taskColor={task=>categoryColors?.[task.category??'']||categoryColorOf(task.category??'')} tasks={calendarTasks} month={recordMonth} onMonth={setRecordMonth} selectedDay={calendarDay} onDay={setCalendarDay} onEdit={openEditTask} dropDay={calendarDrag.drag?.day} now={renderNow} renderCard={task=>renderRecordCard(task,!task.dueAt?<button type="button" aria-label={`拖动${task.title}安排日期`} title="拖入日期格安排交付日期" onPointerDown={event=>calendarDrag.begin(event,task)} onClick={event=>{event.stopPropagation();if(!calendarDrag.consumeClick())openQuickDate(toWorkspaceTask(task),'due',event.currentTarget.getBoundingClientRect());}}><DotsSixVertical size={18}/></button>:undefined)}/>{calendarUndo&&<div className="work-calendar-undo" role="status"><span>已安排交付日期</span><button type="button" disabled={state.saving} onClick={()=>void undoCalendarSchedule()}>撤销排期</button><button type="button" aria-label="收起排期提示" onClick={()=>setCalendarUndo(null)}>×</button></div>}</>;
  const boardColumnControl = configuredWorkflow ? <div ref={boardMoreRef} className="overview-columns-wrap work-board-columns"><button type="button" className="tool-button overview-columns-trigger is-icon-only" aria-label="显示列" title="显示列" aria-expanded={boardMore} onClick={()=>setBoardMore(value=>!value)}><ColumnsIcon className="overview-columns-icon"/></button>{boardMore&&<div className="workflow-column-menu" role="group" aria-label="显示列">{workflow.stages.map(stage=><label key={stage.id}><input type="checkbox" aria-label={`显示${stage.name}列`} checked={!hiddenWorkflowStages.includes(stage.id)} disabled={!hiddenWorkflowStages.includes(stage.id)&&workflow.stages.filter(s=>!hiddenWorkflowStages.includes(s.id)).length===1} onChange={()=>setHiddenWorkflowStages(ids=>ids.includes(stage.id)?ids.filter(id=>id!==stage.id):[...ids,stage.id])}/>{stage.name}</label>)}</div>}</div> : <OverviewColumnMenu iconOnly columns={overviewPreferences.columns} order={overviewPreferences.order} labels={overviewColumnLabels} onChange={(columns,order)=>updateOverviewPreferences({columns,order})}/>;
  const workflowBoard=<WorkflowOverview tasks={overviewWorkspaceTasks.map(task=>({...task,workflowInfo:workflowTaskPresentation(task.task,workflow)}))} workflow={workflow} hiddenStageIds={hiddenWorkflowStages} now={renderNow} busyTaskIds={workflowReady?state.busyTaskIds:state.tasks.map(task=>task.id)} onSelect={task=>openEditTask(task.task)} onAction={runTaskAction} onMoveStage={(task,id)=>void core.runWorkflow(task.id,'move',id).then(result=>{if(!result.ok)showNotice({tone:'error',text:result.message});})} renderCard={(task,handle)=>renderRecordCard(task.task,handle)}/>;

  const overviewBoard = (
    <WorkspaceOverview
      tasks={overviewWorkspaceTasks}
      columns={overviewPreferences.columns}
      labels={overviewColumnLabels}
      now={renderNow}
      query={state.search}
      selectedTaskId={editingId}
      highlightedTaskId={highlightedTaskId}
      busyTaskIds={[...state.busyTaskIds, ...overviewBusyTaskIds]}
      attachmentDropBusyTaskIds={cardImportIds}
      onDropAttachments={addCardAttachments}
      categoryColors={categoryColors}
      onSelect={(task) => openEditTask(task.task)}
      onAction={handleOverviewCardAction}
      onToggleUrgent={handleSetUrgent}
      onToggleWaiting={handleToggleWaiting}
      onDelete={(task) => setDeleteTaskId(task.id)}
      onOpenAttachment={(path) => void openAttachment(path)}
      attachmentMeta={attachmentMeta}
      onShowReminder={(task, anchor) => openQuickDate(task, "reminder", anchor)}
      onShowDue={(task, anchor) => openQuickDate(task, "due", anchor)}
      onShowSteps={task=>setStepsSession({kind:"task",id:task.id,editing:!task.task.steps?.some(step=>step.text.trim())})}
      onMove={(task, from, to) => void handleOverviewMove(task, from, to)}
      onLayoutChange={handleOverviewLayoutChange}
      stoppedLoadError={state.archivedLoadError}
      onReloadStopped={() => void core.loadArchived()}
    />
  );

  const listContent = (
    <>
      <main
        className="main-panel"
        aria-label={showOverview ? "任务总览" : "任务列表"}
        inert={inlineEditing || undefined}
      >
      <div className="task-list-intake" data-new-task-drop-zone>
      <WorkspaceToolbar
        completedHistory={quickCompleted}
        activeView={activeView}
        label={showOverview ? "总览" : workflowStageFilter?workflow.stages.find(stage=>stage.id===workflowStageFilter)?.name??tabLabels[activeView]:tabLabels[activeView]}
        count={totalVisible}
        isOverview={showOverview}
        overviewKind={showOverview && overviewView !== 'board' ? overviewView === 'calendar' ? 'arrangement' : 'record' : undefined}
        icon={showOverview ? <OverviewIcon size={26} /> : undefined}
        query={state.search}
        queryOpen={searchOpen}
        searchRef={searchInputRef}
        sources={availableCategories}
        sourceCatalog={categories}
        activeSource={sourceFilter}
        onQueryChange={(value) => core.setSearch(value)}
        onToggleSearch={() => {
          setSearchOpen(true);
          requestAnimationFrame(() => searchInputRef.current?.focus());
        }}
        onClearSearch={() => {
          // 先归还焦点，避免键盘激活清除按钮后空查询被窄窗布局收起。
          searchInputRef.current?.focus();
          core.setSearch("");
        }}
        onCollapseSearch={() => {
          if (!state.search.trim()) setSearchOpen(false);
        }}
        onSelectSource={(id) => setSourceFilter(id)}
        onNewTask={() => openCreateEditor()}
        extraActions={showOverview ? <>{overviewView==='board'&&boardColumnControl}<div className="work-record-tabs" role="tablist" aria-label="总览视图">{(['board','calendar','records'] as const).map((view,i)=><button type="button" role="tab" aria-selected={overviewView===view} key={view} onClick={()=>{setOverviewView(view);setRecordOnlyCompleted(false);setBoardMore(false);}}>{i===0?<OverviewIcon size={16}/>:i===1?<CalendarBlank size={16}/>:<ListChecks size={16}/>}<span>{['看板','日历','记录'][i]}</span></button>)}</div></>:undefined}
      />
      <div className="narrow-status-nav" ref={narrowNavRef}>
        <StatusNav tabs={statusTabs} activeView={activeView} activeStageId={workflowStageFilter} overviewActive={showOverview} onSelect={selectNavigationView} />
      </div>
      {panelDrop.destination==="new"&&<div className="new-task-file-drop-feedback" role="status" aria-live="polite"><Paperclip size={23}/><span>添加附件并新建待办</span></div>}
      </div>
      {searching && state.archivedLoadError && (
        <div className="overview-load-error" role="alert">
          <span>已搁置任务读取失败，搜索结果可能不完整：{state.archivedLoadError}</span>
          <button type="button" className="text-button" onClick={() => void core.loadArchived()}>重试</button>
        </div>
      )}
      {workflowLoadError&&<p className="overview-load-error" role="alert">状态流转暂不可用：{workflowLoadError}<button type="button" onClick={()=>setWorkflowRetry(value=>value+1)}>重试读取</button></p>}
      {state.loading && state.tasks.length === 0 ? (
        <div className="task-list">
          {[1, 2, 3].map((item) => (
            <div key={item} className="task-card skeleton-card">
              <div className="skeleton-line short" />
              <div className="skeleton-line" style={{ width: `${58 + item * 8}%` }} />
            </div>
          ))}
        </div>
      ) : state.loadError && state.tasks.length === 0 ? (
        <div className="empty-state">
          <p>{state.loadError}</p>
          <button className="secondary-button" type="button" onClick={() => void core.loadTasks()}>{todoTexts.retry}</button>
        </div>
      ) : showOverview ? (
        <>{overviewView==='records'?recordsView:overviewView==='calendar'?calendarView:<>{!workflowReady?<p role="status">正在读取状态流转…</p>:configuredWorkflow?workflowBoard:overviewBoard}</> }</>
      ) : workspaceTasks.length === 0 && fieldWorkspaceTasks.length === 0 && guessedWorkspaceTasks.length === 0 && !guessNote ? (
        <div className="empty-state">
          <p>{searching ? (state.archivedLoadError ? "已读取的任务中没有匹配结果" : "没有找到匹配的任务") : activeView === "stopped" ? "没有已搁置的任务" : todoTexts.empty}</p>
        </div>
      ) : (
        <WorkspaceTaskList
          showStageLabel={searching||activeView==='today'||activeView==='waiting'}
          completedHistory={quickCompleted}
          groups={groups}
          query={state.search}
          guessNote={guessNote}
          fieldTasks={fieldWorkspaceTasks}
          guessedTasks={guessedWorkspaceTasks}
          limit={visibleLimit}
          selectedTaskId={editingId}
          highlightedTaskId={highlightedTaskId}
          busyTaskIds={workflowReady?state.busyTaskIds:state.tasks.map(task=>task.id)}
          attachmentDropBusyTaskIds={cardImportIds}
          onDropAttachments={addCardAttachments}
          onSelect={(task) => openEditTask(task.task)}
          onAction={(task, action) => void runTaskAction(task, action)}
          onToggleUrgent={handleSetUrgent}
          onToggleWaiting={handleToggleWaiting}
          onDelete={(task) => setDeleteTaskId(task.id)}
          onOpenAttachment={(path) => void openAttachment(path)}
          attachmentMeta={attachmentMeta}
          onShowReminder={(task, anchor) => openQuickDate(task, "reminder", anchor)}
          onShowDue={(task, anchor) => openQuickDate(task, "due", anchor)}
          onShowSteps={task=>setStepsSession({kind:"task",id:task.id,editing:!task.task.steps?.some(step=>step.text.trim())})}
          onLoadMore={loadMoreTasks}
          listRef={listRef}
          sentinelRef={sentinelRef}
          hasMore={hasMore}
          hiddenCount={Math.max(0, totalVisible - visibleLimit)}
          categoryColors={categoryColors}
        />
      )}
      </main>
      {inlineEditing && (
        <div
          className="workspace-editor-overlay"
          ref={editorOverlayRef}
          role="presentation"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            closeEditor();
          }}
        >
          <aside className="task-detail-panel inline-editor workspace-editor-overlay-panel" role="dialog" aria-label="任务编辑">
            {editor}
          </aside>
        </div>
      )}
    </>
  );

  /** 侧栏条目的右键动作：只改展示配置，任务数据、筛选与统计都不受影响。 */
  async function runDisplayAction(action: () => Promise<void>, done: string) {
    try {
      await action();
      showNotice({ tone: "success", text: done });
    } catch (error) {
      showNotice({ tone: "error", text: error instanceof Error ? error.message : "没有保存成功，请重试。" });
    }
  }

  async function renameSidebarCategory(originalName: string, displayName: string) {
    if (!onRenameCategory) return;
    await runDisplayAction(() => onRenameCategory(originalName, displayName), "分类名称已保存");
  }

  async function recolorSidebarCategory(originalName: string, color: string) {
    if (!onSetCategoryColor) return;
    await runDisplayAction(() => onSetCategoryColor(originalName, color), "分类颜色已更新");
  }

  async function hideSidebarCategory(originalName: string) {
    if (!onHideCategory) return;
    await runDisplayAction(() => onHideCategory(originalName), "分类已隐藏，可在设置里恢复");
    // 隐藏的正是当前筛选时，列表会瞬间空掉；切回「全部」比留一个不存在的筛选更合理。
    if (sourceFilter === originalName) setSourceFilter("all");
  }

  /** 状态改名与恢复默认都写同一份标签映射；「恢复默认」= 把这个键从映射里去掉。 */
  async function saveStatusLabels(next: TodoTabLabels, done: string) {
    if (!onUpdateTodoTabSettings) return;
    const result = await onUpdateTodoTabSettings({ todoTabLabels: next });
    showNotice(result.ok ? { tone: "success", text: done } : { tone: "error", text: result.message });
  }

  async function renameSidebarStatus(view: string, name: string) {
    if (view === "waiting") return;   // 待回复是标记，名字固定，不给改名
    const key = VIEW_TO_TAB_KEY[view as LabeledView];
    if (!key) return;
    await saveStatusLabels(withTabLabel(todoTabLabels, key, name), "状态名称已保存");
  }

  async function resetSidebarStatusLabel(view: string) {
    if (view === "waiting") return;
    const key = VIEW_TO_TAB_KEY[view as LabeledView];
    if (!key) return;
    await saveStatusLabels(withoutTabLabel(todoTabLabels, key), "已恢复默认名称");
  }

  /** 改过名字的状态；侧栏据此决定是否给出「恢复默认名称」。 */
  const customStatuses = useMemo(() => customizedViews(todoTabLabels), [todoTabLabels]);

  const sidebar = (
    <WorkspaceSidebar
      focusTabs={focusTabs}
      tabs={statusTabs}
      activeView={activeView}
      activeStageId={workflowStageFilter}
      onSelectView={selectNavigationView}
      overviewActive={showOverview&&!recordOnlyCompleted}
      overviewCount={overviewVisibleCount}
      onSelectOverview={selectOverview}
      sources={categories}
      activeSource={sourceFilter}
      sourceCounts={sourceCounts}
      /* 「全部」是这一屏的总数，不该受当前分类筛选影响——否则筛了某个分类之后，
         它反而比那个分类还小（曾经显示成"全部 4 条"、「工作 6 条」）。 */
      visibleCount={showOverview ? overviewBaseScopeTasks.length : baseTasks.length}
      onSelectSource={(id) => setSourceFilter(id)}
      onNewTask={() => openCreateEditor()}
      /* 状态管理只有一处实现——设置页里的「状态管理」分页；侧栏齿轮直接跳到那一页。 */
      onToggleStatusManager={onOpenStatusManager}
      /* 分类那一个齿轮同理，落到设置页的「分类管理」分页。 */
      onToggleCategoryManager={onOpenCategoryManager}
      onExpandSidebar={expandWorkbenchSidebar}
      theme={windowActions.theme}
       sidebarCollapsed={layoutSidebarCollapsed}
      onRenameCategory={(id, name) => void renameSidebarCategory(id, name)}
      onSetCategoryColor={(id, color) => void recolorSidebarCategory(id, color)}
      onHideCategory={(id) => void hideSidebarCategory(id)}
      onRenameStatus={(id, name) => void renameSidebarStatus(id, name)}
      onResetStatusLabel={(id) => void resetSidebarStatusLabel(id)}
      customStatuses={customStatuses}
    />
  );

  return (
    <div
      className={[
        "pometodo-app",
        "app-shell",
        fullPageEditing ? "is-new" : "is-list",
        `is-${displayMode}`,
        modeSwitching ? "is-mode-switching" : "",
      ].filter(Boolean).join(" ")}
      data-layout="auto"
      data-display-mode={displayMode}
      data-layout-band={getLayoutBandForWidth(viewportWidth)}
      onDragEnterCapture={panelDrop.handlers.onDragEnterCapture}
      onDragOverCapture={panelDrop.handlers.onDragOverCapture}
      onDragLeaveCapture={panelDrop.handlers.onDragLeaveCapture}
      onDropCapture={panelDrop.handlers.onDropCapture}
    >
      {panelDrop.destination==="draft"&&<div className="panel-file-drop-feedback" role="status" aria-live="polite"><Paperclip size={23}/><span>添加附件到当前待办</span></div>}
      <WorkspaceChrome
        displayMode={displayMode}
        onToggleDisplayMode={() => switchDisplayMode(displayMode === DISPLAY_MODE_QUICK ? DISPLAY_MODE_WORKBENCH : DISPLAY_MODE_QUICK, "manual")}
        window={windowActions}
        closeLabel={windowActions.closeLabel}
      />

      {!fullPageEditing && (
        <ResponsiveWorkspace
          sidebarVisible={sidebarVisibleForLayout}
           sidebarCollapsed={layoutSidebarCollapsed}
          sidebarReserved={false}
          sidebar={sidebar}
          main={listContent}
          footer={(
            <WorkspaceSidebarFooter
               sidebarCollapsed={layoutSidebarCollapsed}
              canExpandSidebar={canExpandSidebar}
              onToggleSidebar={toggleWorkbenchSidebar}
              onOpenSettings={onOpenSettings}
            />
          )}
        />
      )}

      {fullPageEditing && editor}

      {quickDateSession && core.getTaskById(quickDateSession.id) && <TaskDateQuickDialog
        key={`${quickDateSession.id}:${quickDateSession.kind}`}
        task={core.getTaskById(quickDateSession.id)!}
        kind={quickDateSession.kind}
        anchor={quickDateSession.anchor}
        quickDueOptions={dueDateShortcuts}
        onSave={saveQuickDate}
        onClose={() => { if (!core.getState().saving) setQuickDateSession(null); }}
      />}

      {stepsSession&&<TaskStepsDialog
        key={stepsSession.kind==="draft"?"draft":stepsSession.id}
        title={stepsSession.kind==="draft"?draft.title:core.getTaskById(stepsSession.id)?.title??"任务"}
        steps={stepsSession.kind==="draft"?draft.steps??[]:core.getTaskById(stepsSession.id)?.steps??[]}
        updatedAt={stepsSession.kind==="task"?core.getTaskById(stepsSession.id)?.updatedAt:undefined}
        initialEditing={stepsSession.kind==="draft"||stepsSession.editing}
        readOnly={stepsTarget?.status==="completed"||Boolean(stepsTarget?.archivedAt)}
        onClose={()=>setStepsSession(null)}
        onDraft={stepsSession.kind==="draft"?steps=>setDraft(current=>({...current,steps,completedStepId:null})):undefined}
        onCommit={async(steps,completedStepId,expectedUpdatedAt)=>{
          if(stepsSession.kind==="draft"){setDraft(current=>({...current,steps,completedStepId}));return {ok:true};}
          const previousStatus=core.getTaskById(stepsSession.id)?.status;
          const result=await core.setTaskSteps(stepsSession.id,steps,completedStepId,expectedUpdatedAt);
          if(result.ok){const saved=core.getTaskById(stepsSession.id);if(saved?.status==="completed"){setStepsSession(null);showStepsCompleted(saved);}
            else if(previousStatus==="pending"&&saved?.status==="in_progress")showNotice({tone:"success",text:`任务已移至${tabLabels["in-progress"]}`});}
          return result;
        }}
        onRestore={stepsSession.kind==="task"&&core.getTaskById(stepsSession.id)?.status==="completed"?()=>reopenStepsTask(stepsSession.id):undefined}
      />}
      <WorkspaceFeedback
        message={feedback}
        aboveDialog={Boolean(stepsSession || quickDateSession)}
        onDismiss={() => {
          if (systemMessage) onDismissSystemMessage?.();
          else showNotice(null);
        }}
      />

      {deleteTaskTarget && createPortal(
        <div className="pometodo-portal">
          <div
            className="date-dialog-mask"
            onClick={(event) => { if (event.target === event.currentTarget) setDeleteTaskId(null); }}
          >
            <div className="date-dialog confirm-dialog" role="dialog" aria-modal="true" aria-label={todoTexts.delete}>
              {/* 确认框要回答的问题只有两个：删的是哪个、删了会怎样。
                  原来只有一句"删除后无法恢复"，没说是哪条任务——用户刚点完菜单，
                  未必还记得点的是哪一张卡。标题 + 任务名各占一行，扫一眼就够。 */}
              <div className="quick-date-dialog-head">
                <strong>{todoTexts.delete}</strong>
              </div>
              <p className="confirm-dialog-message">
                <span className="confirm-dialog-target">「{deleteTaskTarget.title}」</span>
                {todoTexts.confirmDeleteMessage}
              </p>
              <div className="date-dialog-footer">
                <button className="secondary-button" type="button" onClick={() => setDeleteTaskId(null)}>{todoTexts.cancel}</button>
                <button className="primary-button is-danger" type="button" onClick={() => void confirmDelete()} disabled={state.deletingTaskId !== null}>
                  {state.deletingTaskId !== null ? todoTexts.deletingLabel : todoTexts.delete}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
