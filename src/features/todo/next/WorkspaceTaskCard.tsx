/**
 * 任务卡：4173 的卡片结构（来源、日期、标题、备注、状态胶囊、动作区）。
 * 所有动作只向上抛事件，由页面调用正式控制器；这里不直接改任务。
 */
import { cloneElement, Fragment, isValidElement, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowsClockwise, Bell, CalendarBlank, Check, Clock, DotsThree, Paperclip, Prohibit, Tag, Trash } from "./icons";
import {StepIcon} from "./StepIcon";
import {repeatSummary} from "./repeatPresentation";
import { TaskRestoreIcon, TaskUrgentIcon,TaskNextIcon } from "../../../components/TaskActionIcons";
import {useTaskActionInput} from "../../../components/taskActionInput";
import { TaskStepRing } from "./TaskStepRing";
import { AttachmentKindIcon, attachmentFileKind } from "../attachmentKind";
import { FileImage } from "./fileKindIcons";
import { attachmentBadgeAction, formatAttachmentSize, isImageAttachmentPath, orderAttachmentPaths, splitAttachmentName } from "../attachmentFiles";
import { computeContextMenuBox, computeFloatingBox, type ContextMenuPoint } from "./floatingBox";
import XiaoMoFaceIcon from "../../settings/components/XiaoMoFaceIcon";
import type { AttachmentMeta } from "../../../contracts/todo";
import type { WorkspaceTask } from "./formalTodoAdapter";
import { useCardFileDrop } from "./cardFileDrop";
import { contextMenuTargetElement, hasRelatedTextSelection, isTextEditingTarget, shouldUseNativeContextMenu } from "../../../app/contextMenuPolicy";
import "./card-file-drop.css";
import './task-stage-label.css';
import {completionTimeLabel} from './completedHistoryPresentation';
import './completed-history.css';
import { getTaskMenuActions, selectTaskMenuActions, type TaskMenuAction } from "../taskMenuActions";

export type WorkspaceTaskAction = "start" | "complete" | "complete-now" | "reopen" | "stop" | "restore";

/** 保存和跨列移动共用定位反馈，停留后再由 CSS 淡出。 */
export const TASK_LOCATION_HIGHLIGHT_MS = 3200;

export interface WorkspaceTaskCardProps {
  task: WorkspaceTask;
  showStageLabel?:boolean;
  completedHistory?:boolean;
  /** 当前搜索词：命中的片段在卡片上高亮，让用户一眼看到"为什么这条被搜出来"。 */
  query?: string;
  /** 「接管搜索框」：这条是小沫按意思猜出来的，右上角挂一枚淡灰角标（仅小沫皮肤下会出现）。 */
  guessed?: boolean;
  categoryLabel: string;
  categoryColor: string;
  selected: boolean;
  busy: boolean;
  attachmentDropBusy?: boolean;
  highlighted?: boolean;
  /** 可选的总览拖动手柄；默认列表不显示，避免改变原有卡片布局。 */
  dragHandle?: ReactNode;
  onSelect(task: WorkspaceTask): void;
  onAction(task: WorkspaceTask, action: WorkspaceTaskAction): void;
  onToggleUrgent(task: WorkspaceTask): void | Promise<void>;
  /** 标记／取消「待回复」：只动标记，不改任务状态。 */
  onToggleWaiting(task: WorkspaceTask): void | Promise<void>;
  onDelete(task: WorkspaceTask): void;
  onOpenAttachment(path: string): void;
  /** 附件编号 → 原名／大小：浮层里要显示用户认得出的文件名，靠这张对照表。 */
  attachmentMeta?: Record<string, AttachmentMeta>;
  onShowReminder(task: WorkspaceTask, anchor?: DOMRect): void;
  onShowDue?(task: WorkspaceTask, anchor?: DOMRect): void;
  onShowSteps?(task: WorkspaceTask): void;
  onDropAttachments?(taskId: string, files: File[]): Promise<void>;
}

export type WorkspaceTaskMenuAction = TaskMenuAction;

