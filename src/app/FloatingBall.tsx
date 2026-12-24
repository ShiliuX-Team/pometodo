import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from "react";
import { captureFloatingPointer } from "./floatingPointerSession";
import { createFloatingClickGesture, floatingClickInterval, type FloatingClickSettings } from "./floatingClickGesture";
import "./classicFloatingBall.css";
import { floatingBallHitCenter, watchFloatingBallGeometry } from "./floatingBallGeometry";
import { createFloatingFeedbackState, type FloatingFeedbackEvent } from "./floatingFeedback";
import { recordClientDiagnostics, startClientDiagnostics } from "./clientDiagnostics";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { listenMediaQuery } from "./mediaQuery";
import type { AppearancePalette, FloatingBallSkin, SketchPalette } from "../contracts/settings";
import { applyPanelPalette, ballPaletteStyle, paletteFor } from "./appearancePalette";
import type { DockSide } from "./floatingBallGeometry";
import { sketchPaletteFor } from "./sketchPalette";
import type { FloatingDropAck } from "../contracts/floatingDrop";
import type { AttachmentMeta, TodoRecognitionResult, TodoTask,WorkflowDefinition } from "../contracts/todo";
import {defaultWorkflow,workflowTaskPresentation} from '../features/todo/workflowPresentation';
import { TaskUrgentIcon } from "../components/TaskActionIcons";
import { TaskStepRing } from "../features/todo/next/TaskStepRing";
import { useTaskActionInput } from "../components/taskActionInput";
import { Bell, CalendarBlank, Check, DotsThree, Paperclip } from "../features/todo/next/icons";
import { getTaskMenuActions, selectTaskMenuActions, type TaskMenuAction } from "../features/todo/taskMenuActions";
import { fitTaskSignals, TaskMenuActionIcon } from "../features/todo/next/WorkspaceTaskCard";
import { toWorkspaceTask } from "../features/todo/next/formalTodoAdapter";
import { attachmentBadgeAction, formatAttachmentSize, isImageAttachmentPath, orderAttachmentPaths, splitAttachmentName } from "../features/todo/attachmentFiles";
import { AttachmentKindIcon, attachmentFileKind } from "../features/todo/attachmentKind";
import { FileImage } from "../features/todo/next/fileKindIcons";
import { computeContextMenuBox, computeFloatingBox, type FloatingBox } from "../features/todo/next/floatingBox";
import { createTodoServices } from "../native/todoServices";
import { performFloatingTaskAction } from "./floatingTaskActions";
import "../features/todo/next/workspace.css";
import { getTodoDueInfo } from "../features/todo/todoModel";
import { completionAction } from "./xiaoqi/completion";
import { wordPackFor } from "../features/todo/wordPacks";
import { XiaoQiPet } from "./XiaoQiPet";
import { FloatingNoticeCard } from "./FloatingNoticeCard";
import { createFloatingReminderDemo, isFloatingReminderDemoScene, type FloatingReminderDemo } from "./floatingReminderDemo";
import {
  DROP_ARRANGE_TIMEOUT_MS,
  DROP_FACE,
  DROP_FAILURE_FACE,
  DROP_HANDOFF_ACK_TIMEOUT_MS,
  DROP_HOVER_NOTICE,
  DROP_HOVER_STALE_MS,
  DROP_LEAD_HOLD_MS,
  DROP_PEEK_SETTLE_MS,
  DROP_PROCESS_FACE,
  DROP_PROCESSING_NOTICE,
  DROP_RECEIPT_HOLD_MS,
  DROP_SUCCESS_FACE,
  buildDropHandoff,
  dropHoverStale,
  dropOutcomeOf,
  dropReceiptText,
  dropResultFace,
  dropBubbleNotice,
  dropSteps,
  dropUnconfirmedNotice,
  nextDroppedItem,
  planDroppedPaths,
  storedFailed,
  type DroppedItem,
  type DroppedKind,
  type DropHandoff,
  type DropOutcome,
  type StoredDropItem,
} from "./xiaoqi/drop";
import { speechWins, speechAllowed, type SpeechPurpose, type SpeechLayer } from "./xiaoqi/speech";
import {
  IDLE as IDLE_POMODORO,
  advance as advancePomodoroState,
  advanceKind,
  awaitingOf,
  beginBreak,
  beginFocusAgain,
  breakMinutesAfter,
  displayMinutes,
  farewellLine,
  hoverLine,
  EDGE_HIDE_STUCK_OFF,
  EDGE_HIDE_STUCK_ON,
  NO_DOCK_LINE,
  readEdgeHideMemory,
  writeEdgeHideMemory,
  readStored as readPomodoro,
  remainingMs as pomodoroRemainingMs,
  segmentMinutes as pomodoroSegmentMinutes,
  settle as settlePomodoro,
  startFocus,
  stop as stopPomodoro,
  todayFocusMinutes,
  transitionLine,
  writeStored as writePomodoro,
  type PomodoroAwaiting,
  type PomodoroState,
} from "./pomodoro";
import { PomodoroBall, PomodoroDueCard, PomodoroTimePickCard, toneOf } from "./PomodoroDial";
import { dragFace, dragLine, taskLine } from "./xiaomoCopy";
import { TASK_ACTION_FEEDBACK_EVENT, type TaskActionFeedback } from "../contracts/taskActionFeedback";
import { feedbackText } from "../components/feedbackText";
import {
  canUseXiaoMo,
  companionAllowed,
  daysBetween,
  describeReminderWhen,
  markCompanionShown,
  markProactiveShown,
  pickProactiveTip,
  snoozeProactive,
  type CompanionState,
  type ProactiveButton,
  type ProactiveState,
  type ProactiveTip,
  type QuietHours,
} from "./xiaomoProactive";
import {
  BUDGET_STATE_KEY,
  BLOCK_LOG_KEY,
  EMPTY_BUDGET_STATE,
  appendProactiveBlock,
  budgetForDay,
  budgetVerdict,
  clearBudgetIgnored,
  markBudgetIgnored,
  markBudgetSpoken,
  type BlockedBy,
  type BudgetState,
  type ProactiveBlock,
} from "./xiaomoBudget";
import {
  ALARM_FACE,
  DOCK_FACE,
  FACE_BLOCK_KEY,
  MENU_ENTRY_FACE,
  MENU_MAX_ROTATIONS,
  MENU_ROTATE_GAP_MS,
  MENU_STILL_MS,
  NEUTRAL_CONTEXT,
  WAKE_FACE,
  appendFaceBlock,
  contextPressure,
  decideFace,
  ignoredFace,
  isLateNight,
  isEventLayer,
  localDateKey,
  nextMenuFace,
  pickIdleFace,
  proactiveFace,
  withContext,
  type FaceBlock,
  type FaceContext,
  type FaceLayer,
} from "./xiaoqi/director";
import "./floating.css";

// 成熟桌宠交互参数（DIP，相对全屏穿透窗口的 CSS 坐标）。
const BALL_SIZE = 64;
// 面板不再写死宽度：由内容决定，只给上限（antd 的 Popover 也是"内容定宽、
// 只有 Tooltip 设硬上限"；微软对通知行是限行数而不是加宽面板）。
const PANEL_MAX_WIDTH = 280;
// 面板与球的间距固定，不随球的位置或面板高度变化。
const PANEL_GAP = 8;
const DOCK_EDGE = 28;
/** 拖动中指针在窗外但没换屏（比如在任务栏上）：隔这么久才再问一次原生，别每帧都发。 */
const HANDOFF_RETRY_MS = 150;
/** 原生给的屏间内边：左/右缘外面还挨着别的屏的纵向区段（CSS 像素）。 */
type InnerEdges = { left: [number, number][]; right: [number, number][]; top: [number, number][] };
// 贴边缩进去后露出的宽度：太窄既不容易发现，也放不下"贴边的专属表情"。
const DOCK_PEEK = 26;
// 经典可见圆直径56 DIP，64 DIP宿主每侧留4 DIP：宿主露20，实际蓝球固定露16。
const CLASSIC_DOCK_PEEK = 20;

/** 原生判定用的可点矩形（内容区CSS像素）。 */
type FloatRect = { x: number; y: number; width: number; height: number };

/**
 * 原生可点矩形包含面板与独立弹出的更多菜单，按实际边界统一计算，
 * 避免可见内容落在穿透区域（作者 09-26 实测过菜单第二项点不动）。
 * 只影响报给原生的范围，不影响面板定位（那个仍用自己的框）。
 */
export function withFloatingMenus(el: HTMLElement, own: FloatRect): FloatRect {
  let out = own;
  for (const node of el.querySelectorAll(".pome-float-moremenu")) {
    const box = node.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    const left = Math.min(out.x, box.left), top = Math.min(out.y, box.top);
    const right = Math.max(out.x + out.width, box.right), bottom = Math.max(out.y + out.height, box.bottom);
    out = { x: left, y: top, width: right - left, height: bottom - top };
  }
  return out;
}

/**
 * 写「贴边隐藏」这一个设置项——和设置页那条开关走同一个命令，不另开写入口。
 * 写完喊一声 pometodo-floating-refresh：球窗重新读一次设置，"这个开关被关掉了 → 整颗球拉回屏内"
 * 那段现成走法就会自己跑起来。专注模式因此不需要任何自己的拉回分支。
 */
async function setEdgeHideSetting(on: boolean) {
  await invoke("pometodo_settings_update", { patch: { floatingBallEdgeHide: on } });
  // 球窗重读自己那份；设置页若开着也重读，免得它拿着旧快照显示"没关"。
  await Promise.all([
    emit("pometodo-floating-refresh", null),
    emit("pometodo-settings-changed", null),
  ]);
}
// 探头缩边后鼠标靠近时整颗滑出的落点（离边 4 DIP，保证完整可见）。
const PEEK_OUT_MARGIN = 4;
// 靠近要停留一会儿才滑出：擦过边缘不该把球拽出来（KDE 面板、Quicker 贴边隐藏都有唤出延迟）。
const PEEK_REVEAL_MS = 150;
// 鼠标离开后隔一会儿再缩回，避免擦过边缘时来回抖（WinUI flyout 的迟滞量级）。
const PEEK_RETRACT_MS = 450;
// 悬停展开后判断"真的走开了"的宽限：够鼠标跨过 8 DIP 间距滑进菜单，又不至于拖着不收。
const HOVER_COLLAPSE_MS = 250;
// 悬停两档：600ms 出事实概要（Windows 工具提示默认量级），再多停一会儿原地换成情绪句。
const HOVER_MENU_MS = 600;
// 球说的话默认站在它上方那一格（高 44）；上方放不下时改站球的下方。
const BUBBLE_ABOVE = 44;
// 默认落点（含「放回原位」）：从右上角往里、往下各让一让，给头顶那句"话"留出一整格。
const BALL_HOME_INSET = 56;
const BALL_HOME_TOP = 96;
const HOVER_EMOTION_MS = 2500;
const SCENE_SHOW_MS = 4200;
const DRAG_NOTICE_MS = 1800;
// 小沫主动提示的当天名额与"这个理由说过了"记在本机，不上传。
const PROACTIVE_STATE_KEY = "pometodo-xiaomo-proactive";
const COMPANION_STATE_KEY = "pometodo-xiaomo-companion";
/** 「静默了」这句话哪天念过：一天最多一次，不重复打扰。 */
const SILENCE_NOTE_KEY = "pometodo-xiaomo-silence-note";
// 提醒卡自己挂多久：弹出就开始走，鼠标进到卡片或球上暂停，走完就收起（≠处理掉，
// 它继续留在清单最上面，直到点了某个按钮）。比回执那档长一倍多，因为它要人读一条事项再做个决定。
const REMINDER_CARD_SHOW_MS = 8000;
const PROACTIVE_NOTICE_MS = 4000;
/** 主动建议卡在屏幕上站满这么久，才算"这句他看过了"：一弹出来就记名额，瞟都没瞟到也照扣。 */
export const PROACTIVE_SEEN_MS = 1500;

export type FloatingReminderAction = "open" | "complete" | "snooze" | "ignore" | "start";

export interface TodoReminderView {
  instanceId: string;
  taskId: string;
  revision: number;
  title: string;
  customerName: string;
  originalAt: string;
  nextTriggerAt: string;
  status: string;
  deliveredAt: string | null;
  handledAt: string | null;
  action: string | null;
}

export function getFloatingTasks(rows: TodoTask[]): TodoTask[] {
  const dueTime = (value: string | null) => {
    const time = value ? Date.parse(value) : NaN;
    return Number.isFinite(time) ? time : Infinity;
  };
  return rows.filter(task => !task.archivedAt && (task.status === "pending" || task.status === "in_progress"))
    .sort((a, b) => {
      const aUrgent = Boolean(a.urgentAt);
      const bUrgent = Boolean(b.urgentAt);
      if (aUrgent !== bUrgent) return bUrgent ? 1 : -1;
      if (aUrgent && bUrgent) {
        const urgentDiff = Date.parse(b.urgentAt ?? "") - Date.parse(a.urgentAt ?? "");
        if (urgentDiff !== 0) return urgentDiff;
      }
      return dueTime(a.dueAt) - dueTime(b.dueAt)
      || Number(b.status === "in_progress") - Number(a.status === "in_progress")
      || (Date.parse(b.updatedAt ?? "") || 0) - (Date.parse(a.updatedAt ?? "") || 0);
    });
}

export function getFloatingTaskUrgencyLabel(task: TodoTask): string | null {
  return task.urgentAt ? "急" : null;
}

/** 提醒卡已经讲过的那条任务，不再重复出现在下面的待办清单里。 */
export function withoutRemindedTasks(tasks: TodoTask[], reminders: TodoReminderView[]): TodoTask[] {
  const reminded = new Set(reminders.map(reminder => reminder.taskId));
  return tasks.filter(task => !reminded.has(task.id));
}

// 待机脸按上下文分档（原来的写法会出两件事：付费管家在用户有急事时装死，以及贴边缩回后
// 又随机滚成装死）。分档表和"回落不许随机"都由 xiaoqi/director.ts 的表情总闸负责，这里只接线。

/** 悬停久一点后的情绪句：只说"此刻最该说的那一句"，没话可说就不硬夸（返回 null 保持概要）。 */
export function getFloatingHoverEmotion(
  tasks: TodoTask[],
  reminders: TodoReminderView[],
  now = new Date(),
): string | null {
  if (reminders.length > 0) return "到点了";
  const hour = now.getHours();
  if (hour >= 23 || hour < 5) return "记下就早点歇";
  if (tasks.some(task => task.urgentAt)) return "行这件先";
  if (tasks.length === 0) return "难得清闲";
  if (tasks.length <= 2) return "一件件来";
  return `一件件来`;
}

/** 悬停概要文案：提醒优先，其次待办总量与加急数。 */
export function getFloatingHoverSummary(tasks: TodoTask[], reminders: TodoReminderView[]): string {
  if (reminders.length > 0) return "到点了";
  if (tasks.length === 0) return "完活了！";
  const urgent = tasks.filter(task => task.urgentAt).length;
  return urgent > 0 ? `待办${tasks.length}条，加急${urgent}条` : `待办${tasks.length}条`;
}

export function FloatingBallFace({
  skin,
  taskCount,
  petState,
  label = "",
  mirrored = null,
  facing,
  nudge = 0,
  palette,
  sketch,
  sketchPalette,
}: {
  skin: FloatingBallSkin;
  taskCount: number;
  petState: string;
  label?: string;
  mirrored?: boolean | null;
  facing?: "left" | "right";
  nudge?: number;
  palette?: AppearancePalette;
  sketch?: boolean;
  sketchPalette?: SketchPalette;
}) {
  if (skin === "classic") {
    return <span className="pome-float-classic pome-classic-ball" aria-label={label} style={ballPaletteStyle(palette)}>
      <strong>{taskCount > 99 ? "99+" : taskCount}</strong>
    </span>;
  }
  return <XiaoQiPet stateId={petState} label={label} mirrored={mirrored} facing={facing} nudge={nudge} color={paletteFor(palette).ball?.body} eyeColor={paletteFor(palette).ball?.ink} outlineColor={sketchPaletteFor(sketchPalette).color} sketch={sketch} />;
}

