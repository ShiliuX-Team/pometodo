import type { CSSProperties, MouseEvent } from "react";
import type { TodoTask } from "../../../contracts/todo";
import type { TodoDueInfo, TodoWorkflowAction } from "../todoModel";
import {
  dueWordsFor,
  formatTodoArchivedLabel,
  formatTodoReceivedLabel,
  getTodoWorkflowActions,
  shouldShowTodoNote,
} from "../todoModel";
import { todoTexts } from "../todoTexts";
import { wordPackFor, type TodoWordPack } from "../wordPacks";
import { todoIcons } from "./TodoIcons";

function stopCardAction(event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
}

function workflowActionIcon(action: TodoWorkflowAction) {
  if (action === "defer") return todoIcons.delay;
  if (action === "start") return todoIcons.play;
  if (action === "rollback" || action === "restore") return todoIcons.undo;
  return todoIcons.check;
}

function workflowActionLabel(action: TodoWorkflowAction, restorable: boolean) {
  if (action === "defer") return todoTexts.defer;
  if (action === "start") return todoTexts.start;
  if (action === "rollback") return todoTexts.rollback;
  if (action === "restore") return restorable ? todoTexts.resume : todoTexts.restore;
  return todoTexts.complete;
}

function formatReminderLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "已设提醒";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}提醒`;
}

interface TodoCardProps {
  task: TodoTask;
  enterIndex: number;
  dueInfo: TodoDueInfo | null;
  todayContext?: boolean;
  archived?: boolean;
  /** 归档列表中的任务卡片：只提供恢复操作，点击仍可打开编辑查看原内容。 */
  restorable?: boolean;
  highlighted: boolean;
  busy: boolean;
  wordPack?: TodoWordPack;
  onOpenEdit: (task: TodoTask) => void;
  onSetUrgent: (task: TodoTask, urgent: boolean) => void;
  onOpenDeferPicker: (task: TodoTask) => void;
  onWorkflowAction: (task: TodoTask, action: TodoWorkflowAction) => void;
  onOpenAttachment: (path: string) => void;
}

export default function TodoCard({
  task,
  enterIndex,
  dueInfo,
  todayContext,
  archived = false,
  restorable = false,
  highlighted,
  busy,
  wordPack = wordPackFor(undefined),
  onOpenEdit,
  onSetUrgent,
  onOpenDeferPicker,
  onWorkflowAction,
  onOpenAttachment,
}: TodoCardProps) {
  const hasAttachments = task.attachmentPaths.length > 0;
  const workflowActions = restorable
    ? (["restore"] as TodoWorkflowAction[])
    : archived
      ? []
      : getTodoWorkflowActions(task);
  const dueWords = dueWordsFor(wordPack.dueWord);
  // Today 页的底部到期徽章已经承载“逾期/今天”信息，顶栏只保留独立的“进行中”状态。
  const todayLabel = todayContext && task.status === "in_progress" ? "进行中" : null;
  // 已搁置不是完成：不能拿搁置时间伪装成完成时间，避免显示“按时/逾期交付”。
  const cardDueInfo = restorable ? null : dueInfo;
  const sourceName = task.customerName || wordPack.noCustomer;
  const dueIsReadonly = task.status === "completed" || restorable;
  const reminderDisplayAt = task.reminderNextAt ?? task.reminderAt;
  const reminderWasDeferred = Boolean(task.reminderAt && task.reminderNextAt && task.reminderAt !== task.reminderNextAt);

  return (
    <article
      className={`notification task-card todo-card status-${task.status}${task.urgentAt ? " urgent" : ""}${cardDueInfo ? ` tone-${cardDueInfo.tone}` : ""}${restorable ? " restorable" : ""}${highlighted ? " floating-highlight" : ""}${busy ? " busy" : ""}`}
      data-task-id={task.id}
      style={{ "--enter-delay": enterIndex } as CSSProperties}
      onClick={() => onOpenEdit(task)}
    >
      <div className="notibar" />
      <div className="noticontent">
        <div className="notititle todo-card-header">
          <div className="todo-card-source">
            {sourceName && <span className="todo-card-person">{sourceName}</span>}
            <span className="todo-card-received">{formatTodoReceivedLabel(task.receivedAt)}</span>
          </div>
          {restorable
            ? <span className="todo-card-status-pill archived"><span className="todo-control-label">{formatTodoArchivedLabel(task.archivedAt ?? null)}</span></span>
            : todayLabel && <span className={`todo-card-status-pill ${todayLabel === "进行中" ? "upcoming" : "today"}`}><span className="todo-control-label">{todayLabel}</span></span>}
          {!restorable && task.urgentAt && (
            <button
              className="todo-card-urgent-badge"
              type="button"
              disabled={busy}
              onClick={(event) => {
                stopCardAction(event);
                onSetUrgent(task, false);
              }}
              title={todoTexts.unmarkUrgent}
              aria-label={todoTexts.unmarkUrgent}
            >
              <span className="todo-control-label">{todoTexts.urgent}</span>
            </button>
          )}
        </div>
        <div className="notibody todo-card-body">
          <div className="todo-card-title">{task.title}</div>
          {shouldShowTodoNote(task) && <div className="todo-card-note">{task.note}</div>}
        </div>
        <div className="notititle todo-card-footer">
          <div className="todo-card-meta">
            {cardDueInfo && (
            <button
              className={`todo-card-due-badge${dueIsReadonly ? " readonly" : ""}`}
              type="button"
              disabled={busy}
              onClick={(event) => {
                stopCardAction(event);
                if (!dueIsReadonly) onOpenDeferPicker(task);
              }}
              title={dueIsReadonly ? cardDueInfo.label : todoTexts.defer}
              aria-label={dueIsReadonly ? cardDueInfo.label : todoTexts.defer}
            >
              {!dueIsReadonly && todoIcons.calendar}<span className="todo-control-label">{cardDueInfo.label}</span>
            </button>
          )}
            {!restorable && task.status !== "completed" && reminderDisplayAt && (
              <span className="todo-card-due-badge readonly" title={reminderWasDeferred ? `原定 ${formatReminderLabel(task.reminderAt ?? "")}，已顺延` : formatReminderLabel(reminderDisplayAt)}>
                {todoIcons.calendar}<span className="todo-control-label">{reminderWasDeferred ? `顺延至 ${formatReminderLabel(reminderDisplayAt)}` : formatReminderLabel(reminderDisplayAt)}</span>
              </span>
            )}
            {hasAttachments && (
              <button
                className="todo-card-attachment-badge"
                type="button"
                onClick={(event) => { stopCardAction(event); onOpenAttachment(task.attachmentPaths[0]); }}
                title={todoTexts.viewScreenshots(task.attachmentPaths.length)}
                aria-label={todoTexts.viewScreenshots(task.attachmentPaths.length)}
              >
                {todoIcons.image}<span className="todo-control-label">{task.attachmentPaths.length}</span>
              </button>
            )}
          </div>
          <div className="todo-card-actions">
            {!restorable && task.status !== "completed" && !task.urgentAt && (
              <button
                className="todo-workflow-action todo-urgent-action"
                type="button"
                disabled={busy}
                onClick={(event) => {
                  stopCardAction(event);
                  onSetUrgent(task, true);
                }}
                title={todoTexts.markUrgent}
                aria-label={todoTexts.markUrgent}
              >
                {todoIcons.urgentUp}
                <span className="todo-control-label">{todoTexts.markUrgent}</span>
              </button>
            )}
            {workflowActions.map((action) => (
              <button
                key={action}
                className={`todo-workflow-action ${action}`}
                type="button"
                disabled={busy}
                onClick={(event) => {
                  stopCardAction(event);
                  onWorkflowAction(task, action);
                }}
                title={workflowActionLabel(action, restorable)}
                aria-label={workflowActionLabel(action, restorable)}
              >
                {workflowActionIcon(action)}
                <span className="todo-control-label">{workflowActionLabel(action, restorable)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}
