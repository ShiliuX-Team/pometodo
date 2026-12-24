import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import type { TodoStep } from "../../../contracts/todo";
import type { TodoWriteResult } from "../useTodoController";
import { Check, DotsSixVertical, Plus, Trash, X } from "./icons";
import { useRowDrag } from "./useRowDrag";
import { resizeTextareaToContent } from "./textareaSizing";
import "./task-steps.css";

export function reorderStepItems(items:TodoStep[],from:number,to:number):TodoStep[] {
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=items.length||to>=items.length||from===to) return items;
  const next=[...items];
  const [moved]=next.splice(from,1);
  next.splice(to,0,moved);
  return next;
}

export function normalizedStepItems(items:readonly TodoStep[]):TodoStep[] {return items.filter(step=>step.text.trim()).map(step=>({...step,text:step.text.trim()}));}

function stepPlaceholder(index:number):string {
  const n=index+1,digits="零一二三四五六七八九";
  const ordinal=n===100?"一百":n<10?digits[n]:`${n<20?"":digits[Math.floor(n/10)]}十${n%10?digits[n%10]:""}`;
  return `第${ordinal}步要做什么`;
}

export interface TaskStepsDialogProps {
  title: string;
  steps: readonly TodoStep[];
  updatedAt?: string;
  initialEditing?: boolean;
  readOnly?: boolean;
  onCommit(steps: TodoStep[], completedStepId: string | null, expectedUpdatedAt?: string): Promise<TodoWriteResult>;
  /** Editing a task writes only its parent draft; the task page owns save/cancel. */
  onDraft?(steps:TodoStep[]):void;
  onClose(): void;
  onRestore?(): Promise<TodoWriteResult>;
}