/** 「稍后再提醒」按钮上的时长跟着用户设置写，别硬说 10 分钟。 */
export function snoozeLabel(minutes: number): string {
  return minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60}小时后再提醒` : `${minutes}分钟后再提醒`;
}

/** 等一会儿：拖图进球时给贴边探头那段位置过渡留时间，回执才挂在已经整颗露出的球旁边。 */
function waitMs(ms: number): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, ms); });
}

/** 被总闸拦下的脸都在本机留最近若干条，供开发侧回看；不新建后端、不上传。 */
function readFaceBlocks(): FaceBlock[] {
  try {
    const raw = window.localStorage.getItem(FACE_BLOCK_KEY);
    const saved = raw ? JSON.parse(raw) as FaceBlock[] : [];
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}

/** 分档额度读不到就当天从零开始：宁可少说，也不能因为账本坏了就天天开口。 */
function readBudgetState(): BudgetState {
  try {
    const raw = window.localStorage.getItem(BUDGET_STATE_KEY);
    const saved = raw ? JSON.parse(raw) as Partial<BudgetState> : null;
    return {
      day: saved?.day ?? "",
      advice: Number.isFinite(saved?.advice) ? Number(saved?.advice) : 0,
      total: Number.isFinite(saved?.total) ? Number(saved?.total) : 0,
      slots: saved?.slots && typeof saved.slots === "object" ? saved.slots : {},
      ignoreStreak: Number.isFinite(saved?.ignoreStreak) ? Number(saved?.ignoreStreak) : 0,
      lastIgnoreAt: typeof saved?.lastIgnoreAt === "string" ? saved.lastIgnoreAt : null,
    };
  } catch { return EMPTY_BUDGET_STATE; }
}

function writeBudgetState(state: BudgetState) {
  try { window.localStorage.setItem(BUDGET_STATE_KEY, JSON.stringify(state)); } catch { /* 存不下只影响今天的额度 */ }
}

/** 闸门为什么闭嘴：本机留最近若干条（不新建后端、不上传），以后按 blockedBy 统计哪条规则该下架。 */
function logProactiveBlock(blockedBy: BlockedBy, taskId: string | null, reason: string | null) {
  const entry: ProactiveBlock = { at: new Date().toISOString(), taskId, reason, blockedBy };
  try {
    const raw = window.localStorage.getItem(BLOCK_LOG_KEY);
    const saved = raw ? JSON.parse(raw) as ProactiveBlock[] : [];
    window.localStorage.setItem(BLOCK_LOG_KEY, JSON.stringify(
      appendProactiveBlock(Array.isArray(saved) ? saved : [], entry),
    ));
  } catch { /* 留痕失败不影响球本身 */ }
}

export function FloatingReminderCard({
  reminder,
  standalone = false,
  taskStatus = "pending",
  actionLabel,
  actionKind,
  snoozeMinutes = 10,
  onAction,
  onDismiss,
}: {
  reminder: TodoReminderView;
  standalone?: boolean;
  taskStatus?: TodoTask["status"];
  actionLabel?:string;
  actionKind?: "start" | "next" | "complete";
  snoozeMinutes?: number;
  onAction: (instanceId: string, action: FloatingReminderAction) => void;
  onDismiss?: () => void;
}) {
  const started = taskStatus === "in_progress";
  return <FloatingNoticeCard title={reminder.title} fact="提醒时间已到" customerName={reminder.customerName} reminder
    standalone={standalone}
    primaryAction={started ? "complete" : "start"}
    primaryLabel={actionLabel}
    primaryKind={actionKind}
    items={[
      { id: "snooze", label: "稍后提醒", detail: snoozeLabel(snoozeMinutes).replace("再提醒", "") },
      { id: "ignore", label: "忽略本次" },
    ]}
    onOpen={() => onAction(reminder.instanceId, "open")}
    onAction={action => onAction(reminder.instanceId, action as FloatingReminderAction)} onDismiss={onDismiss}
  />;
}

export function FloatingTaskRow({
  task,
  workflow=defaultWorkflow,
  customerLabel,
  now = new Date(),
  onOpen,
  onDue,
  onReminder,
  onOpenAttachment,
  attachmentMeta,
  onAction,
  onInteractive,
  busy = false,
}: {
  task: TodoTask;
  workflow?:WorkflowDefinition;
  customerLabel?: string | null;
  now?: Date;
  onOpen: (taskId: string) => void;
  onDue?: (task: TodoTask) => void;
  onReminder?: (task: TodoTask) => void;
  onOpenAttachment?: (path:string)=>void;
  attachmentMeta?:Record<string,AttachmentMeta>;
  onAction?: (task: TodoTask, action: TaskMenuAction["id"]) => void;
  onInteractive?: () => void;
  busy?: boolean;
}) {
  useTaskActionInput();
  const [menu, setMenu] = useState<{x:number;y:number}|true|null>(null);
  const [confirmDelete,setConfirmDelete]=useState(false);
  const [attachmentsOpen,setAttachmentsOpen]=useState(false);
  const [box,setBox]=useState<FloatingBox|null>(null);
  const rowRef=useRef<HTMLDivElement>(null),menuRef=useRef<HTMLDivElement>(null),moreRef=useRef<HTMLButtonElement>(null);
  const bottomRef=useRef<HTMLDivElement>(null),signalsRef=useRef<HTMLDivElement>(null),attachmentRef=useRef<HTMLButtonElement>(null);
  const workflowInfo=workflowTaskPresentation(task,workflow);
  const inlineAction:TaskMenuAction['id']|null=task.status==='pending'?'start':task.status==='in_progress'?'complete':null;
  const actions=selectTaskMenuActions(getTaskMenuActions({status:task.status,urgent:Boolean(task.urgentAt),waiting:Boolean(task.waitingAt),hasSteps:Boolean(task.steps?.some(step=>step.text.trim())),workflowInfo}),menu===true?'more':'context',inlineAction?[inlineAction]:[]);
  function showMenu(point?:{x:number;y:number}) {if(busy||!onAction)return;onInteractive?.();setAttachmentsOpen(false);setConfirmDelete(false);setMenu(point??true);}
  function closeMenu(restore=false) {setMenu(null);setConfirmDelete(false);setAttachmentsOpen(false);if(restore)(attachmentsOpen?attachmentRef:moreRef).current?.focus({preventScroll:true});}
  function showAttachments() {
    if(busy||!onOpenAttachment)return;
    const action=attachmentBadgeAction(task.attachmentPaths);
    if(action.kind==="open"){onOpenAttachment(action.path);return;}
    if(action.kind!=="list")return;
    if(attachmentsOpen){closeMenu();return;}
    onInteractive?.();setAttachmentsOpen(true);setConfirmDelete(false);setMenu(true);
  }
  useLayoutEffect(()=>{
    if(!menu){setBox(null);return;}
    const update=()=>{
      const rect=menuRef.current?.getBoundingClientRect();
      const next=menu===true?computeFloatingBox((attachmentsOpen?attachmentRef:moreRef).current?.getBoundingClientRect(),{floatingWidth:rect?.width,minHeight:rect?.height??220,maxHeight:360}):computeContextMenuBox(menu,rect?.width??140,rect?.height??220);
      setBox(current=>JSON.stringify(current)===JSON.stringify(next)?current:next);
    };
    update();const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(update);if(menuRef.current)observer?.observe(menuRef.current);
    window.addEventListener("resize",update);return()=>{observer?.disconnect();window.removeEventListener("resize",update);};
  },[menu,confirmDelete,attachmentsOpen]);
  useLayoutEffect(()=>{if(menu&&box)menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({preventScroll:true});},[menu,Boolean(box),confirmDelete,attachmentsOpen]);
  useEffect(()=>{
    if(!menu)return;
    const outside=(event:PointerEvent)=>{if(!rowRef.current?.contains(event.target as Node))closeMenu();};
    const scroll=(event:Event)=>{if(!menuRef.current?.contains(event.target as Node))closeMenu();};
    const blur=()=>closeMenu();
    document.addEventListener("pointerdown",outside);window.addEventListener("blur",blur);window.addEventListener("scroll",scroll,true);
    return()=>{document.removeEventListener("pointerdown",outside);window.removeEventListener("blur",blur);window.removeEventListener("scroll",scroll,true);};
  },[menu]);
  const wordPack = wordPackFor(customerLabel ?? undefined);
  const due = getTodoDueInfo(task, now, {
    today: `今天${wordPack.dueWord}`,
    tomorrow: `明天${wordPack.dueWord}`,
    onTime: `按时${wordPack.dueWord}`,
    late: days => `逾期 ${days} 天${wordPack.dueWord}`,
    unscheduled: `未设${wordPack.dueWord}日期`,
    clear: `不设${wordPack.dueWord}日期`,
    expiringToday: `${wordPack.todayWord}到期`,
  });
  const urgency = Boolean(task.urgentAt);
  const presentation=toWorkspaceTask(task,{now,workflow});
  const reminderLabel=presentation.reminderLabel.replace(/(\d{1,2})月(\d{1,2})日/g,"$1/$2").replace(/\s*提醒$/,"");
  const dueLabel = due?.tone === "overdue" ? due.label.replace(/\s+/g, "") : due?.label.replace(/(\d{1,2})月(\d{1,2})日/, "$1.$2");
  useLayoutEffect(()=>{
    const card=rowRef.current,row=bottomRef.current,signals=signalsRef.current;if(!card||!row||!signals)return;
    const fit=()=>fitTaskSignals(card,row,signals);fit();const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(fit);observer?.observe(row);return()=>observer?.disconnect();
  },[dueLabel,reminderLabel,presentation.reminderSet,task.attachmentPaths.length,onAction]);

  return <div ref={rowRef} className={`pome-float-task${menu?" is-menu-open":""}`} data-task-id={task.id} onContextMenu={event=>{event.preventDefault();event.stopPropagation();showMenu({x:event.clientX,y:event.clientY});}}
    onKeyDown={event=>{if(event.key==="ContextMenu"||(event.shiftKey&&event.key==="F10")){event.preventDefault();const rect=rowRef.current?.getBoundingClientRect();if(rect)showMenu({x:rect.right-8,y:rect.bottom-8});}}}>
    <div className="pome-float-task-heading">
      <button type="button" className="pome-float-task-open" disabled={busy} onClick={()=>onOpen(task.id)}><strong>{task.title}</strong></button>
      {onAction&&<TaskStepRing steps={task.steps??[]} title={task.title} disabled={busy} onClick={()=>onAction(task,"steps")}/>}
      {urgency && (onAction?<button type="button" className="pome-float-status urgent" aria-label="取消加急" title="取消加急" disabled={busy} onClick={()=>onAction(task,'urgent')}><TaskUrgentIcon size={12} solid/></button>:<span className="pome-float-status urgent" aria-label="加急" title="加急"><TaskUrgentIcon size={12} solid/></span>)}
    </div>
    <div ref={bottomRef} className="pome-float-task-bottom">
      <div ref={signalsRef} className="pome-float-task-signals">
        {due&&dueLabel&&<button type="button" className={`pome-float-due ${due.tone}`} aria-label="修改交付日期" title="修改交付日期" disabled={busy||!onDue} onClick={()=>onDue?.(task)}><CalendarBlank size={12}/><span>{dueLabel}</span></button>}
        {presentation.reminderSet&&<button type="button" className="pome-float-reminder-badge" aria-label="修改提醒" title={reminderLabel||"已设置提醒"} disabled={busy||!onReminder} onClick={()=>onReminder?.(task)}><Bell size={12}/>{reminderLabel&&<span className="pome-float-reminder-label">{reminderLabel}</span>}</button>}
        {task.attachmentPaths.length>0&&<button ref={attachmentRef} type="button" className="pome-float-attachment-badge" aria-label={task.attachmentPaths.length>1?`选择要打开的附件，${task.attachmentPaths.length}个附件`:"打开附件"} title={`${task.attachmentPaths.length}个附件`} disabled={busy||!onOpenAttachment} aria-haspopup={task.attachmentPaths.length>1?"menu":undefined} aria-expanded={task.attachmentPaths.length>1?attachmentsOpen:undefined} onClick={showAttachments}><Paperclip size={12}/><span>{task.attachmentPaths.length}</span></button>}
      </div>
      {onAction&&<div className="pome-float-task-actions">
        {inlineAction&&<button type="button" className={workflowInfo.advanceKind==='complete'?'is-complete-action':undefined} aria-label={`${workflowInfo.advanceLabel}任务`} title={workflowInfo.advanceTitle} disabled={busy} onClick={()=>onAction(task,inlineAction)}><TaskMenuActionIcon action={inlineAction} next={workflowInfo.advanceKind==='next'}/></button>}
        <button ref={moreRef} type="button" aria-label="任务更多操作" title="更多操作" aria-haspopup="menu" aria-expanded={Boolean(menu)&&!attachmentsOpen} disabled={busy} onClick={()=>menu&&!attachmentsOpen?closeMenu():showMenu()}><DotsThree size={16}/></button>
      </div>}
    </div>
    {menu&&<div ref={menuRef} className={`pome-float-moremenu pome-float-task-menu${attachmentsOpen?" pome-float-attachment-menu":""}`} role="menu" aria-label={attachmentsOpen?"选择要打开的附件":"任务操作"}
      style={box?{top:box.top,bottom:box.bottom,left:box.left,right:box.right,maxHeight:box.maxHeight,maxWidth:box.maxWidth}:{visibility:"hidden"}}
      onKeyDown={event=>{
        if(event.key==="Escape"){event.preventDefault();event.stopPropagation();closeMenu(true);return;}
        const items=Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')??[]),index=items.indexOf(document.activeElement as HTMLButtonElement);
        if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)){event.preventDefault();event.stopPropagation();items[event.key==="Home"?0:event.key==="End"?items.length-1:(index+(event.key==="ArrowUp"?-1:1)+items.length)%items.length]?.focus();}
        if(event.key==="Tab")closeMenu();
      }}>
      {attachmentsOpen?orderAttachmentPaths(task.attachmentPaths).map(path=>{
        const meta=attachmentMeta?.[path],label=meta?.name??path,{base,extension}=splitAttachmentName(label);
        return <button type="button" role="menuitem" key={path} className="attachment-menu-item" title={label} disabled={busy} onClick={()=>{closeMenu();onOpenAttachment?.(path);}}>
          <span className={`attachment-file-icon ${isImageAttachmentPath(path)?"":`kind-${attachmentFileKind(label)}`}`} aria-hidden="true">{isImageAttachmentPath(path)?<FileImage size={16}/>:<AttachmentKindIcon name={label} size={16}/>}</span>
          <span className="attachment-menu-name"><span className="attachment-menu-base">{base}</span>{extension&&<span className="attachment-menu-ext">{extension}</span>}</span>
          {meta?.size?<span className="attachment-menu-size">{formatAttachmentSize(meta.size)}</span>:null}
        </button>;
      }):confirmDelete?<><p>删除这条任务？</p><button type="button" role="menuitem" onClick={()=>closeMenu(true)}>取消</button><button type="button" role="menuitem" className="is-danger is-separated" onClick={()=>{closeMenu();onAction?.(task,"delete");}}>确认删除</button></>:actions.map(action=><button type="button" role="menuitem" key={action.id} title={action.title} className={action.danger?"is-danger is-separated":undefined} onClick={()=>{
        if(action.id==="delete"){setConfirmDelete(true);return;}closeMenu();onAction?.(task,action.id);
      }}><TaskMenuActionIcon action={action.id} next={action.icon==='next'}/><span>{action.label}</span></button>)}
    </div>}
  </div>;
}

type FloatingSpeech = { text: string; layer: SpeechLayer; purpose: SpeechPurpose; feedbackKey?: string };
const floatingTodoServices=createTodoServices(invoke);

export function FloatingBall() {
  useEffect(() => startClientDiagnostics(invoke, "floating"), []);
  const [tasks, setTasks] = useState<TodoTask[]>([]);
  const [workflow,setWorkflow]=useState<WorkflowDefinition>(defaultWorkflow);
  const [workflowReady,setWorkflowReady]=useState(false);
  const [reminders, setReminders] = useState<TodoReminderView[]>([]);
  const [demo, setDemo] = useState<FloatingReminderDemo | null>(null);
  const demoRef = useRef<FloatingReminderDemo | null>(null);
  const demoReadyRef = useRef(false);
  const demoSequenceRef = useRef(0);
  const [customerLabel, setCustomerLabel] = useState<string | null>(null);
  const [snoozeMinutes, setSnoozeMinutes] = useState(10);
  const [taskLimit, setTaskLimit] = useState(3);
  // 主动开口用用户设的免打扰时段，不自己另写一套时间；没读到就当没开。
  const quietHoursRef = useRef<QuietHours>({ enabled: false, start: "23:00", end: "07:00" });
  const [skin, setSkin] = useState<FloatingBallSkin>("xiaomo");
  const [ballPalette, setBallPalette] = useState<AppearancePalette>("default");
  // 番茄钟的环跟浮球配色走：取那套配色的墨色和强调色；默认蓝球没有 ball/theme，保留原定稿。
  const ballColors = paletteFor(ballPalette);
  const pomodoroPalette = ballColors.ball && ballColors.theme
    ? { ink: ballColors.ball.ink, accent: ballColors.theme.light.accent } : undefined;
  const [ballSketch, setBallSketch] = useState(false);
  const [ballSketchPalette, setBallSketchPalette] = useState<SketchPalette>("blue");
  /** 设置页那几个开关的真实值：只读不改，所以用 ref，长驻监听里不会读到旧闭包。 */
  const ballEnabledRef = useRef(false);
  const edgeHideRef = useRef(true);
  // 当前这块屏左/右缘「外面还挨着别的屏」的纵向区段（CSS 像素，原生给）。这些区段不是屏幕外缘：
  // 不贴边隐藏，球要能拖过去（多显示器，2026-10-09 群反馈拖不到扩展屏）。
  const innerEdgesRef = useRef<InnerEdges>({ left: [], right: [], top: [] });
  // 跨屏交接只允许同时一次，且没换屏时（光标在任务栏上）别每帧都去问原生。
  const handoffRef = useRef<{ busy: boolean; lastAt: number }>({ busy: false, lastAt: 0 });
  const openOnHoverRef = useRef(true);
  const talkRef = useRef(false);
  const talkInitializedRef = useRef(false);
  const dropRef = useRef(true);
  const doubleClickRef = useRef(true);
  const clickSettingsRef = useRef<Omit<FloatingClickSettings, "enabled">>({ intervalMs: floatingClickInterval(500), width: 4, height: 4 });
  const clickActionsRef = useRef({ single: () => {}, double: () => {} });
  const clickGestureRef = useRef<ReturnType<typeof createFloatingClickGesture> | null>(null);
  if (!clickGestureRef.current) clickGestureRef.current = createFloatingClickGesture({
    single: () => clickActionsRef.current.single(), double: () => clickActionsRef.current.double(),
  });
  const [mainVisible, setMainVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [floatingAttachmentMeta,setFloatingAttachmentMeta]=useState<Record<string,AttachmentMeta>>({});
  const [taskBusy,setTaskBusy]=useState(false),taskBusyRef=useRef(false);
  // 球左上角位置（DIP，相对窗口），null=尚未初始化。
  const [ballPos, setBallPos] = useState<{ x: number; y: number } | null>(null);
  const [facingWidth, setFacingWidth] = useState(() => typeof window === "undefined" ? 0 : window.innerWidth);
  const [docked, setDocked] = useState<DockSide | null>(null);
  const [peekOut, setPeekOut] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // 仅保存最近的真实状态；不记录拖动坐标、动画帧，也不向服务器发送。
  useEffect(() => {
    if (!ballPos) return;
    void recordClientDiagnostics(invoke, "state-change", "floating").catch(() => undefined);
  }, [Boolean(ballPos), docked, peekOut, dragging, expanded]);
  const [panelSize, setPanelSize] = useState<{ width: number; height: number } | null>(null);
  /** 主动卡／回执的真实尺寸：量到之前先不显示，避免按上限宽度对齐、胶囊偏到球另一侧。 */
  const [cardSize, setCardSize] = useState<{ width: number; height: number } | null>(null);
  /** 球头顶那一格＝它说话的地方（回执、场景反馈、悬停概要都走这一格），一次只挂一句。 */
  const [speech, setSpeech] = useState<FloatingSpeech | null>(null);
  const [petState, setPetState] = useState<string>(() => pickIdleFace(
    withContext(NEUTRAL_CONTEXT, { lateNight: isLateNight(new Date()) }), 0,
  ));
  const [nudge, setNudge] = useState(0);
  // 到点提醒小卡：只讲这一条，停留一会儿自己收回（主出口是浮球，系统通知只是补充）。
  const [reminderCard, setReminderCard] = useState<TodoReminderView | null>(null);
  // 番茄钟：状态只有这一份，存在本机，不进设置也不上云。
  // null＝这颗球从没开过番茄钟；跑起来之后每秒那一 tick 只是重算显示——
  // 真值是"这一段几点结束"，所以窗口被冻、机器睡过点，醒来第一次取数就自己回正。
  const [pomodoro, setPomodoro] = useState<PomodoroState | null>(() => readPomodoro(Date.now()));
  const pomodoroRef = useRef(pomodoro);
  pomodoroRef.current = pomodoro;
  // 点了「开始专注」之后在面板里选时长那一行的开关（作者 09-26 定：不靠滚轮，档位要看得见）
  const [pomodoroPicking, setPomodoroPicking] = useState(false);
  const pomodoroOn = pomodoro !== null && pomodoro.phase !== "idle";
  // 专注模式＝从点「开始专注」到收工，含选时长那一行开着的时候（图2 那次就是漏了这一段）。
  const pomodoroMode = pomodoroOn || pomodoroPicking;
  const pomodoroModeRef = useRef(pomodoroMode);
  pomodoroModeRef.current = pomodoroMode;
  const focusOwnsEdgeHide = useRef(pomodoroMode);
  // 专注模式接管这颗球＝把设置里的「贴边隐藏」真的关掉（作者 09-26 定：设置页里看得见才算源头）。
  // 于是球不需要任何"番茄钟特例"：读这个开关的地方（拖动边界、松手贴边、恢复记忆、探头）
  // 一起改判，回到屏内走的也是"用户自己关掉它"那条现成路径。
  // 到点没有独立状态：从"这一段几点结束"当场推出来。睡过点醒来第一次渲染就会是"已到点"。
  const pomodoroDue = pomodoroOn && pomodoro ? awaitingOf(pomodoro, Date.now()) : null;

  useEffect(() => {
    if (!pomodoro) return;
    writePomodoro(pomodoro);
  }, [pomodoro]);

  // 跑着才挂这一秒一次的 tick；没开番茄钟的球不多干一份活。
  useEffect(() => {
    if (!pomodoroOn) return;
    const resync = () => setPomodoro(current => (current ? settlePomodoro(current, Date.now()) : current));
    const timer = setInterval(resync, 1000);
    // 被冻过一阵再回来，第一件事是当场重算，而不是等下一个 tick 才对上
    document.addEventListener("visibilitychange", resync);
    window.addEventListener("focus", resync);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resync);
      window.removeEventListener("focus", resync);
    };
  }, [pomodoroOn]);

  /** 所有皮肤共用番茄钟：空闲先选时长，计时中由同一处状态机继续流转。 */
  function advancePomodoro() {
    if (demoRef.current) return;
    const now = Date.now();
    const current = pomodoroRef.current ?? IDLE_POMODORO;
    const kind = advanceKind(current, now);
    if (kind === "pick") {
      setPomodoroPicking(true);
      void expand(false);
      return;
    }
    setPomodoroPicking(false);
    const next = advancePomodoroState(current, now);
    setPomodoro(next);
    sayReply(transitionLine(kind, next, now));
  }

  /** 选了时长就开始跑：面板收掉，球上换成计时态，同时回一句——不留下任务列表。 */
  function pickPomodoroMinutes(minutes: number) {
    const now = Date.now();
    const next = startFocus(pomodoroRef.current ?? IDLE_POMODORO, now, minutes);
    setPomodoroPicking(false);
    setPomodoro(next);
    collapse();
    sayReply(transitionLine("start", next, now));
  }

  /** 「退出专注」：跑着的这一轮当场收掉，回到空闲。 */
  function stopPomodoroNow() {
    if (demoRef.current) return;
    const now = Date.now();
    const current = pomodoroRef.current;
    if (!current || current.phase === "idle") return;
    const next = stopPomodoro(current, now);
    setPomodoroPicking(false);
    setPomodoro(next);
    // 按了得有声：没有到点那一行可点，也要回一句今天做了多少
    sayReply(farewellLine(current.roundsDone, pomodoroMinutesDone(current, next, now)));
  }

  /** 收工那一刻"今天做了多少"取前后较大值：stop 会补记最后这一段跑掉的时间。 */
  function pomodoroMinutesDone(before: PomodoroState, after: PomodoroState, now: number): number {
    return Math.max(todayFocusMinutes(before, now), todayFocusMinutes(after, now));
  }

  /** 功能错误共用现有错误卡片；经典不依赖小沫气泡，也能看见失败。 */
  function reportPomodoroError(message: string) {
    setError(message);
    void expand(false);
    sayReply(message, PROACTIVE_NOTICE_MS, "error");
  }

  // 小沫主动盯事：今天最可能掉地上的那一颗泡沫。一天最多一句，说过就记下来。
  const [proactive, setProactive] = useState<ProactiveTip | null>(null);
  const proactiveRef = useRef<ProactiveTip | null>(null);
  // 这张卡算不算"他看过了"：在屏幕上站满 1.5 秒，或他按了卡上的按钮。
  // 没达到这两条就既不扣当天名额，也不把这任务+理由记成"处理过了"——否则一句他压根没看见的话，从此再也不会被提起来。
  const proactiveSeenRef = useRef(false);
  const proactiveSeenTimer = useRef<number | null>(null);
  // 话要说得完：这句还挂在球头顶时，贴边的球不许缩回去（否则"话还在、球没了"）。
  const speechRef = useRef<FloatingSpeech | null>(null);
  const feedbackNoticeRef = useRef(createFloatingFeedbackState());
  const feedbackReadySignalRef = useRef<(() => void) | null>(null);
  const speechTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const proactiveCardRef = useRef<HTMLDivElement>(null);
  // —— 拖图／拖文件进球：球只负责接收（专属表情＋一句短回执），核对一律回主窗口新增页。
  // dropLive：正拖着文件在这颗球上方，或正在处理队列里的那一张。贴边时靠它先把球整颗探出来。
  const [dropLive, setDropLive] = useState(false);
  const dropHoveringRef = useRef(false);
  const dropHoverAtRef = useRef(0);
  const dropWatchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dropBusyRef = useRef(false);
  const dropQueueRef = useRef<DroppedItem[]>([]);
  // 原生侧收文件的结果按路径记一份：轮到那一张时再查，不重复读盘也不二次弹窗。
  const dropStoredRef = useRef<Map<string, StoredDropItem>>(new Map());
  // 这一批的头一句（"收到 N 张，一张一张来"或被留下的那几个）：只在第一张开始时说一次。
  const dropLeadRef = useRef<string | null>(null);
  const dropLeadRequiredRef = useRef(false);
  const dropRequestRef = useRef(0);
  // 主窗口报来的「正在编辑哪条任务」（编辑态优先）。现在还没有人报，一律按新增页走，不猜。
  const editingTaskRef = useRef<string | null>(null);
  const changing = useRef(false);
  const expandVersionRef = useRef(0);
  const dragRef = useRef<{ moved: boolean; edgeAnnounced: boolean; edge: DockSide | null; sequence: number } | null>(null);
  const dragSequenceRef = useRef(0);
  const stopPointerRef = useRef<(() => void) | null>(null);
  const dragFeedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickRef = useRef(false);
  const ballRef = useRef<HTMLButtonElement>(null);
  const ballGeometryRef = useRef<ReturnType<typeof watchFloatingBallGeometry> | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverIdleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emotionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retractTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCollapseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 这次展开是"停在球上"自动带来的，还是用户自己点的：只有前者要在鼠标走开后自动收回。
  const hoverOpenedRef = useRef(false);
  // 点击、拖动或主动收起后必须离开再回来，才允许悬停重开；屏内与贴边共用。
  const suppressDockedRevealRef = useRef(false);
  const overPanelRef = useRef(false);
  const hoverActive = useRef(false);
  const sceneShownRef = useRef<Record<string, string>>({});
  const lastPendingRef = useRef<number | null>(null);
  const lastUrgentIdsRef = useRef<Set<string>>(new Set());
  const tasksRef = useRef(tasks);
  const remindersRef = useRef(reminders);
  tasksRef.current = tasks;
  remindersRef.current = reminders;
  // 滑出/缩回都由延时回调决定，回调必须读最新状态；直接闭包捕获会拿到旧值
  // （表现就是面板还开着，球却自己缩回去了）。
  const expandedRef = useRef(false);
  const peekOutRef = useRef(false);
  /** 球头顶那句还挂着：缩回、安静判定、以及"要不要再插一句"都要读它。 */
  const speakingRef = useRef(false);
  const reminderCardRef = useRef<TodoReminderView | null>(null);
  const dockedRef = useRef<DockSide | null>(null);
  const skinRef = useRef<FloatingBallSkin>("xiaomo");
  // 那颗原生右键菜单正开着：它和浮球都是置顶窗、没有主从关系，
  // 这一会儿任何"带焦点的展开"都会把菜单挤成焦点丢失而当场消失。
  const nativeMenuRef = useRef(false);
  expandedRef.current = expanded;
  peekOutRef.current = peekOut;
  speakingRef.current = speech !== null;
  reminderCardRef.current = reminderCard;
  dockedRef.current = docked;
  skinRef.current = skin;

  // React 状态要等下一次渲染才会更新；拖动松手、贴边回执和原生 hover 可能在同一拍读到旧值。
  // 这两个入口先更新 ref，再更新画面状态，所有延时回调都只从 ref 读当前贴边姿态。
  function setDockedState(next: DockSide | null) {
    dockedRef.current = next;
    setDocked(next);
  }

  function setPeekOutState(next: boolean) {
    peekOutRef.current = next;
    setPeekOut(next);
  }
  // 胶囊里的日期动词跟场景词包走，跟任务卡保持同一套说法。
  const dueWordRef = useRef("到期");
  dueWordRef.current = wordPackFor(customerLabel ?? undefined).dueWord;
  // —— 表情总闸接线：全组件只剩 requestFace 一条换脸路径，13 处各自 setPetState 的旧写法收在这里。
  // 每个层记住自己要的那张脸（requests），显示中的脸记住它属于哪一层（showing），
  // 于是高层释放时回落到仍然活跃的最高层，而不是重新挑一张。
  const faceRequestsRef = useRef<Record<FaceLayer, string | null>>({
    dock: null, alarm: null, menu: null, drag: null, drop: null, proactive: null, scene: null, hover: null, idle: null,
  });
  const showingFaceRef = useRef<{ layer: FaceLayer; id: string } | null>(null);
  const idleNonceRef = useRef(0);
  const petStateRef = useRef(petState);
  petStateRef.current = petState;
  const errorRef = useRef<string | null>(null);
  errorRef.current = error;
  const parkedRef = useRef(false);
  const menuStillTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRotationsRef = useRef(0);
  const lastMenuFaceAtRef = useRef(0);
  const sceneTokenRef = useRef(0);
  // 分档额度与"连续被忽略"是同一本账（忽略惩罚要跨天留着，见 xiaomoBudget 顶部注释）。
  const budgetRef = useRef<BudgetState>(readBudgetState());
  const faceBlocksRef = useRef<FaceBlock[] | null>(null);

  // 有到点提醒＝闹钟级，独占 20 回神；提醒解除后由总闸回落，不在这里挑脸。
  useEffect(() => {
    requestFace("alarm", reminders.length > 0 ? ALARM_FACE : null);
  }, [reminders.length]);

  /** 此刻的上下文：总闸唯一的信息来源。全部读 ref，延时回调才不会拿到旧值。 */
  function faceContext(): FaceContext {
    const rows = tasksRef.current;
    const now = new Date();
    const overdueDays = (task: TodoTask) => (task.dueAt ? daysBetween(new Date(task.dueAt), now) : 0);
    const active = rows.filter(task => task.status !== "completed" && !task.archivedAt);
    return {
      speaking: Boolean(reminderCardRef.current || proactiveRef.current || speakingRef.current),
      alarm: remindersRef.current.length > 0 || Boolean(reminderCardRef.current),
      error: Boolean(errorRef.current),
      lateNight: isLateNight(now),
      pressure: contextPressure({
        urgent: active.some(task => Boolean(task.urgentAt)),
        overdue: active.some(task => overdueDays(task) >= 1),
        reminders: remindersRef.current.length,
      }),
      docked: parkedRef.current,
      menuOpen: expandedRef.current,
    };
  }

  /** 一次下发：算出该显示哪张脸，顺便把"被拦下"的账记在本机。 */
  function applyFaceDirector() {
    const ctx = faceContext();
    const requests = { ...faceRequestsRef.current, idle: null as string | null };
    let decision = decideFace({ ctx, requests, showing: showingFaceRef.current, idleNonce: idleNonceRef.current });
    const previous = showingFaceRef.current?.layer ?? null;
    // 一段话讲完落回待机＝换下一张待机脸；从贴边落回待机不换——那正是"缩回后随机滚成装死"。
    if (decision.layer === "idle" && previous && isEventLayer(previous)) {
      idleNonceRef.current += 1;
      decision = decideFace({ ctx, requests, showing: null, idleNonce: idleNonceRef.current });
    }
    if (decision.blockedBy) recordFaceBlock(decision.blockedBy);
    showingFaceRef.current = { layer: decision.layer, id: decision.id };
    if (decision.id !== petStateRef.current) {
      petStateRef.current = decision.id;
      setPetState(decision.id);
    }
  }

  /** 某一层要说话（或说完了）。换脸只有这一个入口。 */
  function requestFace(layer: FaceLayer, id: string | null) {
    faceRequestsRef.current[layer] = id;
    applyFaceDirector();
  }

  function recordFaceBlock(block: FaceBlock) {
    if (typeof window === "undefined") return;
    try {
      const cached = faceBlocksRef.current ?? readFaceBlocks();
      const next = appendFaceBlock(cached, block);
      if (next === cached) return;
      faceBlocksRef.current = next;
      window.localStorage.setItem(FACE_BLOCK_KEY, JSON.stringify(next));
    } catch { /* 留痕失败不影响球本身 */ }
  }

  /** 逾期几天：主动胶囊要按天数换脸（首日紧张、两天以上只安抚）。 */
  function overdueDaysOf(taskId: string): number {
    const row = tasksRef.current.find(task => task.id === taskId);
    if (!row?.dueAt) return 0;
    return Math.max(0, daysBetween(new Date(row.dueAt), new Date()));
  }

  function clearMenuStill() {
    if (menuStillTimer.current) {
      clearTimeout(menuStillTimer.current);
      menuStillTimer.current = null;
    }
  }

  // 菜单展开时不再定时轮播脸（用户正盯着它，连着换脸就是噪点）：
  // 只有鼠标在菜单上停够久才换一张，两次之间还得隔够久，最多两次就彻底停住。
  function armMenuStillTimer() {
    if (!expandedRef.current || menuRotationsRef.current >= MENU_MAX_ROTATIONS) return;
    clearMenuStill();
    menuStillTimer.current = setTimeout(() => {
      menuStillTimer.current = null;
      if (!expandedRef.current || menuRotationsRef.current >= MENU_MAX_ROTATIONS) return;
      if (Date.now() - lastMenuFaceAtRef.current < MENU_ROTATE_GAP_MS) return;
      menuRotationsRef.current += 1;
      lastMenuFaceAtRef.current = Date.now();
      requestFace("menu", nextMenuFace(faceRequestsRef.current.menu));
    }, MENU_STILL_MS);
  }

  // 球位初始化：迁移旧版位置记忆，否则默认屏幕右上角。
  useEffect(() => {
    void (async () => {
      try {
        await refreshInnerEdges();
        const stored = readStoredBallPos();
        const saved = stored ? null : await invoke<{ x: number; y: number } | null>("pometodo_float_position_get", {
          viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
        }).catch(() => null);
        // 原生把旧屏幕物理球心转换为CSS球心；现有CSS左上角记忆保持原格式。
        const pos = stored ?? (saved
          ? { x: saved.x - BALL_SIZE / 2, y: saved.y - BALL_SIZE / 2 }
          : ballHome(window.innerWidth));
        // 记住的如果是贴边探头位置（超过半个球露在窗口外），恢复成贴边态——
        // 否则提醒或点击要弹菜单时"先把球拉出来"不生效，会出现半颗球挂着菜单。
        const centerX = pos.x + BALL_SIZE / 2;
        const centerY = pos.y + BALL_SIZE / 2;
        const dock: DockSide | null = pos.x < -BALL_SIZE / 2 && dockableSide("left", centerY) ? "left"
          : pos.x > window.innerWidth - BALL_SIZE / 2 && dockableSide("right", centerY) ? "right"
          : pos.y < -BALL_SIZE / 2 && dockableSide("top", centerX) ? "top" : null;
        // 其余情况整颗夹回当前窗口内（旧记忆落在别的显示器上时靠它兜底）。
        const start = dock ? peekPos(dock, pos, false) : clampIntoView(pos);
        setDockedState(dock);
        setBallPos(start);
      } catch { /* 屏幕信息暂不可用时用探针重试 */ }
    })();
  }, []);

  // 换显示器或改缩放后，原生侧会把窗口重新铺满新工作区：球跟着夹回可见区，
  // 并重新同步判定圈，否则又是"球看得见却点不到"。
  useEffect(() => {
    const onResize = () => {
      setFacingWidth(window.innerWidth);
      void refreshInnerEdges();
      // 拖动中窗口变尺寸＝跨屏交接：球位由手上的指针决定，这里夹位、清贴边只会把球拽回去。
      if (dragRef.current) return;
      setBallPos(current => {
        if (!current) return current;
        const next = clampIntoView(current);
        if (next.x === current.x && next.y === current.y) return current;
        setDockedState(null);
        setPeekOutState(false);
        persistBallPos(next);
        return next;
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // 拖动与贴边：把球位置限制在窗口内，松手贴边缘时存探头。
  // 进入／离开专注那一下，去写「贴边隐藏」这一个设置项；写完喊一声刷新，球窗按
  // "这个开关被关掉了"那条现成走法自己回到屏内。这里不拉球、不清 docked——只做一件事。
  useEffect(() => {
    if (focusOwnsEdgeHide.current === pomodoroMode) return;
    focusOwnsEdgeHide.current = pomodoroMode;
    if (pomodoroMode) {
      writeEdgeHideMemory(edgeHideRef.current);
      if (edgeHideRef.current) {
        void setEdgeHideSetting(false).catch(() => reportPomodoroError(EDGE_HIDE_STUCK_ON));
      }
    } else {
      const wasOurs = readEdgeHideMemory();
      writeEdgeHideMemory(null);
      // 是我们关的、而且现在还是关着，才还回去：用户中途自己动过就不替他改主意
      if (wasOurs && !edgeHideRef.current) {
        void setEdgeHideSetting(true).catch(() => reportPomodoroError(EDGE_HIDE_STUCK_OFF));
      }
    }
  }, [pomodoroMode]);

  // 上一次是跑到一半被关掉的：设置里还留着"专注替我关的"这笔账，开机先还给用户。
  useEffect(() => {
    if (pomodoroMode || !readEdgeHideMemory()) return;
    writeEdgeHideMemory(null);
    void setEdgeHideSetting(true).catch(() => reportPomodoroError(EDGE_HIDE_STUCK_OFF));
  }, []);

  /** 这条边在这个位置上是不是屏幕外缘：外面没有别的屏。左右边看纵向位置，顶边看横向位置。 */
  function outerSide(side: DockSide, along: number) {
    return !innerEdgesRef.current[side].some(([start, end]) => along >= start && along <= end);
  }

  /** 能不能贴边隐藏：开着这个设置，而且这条边是屏幕外缘。 */
  function dockableSide(side: DockSide, along: number) {
    return edgeHideRef.current && outerSide(side, along);
  }

  /** 指针停在哪条可贴的边上（左右优先，角落里不抢成贴顶）。 */
  function dockAt(x: number, y: number): DockSide | null {
    if (x < DOCK_EDGE && dockableSide("left", y)) return "left";
    if (x > window.innerWidth - DOCK_EDGE && dockableSide("right", y)) return "right";
    if (y < DOCK_EDGE && dockableSide("top", x)) return "top";
    return null;
  }

  /** 只收形状对的回执；读不到就当单屏：两侧都是外缘，行为与以前一致。 */
  function takeInnerEdges(edges: InnerEdges | null | undefined) {
    if (Array.isArray(edges?.left) && Array.isArray(edges?.right)) innerEdgesRef.current = { ...edges, top: Array.isArray(edges.top) ? edges.top : [] };
  }

  async function refreshInnerEdges() {
    try { takeInnerEdges(await invoke<InnerEdges>("pometodo_float_inner_edges")); }
    catch { /* 保留上一次的结果 */ }
  }

  /** 拖动中指针出了这张窗：交给原生看光标落在哪块屏，换了屏就把整张窗铺过去。 */
  function handoffIfLeft(e: globalThis.PointerEvent) {
    const outside = e.clientX < 0 || e.clientY < 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight;
    const handoff = handoffRef.current;
    const now = Date.now();
    if (!outside || handoff.busy || now - handoff.lastAt < HANDOFF_RETRY_MS) return;
    handoff.busy = true;
    handoff.lastAt = now;
    void invoke<InnerEdges | null>("pometodo_float_handoff")
      .then(takeInnerEdges)
      .catch(() => { /* 换不过去就留在本屏，球照常夹在边上 */ })
      .finally(() => { handoff.busy = false; });
  }

  function clampBallPos(pos: { x: number; y: number }) {
    const width = window.innerWidth;
    const height = window.innerHeight;
    // 关掉贴边隐藏就不许把球拖出边缘（左右各留 8 DIP，与 clampIntoView 同一档）：
    // 松手时本来就不会存探头，再让人拖出去就是半颗球挂在屏外，缩不回也难再抓到。
    const centerY = pos.y + BALL_SIZE / 2;
    const peek = dockPeek();
    const left = dockableSide("left", centerY) ? peek - BALL_SIZE : 8;
    const right = dockableSide("right", centerY) ? width - peek : width - BALL_SIZE - 8;
    const top = dockableSide("top", pos.x + BALL_SIZE / 2) ? peek - BALL_SIZE : 4;
    return {
      x: Math.min(Math.max(pos.x, left), Math.max(left, right)),
      y: Math.min(Math.max(pos.y, top), height - BALL_SIZE - 4),
    };
  }

  function dockPeek() {
    return skinRef.current === "classic" ? CLASSIC_DOCK_PEEK : DOCK_PEEK;
  }

  // 贴边探头：露出量只取决于球形，不随任务位数变化，鼠标靠近后整颗滑出到离边 4 DIP。
  // 贴左右只改横坐标、贴顶只改纵坐标；另一个方向沿用原位，但夹在屏内（球不会半颗挂在屏外的另一条边上）。
  function peekPos(dock: DockSide, pos: { x: number; y: number }, out: boolean) {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const peek = dockPeek();
    if (dock === "top") {
      return {
        x: Math.min(Math.max(pos.x, 8), Math.max(8, width - BALL_SIZE - 8)),
        y: out ? PEEK_OUT_MARGIN : peek - BALL_SIZE,
      };
    }
    return {
      x: out
        ? (dock === "left" ? PEEK_OUT_MARGIN : width - BALL_SIZE - PEEK_OUT_MARGIN)
        : (dock === "left" ? peek - BALL_SIZE : width - peek),
      y: Math.min(Math.max(pos.y, 4), Math.max(4, height - BALL_SIZE - 4)),
    };
  }

  // 滑出/缩回都必须同步球心，否则穿透判定圈留在旧位置，球会"看得见摸不到"。
  function movePeek(out: boolean) {
    const currentDock = dockedRef.current;
    if (!currentDock) return;
    setPeekOutState(out);
    setBallPos(current => {
      if (!current) return current;
      const next = peekPos(currentDock, current, out);
      return next;
    });
  }

  // 设置中换球或启动后读到经典偏好时，已贴边的球同步使用对应露出量。
  useEffect(() => {
    if (dockedRef.current) movePeek(peekOutRef.current);
  }, [skin]);

  function cancelPeekRetract() {
    if (retractTimer.current) {
      clearTimeout(retractTimer.current);
      retractTimer.current = null;
    }
  }

  function cancelPeekReveal() {
    if (peekTimer.current) {
      clearTimeout(peekTimer.current);
      peekTimer.current = null;
    }
  }

  // 靠近停留 PEEK_REVEAL_MS 才滑出；这段时间里离开就取消，擦过边缘不算"要用它"。
  // 停住之后不再要求"再点一下"：贴边时鼠标要碰到球，必然先在这条边上停一会儿，
  // 贴边与屏内共用同一个开关和停留判定；只有贴边需要先把球探出来。
  // 提醒显示期间，悬停只探出球；主动点击才允许替换成列表。
  function hasTaskNotice() {
    // 拖动后保留的到点卡已隐藏，不拦截下一次悬停恢复；日期卡独立于展开面板显示。
    return Boolean((reminderCardRef.current && expandedRef.current) || proactiveRef.current);
  }

  function schedulePeekReveal() {
    if (hasTaskNotice()) {
      cancelPeekReveal();
      if (dockedRef.current && !peekOutRef.current) movePeek(true);
      return;
    }
    if (!openOnHoverRef.current || expandedRef.current || changing.current || peekTimer.current
      || dragRef.current || suppressDockedRevealRef.current || nativeMenuRef.current || dropHoveringRef.current) return;
    cancelPeekRetract();
    peekTimer.current = setTimeout(() => {
      peekTimer.current = null;
      if (!hoverActive.current || !openOnHoverRef.current || expandedRef.current || dragRef.current
        || suppressDockedRevealRef.current || nativeMenuRef.current || dropHoveringRef.current) return;
      revealPeekThenExpand();
    }, PEEK_REVEAL_MS);
  }

  /**
   * 探头与展开分两步：头一定要出来（否则那颗球看起来像死的），
   * 面板只在原生右键菜单没开着的时候才跟着展开——两块都是置顶窗，面板一开就把菜单挤掉。
   */
  function revealPeekThenExpand() {
    if (dockedRef.current && !peekOutRef.current) movePeek(true);
    if (nativeMenuRef.current || hasTaskNotice() || dragRef.current || suppressDockedRevealRef.current) return;
    hoverOpenedRef.current = true;
    void expand(false);
  }

  function cancelHoverCollapse() {
    if (hoverCollapseTimer.current) {
      clearTimeout(hoverCollapseTimer.current);
      hoverCollapseTimer.current = null;
    }
  }

  /** 贴边接管时清掉屏内悬停留下的所有定时器，避免旧概要在半颗球上补播。 */
  function clearHoverState() {
    if (hoverTimer.current) { clearTimeout(hoverTimer.current); hoverTimer.current = null; }
    if (hoverIdleTimer.current) { clearTimeout(hoverIdleTimer.current); hoverIdleTimer.current = null; }
    if (emotionTimer.current) { clearTimeout(emotionTimer.current); emotionTimer.current = null; }
    cancelPeekReveal();
    cancelHoverCollapse();
    forgetSpeech("hover");
  }

  function cancelPendingHoverExpansion() {
    if (!hoverOpenedRef.current || expandedRef.current) return;
    invalidateExpansion();
    hoverOpenedRef.current = false;
  }

  // 悬停带出来的菜单，鼠标离开"球 ∪ 菜单"就收回；用户自己点开的不动。
  // 只靠 DOM 的 mouseleave 不够：窗口一转穿透就再也收不到事件，
  // 所以原生 hover=false 也走这里，两条路互为兜底。
  function scheduleHoverCollapse() {
    if(panelRef.current?.querySelector(".pome-float-task-menu")||taskBusyRef.current)return;
    if (!hoverOpenedRef.current || hoverCollapseTimer.current) return;
    // 悬停展开仍在等原生回应时离开，也要作废它，避免晚到的回应重新弹出。
    if (!expandedRef.current) {
      cancelPendingHoverExpansion();
      return;
    }
    hoverCollapseTimer.current = setTimeout(() => {
      hoverCollapseTimer.current = null;
      // 提醒卡还挂着的时候，这条 250 毫秒的"划走就收"让路——它由自己那 8 秒说了算，
      // 否则手滑过一下球，卡就比预定时间早得多地消失。
      if (reminderCardRef.current||panelRef.current?.querySelector(".pome-float-task-menu")||taskBusyRef.current) return;
      if (!hoverActive.current && !overPanelRef.current && !dragRef.current) collapse();
    }, HOVER_COLLAPSE_MS);
  }

  // 缩回只看"鼠标确实不在球和面板上、面板已收起"：面板开着的时候球必须留在外面，
  // 否则鼠标滑到面板上球就缩回去，视觉上断层。
  // 拖着文件或刚处理完那一张时也不缩：回执还挂在球旁边，缩回去就成了"话还在、球没了"。
  function schedulePeekRetract(force = false) {
    cancelPeekRetract();
    retractTimer.current = setTimeout(() => {
      retractTimer.current = null;
      if ((force || !hoverActive.current) && !dropHoveringRef.current && !dropBusyRef.current
        && !expandedRef.current && !dragRef.current && !proactiveRef.current && !speakingRef.current) movePeek(false);
    }, PEEK_RETRACT_MS);
  }

  // 球必须整颗落在当前窗口内：旧记忆在别的显示器上、换显示器、改缩放都靠它兜底。
  function clampIntoView(pos: { x: number; y: number }) {
    return {
      x: Math.min(Math.max(pos.x, 8), Math.max(8, window.innerWidth - BALL_SIZE - 8)),
      y: Math.min(Math.max(pos.y, 4), Math.max(4, window.innerHeight - BALL_SIZE - 4)),
    };
  }

  const ballReady = ballPos !== null;
  useEffect(() => {
    const element = ballRef.current;
    if (!ballReady || !element) return;
    const geometry = watchFloatingBallGeometry(element,
      () => {
        const overlayElement = expandedRef.current ? panelRef.current
          : proactiveRef.current ? proactiveCardRef.current : speechRef.current ? bubbleRef.current : null;
        const box = overlayElement?.getBoundingClientRect();
        return {
          ...floatingBallHitCenter(element.getBoundingClientRect(), dockedRef.current, peekOutRef.current, window.innerWidth, dockPeek()),
          viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
          overlay: overlayElement && box && box.width > 0 && box.height > 0
            ? withFloatingMenus(overlayElement, { x: box.left, y: box.top, width: box.width, height: box.height }) : null,
        };
      },
      geometry => invoke("pometodo_float_geometry", { geometry }),
      () => {
        setError("浮球位置同步失败，请退出后重新打开应用。");
        void recordClientDiagnostics(invoke, "floating-sync-error", "floating").catch(() => undefined);
      });
    ballGeometryRef.current = geometry;
    feedbackReadySignalRef.current?.();
    return () => { ballGeometryRef.current = null; geometry.dispose(); };
  }, [ballReady]);

  useEffect(() => { ballGeometryRef.current?.report(); }, [ballPos, docked, peekOut]);

  function persistBallPos(pos: { x: number; y: number }) {
    try { window.localStorage.setItem("pometodo-ball-pos", JSON.stringify(pos)); } catch { /* 忽略存储失败 */ }
  }

  function readStoredBallPos(): { x: number; y: number } | null {
    try {
      const raw = window.localStorage.getItem("pometodo-ball-pos");
      return raw ? JSON.parse(raw) as { x: number; y: number } : null;
    } catch { return null; }
  }

  // 拖动：按住球后把移动监听提升到 document（球滑出边缘也不丢事件），
  // 位置由前端 CSS 驱动（全屏窗口不变形、不跳动），松手判定贴边存探头。
  function forgetHoverSpeech() {
    forgetSpeech("hover");
  }

  // 把"当前显示的那一块"（浮球菜单或悬停气泡，两者互斥）的真实矩形报给原生侧：
  // 穿透判定只认球和这一块，其余位置的点击直接落到桌面上。
  // 提醒卡那 8 秒：弹出即开始走；鼠标在球或面板上就暂停；走完收起（收起不等于处理）。
  useEffect(() => {
    if (!reminderCard || demoRef.current) return;
    let left = REMINDER_CARD_SHOW_MS;
    const id = setInterval(() => {
      if (hoverActive.current || overPanelRef.current || dragRef.current) return;
      left -= 250;
      if (left <= 0) { clearInterval(id); collapse(); }
    }, 250);
    return () => clearInterval(id);
  }, [reminderCard]);

  // 几何由当前实际DOM统一上报；收起动作只改显示状态，不能另行清空仍在显示的卡片。
  useEffect(() => {
    void invoke("pometodo_float_set_expanded", { expanded }).catch(() => {});
  }, [expanded]);

  useEffect(() => {
    const el = expanded ? panelRef.current
      : (proactive ? proactiveCardRef.current : (speech ? bubbleRef.current : null));
    if (!el) {
      ballGeometryRef.current?.report();
      return;
    }
    const report = () => {
      // getBoundingClientRect 而不是 offsetLeft：气泡用 transform 居中时，offset* 会漏掉位移。
      const box = el.getBoundingClientRect();
      const own = { x: box.left, y: box.top, width: box.width, height: box.height };
      if (expanded) {
        // 选上/下侧看完整内容高度，不能拿已被maxHeight压短的可视框反推是否放得下。
        // 更多菜单不参与面板尺寸；原生命中仍只上报下面的实际可视框。
        const contentHeight = Math.max(own.height, el.scrollHeight);
        setPanelSize(current => (current?.width === own.width && current?.height === contentHeight
          ? current
          : { width: own.width, height: contentHeight }));
      } else if (proactive) {
        // 主动卡要按真实尺寸定位：拿上限宽度去对齐，胶囊会比实际宽出一截，
        // 右缘就对不上球的右缘（作者 2026-09-23 定的"同侧对齐"就是这条）。
        setCardSize(current => (current?.width === own.width && current?.height === own.height
          ? current
          : { width: own.width, height: own.height }));
      }
      // 球心、视口和overlay在同一RAF读取，并经唯一串行队列确认。
      ballGeometryRef.current?.report();
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    // 菜单结构变化时同步重报可点区域，与尺寸观测配合，不留下隐形挡鼠标的死区。
    const mutations = new MutationObserver(report);
    mutations.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", report);
    return () => {
      mutations.disconnect();
      observer.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [expanded, speech, ballPos, panelSize, proactive]);

  function handleBallPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if(taskBusyRef.current)return;
    if (event.button !== 0 || !event.isPrimary) return;
    stopPointerRef.current?.();
    clickGestureRef.current?.press({ x: event.clientX, y: event.clientY });
    void invoke("pometodo_float_pointer", { active: true }).catch(() => {});
    // 用户正在按这颗球，说明右键菜单必然已经关了——给那个标记留一条自愈的路，别让它卡住悬停。
    nativeMenuRef.current = false;
    clearHoverState();
    cancelPendingHoverExpansion();
    // 点击判定期间暂停悬停；真正拖动后再收菜单，不让按下抢跑单击动作。
    suppressDockedRevealRef.current = true;
    const noticeVisible = hasTaskNotice();
    // 还缩在边上时，这一按只把球拉出来，不带出待办列表；贴边菜单只归真正的悬停唤醒。
    const waking = Boolean(dockedRef.current && !peekOutRef.current);
    const wakeImmediately = waking && !doubleClickRef.current;
    if (wakeImmediately) {
      cancelPeekRetract();
      cancelPeekReveal();
      clearHoverState();
      movePeek(true);
    }
    // 唤醒会把球拉到滑出位，抓取偏移要按滑出后的位置算，否则一动就被拽回缩进位。
    const base = wakeImmediately && dockedRef.current && ballPos ? peekPos(dockedRef.current, ballPos, true) : ballPos;
    const startX = event.clientX;
    const startY = event.clientY;
    const offsetX = event.clientX - (base?.x ?? 0);
    const offsetY = event.clientY - (base?.y ?? 0);
    dragRef.current = { moved: false, edgeAnnounced: false, edge: null, sequence: dragSequenceRef.current++ };
    suppressClickRef.current = wakeImmediately && !noticeVisible;
    setDragging(true);
    const onMove = (e: globalThis.PointerEvent) => {
      if (!dragRef.current) return;
      // 移动不到 3 DIP 不算拖动：面板展开时按住球也可能只是想要一次点击。
      if (!dragRef.current.moved && Math.abs(e.clientX - startX) < 3 && Math.abs(e.clientY - startY) < 3) return;
      const drag = dragRef.current;
      if (!drag.moved) {
        drag.moved = true;
        clickGestureRef.current?.cancel();
        showDragFeedback("start", drag.sequence);
        // 任何时候都能按住球走：真的开始拖动就收起面板，松手后不自动展开。
        // 读 expandedRef 而不是闭包里的 expanded：唤醒那一按刚把菜单带出来，
        // 这里的旧值还是 false，会出现"拖着球走、菜单挂在原地"。
        stowMenu();
      } else if (!drag.edgeAnnounced && dockAt(e.clientX, e.clientY)) {
        drag.edgeAnnounced = true;
        drag.edge = dockAt(e.clientX, e.clientY);
        showDragFeedback("edge", drag.sequence);
      }
      handoffIfLeft(e);
      const next = clampBallPos({ x: e.clientX - offsetX, y: e.clientY - offsetY });
      setBallPos(next);
    };
    const releasePointer = () => {
      stopPointerRef.current = null;
      void invoke("pometodo_float_pointer", { active: false }).catch(() => {});
    };
    const onUp = (e: globalThis.PointerEvent) => {
      releasePointer();
      const drag = dragRef.current;
      const moved = drag?.moved ?? false;
      const sequence = drag?.sequence ?? 0;
      dragRef.current = null;
      setDragging(false);
      // 只是按一下（含"唤醒那一按"）：不动位置，点击语义由 handleBallClick 处理。
      if (!moved) {
        clearDragFeedback();
        return;
      }
      // 真拖动过：吞掉浏览器随后补发的那次 click，否则松手瞬间面板会被重新打开。
      suppressClickRef.current = true;
      // 松手贴左/右缘：缩成探头（只露 DOCK_PEEK）；其余位置整颗留在原地。
      const nearEdge = (e.clientX < DOCK_EDGE && outerSide("left", e.clientY))
        || (e.clientX > window.innerWidth - DOCK_EDGE && outerSide("right", e.clientY))
        || (e.clientY < DOCK_EDGE && outerSide("top", e.clientX));
      // 只在屏幕外缘贴边；两块屏之间那条边上松手，球整颗留在本屏。
      const dock = dockAt(e.clientX, e.clientY);
      // 只有专注拦下来的那一下才说：用户自己把设置关掉时不吭声，那是他自己的选择。
      const stoppedByFocus = nearEdge && pomodoroModeRef.current;
      const next = dock
        ? peekPos(dock, { x: e.clientX - BALL_SIZE / 2, y: e.clientY - BALL_SIZE / 2 }, false)
        : clampBallPos({ x: e.clientX - offsetX, y: e.clientY - offsetY });
      // 贴边落位不是新的悬停：鼠标还在同一个露出区里，必须等离开再回来才展示菜单。
      suppressDockedRevealRef.current = true;
      if (dock) forgetSpeech("reply");
      setDockedState(dock);
      setPeekOutState(false);
      setBallPos(next);
      persistBallPos(next);
      if (dock) showDockedFace(sequence);
      else showDragFeedback("middle", sequence);
      if (stoppedByFocus) sayReply(NO_DOCK_LINE, PROACTIVE_NOTICE_MS, "instruction");
    };
    stopPointerRef.current = captureFloatingPointer(event.currentTarget, event.pointerId, {
      move: onMove,
      end: onUp,
      cancel: () => {
        releasePointer();
        clickGestureRef.current?.cancel();
        dragRef.current = null;
        setDragging(false);
        suppressClickRef.current = true;
        clearDragFeedback();
      },
    });
  }

  // 穿透轮询的 hover 事件（进圆/出圆）：靠近醒来+概要气泡，离开就把悬停这层交还给总闸。
  useEffect(() => {
    const unlisten = listen<boolean>("pometodo-floating-hover", ({ payload }) => {
      hoverActive.current = payload;
      if (payload) {
        // 拖动球或刚在边缘松手时，鼠标仍在命中区内；这两种状态都不能把待办菜单叫出来。
        if (dragRef.current || suppressDockedRevealRef.current) {
          clearHoverState();
          return;
        }
        // 鼠标回到球上，先撤掉"走开了"那次收回，否则刚展开的菜单会被上一轮的延时收掉。
        cancelHoverCollapse();
        // 唤醒序列：02 醒来 →（有话说时）04 好奇。这里只递 02，后面那张由更高的层给。
        requestFace("hover", WAKE_FACE);
        if (hasTaskNotice()) {
          clearHoverState();
          if (dockedRef.current && !peekOutRef.current) movePeek(true);
          return;
        }
        // 到点那一行不自己消失：被点外面或拖动球收掉之后，鼠标再滑到球上就把它带回来，
        // 直到他按了按钮（作者 09-26 要求"这个提示不要自动消失"）。
        if (!dockedRef.current && !expandedRef.current && pomodoroRef.current
          && awaitingOf(pomodoroRef.current, Date.now())) {
          void expand(false);
          return;
        }
        // 悬停开关通用于屏内和贴边；共用DOM入口的同一计时器，不因原生信号重复而重计时。
        if (openOnHoverRef.current) {
          forgetHoverSpeech();
          schedulePeekReveal();
          return;
        }
        // 关闭悬停展开时，贴边仍只探出球，不顶文字气泡。
        if (dockedRef.current) {
          clearHoverState();
          movePeek(true);
          return;
        }
        // 关闭悬停展开时，屏内保留原来的概要气泡和单击菜单。
        hoverTimer.current = setTimeout(() => {
          // 正拖着文件要放在球上：不冒悬停概要。它和回执抢同一格，会把"松手，我接着"顶掉。
          if (dropHoveringRef.current) return;
          // 番茄钟跑着的时候，这句只讲番茄钟：专注中还冒平时的「待办 N 条」会让人觉得串了台。
          say("hover", hoverLine(pomodoroRef.current, Date.now())
            ?? getFloatingHoverSummary(tasksRef.current, remindersRef.current), null);
        }, HOVER_MENU_MS);
        // 再多停一会儿：同一个气泡原地换成情绪句，不挪位置、不重开，避免跳。
        emotionTimer.current = setTimeout(() => {
          emotionTimer.current = null;
          // 陪伴级情绪话只受设置页的说话开关控制，闹钟级提醒仍走独立路径。
          if (!talkRef.current) return;
          const now = new Date();
          const companion = readCompanionState();
          if (!companionAllowed(companion, now)) return;
          // 陪伴级也吃全局硬顶与"连续被忽略就静默"这条：它比建议级轻，但不该在这两种情况下还在说话。
          if (!budgetVerdict(budgetRef.current, now, "companion").ok) return;
          const line = getFloatingHoverEmotion(tasksRef.current, remindersRef.current);
          if (!line) return;
          // 只在"概要还挂着"的时候原地换成情绪句：话已经收了就别自己冒一句。
          if (!speechRef.current) return;
          say("hover", line, null);
          writeCompanionState(markCompanionShown(companion, now));
          setBudget(markBudgetSpoken(budgetRef.current, now, "companion"));
        }, HOVER_EMOTION_MS);
        hoverIdleTimer.current = setTimeout(() => {
          // 08 是一次性脉冲态：只有"人还停在球上"这一个理由能让它上台，绝不当回落目标。
          // 菜单已经展开就不再加脸：那一刻用户看的是清单，换脸是噪点（与菜单内轮播同一条规矩）。
          if (hoverActive.current && !expandedRef.current) requestFace("hover", "08");
        }, 2600);
      } else {
        // 真正离开后，下一次重新进入才重新具备贴边唤醒资格。
        suppressDockedRevealRef.current = false;
        // 指针离开球：那颗右键菜单肯定已经不在了（它是跟着焦点走的）。
        // 万一关闭那条信号漏收，这里自愈——不能让一个布尔值把球永久装死（09-24 就是这么改坏的）。
        nativeMenuRef.current = false;
        clearHoverState();
        scheduleHoverCollapse();
        if (dockedRef.current) schedulePeekRetract();
        requestFace("hover", null);
      }
    });
    return () => { void unlisten.then(fn => fn()).catch(() => {}); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docked]);

  // 位置状态切换时，原生 hover 可能因为鼠标仍在同一个命中圈内而不再发一次 enter。
  // 这里补一次状态接管：先清掉屏内悬停残留；没有动作回执时再走贴边探头→菜单。
  useEffect(() => {
    if (!docked) return;
    clearHoverState();
    if (suppressDockedRevealRef.current
      || !hoverActive.current || expandedRef.current || dragRef.current || speechRef.current) return;
    if (!openOnHoverRef.current) movePeek(true);
    else schedulePeekReveal();
  }, [docked]);

  // 拖图／拖文件进球：Tauri 的拖放事件在这里只管"接住了"这一态（enter 决定亮不亮、
  // over 续命、drop 交给原生那条、leave 与超时负责复位）；真正处理那一批文件走原生侧
  // 收好附件后的 pometodo-floating-dropped——前端拿不到文件字节（没有 fs 插件，
  // 也不给页面开读任意文件的口子），而且离开时根本没有 DragLeave 可用，
  // 高亮只能自己按超时兜回去（见 armDropWatch）。
  useEffect(() => {
    let active = true;
    const off: Array<() => void> = [];
    const push = (promise: Promise<() => void>) => {
      void promise.then(fn => {
        if (active) off.push(fn);
        else fn();
      }).catch(() => { /* 这台机器的拖放通道没起来：球照旧，只是不接文件 */ });
    };
    try {
      push(getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (!active) return;
        if (payload.type === "enter") {
          // 只认 enter 带出来的文件列表：实测 wry 那个 enter_is_valid 状态位从第一次有效的
          // DragEnter 之后就不复位（wry 0.55 src/webview2/drag_drop.rs 里只写 true、Drop/Leave
          // 都不清），所以之后拖纯文本、拖微信/QQ 那种拿不到路径的位图也照样收到 over。
          // 拿不到路径就什么都不做——连"接住了"都不许亮，那才是假接住。
          if ((payload.paths?.length ?? 0) > 0) beginDropHover();
        } else if (payload.type === "over") {
          // 同一次拖拽里的续命信号：只在已经亮起时续，不凭它把球点亮。
          if (dropHoveringRef.current) beginDropHover();
        } else if (payload.type === "drop") {
          // 松手：这一批到底归不归球管，只有原生那条 pometodo-floating-dropped 知道
          // （落在圈外它压根不发），所以这里不收脸，只把"还在拖"摘掉，兜底那根弦继续盯着。
          settleDropHover();
        } else {
          // 少数拖法真会给 leave：立刻放下，不用等超时。
          endDropHover();
        }
      }));
    } catch { /* 非 Tauri 环境（预览页/测试）：没有拖放这一说 */ }
    push(listen<{ files?: StoredDropItem[]; extra?: number }>("pometodo-floating-dropped", ({ payload }) => {
      if (active) acceptDroppedFiles(payload?.files ?? [], payload?.extra ?? 0);
    }));
    // 正拖着东西经过（还没松手）：原生那个自注册的落点接收端把阶段报过来，球才换脸、才说那句"松手"。
    // 框架自己那条 onDragDropEvent 在这颗球上收不到事件（挂号赶不上子窗口出生），所以必须走这一条。
    push(listen<{ phase?: string }>("pometodo-floating-drag", ({ payload }) => {
      if (!active) return;
      const phase = payload?.phase;
      if (phase === "enter" || phase === "over") beginDropHover();
      else if (phase === "leave") endDropHover();
      else if (phase === "drop") settleDropHover();
    }));
    // 编辑态优先：主窗口报"正在编辑哪一条"，报不到就一律走新增页，不猜一条任务往里塞。
    push(listen<{ taskId?: string | null }>("pometodo-editor-task", ({ payload }) => {
      if (active) editingTaskRef.current = payload?.taskId ?? null;
    }));
    return () => {
      active = false;
      for (const unlisten of off) {
        try { unlisten(); } catch { /* 已经解绑过了 */ }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 浮球菜单展开：不再定时轮播脸（用户正盯着这块，连着换就是噪点）。
  // 进场换一次 04，之后只在鼠标停住时偶尔换一张，最多两次就定住。
  useEffect(() => {
    if (!expanded) {
      clearMenuStill();
      requestFace("menu", null);
      return;
    }
    menuRotationsRef.current = 0;
    lastMenuFaceAtRef.current = Date.now();
    requestFace("menu", MENU_ENTRY_FACE);
    return () => { clearMenuStill(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);

  // 贴边待命姿态：只露一条边时，普通表情的五官都还在屏内，看着像"没脸"。
  // 用 16 偷瞄并把脸翻向屏外一侧（Shimeji 一类桌宠是给边界单独定姿势，不是把身子裁一半），
  // 露出的那条边上正好是两只眼睛。
  const parked = Boolean(docked) && !peekOut && !expanded;
  parkedRef.current = parked;
  // 贴边是"姿态"不是"事件"：缩回来锁 16，缩回去之后交还给仍然活跃的最高层，
  // 不能在这里重新挑一张待机脸（之前就是这么滚成装死的）。
  useEffect(() => {
    requestFace("dock", parked ? DOCK_FACE : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parked]);

  // 上下文自己变了也要重新过一次断言：刚冒出一条加急、刚读取失败、话被收走，
  // 此刻挂在球上的脸可能已经不合时宜（装死／笑脸）。decideFace 是确定的，
  // 结论没变就不会写第二次，所以这只是"重新判定"，不会让脸抖。
  useEffect(() => {
    applyFaceDirector();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, reminders, expanded, speech, proactive, reminderCard, error, parked]);

  useEffect(() => () => {
    clickGestureRef.current?.cancel();
    invalidateExpansion();
    stopPointerRef.current?.();
    if (retractTimer.current) clearTimeout(retractTimer.current);
    if (peekTimer.current) clearTimeout(peekTimer.current);
    if (hoverCollapseTimer.current) clearTimeout(hoverCollapseTimer.current);
    if (speechTimer.current) clearTimeout(speechTimer.current);
    if (menuStillTimer.current) clearTimeout(menuStillTimer.current);
    if (dropWatchTimer.current) clearTimeout(dropWatchTimer.current);
  }, []);

  useEffect(() => {
    let active = true;
    let version = 0;
    const refresh = async () => {
      const request = ++version;
      try {
        const input = await invoke<Omit<FloatingClickSettings, "enabled">>("pometodo_float_click_settings", {
          viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
        });
        if (!active || request !== version) return;
        clickSettingsRef.current = { ...input, intervalMs: floatingClickInterval(input.intervalMs) };
        clickGestureRef.current?.configure({ ...clickSettingsRef.current, enabled: doubleClickRef.current });
      } catch { if (active) setError("未能读取系统双击设置，请重新打开应用。"); }
    };
    const cancel = () => clickGestureRef.current?.cancel();
    void refresh();
    window.addEventListener("resize", refresh);
    window.addEventListener("blur", cancel);
    return () => {
      active = false;
      window.removeEventListener("resize", refresh);
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, []);

  function invalidateExpansion() {
    expandVersionRef.current++;
    if (changing.current) {
      changing.current = false;
      // 即使DOM尚未展开，原生已经收到过展开意图；收起必须明确撤销它。
      void invoke("pometodo_float_set_expanded", { expanded: false }).catch(() => {});
    }
  }

  const collapse = useCallback(() => {
    if(taskBusyRef.current)return;
    clickGestureRef.current?.cancel();
    if (hoverActive.current) suppressDockedRevealRef.current = true;
    clearHoverState();
    invalidateExpansion();
    hoverOpenedRef.current = false;
    overPanelRef.current = false;
    if (hoverCollapseTimer.current) {
      clearTimeout(hoverCollapseTimer.current);
      hoverCollapseTimer.current = null;
    }
    setExpanded(false);
    forgetSpeech("hover");
    setReminderCard(null);
    // 选时长那一行是"正在等他决定"，面板一收就作废，下次点「开始专注」重新弹
    setPomodoroPicking(false);
  }, []);
  const requestCollapse = () => { void emit("pometodo-floating-collapse"); };

  // 本机验收仅由原生测试壳授权；先订阅再取启动请求，虚构动作不会进入任务服务。
  useEffect(() => {
    let active = true;
    let allowed = false;
    let latest: string | null = null;
    let off: (() => void) | undefined;
    const apply = (scene: unknown) => {
      if (!active || !isFloatingReminderDemoScene(scene)) return;
      hideProactive();
      collapse();
      clearHoverState();
      setSpeech(null);
      if (scene === "off") {
        demoRef.current = null;
        setDemo(null);
        void emit("pometodo-floating-refresh");
        return;
      }
      const fixture = { ...createFloatingReminderDemo(scene), sequence: ++demoSequenceRef.current };
      demoRef.current = fixture;
      setDemo(fixture);
      setError(null);
      setCardSize(null);
      if (dockedRef.current && !peekOutRef.current) movePeek(true);
      if (fixture.tip) {
        proactiveRef.current = fixture.tip;
        setProactive(fixture.tip);
      } else {
        setReminderCard(fixture.reminder);
        void expand(false);
      }
    };
    void (async () => {
      try {
        off = await listen<string>("pometodo-reminder-demo", ({ payload }) => {
          if (allowed) apply(payload);
          else latest = payload;
        });
        if (!active) { off(); return; }
        const initial = await invoke<string | null>("pometodo_take_reminder_demo");
        allowed = true;
        demoReadyRef.current = true;
        apply(latest ?? initial);
      } catch {
        // 正式程序没有验收权限，照常启动普通浮球，不提供验收事件入口。
        off?.();
        off = undefined;
        demoReadyRef.current = true;
      }
      if (active && !demoRef.current) void emit("pometodo-floating-refresh");
    })();
    return () => { active = false; off?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 额度只走这一本账：改了立刻落盘，别处读到的和屏幕上看到的是同一个数。 */
  function setBudget(next: BudgetState) {
    budgetRef.current = next;
    writeBudgetState(next);
  }

  /**
   * 进入静默必须说一次"我为什么安静了、怎么让我回来"：自我收敛不该闷声发生，
   * 否则用户只会觉得球不说话了。一天最多念一次。
   */
  function announceSilenceOnce() {
    const day = localDateKey(new Date());
    try {
      if (window.localStorage.getItem(SILENCE_NOTE_KEY) === day) return;
      window.localStorage.setItem(SILENCE_NOTE_KEY, day);
    } catch { /* 存不下就是每次刷新都念一句，不算错 */ }
    sayReply("我先安静会儿，想让我继续说话时，到设置里打开“小沫互动话语”。");
  }

  function readProactiveState(): ProactiveState {
    try {
      const raw = window.localStorage.getItem(PROACTIVE_STATE_KEY);
      const saved = raw ? JSON.parse(raw) as Partial<ProactiveState> : null;
      return { day: saved?.day ?? "", shown: saved?.shown ?? [], done: saved?.done ?? [], lastAt: saved?.lastAt ?? null, later: saved?.later ?? [] };
    } catch { return { day: "", shown: [], done: [], lastAt: null, later: [] }; }
  }

  function writeProactiveState(state: ProactiveState) {
    try { window.localStorage.setItem(PROACTIVE_STATE_KEY, JSON.stringify(state)); } catch { /* 存不下只影响今天的名额 */ }
  }

  function readCompanionState(): CompanionState {
    try {
      const raw = window.localStorage.getItem(COMPANION_STATE_KEY);
      const saved = raw ? JSON.parse(raw) as Partial<CompanionState> : null;
      return { day: saved?.day ?? "", count: saved?.count ?? 0 };
    } catch { return { day: "", count: 0 }; }
  }

  function writeCompanionState(state: CompanionState) {
    try { window.localStorage.setItem(COMPANION_STATE_KEY, JSON.stringify(state)); } catch { /* 存不下只影响今天的额度 */ }
  }

  /**
   * 这一档会不会"自己开口"：权益闸（canUseXiaoMo）＋「让它主动说话」开关＋当前选的是小沫。
   * 经典那颗球安静——只到点提醒，不主动冒建议、不送图片整理，也不说悬停那句陪伴话。
   * 拖文件进球的"接住了"不在这里：那是功能回执，不归说话开关管。
   */
  function xiaomoSpeaks() {
    return canUseXiaoMo() && talkRef.current && skinRef.current === "xiaomo";
  }

  /** 拖图成待办是小沫的能力：经典那一档不亮、不收文件、不出声（原生那半按同一口径拒收）。 */
  function xiaomoDrops() {
    return canUseXiaoMo() && dropRef.current && skinRef.current === "xiaomo";
  }

  function considerProactive(rows: TodoTask[]) {
    // 闸门只看"此刻屏幕上正响着提醒卡"。不能拿"存在未处理提醒"当闸门：
    // 点 ✕ 只是折叠、不改状态，那样任何人关过一次提醒卡，小沫就永久哑了。
    if (demoRef.current || !xiaomoSpeaks() || reminderCardRef.current) return;
    // 任务被完成、归档或删除，这句话要跟着撤回来，别对着不存在的事喊"现在开始"。
    if (proactiveRef.current && !rows.some(row => row.id === proactiveRef.current?.taskId
      && row.status !== "completed" && !row.archivedAt)) hideProactive();
    // 菜单或悬停气泡正在显示，说明用户已经在看事了，不插一句。右键菜单开着时也不抢：那块是置顶窗。
    if (proactiveRef.current || expandedRef.current || speakingRef.current || nativeMenuRef.current) return;
    const now = new Date();
    const tip = pickProactiveTip(rows, now, readProactiveState(), quietHoursRef.current, dueWordRef.current, {
      budget: budgetRef.current,
      onBlocked: (blockedBy, taskId, reason) => {
        logProactiveBlock(blockedBy, taskId, reason);
        if (blockedBy === "silenced") announceSilenceOnce();
      },
    });
    if (!tip) return;
    proactiveRef.current = tip;
    setProactive(tip);
    // 说了才算账（判定通过不许先扣额度），而且要站满 1.5 秒才算说过：建议级一句占建议级名额一格、也占全局硬顶一格。
    armProactiveSeen(tip);
    wakeProactiveFace();
  }

  /** 卡片刚弹出来时什么都不记：在屏幕上站满 1.5 秒，才扣当天名额、才把这句算成"说过"。 */
  function armProactiveSeen(tip: ProactiveTip) {
    clearProactiveSeen();
    proactiveSeenTimer.current = window.setTimeout(() => {
      proactiveSeenTimer.current = null;
      // 中途被收走的（任务没了、那一步没做成）不算说过，也不扣名额。
      if (proactiveRef.current !== tip) return;
      noteProactiveSeen();
    }, PROACTIVE_SEEN_MS);
  }

  /** 记"这句说过"：扣当天名额、并允许把这条任务＋理由记成处理过。只记一次。 */
  function noteProactiveSeen() {
    if (proactiveSeenRef.current) return;
    proactiveSeenRef.current = true;
    setBudget(markBudgetSpoken(budgetRef.current, new Date(), "advice"));
  }

  function clearProactiveSeen() {
    if (proactiveSeenTimer.current !== null) {
      window.clearTimeout(proactiveSeenTimer.current);
      proactiveSeenTimer.current = null;
    }
    proactiveSeenRef.current = false;
  }

  // 贴边时要先把球整颗探出来再说话：胶囊与球同侧对齐（球在右半屏贴右缘），
  // 再长的句子也不会被屏幕边缘切掉。位置变化放在 effect 里做，
  // 免得 refresh 那条闭包读到旧的 docked／peekOut（r39 踩过一次）。
  useEffect(() => {
    if (!proactive || !docked || peekOut) return;
    movePeek(true);
  }, [proactive, docked, peekOut]);

  // 球说的话走同一个规矩：贴边时要先整颗探出来说，不然气泡挂在半颗球头顶，读一半猜一半。
  // 说完（say 的到期回调）再缩回去，话没说完球不许走。
  useEffect(() => {
    if (!speech || !docked || peekOut) return;
    movePeek(true);
  }, [speech, docked, peekOut]);

  // 拖文件进球是同一条规矩（作者定的第六条：先让球整颗探出来再接住）：回执挂在球旁边，
  // 贴边不探出来的话右半边会跑到屏外。单独一个 effect，理由与主动胶囊那句分开记。
  useEffect(() => {
    if (!dropLive || !docked || peekOut) return;
    movePeek(true);
  }, [dropLive, docked, peekOut]);

  // 卸载时把还没站满 1.5 秒的那张卡的定时器收干净，别留给下一个窗口实例。
  useEffect(() => () => clearProactiveSeen(), []);

  function dismissProactive(tip: ProactiveTip, resolved: boolean, laterMinutes?: number) {
    // 只有真的看过（站满 1.5 秒，或他按了卡上的按钮）才把这任务＋理由记成"说过了"。
    const seen = proactiveSeenRef.current;
    clearProactiveSeen();
    proactiveRef.current = null;
    setProactive(null);
    if (seen) writeProactiveState(laterMinutes
      ? snoozeProactive(readProactiveState(), new Date(), tip, laterMinutes)
      : markProactiveShown(readProactiveState(), new Date(), tip, resolved));
    calmProactiveFace();
    // 没有确认语要交代的话，说完就该进去，别让用户桌面一直挂着一颗多出来的球。
    if (!speakingRef.current) retractAfterXiaoMo();
  }

  /** 只是把卡片收走，不算"说过"：动作没执行成功时，下次刷新还要能再提一次。 */
  function hideProactive() {
    clearProactiveSeen();
    proactiveRef.current = null;
    setProactive(null);
    calmProactiveFace();
    if (!speakingRef.current) retractAfterXiaoMo();
  }

  /** 开口要有开口的脸：主动提示按理由吃 04/15/07，绝不抢闹钟级独占的 20，也不带跳。 */
  function wakeProactiveFace() {
    const tip = proactiveRef.current;
    requestFace("proactive", tip ? proactiveFace(tip.reason, overdueDaysOf(tip.taskId)) : null);
  }

  function calmProactiveFace() {
    requestFace("proactive", null);
  }

  /** 场景级的一次性反馈（庆祝、被忽略）：演完就把脸交还给总闸，不会一直挂着。 */
  function flashSceneFace(id: string, ms: number) {
    sceneTokenRef.current += 1;
    const token = sceneTokenRef.current;
    requestFace("scene", id);
    window.setTimeout(() => {
      if (token === sceneTokenRef.current) requestFace("scene", null);
    }, ms);
  }

  /**
   * 连着被忽略的序列 14 斜眼 → 11 犯疑惑 → 24 摇头 → 09 收着。
   * 不靠计时器推进：每"又被忽略一次"往前走一格，这是真实事件，不是猜的时间。
   */
  function noteProactiveIgnored() {
    const now = new Date();
    setBudget(markBudgetIgnored(budgetForDay(budgetRef.current, now), now));
    flashSceneFace(ignoredFace(budgetRef.current.ignoreStreak), 2400);
  }

  /** 小沫说完了，贴边的球缩回去。 */
  function retractAfterXiaoMo(force = false) {
    if (dockedRef.current && peekOutRef.current && !expandedRef.current
      && (force || !hoverActive.current)) schedulePeekRetract(force);
  }

  /**
   * 球开口说一句（头顶那一格）。三条规矩按话层定死：
   * 低一层的话不打断正在说的、也不排队补说；同一层后来者顶掉前者；
   * 说话是小沫的能力——经典那一档不冒任何气泡（它也不接收拖放，没有回执要说）。
   */
  function say(layer: SpeechLayer, text: string, holdMs: number | null, purpose: SpeechPurpose = "interaction", feedbackKey?: string): boolean {
    if (!speechAllowed(talkRef.current, purpose)) return false;
    text = feedbackText(text).trim();
    if (!text) return false;
    if (!speechWins(speechRef.current?.layer ?? null, layer)) return false;
    if (skinRef.current === "classic") return false;
    if (speechTimer.current) { clearTimeout(speechTimer.current); speechTimer.current = null; }
    if (speechRef.current?.feedbackKey) feedbackNoticeRef.current.release(speechRef.current.feedbackKey);
    speechRef.current = { text, layer, purpose, ...(feedbackKey ? { feedbackKey } : {}) };
    setSpeech(speechRef.current);
    if (holdMs === null) return true;
    speechTimer.current = setTimeout(() => {
      speechTimer.current = null;
      forgetSpeech(layer);
      // 落放那一路的脸跟着它的回执一起收：整段"接住→收文件→整理→回执"就是这一张脸，
      // 话没说完就换脸＝一脸抽搐。还在拖（或队列还在走）时不动，交给那边收尾。
      if (!proactiveRef.current && !dropHoveringRef.current && !dropBusyRef.current) {
        setDropLive(false);
        releaseDropFace();
      }
      if (!proactiveRef.current) retractAfterXiaoMo();
    }, holdMs);
    return true;
  }

  /** 收掉一句。给了 layer 就只收那一层：鼠标离开球不该把回执一起吞掉。 */
  function forgetSpeech(layer?: SpeechLayer) {
    if (layer && speechRef.current?.layer !== layer) return;
    if (speechTimer.current) { clearTimeout(speechTimer.current); speechTimer.current = null; }
    if (speechRef.current?.feedbackKey) feedbackNoticeRef.current.release(speechRef.current.feedbackKey);
    speechRef.current = null;
    setSpeech(null);
  }

  /** 回复提醒只借用空闲的说话位，不排队；读掉或换账号只撤回自己这句话。 */
  function receiveFeedbackNotice(payload: FloatingFeedbackEvent) {
    const decision = feedbackNoticeRef.current.receive(payload, {
      enabled: ballEnabledRef.current && xiaomoSpeaks(),
      skin: skinRef.current,
      docked: dockedRef.current,
      hidden: !peekOutRef.current && !expandedRef.current,
      busy: Boolean(!ballRef.current || dragRef.current || changing.current || demoRef.current
        || dropBusyRef.current || dropHoveringRef.current || dropQueueRef.current.length
        || reminderCardRef.current || proactiveRef.current || speechRef.current
        || nativeMenuRef.current || expandedRef.current || hoverActive.current || pomodoroModeRef.current),
    });
    if (decision.dismiss && speechRef.current?.feedbackKey === decision.dismiss.key) {
      forgetSpeech();
      retractAfterXiaoMo();
    }
    if (decision.show && !say("scene", "反馈有新回复", PROACTIVE_NOTICE_MS, "interaction", decision.show.key)) {
      feedbackNoticeRef.current.release(decision.show.key);
    }
  }

  async function openFeedbackNotice(key: string) {
    if (speechRef.current?.feedbackKey !== key) return;
    const accountId = feedbackNoticeRef.current.accountForClick(key);
    if (!accountId) return;
    try {
      await invoke("pometodo_feedback_open", { accountId });
      if (speechRef.current?.feedbackKey === key) {
        forgetSpeech();
        retractAfterXiaoMo();
      }
    } catch { /* 保留短提示到自然收回；原生仍会校验当前账号。 */ }
  }

  /** 回执专用那一句：你刚做了动作，它必须答，两档都一样。 */
  function sayReply(text: string, holdMs = PROACTIVE_NOTICE_MS, purpose: SpeechPurpose = "interaction") {
    say("reply", text, holdMs, purpose);
  }

  /** 浮球拖动的专属反馈：一次拖动只在阶段切换时说，鼠标每移动几像素不重复刷屏。 */
  function clearDragFeedback() {
    if (dragFeedbackTimer.current) {
      clearTimeout(dragFeedbackTimer.current);
      dragFeedbackTimer.current = null;
    }
    if (faceRequestsRef.current.drag) requestFace("drag", null);
  }

  function showDragFeedback(stage: "start" | "edge" | "middle", index: number) {
    clearHoverState();
    if (dragFeedbackTimer.current) {
      clearTimeout(dragFeedbackTimer.current);
      dragFeedbackTimer.current = null;
    }
    if (!xiaomoSpeaks()) {
      if (faceRequestsRef.current.drag) requestFace("drag", null);
      return;
    }
    requestFace("drag", dragFace(stage, index));
    sayReply(dragLine(stage, index), DRAG_NOTICE_MS);
    dragFeedbackTimer.current = setTimeout(() => {
      dragFeedbackTimer.current = null;
      if (!dragRef.current) requestFace("drag", null);
    }, DRAG_NOTICE_MS);
  }

  /** 贴边落位只留状态脸，不再播报；避免气泡把球强行探出来，干扰命中区和收边动作。 */
  function showDockedFace(index: number) {
    clearHoverState();
    if (dragFeedbackTimer.current) {
      clearTimeout(dragFeedbackTimer.current);
      dragFeedbackTimer.current = null;
    }
    if (!xiaomoSpeaks()) {
      requestFace("drag", null);
      return;
    }
    requestFace("drag", dragFace("docked", index));
    dragFeedbackTimer.current = setTimeout(() => {
      dragFeedbackTimer.current = null;
      if (!dragRef.current) requestFace("drag", null);
    }, DRAG_NOTICE_MS);
  }

  /** 只是把浮球菜单收起来，不动常驻的提醒卡（collapse() 会连它一起清掉）。
      但"正在选时长"那一档跟着一起作废：这一行从屏幕上没了就是没了，否则球一直以为
      还在等他选，把「贴边隐藏」偷偷按着不放（09-27「没开专注却说浮球不能藏起来」的根因）。 */
  function stowMenu() {
    clickGestureRef.current?.cancel();
    invalidateExpansion();
    hoverOpenedRef.current = false;
    overPanelRef.current = false;
    if (hoverCollapseTimer.current) {
      clearTimeout(hoverCollapseTimer.current);
      hoverCollapseTimer.current = null;
    }
    setExpanded(false);
    setPomodoroPicking(false);
    forgetSpeech("hover");
  }

  /** 放下"接住了"那张专属表情：走总闸的落放层，释放后由总闸回落到仍然活跃的那层。 */
  function releaseDropFace() {
    if (faceRequestsRef.current.drop) requestFace("drop", null);
  }

  /**
   * 拖进来的高亮与那张脸必须自己兜底复位：实测拖走时收不到 DragLeave（光标一出判定圈就加回
   * 穿透，OLE 的目标就换到别家窗口了），松手之后原生也可能压根不接（丢在圈外）。
   * 所以只认"最后一次 DragOver 之后多久没动静"这一条兜底，不等任何结束事件。
   */
  function armDropWatch() {
    if (dropWatchTimer.current) clearTimeout(dropWatchTimer.current);
    dropWatchTimer.current = setTimeout(() => {
      dropWatchTimer.current = null;
      if (dropHoverStale({ lastOverAt: dropHoverAtRef.current, now: Date.now(), ended: false })) endDropHover();
    }, DROP_HOVER_STALE_MS);
  }

  /** 还在拖：把"接住了"这一态挂上（脸＋一句短提示），并给复位上弦。 */
  function beginDropHover() {
    // 插座：免费版那颗球不响应拖放——不亮、不换脸、不出声（作者定的口径是"不响应"，不是报错）。
    // 拖图成待办是小沫独有的能力：选经典、或把那个开关关掉，球就完全不接。
    if (!xiaomoDrops()) return;
    // 落点在不在球上，用原生穿透轮询给出的同一条 hover 结论，前端不再算一遍几何：
    // 两处口径一旦不同，就会出现"球亮了却收不到文件"或反过来。丢在展开的菜单上不进这条。
    if (!hoverActive.current || dragRef.current) return;
    if (!dropHoveringRef.current) {
      dropHoveringRef.current = true;
      // 脸与提示只在这次转换上挂：DragOver 每几像素就来一次，不拦住就是每帧重画。
      requestFace("drop", DROP_FACE);
    }
    dropHoverAtRef.current = Date.now();
    setDropLive(true);
    // 球先"应一声"（作者要的：拖进来就得让人知道接得住）；松手之后才有结论可说。
    // 这句的寿命＝同一条兜底超时：每次 DragOver 续一次，不动了它跟着脸一起落回去。
    if (!dropBusyRef.current) sayReply(DROP_HOVER_NOTICE, DROP_HOVER_STALE_MS);
    armDropWatch();
  }

  /**
   * 松手了：这一批接下来归不归球管，只有原生知道（落在圈外它压根不发事件），
   * 所以这里不放手——只把"还在拖"这件事摘掉，让兜底那根弦继续盯着。
   */
  function settleDropHover() {
    dropHoveringRef.current = false;
    armDropWatch();
  }

  function endDropHover() {
    if (dropWatchTimer.current) {
      clearTimeout(dropWatchTimer.current);
      dropWatchTimer.current = null;
    }
    dropHoveringRef.current = false;
    // 正在处理那一张：表情与探头交给处理流程收尾，这里不抢。
    if (dropBusyRef.current) return;
    setDropLive(false);
    releaseDropFace();
  }

  /** 读一眼"此刻有没有能用的整理服务"：读不到就当没有，界面要写出为什么没整理。 */
  async function readArrangeAvailability() {
    try {
      const snapshot = await invoke<{ preferences: { enabled: boolean }; available: boolean; message?: string }>(
        "pometodo_smart_arrange_state",
      );
      return { enabled: snapshot.preferences.enabled, available: snapshot.available, message: snapshot.message ?? null };
    } catch { return null; }
  }

  /** 按附件编号送整理：引擎没在规定时间内回来就按失败处理，不许把回执永远挂在球上。 */
  async function arrangeAttachment(id: string) {
    let pending: ReturnType<typeof setTimeout> | null = null;
    const attempt = invoke<TodoRecognitionResult>("pometodo_recognize_attachment", { id }).then(
      (result: TodoRecognitionResult) => ({ result, error: null as string | null, timedOut: false }),
      (error: unknown) => ({
        result: null,
        error: typeof error === "string" && error ? error : "整理没成功",
        timedOut: false,
      }),
    );
    const deadline = new Promise<{ result: TodoRecognitionResult | null; error: string | null; timedOut: boolean }>(resolve => {
      pending = setTimeout(() => resolve({ result: null, error: null, timedOut: true }), DROP_ARRANGE_TIMEOUT_MS);
    });
    const settled = await Promise.race([attempt, deadline]);
    if (pending) clearTimeout(pending);
    return settled;
  }

  /**
   * 处理队列里的那一张：收进附件箱（原生已经做完）→ 图片送整理 → 结论交给主窗口。
   * 球上只留一句回执；不管成没成都要说清，失败那句一定带"本次未扣次数"。
   */
  async function handleDroppedItem(item: DroppedItem) {
    const stored = dropStoredRef.current.get(item.path);
    // 这张的收文件结果用完就摘掉：一次会话拖上百张时这本账不该一直攒着。
    dropStoredRef.current.delete(item.path);
    const problem = storedFailed(stored);
    if (problem || !stored?.id) {
      // 连附件箱都没进去：不许说"已作为附件加入"，更不许假装整理过。
      requestFace("drop", DROP_FAILURE_FACE);
      sayReply("文件接收失败", DROP_RECEIPT_HOLD_MS, "error");
      return;
    }
    const attachmentId = stored.id;
    // 只有原生真按 PNG 收下的才当图片送整理；收下的是识别不了的字节就按文件说。
    const kind: DroppedKind = stored.stored === "image" ? "image" : "file";
    const single = dropReceiptText({ images: kind === "image" ? 1 : 0, files: kind === "image" ? 0 : 1, total: 1 });
    // 这一张开始时那句：一批多张时头一张先报数（作者要的"收到 N 张，一张一张来"），
    // 后面几张只说"接住了"——报数是这一批的事，不是每一张的事。
    const lead = dropLeadRef.current ?? single;
    dropLeadRef.current = null;
    sayReply(lead, PROACTIVE_NOTICE_MS, dropLeadRequiredRef.current ? "error" : "interaction");
    dropLeadRequiredRef.current = false;
    if (lead !== single) {
      // 报数那句得真让人看见：不留这一会儿，下一句就在同一次渲染里把它盖掉了。
      await waitMs(DROP_LEAD_HOLD_MS);
      sayReply(single);
    }
    let outcome: DropOutcome;
    let draft: unknown = null;
    if (kind === "image") {
      const availability = await readArrangeAvailability();
      if (availability?.enabled && availability.available) {
        requestFace("drop", DROP_PROCESS_FACE);
        sayReply(DROP_PROCESSING_NOTICE, DROP_ARRANGE_TIMEOUT_MS, "progress");
      }
      const attempt = await arrangeAttachment(attachmentId);
      outcome = dropOutcomeOf({
        kind,
        availability,
        result: attempt.result,
        error: attempt.error,
        timedOut: attempt.timedOut,
      });
      if (attempt.result && attempt.result.kind !== "empty") draft = attempt.result.draft;
    } else {
      outcome = dropOutcomeOf({ kind: "file", availability: null });
    }
    // 先攒好要交给主窗口的那一份，再把它同一句念出来：球上和主窗口右下角说的必须是同一句话
    // （编辑态是"加到这条待办上"，不是"点开确认"——那句是新增页的话）。
    const handoff = buildDropHandoff({
      requestId: ++dropRequestRef.current,
      editingTaskId: editingTaskRef.current,
      attachmentId,
      outcome,
      draft,
    });
    requestFace("drop", dropResultFace(outcome));
    if (speechRef.current?.purpose === "progress") forgetSpeech("reply");
    const purpose: SpeechPurpose = outcome.status === "failed" || outcome.status === "unavailable" ? "error"
      : outcome.status === "local" ? "instruction" : "interaction";
    sayReply(dropBubbleNotice(outcome), DROP_RECEIPT_HOLD_MS, purpose);
    await handDropToMain(handoff);
  }

  /**
   * 把这一张交给主窗口：非编辑态打开新增待办那一页，编辑态只追加附件、不新建不跳转。
   * 事件名与载荷就是《拖图进浮球-主窗口落点》那份清单要接的契约，主窗口落地后回一句 ack；
   * 等不到 ack 就补一句"没接住"——球不许念完成功那句就完事（不许静默降级）。
   */
  async function handDropToMain(handoff: DropHandoff) {
    if (handoff.mode === "new-task") {
      try { await invoke("pometodo_open_main", { taskId: null, settings: false }); }
      catch { setError("未能打开待办，请从托盘重试。"); }
    }
    const landed = await emitDropHandoffAndWaitAck(handoff);
    if (!landed) {
      requestFace("drop", DROP_FAILURE_FACE);
      sayReply(dropUnconfirmedNotice(handoff.mode), DROP_RECEIPT_HOLD_MS, "error");
    }
  }

  /**
   * 先挂回音监听、再发这一张：等不到 pometodo-floating-drop-ack 就是主窗口没接住。
   * 认编号（requestId）——一批几张先后回来，不许把上一张的回音算在这一张头上。
   */
  function emitDropHandoffAndWaitAck(handoff: DropHandoff): Promise<boolean> {
    return new Promise(resolve => {
      let settled = false;
      let unlisten: (() => void) | null = null;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { unlisten?.(); } catch { /* 已经解绑过了 */ }
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), DROP_HANDOFF_ACK_TIMEOUT_MS);
      // 只认这一张的编号，且 ok:false 当场就算没接住——主窗口说了"没挂上"还念成功句是假话。
      void listen<FloatingDropAck>("pometodo-floating-drop-ack", ({ payload }) => {
        if (payload?.requestId === handoff.requestId) finish(payload.ok !== false);
      }).then(fn => {
        unlisten = fn;
        if (settled) fn();
        return emit("pometodo-floating-drop", handoff);
      }).catch(() => finish(false));
    });
  }

  /** 一次只接一张：前一张把话说完，才轮到下一张。 */
  async function runDropQueue() {
    if (dropBusyRef.current) return;
    for (;;) {
      const item = nextDroppedItem(dropQueueRef.current);
      if (!item) break;
      dropQueueRef.current = dropQueueRef.current.slice(1);
      dropBusyRef.current = true;
      setDropLive(true);
      try {
        // 贴边那颗球要先整颗探出来才挂回执：等位置过渡走完，回执才有地方与球同侧对齐。
        if (dropSteps({ docked: dockedRef.current, peekOut: peekOutRef.current }).includes("peek")) {
          await waitMs(DROP_PEEK_SETTLE_MS);
        }
        await handleDroppedItem(item);
      } catch {
        // 任何一步炸了都要在球上留一句话：默默什么都不发生最容易被读成"球坏了"。
        requestFace("drop", DROP_FAILURE_FACE);
        sayReply("没记下来", DROP_RECEIPT_HOLD_MS, "error");
      } finally {
        dropBusyRef.current = false;
      }
    }
    // 回执还挂在球上时不在这儿收脸（由那句的到期回调收，见 showProactiveNotice）；
    // 这里只兜"整批处理完但屏幕上已经没有话"那种收尾，不留一颗永远举着 19 的球。
    if (!dropHoveringRef.current && !speakingRef.current && !dropBusyRef.current) {
      setDropLive(false);
      releaseDropFace();
    }
  }

  /** 原生侧把文件收进附件箱后的那一批——能到这里说明落点确实在球上。`extra` 是被上限留下的那几个。 */
  function acceptDroppedFiles(files: StoredDropItem[], extra: number) {
    // 插座：免费版那颗球不响应拖放（作者定的口径是"不响应"，不是弹报错）。
    // 与 beginDropHover 同一个闸：不亮就一定不收，不留"亮了却没接住"那种半截状态。
    if (!xiaomoDrops()) return;
    const plan = planDroppedPaths(files.map(file => file.path));
    // 一个可用路径都没有（微信／QQ 里直接拽的位图就是这样）：什么都不做，不截屏兜底，
    // 也不把"接住了"那张脸当场撤掉——兜底那根弦会在超时后自己落回去。
    if (plan.mode === "none") return;
    // 不走 endDropHover：那会把"接住了"的脸当场放掉，处理这几张期间球就换脸了。
    if (dropWatchTimer.current) {
      clearTimeout(dropWatchTimer.current);
      dropWatchTimer.current = null;
    }
    dropHoveringRef.current = false;
    if (expandedRef.current || speakingRef.current) stowMenu();
    for (const file of files) dropStoredRef.current.set(file.path, file);
    // 头一句先记账，由队列的第一张去说：在这里直接弹一句会被紧接着的"接住了"当场盖掉。
    const leftOver = plan.dropped + Math.max(0, extra);
    dropLeadRequiredRef.current = leftOver > 0;
    // 张／个按原生实际收下的是什么算：jpg 这类转不成 PNG 附件的会按"文件"落盘，
    // 不能前一句"这就看这张图"、后一句"这个文件没送整理"，两句话自相矛盾。
    const stowedImages = files.filter(file => file.stored === "image").length;
    dropLeadRef.current = leftOver > 0
      ? `已接${plan.items.length}个，剩余${leftOver}个未接收`
      : dropReceiptText({
        images: stowedImages,
        files: plan.items.length - stowedImages,
        total: plan.items.length,
      });
    dropQueueRef.current = [...dropQueueRef.current, ...plan.items];
    void runDropQueue();
  }

  async function actProactive(tip: ProactiveTip, button: ProactiveButton) {
    if (demoRef.current) {
      hideProactive();
      sayReply("虚构验收，不修改待办", PROACTIVE_NOTICE_MS, "instruction");
      return;
    }
    const now = new Date();
    const { kind, when } = button.action;
    try {
      if (kind === "start" || kind === "complete") {
        await invoke("pometodo_advance_task", { id: tip.taskId, expectedUpdatedAt:tasksRef.current.find(task=>task.id===tip.taskId)?.updatedAt });
      } else if (kind === "open") {
        await invoke("pometodo_open_main", { taskId: tip.taskId, settings: false });
      } else if (kind === "remind") {
        const row = tasksRef.current.find(task => task.id === tip.taskId);
        if (!row) throw new Error("任务已经不在了");
        await invoke("pometodo_update_task", {
          id: tip.taskId,
          draft: {
            customerName: row.customerName, category: row.category, title: row.title, note: row.note,
            receivedAt: row.receivedAt, startAt: row.startAt ?? null, dueAt: row.dueAt,
            reminderAt: when ?? null, attachmentPaths: row.attachmentPaths,
          },
        });
        // 改了提醒时间必须当场说清定在几点，不能悄悄写进去。
        const said = describeReminderWhen(when, now);
        sayReply(said ? `${said}提醒你` : "提醒设置失败", PROACTIVE_NOTICE_MS, said ? "interaction" : "error");
        if (!said) {
          hideProactive();
          return;
        }
      }
      // 只有"真的动了那条"和"以后别提这条"才算解决；打开看一眼和今天先不说都不算——
      // 那张卡上给了永久闭嘴的出口，就不该再用"看过一次"把这件事从此吞掉。
      const resolved = kind === "start" || kind === "complete" || kind === "remind" || kind === "never-this";
      // 他伸手按了卡上的按钮＝这句确实看见并回应了，不必再等那 1.5 秒。
      noteProactiveSeen();
      // 稍后提醒：跟到点提醒卡同一个时长（设置里的「稍后再提醒」），不改任务本身的提醒时间。
      const later = kind === "snooze" ? snoozeMinutes : undefined;
      dismissProactive(tip, resolved, later);
      if (later) sayReply(snoozeLabel(later), PROACTIVE_NOTICE_MS, "interaction");
      // 真处理了就把"连续被忽略"的账清零；被推掉一次才是又一次忽略。约了稍后再说是回应，不算忽略。
      if (!resolved && !later) noteProactiveIgnored();
      else setBudget(clearBudgetIgnored(budgetRef.current, new Date()));
      void emit("pometodo-floating-refresh");
    } catch {
      sayReply("操作失败", PROACTIVE_NOTICE_MS, "error");
      // 没做成就不能记成"说过"，否则今天这条就再也不会被提起来了。
      hideProactive();
    }
  }

  // 提醒小卡常驻，直到被处理或被主动收起：微软的提醒场景、Outlook 提醒窗、Apple 的
  // "提醒"样式都是不点不掉——自动消失等于没提醒。收起只是折叠，提醒仍留在未处理里，
  // 下次点球还能在菜单顶部看到它。

  // 面板收起之后才让贴边的球缩回去：面板开着时鼠标滑到面板上不算"离开球"。
  useEffect(() => {
    if (expanded || !docked || !peekOutRef.current) return;
    schedulePeekRetract();
    return () => cancelPeekRetract();
  }, [expanded, docked, peekOut, speech]);

  // 场景情绪提示：任务变化时按场景弹一条温和文案（同类每天最多一次）。
  function reportSceneTips(rows: TodoTask[], reminderCount: number) {
    const now = new Date();
    const today = now.toDateString();
    const pendingRows = rows.filter(row => (row.status === "pending" || row.status === "in_progress") && !row.archivedAt);
    const lastPending = lastPendingRef.current;
    lastPendingRef.current = pendingRows.length;
    const hasNewUrgent = lastPending !== null
      && rows.some(row => row.urgentAt && !row.archivedAt && !lastUrgentIdsRef.current.has(row.id));
    lastUrgentIdsRef.current = new Set(rows.filter(row => row.urgentAt).map(row => row.id));
    if (lastPending === null) return; // 首帧只记录基线，不提示
    const showScene = (scene: string, text: string, pet: string, once = true) => {
      if (!talkRef.current) return;
      if (once && sceneShownRef.current[scene] === today) return;
      sceneShownRef.current[scene] = today;
      // 场景级只递一张脸给总闸；能不能上台、演完回落去哪，都由总闸定。
      flashSceneFace(pet, SCENE_SHOW_MS);
      say("scene", text, SCENE_SHOW_MS);
    };
    // 庆祝由成功完成动作提供，不用列表数量推断，避免搁置/删除误庆祝及气泡互抢。
    if (now.getHours() >= 23 || now.getHours() < 5) {
      const fresh = rows.some(row => row.updatedAt && now.getTime() - Date.parse(row.updatedAt) < 120000);
      if (fresh) showScene("night-add", "记下就早点歇", "26");
    }
    if (hasNewUrgent) showScene("urgent-add", "置顶了", "10");
  }

  useEffect(() => {
    let active = true;
    let refreshVersion = 0;
    const feedbackLease = crypto.randomUUID();
    let feedbackListening = false;
    let feedbackSettingsReady = false;
    let feedbackReadySent = false;
    const signalFeedbackReady = () => {
      if (!active || !feedbackListening || !feedbackSettingsReady || !ballRef.current || !ballGeometryRef.current || feedbackReadySent) return;
      feedbackReadySent = true;
      void invoke("pometodo_feedback_ready", { ready: true, lease: feedbackLease }).catch(() => {
        if (active) feedbackReadySent = false;
      });
    };
    feedbackReadySignalRef.current = signalFeedbackReady;
    let preference = "system";
    const media = matchMedia("(prefers-color-scheme: dark)");
    const applyTheme = () => {
      document.documentElement.dataset.theme = preference === "system" ? (media.matches ? "dark" : "light") : preference;
    };
    const refresh = async () => {
      if (!demoReadyRef.current || demoRef.current) return;
      const version = ++refreshVersion;
      try {
        const [rows, info, settings, pendingReminders, mainVisible] = await Promise.all([
          invoke<TodoTask[]>("pometodo_list_tasks"),
          invoke<{ theme: string }>("pometodo_app_info"),
          invoke<{ settings: {
            floatingBallEnabled: boolean;
            customerLabel: string;
            floatingBallSkin: FloatingBallSkin;
            floatingBallPalette?: AppearancePalette;
            floatingBallSketch?: boolean;
            floatingBallSketchPalette?: SketchPalette;
            panelPalette?: AppearancePalette;
            reminderSnoozeMinutes: number;
            quietHoursEnabled: boolean;
            quietHoursStart: string;
            quietHoursEnd: string;
            floatingBallEdgeHide: boolean;
            floatingBallOpenOn: "hover" | "click";
            floatingBallTalk: boolean;
            floatingBallDrop: boolean;
            floatingBallDoubleClick: boolean;
            floatingBallTaskLimit?: number;
          } }>("pometodo_settings_load"),
          invoke<TodoReminderView[]>("pometodo_list_reminders"),
          invoke<boolean>("pometodo_main_visible"),
        ]);
        if (!active || version !== refreshVersion || demoRef.current) return;
        preference = info.theme;
        applyPanelPalette(document.documentElement, settings.settings.panelPalette);
        applyTheme();
        setCustomerLabel(settings.settings.customerLabel);
        setSkin(settings.settings.floatingBallSkin);
        setTaskLimit(settings.settings.floatingBallTaskLimit ?? 3);
        setBallPalette(paletteFor(settings.settings.floatingBallPalette).id);
        setBallSketch(settings.settings.floatingBallSketch === true);
        setBallSketchPalette(sketchPaletteFor(settings.settings.floatingBallSketchPalette).id);
        // 这一次 refresh 的末尾就要用档位判定（considerProactive 在同一次异步里调用），
        // 只靠渲染期那次镜像会晚一帧：换档后第一次判定读到的还是旧档，经典照样开口。
        skinRef.current = settings.settings.floatingBallSkin;
        // 读不到就按默认档（原生缺字段时 serde 也会补默认，这里同样不把 undefined 当成"关"）。
        ballEnabledRef.current = settings.settings.floatingBallEnabled !== false;
        edgeHideRef.current = settings.settings.floatingBallEdgeHide !== false;
        const nextOpenOnHover = settings.settings.floatingBallOpenOn !== "click";
        if (openOnHoverRef.current && !nextOpenOnHover) {
          cancelPeekReveal();
          if (hoverOpenedRef.current && !hasTaskNotice()) collapse();
        }
        openOnHoverRef.current = nextOpenOnHover;
        const wasTalking = talkRef.current;
        const nextTalkEnabled = settings.settings.floatingBallTalk !== false;
        const hadTalkSetting = talkInitializedRef.current;
        talkInitializedRef.current = true;
        talkRef.current = nextTalkEnabled;
        // 连续忽略触发的自动静默由唯一的设置开关恢复：只在明确的关闭→开启切换时清除忽略计数，
        // 初次读取设置不会意外清空用户已有的静默状态。
        if (hadTalkSetting && !wasTalking && nextTalkEnabled) {
          setBudget(clearBudgetIgnored(budgetRef.current, new Date()));
        }
        if (!talkRef.current) {
          if (speechRef.current && !speechAllowed(false, speechRef.current.purpose)) forgetSpeech();
          hideProactive();
        }
        if (speechRef.current?.feedbackKey && (!ballEnabledRef.current || !xiaomoSpeaks())) {
          forgetSpeech();
          retractAfterXiaoMo();
        }
        dropRef.current = settings.settings.floatingBallDrop !== false;
        doubleClickRef.current = settings.settings.floatingBallDoubleClick !== false;
        clickGestureRef.current?.configure({ ...clickSettingsRef.current, enabled: doubleClickRef.current });
        // 这一档被关掉时球可能正缩在边外：整颗拉回屏内，否则它会一直挂着半个身子，
        // 而探头那套滑出/缩回已经不再归它管（docked 一清就全停）。
        if (!edgeHideRef.current && dockedRef.current) {
          setDockedState(null);
          setPeekOutState(false);
          setBallPos(current => {
            if (!current) return current;
            const next = clampIntoView(current);
            persistBallPos(next);
            return next;
          });
        }
        setSnoozeMinutes(settings.settings.reminderSnoozeMinutes);
        quietHoursRef.current = {
          enabled: settings.settings.quietHoursEnabled,
          start: settings.settings.quietHoursStart,
          end: settings.settings.quietHoursEnd,
        };
        setTasks(getFloatingTasks(rows));
        void floatingTodoServices.getWorkflow?.().then(value=>{if(active&&version===refreshVersion){setWorkflow(value);setWorkflowReady(true);}}).catch(()=>{if(active&&version===refreshVersion){setWorkflowReady(false);setError('状态流转读取失败，请打开主面板重试');}});
        if(rows.some(task=>task.attachmentPaths.length>0)) {
          void floatingTodoServices.getAttachmentMeta().then(meta=>{if(active&&version===refreshVersion)setFloatingAttachmentMeta(meta);}).catch(()=>{if(active&&version===refreshVersion)setError("附件名称未能读取，仍可按附件编号打开。");});
        }
        setReminders(pendingReminders);
        setMainVisible(mainVisible);
        setError(null);
        feedbackSettingsReady = true;
        signalFeedbackReady();
        reportSceneTips(rows, pendingReminders.length);
        considerProactive(rows);
      } catch {
        if (active && version === refreshVersion) setError("待办没读出来。打开主窗口查一下。");
      }
    };
    void refresh();
    const subscriptions = [
      listen<FloatingFeedbackEvent>("pometodo-feedback-unread", ({ payload }) => {
        if (active) receiveFeedbackNotice(payload);
      }).then(unlisten => {
        feedbackListening = true;
        signalFeedbackReady();
        return unlisten;
      }),
      listen<{ action: TaskActionFeedback }>(TASK_ACTION_FEEDBACK_EVENT, ({ payload }) => {
        if (demoRef.current) return;
        if (skinRef.current !== "xiaomo") return;
        const action = payload.action;
        if (!["create", "append", "start", "complete", "today-complete", "reopen", "hold", "restore", "waiting", "waiting-cancel"].includes(action)) return;
        flashSceneFace(action === "today-complete" ? "22" : action === "complete" ? "10" : action === "reopen" ? "19" : action === "hold" || action === "waiting" ? "04" : "25", PROACTIVE_NOTICE_MS);
        sayReply(action === "restore" ? "接着办" : taskLine(action));
      }),
      listen("pometodo-floating-refresh", () => void refresh()),
      listen("pometodo-settings-changed", () => void refresh()),
      listen("pometodo-reminders-changed", () => void refresh()),
      listen("pometodo-floating-collapse", collapse),
      listen<{ phase: "start" | "complete" | "error" | "blocked"; text: string }>("pometodo-selection-shortcut-feedback", ({ payload }) => {
        if (skinRef.current === "classic") return;
        requestFace("drop", payload.phase === "start" ? DROP_PROCESS_FACE
          : payload.phase === "complete" ? DROP_SUCCESS_FACE : DROP_FAILURE_FACE);
        if (payload.phase !== "start" && speechRef.current?.purpose === "progress") forgetSpeech("reply");
        const purpose: SpeechPurpose = payload.phase === "start" ? "progress"
          : payload.phase === "complete" ? "interaction" : "error";
        sayReply(payload.text, payload.phase === "start" ? DROP_ARRANGE_TIMEOUT_MS : DROP_RECEIPT_HOLD_MS, purpose);
      }),
      // 原生右键菜单的开／关（由 context_menu.rs 那两个出口报过来）：
      // 开着的时候球对鼠标不反应，已经把面板或气泡撑出来的话先收起来，免得两块置顶窗互相盖。
      listen<boolean>("pometodo-floating-menu", ({ payload }) => {
        nativeMenuRef.current = payload !== false;
        if (nativeMenuRef.current) stowMenu();
      }),
      listen<TodoReminderView>("pometodo-floating-remind", ({ payload }) => {
        if (demoRef.current) return;
        // 主出口在浮球：切回神、跳一下，并在球旁弹一张只讲这一条的小卡。
        // 20＋跳是闹钟级的专属动作（用户自己设的提醒等同闹钟），别的层不许借用。
        // focus=false：显示出来但不抢走用户正在用的程序的键盘焦点。
        requestFace("alarm", ALARM_FACE);
        setNudge(value => value + 1);
        setReminderCard(payload);
        // 球还贴着边就先让它整颗出来，落位之后再弹卡：反过来会看到"卡先出现、球慢半拍"，
        // 而且面板是按球还在边缘时的位置算的，会跟着跳一下（作者 09-27 指出）。
        const peeked = dockedRef.current && !peekOutRef.current;
        if (peeked) movePeek(true);
        const version = expandVersionRef.current;
        setTimeout(() => {
          if (version === expandVersionRef.current) void expand(false);
        }, peeked ? PEEK_REVEAL_MS : 0);
      }),
      // 刚点上「贴在桌面」：整块窗口从此点穿，只有按住 Ctrl 才放行。这句不说不行——
      // 用户下一动作就是去点窗口，点不动只会以为程序坏了（作者 2026-09-23 要的就是这句）。
      listen<{ pinned?: boolean }>("pometodo-floating-pin", ({ payload }) => {
        if (payload?.pinned) sayReply("按住Ctrl可操作", PROACTIVE_NOTICE_MS, "instruction");
      }),
      // 右键菜单那颗「番茄钟」：原生只递一票过来，开始／暂停／跳过都由状态机判；
      // 「结束」走同一个事件的另一个动作。
      listen<{ action?: string }>("pometodo-floating-pomodoro", ({ payload }) => {
        if (payload?.action === "stop") stopPomodoroNow(); else advancePomodoro();
      }),
      // 设置页「放回原位」：换显示器或球跑到屏幕外之后的唯一解药，回到首次出现的那个位置。
      listen("pometodo-floating-reset", () => {
        const home = ballHome(window.innerWidth);
        setDockedState(null);
        setPeekOutState(false);
        setBallPos(home);
        persistBallPos(home);
      }),
            listen<string>("pometodo-floating-error", ({ payload }) => { if (active) setError(payload); }),
      listen<boolean>("pometodo-main-visibility", ({ payload }) => { if (active) setMainVisible(payload); }),
    ];
    for (const subscription of subscriptions) void subscription.catch(() => { if (active) setError("浮球事件连接失败，请重新打开应用。"); });
    const timer = setInterval(() => void refresh(), 30000);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if(event.defaultPrevented)return;
        event.preventDefault();
        if (expanded) collapse();
        else forgetSpeech();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    const stopMediaQuery = listenMediaQuery(media, applyTheme);
    return () => {
      active = false;
      if (feedbackReadySignalRef.current === signalFeedbackReady) feedbackReadySignalRef.current = null;
      void invoke("pometodo_feedback_ready", { ready: false, lease: feedbackLease }).catch(() => undefined);
      clearInterval(timer);
      window.removeEventListener("keydown", handleKeyDown);
      stopMediaQuery();
      for (const subscription of subscriptions) void subscription.then(unlisten => unlisten()).catch(() => {});
    };
  }, [collapse, expanded]);

  async function expand(focus = true) {
    if (changing.current) return;
    const version = ++expandVersionRef.current;
    // 用户自己点开菜单＝这句他已经看过了，记入当天名额；提醒或悬停自动展开的
    // 只是让位，不能白吃名额（否则球自己弹菜单会把今天唯一那句吞掉）。
    if (proactiveRef.current) {
      if (focus && !demoRef.current) dismissProactive(proactiveRef.current, false);
      else hideProactive();
    }
    // 展开前先把贴边缩进的球整颗拉出来：否则会出现"半颗球挂着一块面板"。
    if (dockedRef.current && !peekOutRef.current) movePeek(true);
    // 内容条数会改变面板尺寸：每次展开都重新量，量到之前先隐藏，避免宽度跳一下。
    setPanelSize(null);
    // 用户主动展开看的是完整菜单，提醒小卡让位。
    if (focus) setReminderCard(null);
    changing.current = true;
    try {
      await invoke("pometodo_float_set_expanded", { expanded: true, focus });
      if (version !== expandVersionRef.current) return;
      setExpanded(true);
      forgetSpeech("hover");
    } catch { if (version === expandVersionRef.current) setError("浮球未能展开，请从托盘打开待办。"); }
    finally { if (version === expandVersionRef.current) changing.current = false; }
  }

  function toggle() {
    if (expandedRef.current) { collapse(); return; }
    void expand();
  }

  // 番茄钟到点：走的是闹钟级那条路——球跳一下 + 面板自己展开露出那一行提醒。
  // 番茄钟是用户主动开启的计时提醒，保留独立的到点提示。
  const lastPomodoroDue = useRef<PomodoroAwaiting>(null);
  useEffect(() => {
    const due = pomodoro ? awaitingOf(pomodoro, Date.now()) : null;
    if (!demoRef.current && due && pomodoro && !lastPomodoroDue.current) {
      requestFace("alarm", ALARM_FACE);
      setNudge(value => value + 1);
      // 球上方说一句，球下方那行等他按——两处不抢：一个是回话，一个是要决定
      sayReply(transitionLine(due === "break" ? "focus-done" : "break-done", pomodoro, Date.now()));
      void expand(false);
    }
    lastPomodoroDue.current = due;
  }, [pomodoro]);

  /** 到点那一行的主按钮：顺着这一轮往下走（专注完→开始休息，休息完→继续专注）。 */
  function pickPomodoroNext() {
    setPomodoro(current => (current ? (awaitingOf(current, Date.now()) === "break"
      ? beginBreak(current, Date.now()) : beginFocusAgain(current, Date.now())) : current));
    collapse();
  }

  /** 次按钮：专注到点＝跳过休息直接开下一段；休息到点＝今天到此为止，并回他一句。 */
  function pickPomodoroSkip() {
    const now = Date.now();
    const current = pomodoroRef.current;
    if (!current) return;
    if (awaitingOf(current, now) === "break") {
      setPomodoro(beginFocusAgain(current, now));
      collapse();
      return;
    }
    const next = stopPomodoro(current, now);
    setPomodoro(next);
    collapse();
    sayReply(farewellLine(current.roundsDone, pomodoroMinutesDone(current, next, now)));
  }

  async function open(taskId?: string, intent?:"edit"|"steps"|"due"|"reminder") {
    if (demoRef.current) {
      collapse();
      sayReply("虚构验收，不修改待办", PROACTIVE_NOTICE_MS, "instruction");
      return;
    }
    try {
      setError(null);
      await invoke("pometodo_open_main", { taskId: taskId ?? null, settings: false, intent: taskId ? intent??"edit" : null });
      collapse();
    } catch { setError("未能打开待办，请从托盘重试。"); }
  }

  function focusTaskInteraction() {
    cancelHoverCollapse();
    void invoke("pometodo_float_set_expanded",{expanded:true,focus:true}).catch(()=>setError("未能启用任务操作，请重试。"));
  }
  async function actTask(task:TodoTask,action:TaskMenuAction["id"]) {
    if(!workflowReady&&(action==='start'||action==='complete'||action==='complete-now'||action==='reopen')&&!demoRef.current){setError('状态流转尚未读取，请打开主面板重试');return;}
    if(demoRef.current||taskBusyRef.current)return;
    if(action==="steps"){await open(task.id,"steps");return;}
    taskBusyRef.current=true;setTaskBusy(true);setError(null);
    try {
      const result=await performFloatingTaskAction(floatingTodoServices,task,action);
      if(result.tasks)setTasks(getFloatingTasks(result.tasks));
      else setTasks(current=>getFloatingTasks(result.saved?[...current.filter(item=>item.id!==task.id),result.saved]:current.filter(item=>item.id!==task.id)));
      if((action==="complete"||action==="complete-now")&&result.saved?.status==='completed'&&skinRef.current==="xiaomo") {
        const feedback=result.tasks?completionAction(task,result.tasks):"complete";
        flashSceneFace(feedback==="today-complete"?"22":"10",PROACTIVE_NOTICE_MS);
        sayReply(taskLine(feedback));
      }else if((action==='start'||action==='complete')&&result.saved&&skinRef.current==='xiaomo'){
        sayReply(`已到${workflowTaskPresentation(result.saved,workflow).label}`);
      }
      if(result.refreshFailed)setError("操作已保存，列表刷新未完成，请重新展开查看。");
    }catch(cause){setError(cause instanceof Error?cause.message:"操作未完成，请重试。");}
    finally{taskBusyRef.current=false;setTaskBusy(false);}
  }
  async function openTaskAttachment(path:string) {
    if(demoRef.current)return;
    try{await invoke("pometodo_open_attachment",{path});}
    catch(cause){setError(cause instanceof Error?cause.message:typeof cause==="string"?cause:"附件未能打开，请重试。");}
  }
  // 双击浮球＝开合面板：开着收回托盘、没开就打开。「现在算不算开着」由原生一处判
  // （pometodo_float_toggle_main），球不用手里那个 mainVisible 分流——它要等 30 秒轮询才回正。
  // 收起只是隐藏：编辑到一半的草稿留在内存里，再打开原样还在；从浮球没有退出程序的入口。
  async function toggleMainPanel() {
    if (demoRef.current) return;
    clearHoverState();
    suppressDockedRevealRef.current = true;
    collapse();
    try {
      await invoke("pometodo_float_toggle_main");
    } catch { setError("面板未能开合，请从托盘重试。"); }
  }

  async function handleReminder(instanceId: string, action: FloatingReminderAction) {
    if(!workflowReady&&(action==='start'||action==='complete')&&!demoRef.current){setError('状态流转尚未读取，请打开主面板重试');return;}
    if (demoRef.current) {
      collapse();
      sayReply("虚构验收，不修改待办", PROACTIVE_NOTICE_MS, "instruction");
      return;
    }
    try {
      const before = action === "complete" ? await invoke<TodoTask[]>("pometodo_list_tasks") : [];
      const taskId = await invoke<string>("pometodo_handle_reminder", { instanceId, action });
      setReminders(current => current.filter(item => item.instanceId !== instanceId));
      if (action === "complete"||action==='start') {
        let after:TodoTask[];
        try{after=await invoke<TodoTask[]>('pometodo_list_tasks');}catch{setError('提醒已处理，任务列表暂未刷新，请重新打开菜单查看');collapse();return;}
        setTasks(getFloatingTasks(after));
        const saved=after.find(task=>task.id===taskId);
        if(saved?.status==='completed'){
          const result = completionAction(before.find(task => task.id === taskId), after);
          flashSceneFace(result === "today-complete" ? "22" : "10", PROACTIVE_NOTICE_MS);sayReply(taskLine(result));
        }else if(saved){sayReply(`已到${workflowTaskPresentation(saved,workflow).label}`);}
      }
      if (action === "snooze") sayReply(`${snoozeLabel(snoozeMinutes)}`);
      if (action === "ignore") sayReply("先放放");
      if (action !== "open") collapse();
    } catch {
      setError("提醒没处理成功。回主窗口再试。");
    }
  }

  function performBallSingleClick() {
    // 已显示的提醒不是列表展开态：一次明确点击直接切列表，不先折叠提醒。
    if (hasTaskNotice()) { void expand(); return; }
    // 悬停已带出的列表保持到移开；单击不反向关闭，双击的第一下也不会闪动列表。
    if (openOnHoverRef.current && hoverOpenedRef.current && expandedRef.current) return;
    void toggle();
  }

  clickActionsRef.current = { single: performBallSingleClick, double: () => void toggleMainPanel() };

  function handleBallClick(event: ReactMouseEvent<HTMLButtonElement>) {
    if(taskBusyRef.current)return;
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      clickGestureRef.current?.cancel();
      return;
    }
    clickGestureRef.current?.click({ x: event.clientX, y: event.clientY, keyboard: event.detail === 0 });
  }

  function handleBallMouseEnter() {
    // 探头态：靠近停留一会儿才整颗滑出并展开菜单（原生侧 hover 事件走同一条路）。
    cancelHoverCollapse();
    hoverActive.current = true;
    if (dragRef.current || suppressDockedRevealRef.current) return;
    if (openOnHoverRef.current) schedulePeekReveal();
    else if (dockedRef.current) movePeek(true);
  }

  function handleBallMouseLeave() {
    hoverActive.current = false;
    clearHoverState();
    suppressDockedRevealRef.current = false;
    if (dockedRef.current && peekOutRef.current && !dragRef.current) schedulePeekRetract();
    scheduleHoverCollapse();
  }

  const summary = getFloatingHoverSummary(tasks, reminders);
  // 提醒仍最多三条；任务按用户偏好展示，被提醒讲过的任务不重复，超高菜单可滚动。
  const shownReminders = demo ? [] : reminders.slice(0, 3);
  const shownTasks = demo ? demo.tasks : withoutRemindedTasks(tasks, shownReminders).slice(0, taskLimit);

  return <div className="pome-floating-shell"
    onContextMenu={event => event.preventDefault()}>
    {/* 头顶这一格＝球说的话（回执、场景反馈、悬停概要），一次只挂一句。
        按球的侧别对齐：右半屏贴右缘、左半屏贴左缘，气泡永远往屏内长，不会再被切掉一半；
        贴边时要说话，先让球整颗探出来（见下面那个 effect），说完再缩回。
        反馈新回复可直接点这句话进入反馈，其余操作仍走下方主动建议卡。 */}
    {speech && !expanded && ballPos && <div ref={bubbleRef} className="pome-float-bubble" role="status"
      aria-label={`小沫说：${speech.text}`}
      style={bubbleStyle(ballPos, { width: typeof window === "undefined" ? 0 : window.innerWidth })}>
      {speech.feedbackKey ? <button className="pome-float-feedback-link" aria-label="查看反馈新回复"
        onClick={() => void openFeedbackNotice(speech.feedbackKey!)}>{speech.text}</button> : speech.text}
    </div>}
    {/* 日期提示只展示任务、日期事实、查看和更多；不与展开的任务清单抢位置。 */}
    {proactive && !expanded && <div ref={proactiveCardRef} className="pome-float-proactive"
      role="status" aria-label={`小沫提醒：${proactive.text}`}
      style={ballPos ? {
        ...panelStyle(ballPos, cardSize ?? { width: 0, height: 120 }, { width: window.innerWidth, height: window.innerHeight }),
        // 量到真实尺寸之前不上屏：否则第一帧按上限宽度对齐，胶囊会闪到球的另一侧。
        visibility: cardSize ? undefined : "hidden",
      } : undefined}>
      <FloatingNoticeCard key={`${proactive.key}:${demo?.sequence ?? 0}`} title={proactive.title} fact={proactive.text}
        tone={proactive.reason === "overdue" ? "overdue" : "today"}
        items={proactive.buttons.map(button => ({ id: button.action.kind,
          label: button.action.kind === "quiet-today" ? "今天不提示" : button.label,
          // 与到点提醒卡一致：「稍后提醒」右边写上推多久，退路（不再提示／今天不提示）和前面的操作隔一条线。
          detail: button.action.kind === "snooze" ? snoozeLabel(snoozeMinutes).replace("再提醒", "") : undefined,
          separateBefore: button.action.kind === "quiet-today" || button.action.kind === "never-this" }))}
        onOpen={() => void actProactive(proactive, { label: "查看", action: { kind: "open" } })}
        onAction={id => {
          const button = proactive.buttons.find(item => item.action.kind === id);
          if (button) void actProactive(proactive, button);
        }}
      />
    </div>}
    <button ref={ballRef}
      className={`pome-floating-ball${docked ? ` docked-${docked}` : ""}${peekOut ? " peek-out" : ""}${dragging ? " dragging" : ""}${dropLive ? " dropping" : ""}`}
      style={{ ...ballPaletteStyle(ballPalette), ...(ballPos ? { left: ballPos.x, top: ballPos.y } : {}) }}
      aria-expanded={expanded}
      aria-label={`${expanded ? "收起" : "展开"}待办浮球，${reminders.length ? `有 ${reminders.length} 条提醒` : `共 ${tasks.length} 项`}${pomodoroOn ? `，番茄钟${pomodoro.phase === "break" ? "休息" : "专注"}中，还剩 ${displayMinutes(pomodoro, Date.now())} 分钟` : ""}；可以把图片或文件拖到球上；右键更多操作`}
      onContextMenu={event => {
        event.preventDefault();
        if(taskBusyRef.current)return;
        clickGestureRef.current?.cancel();
        clearHoverState();
        cancelPendingHoverExpansion();
        suppressDockedRevealRef.current = true;
        if (demoRef.current) return;
        nativeMenuRef.current = true;
        // 只有正在专注时菜单才需要为“结束专注”多留一行高度。
        void invoke("pometodo_float_menu", {
          pomodoroActive: pomodoroRef.current !== null && pomodoroRef.current.phase !== "idle",
        })
          .catch(() => { nativeMenuRef.current = false; setError("菜单没打开。回主窗口再试。"); });
      }}
      onMouseEnter={handleBallMouseEnter}
      onPointerDown={handleBallPointerDown}
      onMouseLeave={handleBallMouseLeave}
      onClick={handleBallClick}>
      <span className={`pome-float-circle${reminders.length ? " has-reminder" : ""}${pomodoroOn ? " is-pomodoro" : ""}${pomodoroOn && pomodoro.pausedLeftMs !== null ? " is-pomodoro-paused" : ""}${pomodoroPalette ? " is-palette" : ""}`}>
        {pomodoroOn
          // 计时中不挂表情引擎：换成静止蓝圆 + 数字 + 那条逐帧走的环（作者 09-26：会动的只该是环）
          ? <PomodoroBall
            minutes={displayMinutes(pomodoro, Date.now())}
            remainingMs={pomodoroRemainingMs(pomodoro, Date.now())}
            totalMs={pomodoroSegmentMinutes(pomodoro) * 60_000}
            tone={toneOf(pomodoro.phase === "break" ? "break" : "focus", pomodoro.breakKind)}
            paused={pomodoro.pausedLeftMs !== null}
            palette={pomodoroPalette}
          />
          : <FloatingBallFace
            skin={skin}
            palette={ballPalette}
            sketch={ballSketch}
            sketchPalette={ballSketchPalette}
            taskCount={tasks.length}
            petState={petState}
            label={skin === "classic"
              ? `经典待办浮球，共 ${tasks.length} 项`
              : reminders.length ? "小沫正在提醒你" : "小沫待办浮球"}
            facing={(ballPos?.x ?? 0) + BALL_SIZE / 2 >= facingWidth / 2 ? "left" : "right"}
            nudge={nudge}
          />}
      </span>
    </button>
    {expanded && <div ref={panelRef} className="pome-float-panel" aria-label={reminderCard || pomodoroDue ? "到点提醒" : "最近待办"}
      onMouseEnter={() => { overPanelRef.current = true; cancelHoverCollapse(); }}
      onMouseLeave={() => { overPanelRef.current = false; scheduleHoverCollapse(); }}
      onMouseMove={armMenuStillTimer}
      style={ballPos ? {
        ...panelStyle(ballPos, panelSize ?? { width: 0, height: 380 }, { width: window.innerWidth, height: window.innerHeight }, true),
        visibility: panelSize ? "visible" : "hidden",
      } : undefined}>
      {error && <p className="pome-float-error" role="alert">{error}</p>}
      {/* 同一刻只挂一行：待办提醒优先（它有具体事项、用户自己设的），
          番茄钟那行等前一条收起再出现——球上数字已经是 0，信息不会丢。 */}
      {/* 刚点了「开始专注」：这一行是选时长，优先级最高（是他这一步主动要做的决定）。 */}
      {!demo && pomodoroPicking ? <PomodoroTimePickCard onPick={pickPomodoroMinutes} onDismiss={collapse}
        // 选时长这一行弹出时不抢焦点；要打字时才向系统要键盘焦点，否则输入会落到别的程序里。
        onTypeStart={() => void invoke("pometodo_float_set_expanded", { expanded: true, focus: true }).catch(() => {})} />
        : reminderCard ? <>
        <FloatingReminderCard
          key={`${reminderCard.instanceId}:${demo?.sequence ?? 0}`}
          reminder={reminderCard}
          standalone
          snoozeMinutes={snoozeMinutes}
          taskStatus={(demo?.tasks ?? tasks).find(task => task.id === reminderCard.taskId)?.status}
          actionLabel={(()=>{const task=(demo?.tasks??tasks).find(task=>task.id===reminderCard.taskId);return task?workflowTaskPresentation(task,workflow).advanceLabel:undefined;})()}
          actionKind={(()=>{const task=(demo?.tasks??tasks).find(task=>task.id===reminderCard.taskId);return task?workflowTaskPresentation(task,workflow).advanceKind:undefined;})()}
          onAction={(instanceId, action) => void handleReminder(instanceId, action)}
          onDismiss={collapse}
        />
      </> : !demo && pomodoroDue && pomodoro ? <PomodoroDueCard
        due={pomodoroDue}
        breakMinutes={breakMinutesAfter(pomodoro)}
        onPrimary={pickPomodoroNext}
        onSecondary={pickPomodoroSkip}
        onDismiss={collapse}
      /> : <>
      {shownReminders.map(reminder => <FloatingReminderCard
        key={reminder.instanceId}
        reminder={reminder}
        snoozeMinutes={snoozeMinutes}
        taskStatus={tasks.find(task => task.id === reminder.taskId)?.status}
        actionLabel={(()=>{const task=tasks.find(task=>task.id===reminder.taskId);return task?workflowTaskPresentation(task,workflow).advanceLabel:undefined;})()}
        actionKind={(()=>{const task=tasks.find(task=>task.id===reminder.taskId);return task?workflowTaskPresentation(task,workflow).advanceKind:undefined;})()}
        onAction={(instanceId, action) => void handleReminder(instanceId, action)}
      />)}
      <div className={`pome-float-tasks${shownReminders.length ? " after-reminders" : ""}`}>{shownTasks.map(task => <FloatingTaskRow
        key={task.id}
        task={task}
        workflow={workflow}
        customerLabel={customerLabel}
        onOpen={open}
        busy={taskBusy||(!workflowReady&&!demoRef.current)}
        onInteractive={focusTaskInteraction}
        onDue={task=>void open(task.id,"due")}
        onReminder={task=>void open(task.id,"reminder")}
        onOpenAttachment={path=>void openTaskAttachment(path)}
        attachmentMeta={floatingAttachmentMeta}
        onAction={actTask}
      />)}</div>
      {/* 没提醒也没待办时给一句话顶住，否则点开只看到一个空白胶囊，像坏了。 */}
      {shownReminders.length === 0 && shownTasks.length === 0 && <p className="pome-float-empty">完活了！</p>}
      {/* 说话控制统一留在设置页；面板内容区不重复放开关或另一个打开面板入口。 */}
      </>}
    </div>}
  </div>;
}

// 面板贴球展开：右缘对齐球右缘；下方放不下就翻到球上方。
// 两个方向都锚定"离球近的那条边"，所以球与面板的间距恒等于 PANEL_GAP，
// 不随面板高度（提醒条数、是否显示"打开主面板"）和球的位置变化。
/** 默认落点：初次启动与「放回原位」都走这里，两处不许各写一份。 */
export function ballHome(viewWidth: number): { x: number; y: number } {
  return { x: Math.max(8, viewWidth - BALL_SIZE - BALL_HOME_INSET), y: BALL_HOME_TOP };
}

/**
 * 球说话那一格站哪儿。规矩（作者 09-24 定）：
 * - 常规：站在球**上方**那一格，并按球的侧别对齐——右半屏贴球右缘往左长，左半屏贴球左缘往右长，
 *   永远不会有一半被屏幕切掉（旧写法按球心居中，球一靠近左右缘就出血）。
 * - 球被拖到贴着顶（上方那一格放不下）：改站到球**下方**，同样按侧别对齐，不跟球抢位置。
 * 回执不能因为"没地方站"被咽掉——那等于静默失败。
 */
export function bubbleStyle(ballPos: { x: number; y: number }, view: { width: number }): React.CSSProperties {
  const onLeftHalf = ballPos.x + BALL_SIZE / 2 < view.width / 2;
  const side = onLeftHalf
    ? { left: ballPos.x }
    : { right: Math.max(0, view.width - ballPos.x - BALL_SIZE) };
  const edgeOffset = onLeftHalf ? ballPos.x : Math.max(0, view.width - ballPos.x - BALL_SIZE);
  const maxWidth = Math.min(260, Math.max(0, view.width - edgeOffset - 8));
  return ballPos.y >= BUBBLE_ABOVE
    ? { top: ballPos.y - BUBBLE_ABOVE, maxWidth, ...side }
    : { top: ballPos.y + BALL_SIZE + 8, maxWidth, ...side };
}

export function panelStyle(
  ballPos: { x: number; y: number },
  panel: { width: number; height: number },
  view: { width: number; height: number },
  scrollable = false,
): React.CSSProperties {
  const maxWidth = Math.min(scrollable ? 260 : PANEL_MAX_WIDTH, view.width - 16);
  // 任务菜单保持适中固定宽度；独立提醒卡仍按自己的实测内容定位。
  const width = scrollable ? maxWidth : panel.width || maxWidth;
  // 左右位置同样定死：球在左半屏，面板从右边出来、左缘与球左缘对齐；
  // 球在右半屏，面板从左边出来、右缘与球右缘对齐。贴边放不下时才收进屏内。
  const onLeftHalf = ballPos.x + BALL_SIZE / 2 < view.width / 2;
  const aligned = onLeftHalf ? ballPos.x : ballPos.x + BALL_SIZE - width;
  // 夹回屏内时必须按**这一块自己的实际宽度**算：按上限 280 夹，窄面板（只两三条待办、
  // 或一句短回执）会被凭空往左拽几十 DIP，右半屏就出现"气泡/菜单的右缘对不到球右缘"
  // （作者 2026-09-23 实机指出；左半屏不走这道夹，所以只有右边错）。
  const left = Math.min(Math.max(aligned, 8), Math.max(8, view.width - width - 8));
  const belowSpace = Math.max(0, view.height - ballPos.y - BALL_SIZE - PANEL_GAP - 8);
  const aboveSpace = Math.max(0, ballPos.y - PANEL_GAP - 8);
  const below = scrollable
    ? panel.height <= belowSpace || (panel.height > aboveSpace && belowSpace >= aboveSpace)
    : ballPos.y + BALL_SIZE + PANEL_GAP + panel.height <= view.height;
  const box = { left, width: scrollable ? maxWidth : "fit-content" as const, maxWidth, position: "absolute" as const,
    ...(scrollable ? { maxHeight: below ? belowSpace : aboveSpace, overflowY: "auto" as const } : {}) };
  return below
    ? { ...box, top: ballPos.y + BALL_SIZE + PANEL_GAP }
    : { ...box, bottom: Math.max(view.height - ballPos.y + PANEL_GAP, 8) };
}