/** 卡片悬停的「开始」按钮专用图标，取自用户提供的开始.svg。 */
function TaskStartIcon(): ReactElement {
  return (
    <svg width={12} height={12} viewBox="0 0 720 877" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M114.035709 861.561237a114.731104 114.731104 0 0 1-114.032943-114.032943V114.296382A113.567502 113.567502 0 0 1 171.05218 15.622979l548.289006 316.499596a113.800222 113.800222 0 0 1 0 197.346806L171.05218 845.968977a113.567502 113.567502 0 0 1-57.016471 15.59226z m0-779.845696a32.813561 32.813561 0 0 0-32.348121 32.580841v633.231912a32.813561 32.813561 0 0 0 32.348121 32.348121 31.88268 31.88268 0 0 0 16.29042-4.421686l548.289006-316.499596a32.580841 32.580841 0 0 0 0-56.31831L130.326129 86.137227a31.88268 31.88268 0 0 0-16.29042-4.421686z" />
    </svg>
  );
}

export function getWorkspaceTaskMenuActions(
  task: WorkspaceTask,
): WorkspaceTaskMenuAction[] {
  return getTaskMenuActions({status:task.status==="in-progress"?"in_progress":task.status,
    urgent:task.urgent,waiting:task.waiting,hasSteps:Boolean(task.task.steps?.some(step=>step.text.trim())),workflowInfo:task.workflowEnabled?task.workflowInfo:undefined});
}

function overviewDueLabel(label: string): string {
  const normalized = label.trim();
  if (/^(?:今日|今天)(?:交付|完成)?$/.test(normalized)) return "今天";
  if (/^明天(?:交付|完成)?$/.test(normalized)) return "明天";
  return normalized;
}

function compactReminderLabel(label: string): string {
  return label
    .replace(/(\d{1,2})月(\d{1,2})日/g, "$1/$2")
    .replace(/\s*提醒$/, "");
}

/** 放不下时的提醒短文案：只留日期（「10月29日 09:00 提醒」→「10/29」，改期的保留「改到」）。 */
export function reminderDateOnly(label: string): string {
  return compactReminderLabel(label).replace(/\s*\d{1,2}:\d{2}/, "");
}

/** 角标行最多压缩到第几级：1 提醒只留日期；2 待回复只留图标。交付日期永远完整显示。 */
const TASK_SIGNAL_MAX_COMPACT = 2;

/**
 * 角标行「放不下才压缩」：从完整开始，逐级收短，直到每个角标都能按原本宽度放下。
 * 判断依据是各角标自然宽度之和（scrollWidth 不受挤压影响）加间距，与「整行宽度 − 操作按钮 − 行间距」比较。
 * 不能用角标容器自己的宽度：宽面板下它按内容收缩，量出来永远等于当前内容，判断会自我循环。
 * 悬停操作按钮在行里一直占位，已扣在可用宽度里，悬停时不会再变。
 * 档位写在卡片的 data-signal-compact 上（React 不管理这个属性），CSS 据此切换文案。
 */
export function fitTaskSignals(card: HTMLElement, row: HTMLElement, signals: HTMLElement): number {
  for (let level = 0; level <= TASK_SIGNAL_MAX_COMPACT; level += 1) {
    if (level === 0) delete card.dataset.signalCompact;
    else card.dataset.signalCompact = String(level);
    if (taskSignalsFit(row, signals)) return level;
  }
  return TASK_SIGNAL_MAX_COMPACT;
}

function visibleChildren(element: HTMLElement): HTMLElement[] {
  return Array.from(element.children).filter((child): child is HTMLElement => child instanceof HTMLElement && child.getClientRects().length > 0);
}

function taskSignalsFit(row: HTMLElement, signals: HTMLElement): boolean {
  const pills = visibleChildren(signals);
  const pillGap = Number.parseFloat(getComputedStyle(signals).columnGap) || 0;
  const needed = pills.reduce((sum, pill) => sum + pill.scrollWidth, 0) + pillGap * Math.max(0, pills.length - 1);
  const others = visibleChildren(row).filter((child) => child !== signals);
  const rowGap = Number.parseFloat(getComputedStyle(row).columnGap) || 0;
  const available = row.clientWidth - others.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0) - rowGap * others.length;
  return needed <= available + 0.5;
}

/** 把文本里命中搜索词的部分包成 <mark>，其余原样输出；
    高亮只负责"指出为什么这条被搜出来"，不改动任何任务数据。 */