export function TaskStepsDialog({title,steps,updatedAt,initialEditing=false,readOnly=false,onCommit,onDraft,onClose,onRestore}:TaskStepsDialogProps):ReactElement {
  const startsEditing=!readOnly&&(initialEditing||!steps.some(step=>step.text.trim()));
  const [editing,setEditing] = useState(startsEditing);
  const editingActive=editing&&!readOnly;
  const [items,setItems] = useState(()=>!readOnly&&!steps.some(step=>step.text.trim())
    ?[{id:crypto.randomUUID(),text:"",completed:false}]
    :steps.map(step=>({...step})));
  const [busy,setBusy] = useState(false);
  const itemsRef=useRef(items);
  const editBaseline=useRef(normalizedStepItems(steps));
  const busyRef = useRef(false);
  const editVersion=useRef(updatedAt);
  const [error,setError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropDown=useRef(false);
  const focusAddedStep = useRef(false);
  const {listRef,drag,settling,beginDrag,shiftOf,offsetOf,cancelDrag}=useRowDrag({
    count:editingActive?items.length:0,
    rowSelector:".steps-row",
    variableHeight:true,
    onReorder:reorder,
  });
  useEffect(()=>{if(readOnly)cancelDrag();},[readOnly]);
  useEffect(()=>{
    const previous = document.activeElement as HTMLElement|null;
    const sourceTaskId=previous?.closest<HTMLElement>('.task-card[data-task-id]')?.dataset.taskId;
    const sourceIsRing=previous?.classList.contains('task-step-ring');
    const backgrounds=Array.from(document.querySelectorAll<HTMLElement>(".pometodo-app")).filter(element=>!element.inert);
    backgrounds.forEach(element=>{element.inert=true;});
    if(startsEditing) dialogRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
    else dialogRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return ()=>{
      backgrounds.forEach(element=>{element.inert=false;});
      if(previous?.isConnected) previous.focus({preventScroll:true});
      else if(sourceTaskId) {
        const card=Array.from(document.querySelectorAll<HTMLElement>('.task-card[data-task-id]')).find(element=>element.dataset.taskId===sourceTaskId);
        (sourceIsRing?card?.querySelector<HTMLElement>('.task-step-ring'):card)?.focus({preventScroll:true});
      }
    };
  },[]);
  useEffect(()=>{
    if(!focusAddedStep.current) return;
    dialogRef.current?.querySelector<HTMLTextAreaElement>('.steps-row:last-child textarea')?.focus();
    focusAddedStep.current=false;
  },[items]);
  useLayoutEffect(()=>{
    if(editingActive)dialogRef.current?.querySelectorAll<HTMLTextAreaElement>(".steps-row textarea").forEach(resizeTextareaToContent);
  },[editingActive,items]);
  useLayoutEffect(()=>{
    const dialog=dialogRef.current;if(!dialog||!editingActive)return;
    let previousWidth=-1;
    const fit=()=>{const width=dialog.clientWidth;if(width===previousWidth)return;previousWidth=width;dialog.querySelectorAll<HTMLTextAreaElement>(".steps-row textarea").forEach(resizeTextareaToContent);};
    const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(fit):null;
    observer?.observe(dialog);window.addEventListener("resize",fit);
    return()=>{observer?.disconnect();window.removeEventListener("resize",fit);};
  },[editingActive]);
  const shown = editingActive ? items : steps;
  const valid = shown.filter(step=>step.text.trim());
  const taskTitle=title.trim()||"新任务";
  const completedCount=valid.filter(step=>step.completed).length;
  function changeItems(next:TodoStep[]) {itemsRef.current=next;setItems(next);setError("");onDraft?.(normalizedStepItems(next));}
  async function commit(next:TodoStep[],id:string|null,closeAfter=false) {
    if(busyRef.current) return;
    busyRef.current=true;setBusy(true);setError("");
    try {
      const result=await onCommit(normalizedStepItems(next),id,editing?editVersion.current:updatedAt);
      if(!result.ok) setError(result.message);
      else if(closeAfter) onClose();
    } catch(cause) {setError(cause instanceof Error?cause.message:"步骤没有保存成功，请重试");}
    finally {busyRef.current=false;setBusy(false);}
  }
  function changeChecked(id:string,completed:boolean) {
    if(editing||readOnly||busyRef.current) return;
    const next=steps.map(step=>step.id===id?{...step,completed}:step);
    void commit(next,completed?id:null);
  }
  function reorder(from:number,to:number) {
    if(busyRef.current||readOnly||!editing) return;
    cancelDrag();
    changeItems(reorderStepItems(itemsRef.current,from,to));
  }
  function deleteStep(id:string) {
    if(busyRef.current||readOnly) return;
    cancelDrag();
    changeItems(itemsRef.current.filter(item=>item.id!==id));
  }
  function beginEditing() {
    editVersion.current=updatedAt;
    editBaseline.current=normalizedStepItems(steps);
    itemsRef.current=steps.map(step=>({...step}));setItems(itemsRef.current);
    setEditing(true);
  }
  function addStep() {
    if(busyRef.current||readOnly||items.length>=100) return;
    cancelDrag();
    if(!editing) editVersion.current=updatedAt;
    focusAddedStep.current=true;
    setEditing(true);
    changeItems([...itemsRef.current,{id:crypto.randomUUID(),text:"",completed:false}]);
  }
  const close=()=>{if(busyRef.current)return;cancelDrag();if(editingActive&&!onDraft&&JSON.stringify(normalizedStepItems(itemsRef.current))!==JSON.stringify(editBaseline.current))void commit(itemsRef.current,null,true);else onClose();};
  // Editing/removing a row or disabling a checked box can leave focus on body.
  // Own Escape for this modal's lifetime instead of depending on a focused descendant.
  useEffect(()=>{
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=="Escape")return;
      event.stopPropagation();
      if(event.isComposing)return;
      event.preventDefault();
      if(drag)cancelDrag();else close();
    };
    document.addEventListener("keydown",escape,true);
    return()=>document.removeEventListener("keydown",escape,true);
  });
  return createPortal(<div className="pometodo-portal"><div className="date-dialog-mask steps-dialog-mask" data-editor-overlay="steps"
    onMouseDown={event=>{backdropDown.current=event.target===event.currentTarget;}}
    onClick={event=>{event.stopPropagation();if(backdropDown.current&&event.target===event.currentTarget)close();}}
    onKeyDown={event=>{
      event.stopPropagation();
      if(event.nativeEvent.isComposing)return;
      if(event.key==="Tab") {
        const fields=Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),textarea:not(:disabled)")??[]);
        if(event.shiftKey&&event.target===fields[0]){event.preventDefault();fields.at(-1)?.focus();}
        else if(!event.shiftKey&&event.target===fields.at(-1)){event.preventDefault();fields[0]?.focus();}
      }
    }}><div className="date-dialog steps-dialog" role="dialog" aria-modal="true" aria-label={`${taskTitle}的步骤`} ref={dialogRef}>
      <header className="quick-date-dialog-head"><h2>{taskTitle}</h2><button type="button" className="quick-date-dialog-close" aria-label="关闭步骤弹窗" disabled={busy} onClick={close}><X size={17}/></button></header>
      <div className={`steps-list${editingActive?" is-editing":""}${drag?" is-sorting":""}${settling?" is-settling":""}`} ref={listRef}>
        {shown.map((step,index)=>{
          const offset=offsetOf(index),shift=shiftOf(index);
          return <div className={`steps-row${step.completed?" is-done":""}${offset!==null?" is-dragging":""}`} key={step.id}
            style={offset!==null?{transform:`translateY(${offset}px)`,zIndex:2}:shift?{transform:`translateY(${shift}px)`}:undefined}>
          {!editingActive&&<span className="steps-check"><input type="checkbox" aria-label={step.text} checked={step.completed} disabled={busy||readOnly}
            onChange={event=>changeChecked(step.id,event.target.checked)}/><Check size={12}/></span>}
          {editingActive?<textarea rows={1} aria-label={`步骤${index+1}`} value={step.text} maxLength={200} placeholder={stepPlaceholder(index)} disabled={busy}
            onChange={event=>changeItems(itemsRef.current.map(item=>item.id===step.id?{...item,text:event.target.value}:item))}/>:<label onClick={()=>{if(!readOnly&&!busy)changeChecked(step.id,!step.completed);}}>{step.text}</label>}
          {editingActive&&(items.length>1||step.text.trim())&&<div className="steps-row-actions">
            {items.length>1&&<button type="button" className="drag-handle" aria-label={`拖动排序步骤${index+1}`} title="拖动排序；方向键上下调整" disabled={busy}
              onPointerDown={event=>beginDrag(event,index)} onKeyDown={event=>{if(event.key!=="ArrowUp"&&event.key!=="ArrowDown")return;event.preventDefault();reorder(index,index+(event.key==="ArrowUp"?-1:1));}}><DotsSixVertical size={18}/></button>}
            <button type="button" className="steps-icon steps-delete" aria-label={`删除步骤${index+1}`} disabled={busy} onClick={()=>deleteStep(step.id)}><Trash size={17}/></button>
          </div>}
        </div>;})}
        {!shown.length&&!editingActive&&<p className="steps-count">没有步骤</p>}
      </div>
      {!editingActive&&valid.length>0&&<div className="steps-summary"><p className="steps-count" role="status" aria-atomic="true">已完成 {completedCount}/{valid.length}</p>{!readOnly&&<button type="button" className="steps-edit" disabled={busy} onClick={beginEditing}>编辑</button>}</div>}
      {editingActive&&<button type="button" className="steps-add" disabled={busy||items.length>=100} onClick={addStep}><Plus size={15}/>添加一步</button>}
      {error&&<p className="steps-error" role="alert">{error}{editingActive&&!onDraft&&<span className="steps-error-actions"><button type="button" className="steps-edit" disabled={busy} onClick={close}>重试</button><button type="button" className="steps-edit" disabled={busy} onClick={onClose}>放弃修改</button></span>}</p>}
      {busy&&editingActive&&<p className="steps-count" role="status">正在保存步骤…</p>}
      {!editingActive&&onRestore&&<footer className="date-dialog-footer"><button type="button" className="date-clear-button steps-cancel" disabled={busy} onClick={()=>{if(busyRef.current)return;busyRef.current=true;setBusy(true);void onRestore().then(result=>{if(result.ok)onClose();else setError(result.message);}).catch(cause=>setError(String(cause))).finally(()=>{busyRef.current=false;setBusy(false);});}}>撤回完成</button></footer>}
    </div></div></div>,document.body);
}
