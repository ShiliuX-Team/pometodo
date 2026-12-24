import type { RepeatRule, TodoDraft, TodoTask } from "../../../contracts/todo";
import { toTodoDateInputValue, toTodoDateTimeInputValue, toTodoIsoDate, toTodoIsoDateTime } from "../todoModel";
import type { EditorDateValue } from "./EditorDateDialog";
import { isValidRepeat } from "./repeatPresentation";

export type TaskDateQuickKind="due"|"reminder";
export type TaskDateQuickPatch={kind:"due";dueAt:string|null;repeat:RepeatRule|null}|{kind:"reminder";reminderAt:string|null};

export function taskDateQuickBlockedReason(task:TodoTask):string|null {
  return task.status==="completed"&&task.repeat?"请先撤回完成，再修改排期和重复规则":null;
}

export function taskDateQuickValue(task:TodoTask,kind:TaskDateQuickKind):EditorDateValue {
  const value=kind==="due"?task.dueAt:task.reminderAt;
  const local=toTodoDateTimeInputValue(value);
  return {date:toTodoDateInputValue(value??null),time:local.slice(11,16),repeat:kind==="due"&&task.repeat?structuredClone(task.repeat):null};
}

/** Convert only the field the user opened. Core remains responsible for repeat scheduling. */
export function taskDateQuickPatch(kind:TaskDateQuickKind,value:EditorDateValue):TaskDateQuickPatch {
  const {date,time,repeat}=value;
  if(!date&&!time)return kind==="due"?{kind,dueAt:null,repeat:null}:{kind,reminderAt:null};
  if(!date||toTodoDateInputValue(date)!==date)throw new Error("请选择有效日期");
  if(time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw new Error("请输入有效时间");
  if(kind==="reminder") {
    if(!time)throw new Error("请选择具体提醒时间");
    return {kind,reminderAt:toTodoIsoDateTime(`${date}T${time}`)};
  }
  if(!isValidRepeat(repeat,date))throw new Error("请检查交付日期和重复设置");
  return {kind,dueAt:time?toTodoIsoDateTime(`${date}T${time}`):toTodoIsoDate(date),repeat:repeat?structuredClone(repeat):null};
}

/** Call with the latest task so a focused date edit preserves concurrent content updates. */
export function applyTaskDateQuickPatch(task:TodoTask,patch:TaskDateQuickPatch):TodoDraft {
  const blocked=taskDateQuickBlockedReason(task);if(blocked)throw new Error(blocked);
  return {customerName:task.customerName,category:task.category,title:task.title,note:task.note,receivedAt:task.receivedAt,
    startAt:task.startAt,dueAt:patch.kind==="due"?patch.dueAt:task.dueAt,
    reminderAt:patch.kind==="reminder"?patch.reminderAt:task.reminderAt,
    repeat:patch.kind==="due"?patch.repeat:task.repeat,
    steps:task.steps?.map(step=>({...step})),attachmentPaths:[...task.attachmentPaths]};
}