function highlightMatches(text: string, query?: string): ReactNode {
  const keyword = (query ?? "").trim();
  if (!keyword || !text) return text;
  const haystack = text.toLowerCase();
  const needle = keyword.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let key = 0;
  while (cursor < text.length) {
    const at = haystack.indexOf(needle, cursor);
    if (at < 0) break;
    if (at > cursor) parts.push(text.slice(cursor, at));
    parts.push(<mark className="search-hit" key={`hit-${key}`}>{text.slice(at, at + keyword.length)}</mark>);
    key += 1;
    cursor = at + keyword.length;
  }
  if (parts.length === 0) return text;
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

const menuIcons: Record<WorkspaceTaskMenuAction["id"], ReactElement> = {
  start: <span className="task-menu-start-icon"><TaskStartIcon/></span>,
  urgent: <TaskUrgentIcon />,
  waiting: <Tag size={16} />,
  stop: <Prohibit size={16} />,
  reopen: <TaskRestoreIcon />,
  restore: <TaskRestoreIcon />,
  complete: <Check size={16} />,
  "complete-now": <Check size={16} />,
  steps: <StepIcon size={16} />,
  delete: <Trash size={16} />,
};

/** 浮球与主卡使用同一份操作图标，不维护第二套映射。 */
export function TaskMenuActionIcon({action,next=false}:{action:WorkspaceTaskMenuAction["id"];next?:boolean}):ReactElement {return next?<TaskNextIcon/>:menuIcons[action];}

export function WorkspaceTaskCard({
  task,
  showStageLabel=false,
  completedHistory=false,
  query,
  guessed = false,
  categoryLabel,
  categoryColor,
  selected,
  busy: taskBusy,
  attachmentDropBusy = false,
  highlighted = false,
  dragHandle,
  onSelect,
  onAction,
  onToggleUrgent,
  onToggleWaiting,
  onDelete,
  onOpenAttachment,
  attachmentMeta,
  onShowReminder,
  onShowDue,
  onShowSteps,
  onDropAttachments,
}: WorkspaceTaskCardProps): ReactElement {
  useTaskActionInput();
  const fileDrop = useCardFileDrop({ taskId: task.id, busy: taskBusy || attachmentDropBusy, onDropAttachments });
  const busy = taskBusy || attachmentDropBusy || fileDrop.pending;
  const fileDropPending = Boolean(onDropAttachments) && (attachmentDropBusy || fileDrop.pending);
  /** 一张卡片同一时刻只容一个浮层：右下角的「…」菜单，或附件角标下面的附件列表。 */
  const [layer, setLayer] = useState<"menu" | "attachments" | null>(null);
  const [contextPoint,setContextPoint]=useState<ContextMenuPoint|null>(null);
  const menuSourceRef=useRef<HTMLElement|null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const floatingRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const attachmentTriggerRef = useRef<HTMLButtonElement>(null);
  const bottomRowRef = useRef<HTMLDivElement>(null);
  const [menuBox, setMenuBox] = useState<ReturnType<typeof computeFloatingBox>>(null);
  const menuOpen = layer === "menu";
  const attachmentsOpen = layer === "attachments";
  const toggleLayer = (next: "menu" | "attachments") => {
    if(busy) return;
    setContextPoint(null);
    if(next==="menu") menuSourceRef.current=triggerRef.current;
    setLayer((current) => (current === next ? null : next));
  };
  const hasOverviewActions = Boolean(dragHandle);
  const hasSteps = Boolean(task.task.steps?.some(step=>step.text.trim()));
  const fullMenuActions=getWorkspaceTaskMenuActions(task).filter(action=>action.id!=="steps"||onShowSteps);
  const dueLabel = hasOverviewActions ? overviewDueLabel(task.dueLabel) : task.dueLabel;
  const floatingStyle: CSSProperties = menuBox
    ? { top: menuBox.top, bottom: menuBox.bottom, left: menuBox.left, right: menuBox.right,
      maxHeight: menuBox.maxHeight, "--floating-max-width": `${menuBox.maxWidth}px` } as CSSProperties
    : { visibility: "hidden" };

  // 已搁置的任务在归档列表里，必须走 restore（把它搬回未开始）；
  // 只有已完成的任务才用 reopen（改状态即可）。两者写错会出现"点了没反应"。
  const basePrimary = task.status === "pending"
    ? { label: "开始", icon: <TaskStartIcon />, action: "start" as const }
    : task.status === "in-progress"
      ? { label: "完成", icon: <Check size={16} weight="bold" />, action: "complete" as const }
      : task.status === "stopped"
        ? { label: "撤回", icon: <TaskRestoreIcon size={15} />, action: "restore" as const }
        : { label: task.workflowInfo?.undoLabel??"撤回", icon: <TaskRestoreIcon size={15} />, action: "reopen" as const };
  const advancing=task.status==='pending'||task.status==='in-progress';
  const primary={...basePrimary,label:advancing?task.workflowInfo?.advanceLabel??basePrimary.label:basePrimary.label,icon:advancing&&task.workflowInfo?.advanceKind==='next'?<TaskNextIcon/>:basePrimary.icon};
  const inlineActions:WorkspaceTaskMenuAction['id'][]=[primary.action];
  if(task.workflowInfo?.canUndo&&task.status!=='completed'&&task.status!=='stopped')inlineActions.push('reopen');
  const menuActions=selectTaskMenuActions(fullMenuActions,contextPoint?'context':'more',inlineActions);

  // 角标行「放不下才压缩」：按实际宽度逐级收短，宽度变回来自动复原（见 fitTaskSignals）。
  useLayoutEffect(() => {
    const row = bottomRowRef.current;
    const card = row?.closest<HTMLElement>(".task-card");
    const signals = row?.querySelector<HTMLElement>(".task-signals");
    if (!row || !card || !signals) return undefined;
    const fit = () => fitTaskSignals(card, row, signals);
    fit();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    return () => observer.disconnect();
  }, [task.startLabel, task.dueLabel, dueLabel, task.waiting, task.reminderLabel, task.reminderSet, task.attachmentCount]);

  useLayoutEffect(() => {
    if (!layer) {
      setMenuBox(null);
      return undefined;
    }
    const isMenu = layer === "menu";
    // Portal先挂载但不显示，测量后在首帧绘制前定位。尺寸变化时重新测量避让。
    const anchorRect = () => (isMenu ? triggerRef : attachmentTriggerRef).current?.getBoundingClientRect();
    const update = () => {
      const menuRect=floatingRef.current?.getBoundingClientRect();
      const next = isMenu&&contextPoint?computeContextMenuBox(contextPoint,menuRect?.width??0,menuRect?.height??0):computeFloatingBox(anchorRect(), {
        gap: 7, maxHeight: isMenu ? 360 : 320, align: isMenu ? "end" : "start",
        floatingWidth: floatingRef.current?.getBoundingClientRect().width,
      });
      setMenuBox((current) => current && next
        && current.top === next.top && current.bottom === next.bottom
        && current.left === next.left && current.right === next.right
        && current.maxHeight === next.maxHeight && current.maxWidth === next.maxWidth
        ? current : next);
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (floatingRef.current) observer?.observe(floatingRef.current);
    window.addEventListener("resize", update);
    // 开菜单的点击可能已触发浏览器自动滚入可视区；忽略其延迟送达的scroll。
    const openedScrollPositions=new Map<EventTarget,{top:number;left:number}>();
    for(let parent=triggerRef.current?.parentElement;parent;parent=parent.parentElement)openedScrollPositions.set(parent,{top:parent.scrollTop,left:parent.scrollLeft});
    openedScrollPositions.set(document,{top:window.scrollY,left:window.scrollX});
    // 列表真正发生后续滚动才关闭菜单：菜单是挂在 body 上的浮层，
    // 跟着内容一起滚会显得它属于某一行，读起来很乱。
    const closeOnScroll = (event:Event) => {
      if(event.target instanceof Node&&floatingRef.current?.contains(event.target)) return;
      const opened=event.target&&openedScrollPositions.get(event.target);
      if(opened){
        const current=event.target instanceof Element?{top:event.target.scrollTop,left:event.target.scrollLeft}:{top:window.scrollY,left:window.scrollX};
        if(current.top===opened.top&&current.left===opened.left)return;
      }
      setLayer(null);
    };
    window.addEventListener("scroll", closeOnScroll, { passive: true,capture:true });
    return () => {
      window.removeEventListener("resize", update);
      observer?.disconnect();
      window.removeEventListener("scroll", closeOnScroll,true);
    };
  }, [layer,contextPoint]);

  useLayoutEffect(()=>{
    if(!menuOpen||!menuBox) return;
    floatingRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus({preventScroll:true});
  },[menuOpen,contextPoint,Boolean(menuBox)]);

  useEffect(()=>{if(busy&&layer)setLayer(null);},[busy,layer]);

  useEffect(() => {
    if (!layer) return undefined;
    function handlePointerDown(event: PointerEvent) {
      /* 菜单挂在 body 上，按类名排除它自身的内部点击。 */
      const target = event.target as HTMLElement | null;
      if (target?.closest?.(".task-menu")) return;
      // 角标和「…」都在浮层外面，但角标这一层要点它本身来收合：
      // 这里先关掉，后面的 click 又会把它打开，看着就像点了没反应。
      if (attachmentTriggerRef.current?.contains(target as Node)) return;
      if (!menuRef.current?.contains(event.target as Node)) setLayer(null);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setLayer(null);
      if(layer==="attachments") attachmentTriggerRef.current?.focus();
      else menuSourceRef.current?.focus();
    }
    function handleFocusIn(event:FocusEvent) {
      if(layer!=="menu") return;
      const target=event.target as Node|null;
      if(target===menuSourceRef.current||floatingRef.current?.contains(target)||menuRef.current?.contains(target)) return;
      setLayer(null);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin",handleFocusIn);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin",handleFocusIn);
    };
  }, [layer]);

  async function runMenuAction(action: WorkspaceTaskMenuAction) {
    if(busy) return;
    const { id } = action;
    const fromButton=menuSourceRef.current===triggerRef.current;
    setLayer(null);
    menuSourceRef.current?.focus({preventScroll:true});
    if (id === "delete") return onDelete(task);
    if (id === "steps") return onShowSteps?.(task);
    if (id === "urgent"||id === "waiting") {
      await (id==="urgent"?onToggleUrgent(task):onToggleWaiting(task));
      // 加急或待回复分组会重新挂载卡片；只在焦点随旧节点消失时恢复，避免抢走用户的新焦点。
      if(document.activeElement===document.body) {
        const card=Array.from(document.querySelectorAll<HTMLElement>('.task-card[data-task-id]')).find(element=>element.dataset.taskId===task.id);
        (fromButton?card?.querySelector<HTMLElement>('.task-more-trigger'):card)?.focus({preventScroll:true});
      }
      return;
    }
    return onAction(task, id);
  }

  function selectFromCard(event: React.MouseEvent<HTMLElement>) {
    if(busy) return;
    if (isTextEditingTarget(event.target) || hasRelatedTextSelection(event, "target")) return;
    if (contextMenuTargetElement(event.target)?.closest("button, a, input, textarea, select, .task-menu")) return;
    onSelect(task);
  }

  function selectFromKeyboard(event: React.KeyboardEvent<HTMLElement>) {
    if (event.target !== event.currentTarget) return;
    if(event.key==="ContextMenu"||(event.shiftKey&&event.key==="F10")) {
      if (shouldUseNativeContextMenu(event, "keyboard")) return;
      event.preventDefault();
      if(busy) return;
      const rect=event.currentTarget.getBoundingClientRect();
      menuSourceRef.current=event.currentTarget;
      setContextPoint({x:rect.left+12,y:rect.top+Math.min(32,rect.height)});
      setLayer("menu");
      return;
    }
    if (!["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    if(busy) return;
    onSelect(task);
  }

  function blockBusyInteraction(event: { preventDefault(): void; stopPropagation(): void }) {
    if(!busy) return;
    event.preventDefault();
    event.stopPropagation();
  }

  function openContextMenu(event: React.MouseEvent<HTMLElement>) {
    if (shouldUseNativeContextMenu(event)) return;
    event.preventDefault();event.stopPropagation();
    if(busy) return;
    menuSourceRef.current=event.currentTarget;
    setContextPoint({x:event.clientX,y:event.clientY});
    setLayer("menu");
  }

  function navigateMenu(event: React.KeyboardEvent<HTMLDivElement>) {
    if(event.key==="Tab") {
      event.preventDefault();setLayer(null);menuSourceRef.current?.focus();return;
    }
    if(!["ArrowUp","ArrowDown","Home","End"].includes(event.key)) return;
    event.preventDefault();
    const items=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'));
    if(!items.length) return;
    const index=items.indexOf(document.activeElement as HTMLElement);
    const next=event.key==="Home"?0:event.key==="End"?items.length-1:(index+(event.key==="ArrowUp"?-1:1)+items.length)%items.length;
    items[next]?.focus();
  }

  const urgentBadge = task.urgent
    ? (
        <button
          className="task-urgent-badge as-button"
          type="button"
          aria-label="取消加急"
          title="加急，点击取消"
          disabled={busy}
          onClick={(event) => {
            event.stopPropagation();
            if(busy) return;
            onToggleUrgent(task);
          }}
        >
          <TaskUrgentIcon />
        </button>
      )
    : null;

  const title = <h2>{highlightMatches(task.title, query)}</h2>;
  const stepRing = hasSteps && onShowSteps ? <TaskStepRing steps={task.task.steps ?? []} title={task.title} disabled={busy} onClick={()=>{if(!busy)onShowSteps(task);}}/> : null;
  const effectiveDragHandle = isValidElement<{ disabled?: boolean }>(dragHandle) && dragHandle.type === "button"
    ? cloneElement(dragHandle, { disabled: busy || dragHandle.props.disabled }) : dragHandle;
  const stageLabel=task.status==='stopped'?'已搁置':task.workflowInfo?.label??(task.status==='pending'?'未开始':task.status==='completed'?'已完成':'进行中');
  const source = (
    <div className="task-meta">
      {task.source ? <span className="task-source">{highlightMatches(task.source, query)}</span> : null}
      {showStageLabel&&<span className="task-stage-label" aria-label={`当前状态：${stageLabel}`} title={stageLabel}>{stageLabel}</span>}
    </div>
  );

  return (
    <article
      className={`task-card status-${task.status} tone-${task.dueTone} ${hasSteps ? "has-steps" : ""} ${hasOverviewActions ? "has-overview-top-actions" : ""} ${selected ? "is-selected" : ""} ${busy ? "is-busy" : ""} ${highlighted ? "is-location-highlighted" : ""}${completedHistory?' completed-history-card':''}${menuOpen?' is-menu-open':''}${fileDrop.active ? " is-file-drop-active" : ""}${fileDropPending ? " is-file-drop-pending" : ""}`}
      tabIndex={0}
      data-task-id={task.id}
      aria-label={task.title}
      aria-disabled={busy || undefined}
      onClickCapture={blockBusyInteraction}
      onPointerDownCapture={blockBusyInteraction}
      onClick={selectFromCard}
      onKeyDown={selectFromKeyboard}
      onContextMenu={openContextMenu}
      {...fileDrop.handlers}
    >
      {(fileDrop.active || fileDropPending) && <div className="task-file-drop-feedback" role="status" aria-live="polite">
        <Paperclip size={18} />
        <span>{fileDropPending ? "正在添加附件…" : "添加附件到该任务"}</span>
      </div>}
      {!hasOverviewActions && (stepRing ? <div className="ordinary-task-top-actions">{stepRing}{urgentBadge}</div> : urgentBadge)}
      {/* 「接管搜索框」：小沫按意思猜出来的条目在右上角挂一枚淡灰沫脸角标；
          同一条既是加急又是猜的时让开加急标（is-after-urgent）。悬停提示「小沫觉得是这条」。 */}
      {guessed && (
        <span
          className={`task-guess-badge${task.urgent ? " is-after-urgent" : ""}`}
          role="img"
          title="小沫觉得是这条"
          aria-label="小沫觉得是这条"
        >
          <XiaoMoFaceIcon />
        </span>
      )}
      {/* 竖条只表达「属于哪个分类」；未分类没有可表达的信息，不画，免得每张卡多一条无意义的线。 */}
      {task.category && (
        <span
          className="task-category-bar"
          style={{ "--category-color": categoryColor } as CSSProperties}
          title={categoryLabel}
          aria-label={categoryLabel}
        />
      )}
      <div className="task-card-content">
        {hasOverviewActions ? (
          <>
            <div className="overview-card-heading">
              <div className="task-top-actions" aria-label="卡片标记与拖动">
                {stepRing}
                {urgentBadge}
                <span className="task-drag-handle-slot">{effectiveDragHandle}</span>
              </div>
              <div className="overview-card-heading-text">{task.source ? source : title}</div>
            </div>
            {task.source && title}
          </>
        ) : <>{source}{title}</>}
        {/* 备注不挂悬停全文：系统原生提示框又大又方，满屏飘起来像噪点；看全文进编辑页。
            卡片上只保留日期、提醒、附件这类角标的说明性提示。 */}
        {task.note && <p className="task-note">{highlightMatches(task.note, query)}</p>}
        <div className="task-bottom-row" ref={bottomRowRef}>
          <div className="task-signals">
            {completedHistory&&<span className="completion-time" title={task.completedAt&&Number.isFinite(Date.parse(task.completedAt))?new Date(task.completedAt).toLocaleString('zh-CN',{hour12:false}):'旧记录未保存完成时间'}><Clock size={13}/><span>{completionTimeLabel(task.completedAt)}</span></span>}
            {!completedHistory&&task.startLabel && (
              <span
                className={`due-pill ${task.startTone} is-start`}
                title={`开始日期：${task.startLabel}`}
                aria-label={`开始日期：${task.startLabel}`}
              >
                <CalendarBlank size={15} />
                <span className="overview-signal-text">{task.startLabel}</span>
              </span>
            )}
            {!completedHistory&&task.dueLabel && (
              <button
                type="button"
                className={`due-pill ${task.dueTone} as-button`}
                disabled={busy || !onShowDue}
                title={`点击修改交付日期 · ${task.dueLabel}${task.task.repeat?` · ${repeatSummary(task.task.repeat)}`:""}`}
                aria-label={`修改交付日期：${task.dueLabel}${task.task.repeat?` · ${repeatSummary(task.task.repeat)}`:""}`}
                onClick={event => { event.stopPropagation(); if (!busy) onShowDue?.(task, event.currentTarget.getBoundingClientRect()); }}
              >
                <CalendarBlank size={15} />
                <span className="overview-signal-text">{dueLabel}</span>
                {task.task.repeat&&<ArrowsClockwise size={13}/>}
              </button>
            )}
            {!completedHistory&&task.waiting && (
              <span className="due-pill is-waiting" title="已交出去，等对方回复" aria-label="待回复">
                <Tag size={15} />
                <span className="overview-signal-text">待回复</span>
              </span>
            )}
            {!completedHistory&&task.reminderLabel && (
              <button
                className="due-pill is-reminder as-button"
                type="button"
                aria-label={`提醒：${task.reminderLabel}`}
                disabled={busy}
                // 窄面板可能只显示日期，所以悬停提示里带上完整时间。
                title={
                  task.reminderSnoozedFrom
                    ? `${task.reminderLabel}（原定 ${task.reminderSnoozedFrom}，你改到了这时）`
                    : `${task.reminderLabel} · 点击修改提醒时间`
                }
                onClick={(event) => {
                  event.stopPropagation();
                  if(busy) return;
                  onShowReminder(task, event.currentTarget.getBoundingClientRect());
                }}
              >
                <Bell size={15} />
                <span className="overview-signal-text reminder-label-full">{task.reminderLabel}</span>
                <span className="overview-signal-text reminder-label-compact">{compactReminderLabel(task.reminderLabel)}</span>
                <span className="overview-signal-text reminder-label-date">{reminderDateOnly(task.reminderLabel)}</span>
              </button>
            )}
            {!completedHistory&&!task.reminderLabel && task.reminderSet && (
              <button
                className="due-pill is-reminder-past as-button"
                type="button"
                aria-label="提醒时间已过，点击修改时间"
                title="你设的提醒时间已经过了，点击改时间"
                disabled={busy}
                onClick={(event) => {
                  event.stopPropagation();
                  if(busy) return;
                  onShowReminder(task, event.currentTarget.getBoundingClientRect());
                }}
              >
                <Bell size={15} />
              </button>
            )}
            {task.attachmentCount > 0 && (
              <button
                ref={attachmentTriggerRef}
                className={`due-pill is-quiet as-button is-attachment ${attachmentsOpen ? "is-active" : ""}`}
                type="button"
                aria-label={`查看 ${task.attachmentCount} 个附件`}
                title={`查看 ${task.attachmentCount} 个附件`}
                disabled={busy}
                aria-haspopup={task.attachmentCount > 1 ? "menu" : undefined}
                aria-expanded={task.attachmentCount > 1 ? attachmentsOpen : undefined}
                aria-controls={task.attachmentCount > 1 ? `attachment-menu-${task.id}` : undefined}
                onClick={(event) => {
                  event.stopPropagation();
                  if(busy) return;
                  const action = attachmentBadgeAction(task.attachmentPaths);
                  // 只有一个附件时没有第二个可选，直接开；两个以上交给用户挑，
                  // 不再替他猜（以前固定开数组第一个，也就是最早添加的那一个）。
                  if (action.kind === "open") {
                    onOpenAttachment(action.path);
                    return;
                  }
                  toggleLayer("attachments");
                }}
              >
                <Paperclip size={15} />
                <span className="pill-text-full">{task.attachmentCount} 个附件</span>
                <span className="pill-text-short">{task.attachmentCount}</span>
              </button>
            )}
            {attachmentsOpen && createPortal(
              <div className="pometodo-portal">
                <div
                  className="task-menu task-attachment-menu"
                  ref={floatingRef}
                  id={`attachment-menu-${task.id}`}
                  role="menu"
                  aria-label="选择要打开的附件"
                  style={floatingStyle}
                  onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
                >
                  {orderAttachmentPaths(task.attachmentPaths).map((path) => {
                    const meta = attachmentMeta?.[path];
                    const label = meta?.name ?? path;
                    const { base, extension } = splitAttachmentName(label);
                    return (
                      <button
                        className="task-menu-item attachment-menu-item"
                        key={path}
                        type="button"
                        role="menuitem"
                        title={label}
                        disabled={busy}
                        onClick={() => { if(busy)return; setLayer(null); onOpenAttachment(path); }}
                      >
                        {/* 图片按落盘编号认（都转成了 .png），文件按原名认：
                            对照表里存的是用户当初那个名字，扩展名可能和图片不是一回事。
                            图标沿用编辑表单附件栏那套类，两处颜色和形状必然一致。 */}
                        <span className={`attachment-file-icon ${isImageAttachmentPath(path) ? "" : `kind-${attachmentFileKind(label)}`}`} aria-hidden="true">
                          {isImageAttachmentPath(path) ? <FileImage size={16} /> : <AttachmentKindIcon name={label} size={16} />}
                        </span>
                        {/* 主体可以裁、扩展名钉住不裁：长名掐断后仍然认得出是什么文件。 */}
                        <span className="attachment-menu-name">
                          <span className="attachment-menu-base">{base}</span>
                          {extension && <span className="attachment-menu-ext">{extension}</span>}
                        </span>
                        {meta?.size ? <span className="attachment-menu-size">{formatAttachmentSize(meta.size)}</span> : null}
                      </button>
                    );
                  })}
                </div>
              </div>,
              document.body,
            )}
          </div>
          <div className="task-actions" aria-label="任务操作">
            <div className="task-primary-actions">
              {task.workflowInfo?.canUndo&&task.status!=='completed'&&task.status!=='stopped'?<button type="button" className="secondary-action" aria-label={task.workflowInfo?.undoLabel??"撤回"} title={task.workflowInfo?.undoTitle??"撤回"} disabled={busy} onClick={()=>{if(!busy)onAction(task,'reopen');}}><TaskRestoreIcon size={15}/></button>:null}
              <button
                type="button"
                className={`secondary-action${primary.action === "complete"&&task.workflowInfo?.advanceKind!=='next' ? " is-complete-action" : ""}`}
                aria-label={primary.label}
                title={primary.action==='reopen'?task.workflowInfo?.undoTitle??primary.label:primary.action==='start'||primary.action==='complete'?task.workflowInfo?.advanceTitle??primary.label:primary.label}
                disabled={busy}
                onClick={() => { if(!busy)onAction(task, primary.action); }}
              >
                {primary.icon}
                <span className="action-label">{primary.label}</span>
              </button>
            </div>
            <div className="task-menu-wrap" ref={menuRef}>
              <button
                ref={triggerRef}
                type="button"
                className={`icon-action task-more-trigger ${menuOpen ? "is-active" : ""}`}
                aria-label={`打开${task.title}的更多操作`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-controls={`task-menu-${task.id}`}
                disabled={busy}
                onClick={() => toggleLayer("menu")}
              >
                <DotsThree size={19} weight="bold" />
              </button>
              {menuOpen && createPortal(
                <div className="pometodo-portal">
                  <div
                    className="task-menu task-action-menu"
                    ref={floatingRef}
                    id={`task-menu-${task.id}`}
                    role="menu"
                    aria-label="更多任务操作"
                    style={floatingStyle}
                    onKeyDown={navigateMenu}
                    onContextMenu={event=>{event.preventDefault();event.stopPropagation();}}
                  >
                    {menuActions.map((action,index) => (
                      <Fragment key={action.id}>
                        {action.danger && index>0 && <span className="task-menu-separator" aria-hidden="true" />}
                        <button
                          className={`task-menu-item ${action.danger ? "is-danger" : ""}`}
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          title={action.title}
                          disabled={busy}
                          onClick={() => runMenuAction(action)}
                        >
                          <TaskMenuActionIcon action={action.id} next={action.icon==='next'}/>
                          <span>{action.label}</span>
                        </button>
                      </Fragment>
                    ))}
                  </div>
                </div>,
                document.body,
              )}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}
