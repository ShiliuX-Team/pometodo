/**
 * 编辑页：快捷面板的新增页与工作台的完整编辑共用一套字段与样式。
 *
 * 字段只写正式 TodoDraft：来源(customerName)、任务内容、备注、接收时间、
 * 交付日期与时间、重复计划、开始日期与时间、单条提醒、附件。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { useCloseOnOutside } from "./useCloseOnOutside";
import {
  Alarm,
  ArrowsClockwise,
  ArrowsLeftRight,
  CalendarBlank,
  CaretDown,
  Check,
  CheckCircle,
  Info,
  Paperclip,
  Plus,
  Sparkle,
  UploadSimple,
  X,
} from "./icons";
import type { WorkspaceSource } from "./WorkspaceSidebar";
import { SourceField } from "./SourceField";
import { getReminderPresentation } from "./reminderPresentation";
import { fitEditorReminder } from "./editorFeedback";
import { readEditorDateOverflow } from "./editorDateOverflow";
import { resizeTextareaToContent } from "./textareaSizing";
export { resizeTextareaToContent } from "./textareaSizing";
import { formatAttachmentSize, isImageAttachmentPath, splitAttachmentName } from "../attachmentFiles";
import { categoryKey } from "../todoModel";
import { AttachmentKindIcon, attachmentFileKind } from "../attachmentKind";
import { smartRecognitionRowText, type SmartRecognitionResult } from "../recognitionStatus";
import type { AttachmentMeta, TodoStep, RepeatRule } from "../../../contracts/todo";
import "./workspace-extra.css";
// 与上面的样式表成对：顶部渐隐的 --scroll-fade-top 由它按真实滚动距离写入。
import "./scrollFade";
import { QuickEditorToolbar } from "./WorkspaceToolbar";
import { EditorDateDialog } from "./EditorDateDialog";
import { repeatDateLabel, repeatSummary } from "./repeatPresentation";
import { StepIcon } from "./StepIcon";
import "./editor-date.css";

export type SmartStage = "idle" | "processing" | "complete" | "error";

/** 「9月20日 14:00」——提醒弹窗里那句"这次会响"用的时刻写法。 */
function formatMoment(date: Date): string {
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hour}:${minute}`;
}

/** 用户点过「稍后再提醒」时，真正会响的时间晚于他设的那条规则；两者不同就要说明一次。
    面板里回填的是规则，不说的话用户会以为弹窗里的时间才是要响的那个。
    只说还没到的时间：那个点已经过去的话"这次会响"就成了假话，而响没响我们本来就不该替系统担保。 */
export function getReminderSnoozeNote(setAt: string, effectiveAt?: string | null, now: number = Date.now()): string {
  const setMs = setAt ? Date.parse(setAt) : Number.NaN;
  const effectiveMs = effectiveAt ? Date.parse(effectiveAt) : Number.NaN;
  if (!Number.isFinite(setMs) || !Number.isFinite(effectiveMs) || effectiveMs === setMs) return "";
  if (effectiveMs <= now) return "";
  return `这次会响：${formatMoment(new Date(effectiveMs))}（你点了「稍后再提醒」）`;
}

export interface WorkspaceDraft {
  steps?: TodoStep[];
  repeat?: RepeatRule | null;
  completedStepId?: string | null;
  customerName: string;
  /** 任务分类，与来源独立；空表示未分类。 */
  category: string;
  title: string;
  note: string;
  /** 表单显示值 YYYY-MM-DD。 */
  receivedAt: string;
  /** 开始日期与时间；与交付时间独立。 */
  startDate: string;
  startTime: string;
  dueDate: string;
  /** 交付时间 HH:MM；为空表示当天 00:00。 */
  dueTime: string;
  /** 单条提醒，表单显示值 YYYY-MM-DDTHH:MM；为空表示不提醒。 */
  reminderAt: string;
  attachmentPaths: string[];
}

export interface WorkspaceEditorProps {
  /** quick：快捷面板的轻量新增页；full：工作台完整编辑。 */
  variant: "quick" | "full";
  editing: boolean;
  draft: WorkspaceDraft;
  /** 会话开始时的原稿，由页面持有；编辑器换形态重挂载时也不能重置。 */
  originalDraft: WorkspaceDraft | null;
  titleError: boolean;
  saving: boolean;
  addingAttachment: boolean;
  smartStage: SmartStage;
  smartArrangeAvailable: boolean;
  smartLabel: string;
  /** 整理完成横幅尾部的「还剩 N 次 · 续费」，官方扩展给出；为空时横幅保持原样。 */
  arrangedRenewal?: ReactNode;
  /** 最近一次整理的实际结果；附件保存成功不等于已生成待办。 */
  smartRecognitionResult?: SmartRecognitionResult | null;
  /** 最近一次操作新添的附件数；缺省时兼容直接渲染编辑器的预览测试。 */
  smartRecognitionAttachmentCount?: number;
  thumbnails: Record<string, string>;
  /** 附件编号 → 原名／大小：非图片附件靠它显示用户认得出的文件名。 */
  attachmentMeta?: Record<string, AttachmentMeta>;
  sources: WorkspaceSource[];
  /** 已有分类（含色值），来自任务数据与默认项。 */
  categories: WorkspaceCategory[];
  /** 设置里的快捷交付日期选项；缺省使用原型的一组。 */
  quickDueOptions?: QuickDueOption[];
  onChange(field: keyof WorkspaceDraft, value: string | string[] | RepeatRule | null): void;
  onSave(): void;
  onCancel(): void;
  onOpenFullEditor(): void;
  onStartSmartArrange(): void;
  onRetrySmartArrange(): void;
  onPasteScreenshot(): void;
  onAddAttachments(files: File[]): void;
  onRemoveAttachment(path: string): void;
  onArchive?(): void;
  onDelete?(): void;
  /** 用系统里对应的程序打开附件（图片走看图，PDF／文档交给各自的默认应用）。 */
  onOpenAttachment?(path: string): void;
  /** 官方渠道的账号面板（扫码体验智能整理）；没有该渠道时为 null。 */
  accountPanel?: ReactNode;
  /** 递增的请求号：从卡片的提醒标签进来时，挂载后直接把提醒设置弹窗打开。 */
  remindRequest?: number;
  /** 这条提醒当前真正会响的时间；用户点过「稍后再提醒」时它会晚于 draft.reminderAt。 */
  reminderNextAt?: string | null;
  /** 底部短暂提示：切换「交付／开始」时说一句现在填的是哪个字段。 */
  onNotice?(text: string): void;
  onOpenSteps?(): void;
}

function toDateInput(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** 日期快捷项来自设置里的「快捷交付日期」，缺省与 4173 的今天／明天／后天／+3 天／+7 天一致。 */
/** 分类候选项：与 4173 一样带颜色圆点。 */
export interface WorkspaceCategory {
  id: string;
  label: string;
  color: string;
}

export interface QuickDueOption {
  label: string;
  days: number;
}

const DEFAULT_QUICK_DUE_OPTIONS: QuickDueOption[] = [
  { label: "今天", days: 0 },
  { label: "明天", days: 1 },
  { label: "后天", days: 2 },
  { label: "+3天", days: 3 },
  { label: "+7天", days: 7 },
];

/** 极窄快捷面板行内保留的快捷日期个数；其余（默认「+3天」「+7天」）搬进日历弹窗。 */
export const NARROW_INLINE_CHIPS = 3;
/** 与下面样式表里的断点一致：快捷面板宽度到这里，行内五个快捷日期就放不下了。 */
export const NARROW_DATE_CHIPS_MAX_WIDTH = 360;

function quickDateChips(options: QuickDueOption[]): { label: string; value: string }[] {
  const today = new Date();
  const at = (offset: number) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
    return toDateInput(date);
  };
  return options.map((option) => ({ label: option.label, value: at(option.days) }));
}


export function WorkspaceEditor(props: WorkspaceEditorProps): ReactElement {
  const {
    variant,
    editing,
    draft,
    originalDraft,
    titleError,
    saving,
    addingAttachment,
    smartStage,
    smartArrangeAvailable,
    smartLabel,
    arrangedRenewal,
    smartRecognitionResult,
    smartRecognitionAttachmentCount,
    thumbnails,
    attachmentMeta,
    sources,
    categories,
    quickDueOptions,
    onChange,
    onSave,
    onCancel,
    onStartSmartArrange,
    onRetrySmartArrange,
    onPasteScreenshot,
    onAddAttachments,
    onRemoveAttachment,
    onArchive,
    onDelete,
    onOpenAttachment,
    accountPanel,
    remindRequest,
    reminderNextAt,
    onNotice,
  } = props;
  const quick = variant === "quick";
  const stepCount = (draft.steps ?? []).filter(step => step.text.trim()).length;
  const macos = typeof document !== "undefined" && document.documentElement.dataset.platform === "macos";
  const pageRef = useRef<HTMLElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const dateControlsRef = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);
  const [dropActive, setDropActive] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  /** 日期快捷项作用于哪一个真实字段：开始时间或交付时间。 */
  // 只有开始日期时，重新打开任务应回到那个真实字段；有交付日期时仍以交付为默认视图。
  const [dateIntent, setDateIntent] = useState<"start" | "due">(() =>
    draft.startDate && !draft.dueDate ? "start" : "due",
  );

  // 快捷面板与工作台共用同一套字段与交互（作者要求：界面保持一致，不做形态差异），
  // 有需要再为真正的差异化功能单独加样式。
  const dateValue = dateIntent === "start" ? draft.startDate : draft.dueDate;
  const reminderSnoozeNote = getReminderSnoozeNote(draft.reminderAt, reminderNextAt);
  const reminder = getReminderPresentation(draft.reminderAt);
  // 日期的"时刻"和日期本身是两个字段：不设就是没有具体时刻（卡片只显示日期），
  // 设了才算"这个点要交付"。不设时给默认值，等于替用户编了一个他看不见的时间。
  const dateTimeField = dateIntent === "start" ? "startTime" : "dueTime";
  const dateTimeValue = dateIntent === "start" ? draft.startTime : draft.dueTime;
  const dateChips = quickDateChips(quickDueOptions?.length ? quickDueOptions : DEFAULT_QUICK_DUE_OPTIONS);
  const [dateOverflowIndices, setDateOverflowIndices] = useState<number[]>([]);
  const overflowDates = dateValue ? dateChips : dateChips.filter((_, index) => dateOverflowIndices.includes(index));
  const selectedCategoryKey = categoryKey(draft.category);
  const selectedCategory = categories.find((item) => categoryKey(item.id) === selectedCategoryKey)
    ?? categories.find((item) => item.id === "");
  const attachments = draft.attachmentPaths;

  useLayoutEffect(()=>{
    const row=dateControlsRef.current;if(!row)return;
    const fit=()=>{
      fitEditorReminder(row);
      const next=readEditorDateOverflow(row,dateChips.length,Boolean(dateValue));
      setDateOverflowIndices(current=>current.length===next.length&&current.every((value,index)=>value===next[index])?current:next);
    };
    fit();
    const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(fit):null;
    observer?.observe(row);
    const tools=row.querySelector<HTMLElement>(".quick-date-tools");if(tools)observer?.observe(tools);
    window.addEventListener("resize",fit);
    document.fonts?.addEventListener("loadingdone",fit);
    return()=>{observer?.disconnect();window.removeEventListener("resize",fit);document.fonts?.removeEventListener("loadingdone",fit);};
  },[dateValue,dateTimeValue,reminder?.summary,draft.repeat,quickDueOptions,quick]);

  useLayoutEffect(() => {
    const textarea = titleRef.current;
    if (textarea) resizeTextareaToContent(textarea);
  }, [draft.title]);

  useLayoutEffect(() => {
    const textarea = noteRef.current;
    if (textarea) resizeTextareaToContent(textarea);
  }, [draft.note]);
  // 图片看内容（缩略图），其它格式靠名字认（类型图标 + 文件名 + 大小）。
  const imageAttachments = attachments.filter(isImageAttachmentPath);
  const fileAttachments = attachments.filter((path) => !isImageAttachmentPath(path));
  const canSave = Boolean(draft.title.trim());
  // 故意不在打开「新增」时把光标塞进任务内容框：一旦聚焦，Ctrl+V 就成了往框里粘字，
  // 智能整理永远轮不到。要一键整理就别碰输入框；想手动粘内容，点进框里再粘——两条路各走各的。

  // 从卡片上的提醒标签进来：用户点的就是提醒，直接把设置弹窗打开，不必再找一次时钟图标。
  const handledRemindRef = useRef(0);
  useEffect(() => {
    if (!remindRequest || handledRemindRef.current === remindRequest) return;
    handledRemindRef.current = remindRequest;
    setReminderOpen(true);
  }, [remindRequest]);

  const dirty = editing && originalDraft !== null && JSON.stringify(draft) !== JSON.stringify(originalDraft);

  useEffect(() => {
    // 只将工作台「未改动的已有任务」的外点视为取消；新增、写入中和弹层操作不丢草稿。
    if (quick || !editing || dirty || !originalDraft
      || saving || addingAttachment || smartStage === "processing"
      || dateOpen || reminderOpen || sourceOpen || categoryOpen) return;
    const dismissUnchanged = (event: PointerEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const panel = pageRef.current?.closest(".task-detail-panel") ?? pageRef.current;
      if (panel?.contains(target) || target.closest("[data-editor-overlay], .date-dialog-mask")) return;
      onCancel();
    };
    document.addEventListener("pointerdown", dismissUnchanged);
    return () => document.removeEventListener("pointerdown", dismissUnchanged);
  }, [quick, editing, dirty, originalDraft, saving, addingAttachment, smartStage, dateOpen, reminderOpen, sourceOpen, categoryOpen, onCancel]);
  // 按钮是否进入「可保存」状态：编辑看有没有改过，新增看有没有填内容。
  const actionReady = editing ? dirty : canSave;
  const actionLabel = titleError ? "请填写内容" : "输入内容";
  // 标题与工作台标题同一字号字重；选了分类时把分类名带进文案。
  // 编辑已有任务时不再写「编辑任务」四个字，下面就是这条任务的真实内容。
  const editorTitle = editing
    ? "编辑"
    : draft.category
      ? `新增${selectedCategory?.label ?? ""}待办`
      : "新增待办";

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        onSave();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onSave]);


  // 来源浮层由 SourceField 同时检查输入框和 portal；分类保留原有关闭行为。
  const categoryFieldRef = useRef<HTMLDivElement>(null);
  const closeCategory = useCallback(() => setCategoryOpen(false), []);
  useCloseOnOutside(categoryOpen, categoryFieldRef, closeCategory);

  function hasFiles(event: React.DragEvent) {
    return Array.from(event.dataTransfer?.types ?? []).includes("Files");
  }

  function handleFilePicked(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    if (files.length) onAddAttachments(files);
    event.target.value = "";
  }

  function smartActionText(): string {
    // 未开通时只写「开启智能整理」：原长句在 400px 快捷面板里会贴住右侧 Ctrl V 键帽。
    if (smartStage === "idle") return smartArrangeAvailable ? "从剪贴板智能整理" : "开启智能整理";
    if (smartStage === "processing") return "正在整理…";
    if (smartStage === "error") return "整理未完成，稍后可重试";
    const result = smartRecognitionRowText(smartRecognitionResult, smartRecognitionAttachmentCount ?? attachments.length, smartLabel);
    return smartRecognitionResult === "task" ? result : `${result}，重试整理`;
  }

  function handleSmartAction() {
    if (!smartArrangeAvailable) return onStartSmartArrange();
    if (smartStage === "error") return onRetrySmartArrange();
    if (smartStage === "complete") return smartRecognitionResult === "task" ? undefined : onRetrySmartArrange();
    return onPasteScreenshot();
  }

  const smartIcon = smartStage === "processing"
    ? <ArrowsClockwise className="spin" size={16} />
    : smartStage === "complete"
      ? smartRecognitionResult === "task" ? <CheckCircle size={16} /> : <Info size={16} />
      : <Sparkle size={16} />;
  const smartActionClass = smartStage === "complete"
    ? smartRecognitionResult === "task" ? "is-on" : "is-status"
    : smartStage === "error" ? "is-error" : smartStage === "processing" ? "is-on" : "";
  const smartRowBody = (
    <>
      <span className="smart-row-icon">{smartIcon}</span>
      <span className="smart-row-text">{smartActionText()}</span>
    </>
  );

  return (
    <main
      ref={pageRef}
      className={`mode-page add-page ${quick ? "quick-editor" : ""} ${dropActive ? "is-drop-active" : ""}`}
      onDragEnter={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDropActive(true);
      }}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDropActive(true);
      }}
      onDragLeave={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDropActive(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDropActive(false);
        onAddAttachments(Array.from(event.dataTransfer?.files ?? []));
      }}
    >
      <QuickEditorToolbar
        editable={actionReady}
        editing={editing}
        onCancel={onCancel}
        onSave={onSave}
        onBlockedSave={() => {
          // 新增时还没填内容：走正常保存校验，内容框标红并提示「请填写任务内容」。
          // 不把光标塞进内容框：那样 Ctrl+V 会变成往框里粘字，智能整理就轮不到了（见「打开新增不抢焦点」）。
          // 编辑已有任务但没改动：没有可保存的东西，什么都不做。
          if (!editing) onSave();
        }}
      />
      <div className="editor-scroll">
      <form
        className="task-form editor-form-layout"
        id="task-editor-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        {editing ? (
          <p className="smart-row is-hint">粘贴内容将补充添加到附件</p>
        ) : smartStage === "complete" && smartRecognitionResult === "task" ? (
          <div className={`smart-row ${smartActionClass}`} role="status">{smartRowBody}{arrangedRenewal}</div>
        ) : (
          <button
            className={`smart-row ${smartActionClass}`}
            type="button"
            aria-keyshortcuts={smartStage === "complete" ? undefined : macos ? "Meta+V" : "Control+V"}
            onClick={handleSmartAction}
          >
            {smartRowBody}
            {smartStage !== "complete" && <span className="smart-row-keys" aria-hidden="true">
              <kbd className="shortcut-key">{macos ? "⌘" : "Ctrl"}</kbd>
              <kbd className="shortcut-key">V</kbd>
            </span>}
          </button>
        )}
        <div className="form-section">
          <div className="form-label-row editor-task-heading"><label className="form-label" htmlFor="task-title">任务内容</label>{props.onOpenSteps&&<button type="button" className={`editor-steps-trigger${stepCount?" has-steps":""}`} aria-label={stepCount?`${stepCount}步`:"步骤"} title={stepCount?`已设置${stepCount}个步骤，点击编辑`:"步骤"} disabled={saving} onClick={props.onOpenSteps}><StepIcon/>{stepCount>0&&<span>{stepCount}步</span>}</button>}</div>
          <div className={`task-textarea-wrap ${quick ? "quick-task-input-wrap" : ""}`}>
            <textarea
              id="task-title"
              ref={titleRef}
              className={titleError ? "has-error" : ""}
              rows={2}
              value={draft.title}
              onChange={(event) => onChange("title", event.target.value)}
              placeholder="要完成什么？"
            />
            <div className="quick-task-input-actions">
                <div className="quick-category-field quick-task-category-field" ref={categoryFieldRef}>
                  <button
                    className="quick-category-trigger"
                    type="button"
                    aria-label={`分类：${selectedCategory?.label ?? "未分类"}`}
                    title={`选择分类：${selectedCategory?.label ?? "未分类"}`}
                    aria-haspopup="listbox"
                    aria-expanded={categoryOpen}
                    onClick={() => setCategoryOpen((open) => !open)}
                  >
                    <span className="category-dot" style={{ "--category-color": selectedCategory?.color ?? "rgba(0,0,0,.16)" } as CSSProperties} />
                    <span className="quick-category-label">{selectedCategory?.label ?? "未分类"}</span>
                    <CaretDown size={13} />
                  </button>
                  {categoryOpen && (
                    /* 内联定位：原型的菜单是向上弹的，这里固定向下展开，避免被其他规则改回。 */
                    <div className="quick-category-menu" role="listbox" aria-label="选择分类" style={{ top: "calc(100% + 6px)", bottom: "auto" }}>
                      {categories.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={categoryKey(item.id) === selectedCategoryKey}
                          className={categoryKey(item.id) === selectedCategoryKey ? "is-selected" : ""}
                          onClick={() => {
                            onChange("category", item.id);
                            setCategoryOpen(false);
                          }}
                        >
                          <span className="category-dot" style={{ "--category-color": item.color } as CSSProperties} />
                          <span>{item.label}</span>
                          {categoryKey(item.id) === selectedCategoryKey && <Check size={15} weight="bold" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
            </div>
          </div>
          {/* 没填内容只把输入框标红；文字提示统一由右下角的提示区给出，这里不再重复一行红字。 */}
        </div>

        <div className="form-section">
          <div className="form-label-row"><label className="form-label" htmlFor="task-source">来源</label></div>
            <SourceField value={draft.customerName} sources={sources} open={sourceOpen} onOpenChange={setSourceOpen} onChange={value=>onChange("customerName",value)}/>
          </div>

        <div className={`form-grid two-columns ${quick ? "quick-due-field" : ""}`}>
          <div className="form-section">
            <div className="form-label-row">
              {/* 标题和「来源」「备注」同级：普通文字，不带边框。
                  右侧的小图标用来在这个字段和「开始时间」之间切换——
                  两个形态一模一样，不为形态做特殊样式。 */}
              <span className="form-label">
                {dateIntent === "start" ? "开始时间" : "交付时间"}
                <button
                  className="form-label-switch"
                  type="button"
                  aria-label={`当前记录${dateIntent === "start" ? "开始时间" : "交付时间"}，点击切换到${dateIntent === "start" ? "交付时间" : "开始时间"}`}
                  title={`点击切换到${dateIntent === "start" ? "交付时间" : "开始时间"}`}
                  onClick={() => {
                    const next = dateIntent === "start" ? "due" : "start";
                    setDateIntent(next);
                    // 切的不只是标题：这一行下面的快捷日期、日历、弹窗全都跟着换字段了。
                    // 给一句短提示说清"现在填的是哪个"，否则容易以为只是标题换了个词，
                    // 把开始时间填成交付时间。
                    onNotice?.(next === "start" ? "现在记录的是开始时间" : "现在记录的是交付时间");
                  }}
                >
                  <ArrowsLeftRight size={14} />
                </button>
              </span>
            </div>
            <div className="quick-date-control editor-date-controls-container" ref={dateControlsRef}>
              <div className="quick-date-tools">
                {dateValue?<div className="editor-date-summary-row"><button type="button" className="date-chip editor-date-summary" title={`${dateValue}${dateTimeValue?` ${dateTimeValue}`:""}${dateIntent==="due"&&draft.repeat?` · ${repeatSummary(draft.repeat)}`:""}`} aria-label={`修改${dateIntent==="start"?"开始":"交付"}日期`} onClick={()=>setDateOpen(true)}><span>{repeatDateLabel(dateValue)}{dateTimeValue&&` ${dateTimeValue}`}{dateIntent==="due"&&draft.repeat&&` · ${repeatSummary(draft.repeat)}`}</span></button><button type="button" className="editor-inline-icon" aria-label={`取消${dateIntent==="start"?"开始":"交付"}日期`} onClick={()=>{onChange(dateIntent==="start"?"startDate":"dueDate","");onChange(dateTimeField,"");if(dateIntent==="due")onChange("repeat",null);}}><X size={12}/></button></div>:<div className="quick-date-shortcuts" role="group" aria-label="快速设置日期">
                  {dateChips.map((chip,index)=><button className={`date-chip${index>=NARROW_INLINE_CHIPS?" is-narrow-overflow":""}`} data-quick-date-index={index} key={chip.label} type="button" onClick={()=>onChange(dateIntent==="start"?"startDate":"dueDate",chip.value)}>{chip.label}</button>)}
                  <button className="quick-date-icon" type="button" aria-label="选择具体日期" title="选择具体日期" aria-haspopup="dialog" aria-expanded={dateOpen} onClick={()=>setDateOpen(true)}><CalendarBlank size={18}/></button>
                </div>}
              </div>
              <div className="date-field editor-reminder-controls"><button className={`quick-date-icon is-reminder${draft.reminderAt?" is-selected":""}`} type="button" aria-label={reminder?`提醒已设为 ${reminder.full}`:"提醒"} title={reminder?`提醒：${reminder.full}，点击修改`:"提醒"} aria-haspopup="dialog" aria-expanded={reminderOpen} onClick={()=>setReminderOpen(true)}><Alarm size={17}/>{reminder?<><span className="editor-reminder-summary">{reminder.summary}</span><span className="editor-reminder-compact">{reminder.compact}</span></>:<span>提醒</span>}</button>{draft.reminderAt&&<button type="button" className="editor-inline-icon" aria-label="清除提醒" title="清除提醒" onClick={()=>onChange("reminderAt","")}><X size={12}/></button>}</div>
            </div>
          </div>
        </div>
        {dateOpen&&<EditorDateDialog kind={dateIntent} overflowDates={overflowDates} date={dateValue} time={dateTimeValue} repeat={dateIntent==="due"?draft.repeat??null:null} onDraft={next=>{const due=dateIntent==="due";onChange(due?"dueDate":"startDate",next.date);onChange(due?"dueTime":"startTime",next.time);if(due)onChange("repeat",next.repeat);}} onClose={()=>setDateOpen(false)}/>}
        {reminderOpen&&<EditorDateDialog kind="reminder" date={draft.reminderAt.slice(0,10)} time={draft.reminderAt.slice(11,16)} repeat={null} snoozeNote={reminderSnoozeNote} onDraft={next=>{if(next.date&&next.time)onChange("reminderAt",`${next.date}T${next.time}`);else if(!next.time)onChange("reminderAt","");}} onClose={()=>setReminderOpen(false)}/>}

        <div className="form-section">
          <div className="form-label-row"><label className="form-label" htmlFor="task-note">备注</label></div>
          <textarea
            id="task-note"
            ref={noteRef}
            className="editor-note-input"
            rows={1}
            value={draft.note}
            onChange={(event) => onChange("note", event.target.value)}
          />
        </div>

        <div className="form-section">
          <div className="form-label-row"><span className="form-label">附件</span></div>
          <div
            className={`attachment-entry ${attachments.length ? "has-attachment" : ""} ${dropActive ? "is-drop-active" : ""}`}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest("button")) return;
              fileRef.current?.click();
            }}
          >
            {/* 图片给缩略图（一眼看到内容）；其它格式给"类型图标 + 文件名 + 大小"。
                两类分开渲染，是因为它们的价值不同：图片看内容，文件靠名字认。 */}
            {imageAttachments.length > 0 && (
              <div className="attachment-grid">
                {imageAttachments.map((path) => (
                  <div className="attachment-thumb" key={path} title={`${attachmentMeta?.[path]?.name ?? path}（点击查看原图）`}>
                    <button type="button" className="attachment-thumb-open" aria-label="查看这张图片" onClick={() => onOpenAttachment?.(path)}>
                      {/* 有真实图片时加 has-image：图片要贴满整个圆角方块，
                          无图时保留骨架线（那才需要内边距）。不用 :has()，
                          它在当前 WebView 里不可靠。 */}
                      <span className={`attachment-thumb-image ${thumbnails[path] ? "has-image" : ""}`} aria-hidden="true">
                        {thumbnails[path] ? <img src={thumbnails[path]} alt="" /> : <><i /><i /><i /></>}
                      </span>
                    </button>
                    <button className="attachment-thumb-remove" type="button" aria-label="移除这张图片" onClick={() => onRemoveAttachment(path)}><X size={11} weight="bold" /></button>
                  </div>
                ))}
                <button className="attachment-add" type="button" aria-label="继续添加附件" onClick={() => fileRef.current?.click()}><Plus size={17} /></button>
              </div>
            )}
            {fileAttachments.length > 0 && (
              <div className="attachment-files">
                {fileAttachments.map((path) => {
                  const meta = attachmentMeta?.[path];
                  const label = meta?.name ?? path;
                  const { base, extension } = splitAttachmentName(label);
                  return (
                    <div className="attachment-file" key={path} title={label}>
                      <button type="button" className="attachment-file-open" aria-label="打开这个附件" onClick={() => onOpenAttachment?.(path)}>
                        {/* 按扩展名给对应图标与色系（Word 蓝、Excel 绿、PDF 红…），一眼区分是什么文件。 */}
                        <span className={`attachment-file-icon kind-${attachmentFileKind(label)}`} aria-hidden="true">
                          <AttachmentKindIcon name={label} />
                        </span>
                        {/* 主体可以裁、扩展名钉住不裁：和卡片上的附件浮层掐在同一位置。 */}
                        <span className="attachment-file-name">
                          <span className="attachment-file-base">{base}</span>
                          {extension && <span className="attachment-file-ext">{extension}</span>}
                        </span>
                      </button>
                      {meta?.size ? <span className="attachment-file-size">{formatAttachmentSize(meta.size)}</span> : null}
                      <button className="attachment-file-remove" type="button" aria-label="移除这个附件" onClick={() => onRemoveAttachment(path)}><X size={12} weight="bold" /></button>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="attachment-entry-row">
              <span className="attachment-entry-copy">
                {dropActive ? <UploadSimple size={18} /> : <Paperclip size={18} />}
                {dropActive
                  ? "松开即可添加"
                  : attachments.length
                    // 图片和文件分开报数：用户一眼知道"图有几张、文件有几个"。
                    ? `已添加 ${[
                      imageAttachments.length ? `${imageAttachments.length} 张图片` : "",
                      fileAttachments.length ? `${fileAttachments.length} 个文件` : "",
                    ].filter(Boolean).join(" · ")}`
                    : addingAttachment
                      ? "添加中…"
                      : "拖入或点击上传"}
              </span>
              {/* 不再放"选择文件"按钮：整块区域都可点，右侧再挂一个按钮是同一件事的
                  第二个入口，也把这一行挤得不像一句话。 */}
            </div>
            {/* 不再限制类型：图片、PDF、表格、压缩包都能拖进来。 */}
            <input ref={fileRef} className="visually-hidden" type="file" multiple onChange={handleFilePicked} />
          </div>
        </div>

        {accountPanel && <div className="form-section editor-account-panel">{accountPanel}</div>}

      </form>
      </div>
    </main>
  );
}
