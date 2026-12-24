import { useRef, useState, type ReactElement } from "react";
import type { TodoTask } from "../../../contracts/todo";
import { toTodoDateOffsetInputValue } from "../todoModel";
import { EditorDateDialog, type EditorDateValue } from "./EditorDateDialog";
import { getReminderSnoozeNote } from "./WorkspaceEditor";
import { taskDateQuickPatch, taskDateQuickValue, type TaskDateQuickKind, type TaskDateQuickPatch } from "./taskDateQuickEdit";

export interface TaskDateQuickDialogProps {
  task:TodoTask;
  kind:TaskDateQuickKind;
  anchor?:DOMRect;
  quickDueOptions?:{label:string;days:number}[];
  dismissRequest?:number;
  onSave(patch:TaskDateQuickPatch):Promise<void>;
  onClose():void|Promise<void>;
}
const defaultOptions=[{label:"今天",days:0},{label:"明天",days:1},{label:"后天",days:2},{label:"+3天",days:3},{label:"+9天",days:9}];

/** A field-scoped draft; dismissing persists only actual changes before releasing its host. */
export function TaskDateQuickDialog({task,kind,anchor,quickDueOptions=defaultOptions,dismissRequest,onSave,onClose}:TaskDateQuickDialogProps):ReactElement {
  const [draft,setDraft]=useState(()=>taskDateQuickValue(task,kind));
  const baseline=useRef<TaskDateQuickPatch|null>(null);
  if(!baseline.current)baseline.current=taskDateQuickPatch(kind,taskDateQuickValue(task,kind));
  const [saving,setSaving]=useState(false),[error,setError]=useState("");
  const busy=useRef(false);
  async function commit(value:EditorDateValue):Promise<void> {
    if(busy.current)return;
    busy.current=true;setSaving(true);setError("");
    try {
      const patch=taskDateQuickPatch(kind,value);
      if(JSON.stringify(patch)!==JSON.stringify(baseline.current)) {
        await onSave(patch);
        baseline.current=patch;
      }
      await onClose();
    }
    catch(cause) {setError(cause instanceof Error?cause.message:"没有保存成功，请重试");}
    finally {busy.current=false;setSaving(false);}
  }
  return <EditorDateDialog {...draft} kind={kind} anchor={anchor} saving={saving} error={error} dismissRequest={dismissRequest}
    overflowDates={kind==="due"?quickDueOptions.map(option=>({label:option.label,value:toTodoDateOffsetInputValue(option.days)})):undefined}
    snoozeNote={kind==="reminder"?getReminderSnoozeNote(task.reminderAt??"",task.reminderNextAt):undefined}
    onDraft={next=>{setDraft(next);setError("");}}
    onDismiss={commit}
    onClear={kind==="reminder"&&!!task.reminderAt?()=>commit({date:"",time:"",repeat:null}):undefined}
    onClose={()=>{void commit(draft);}}/>;
}
