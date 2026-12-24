import {Fragment,useEffect,useLayoutEffect,useRef,useState,type ReactElement,type ReactNode} from "react";
import {createPortal} from "react-dom";
import type {WorkflowDefinition,WorkflowStage} from "../../../contracts/todo";
import {DotsSixVertical,Eye,EyeSlash,Plus,Trash} from "./icons";
import {WorkflowStageIcon,WORKFLOW_ICON_OPTIONS} from './WorkflowStageIcon';
import {computeFloatingBox} from "./floatingBox";
import {useRowDrag} from "./useRowDrag";
import "./workflow-views.css";

const STAGE_ICONS=WORKFLOW_ICON_OPTIONS;
/** 三列连续排列，方向键与实际网格一致。 */
export function workflowIconFocusIndex(index:number,key:string):number {
 const count=STAGE_ICONS.length;
 if(key==='Home')return 0;if(key==='End')return count-1;
 if(key==='ArrowLeft'||key==='ArrowRight')return (index+(key==='ArrowLeft'?-1:1)+count)%count;
 return (index+(key==='ArrowUp'?-3:3)+count)%count;
}

export function validateWorkflowNames(stages:readonly WorkflowStage[]):string|null {
 const names=stages.map(stage=>stage.name.trim());
 if(names.some(name=>!name||name.length>16))return "状态名称不能为空，最多16个字";
 if(new Set(names).size!==names.length)return "状态名称不能重复";
 return null;
}
export function reorderWorkflowStages(stages:readonly WorkflowStage[],from:number,to:number):WorkflowStage[] {
 if(from<1||to<1||from>=stages.length-1||to>=stages.length-1)return [...stages];
 const next=[...stages];next.splice(to,0,next.splice(from,1)[0]);return next;
}
export interface WorkflowStatusManagerProps {
 workflow:WorkflowDefinition;saving:boolean;
 onSave(stages:WorkflowStage[]):Promise<{ok:true}|{ok:false;message:string}>;
 onError?(message:string):void;onNotice?(message:string):void;
 onExitDraftChange?(dirty:boolean):void;children?:ReactNode;
}
export function WorkflowStatusManager({workflow,saving,onSave,onError,onNotice,onExitDraftChange,children}:WorkflowStatusManagerProps):ReactElement {
 const [adding,setAdding]=useState(false);
 const addInput=useRef<HTMLInputElement>(null),addTrigger=useRef<HTMLButtonElement>(null),wasAdding=useRef(false);
 useLayoutEffect(()=>{if(adding)addInput.current?.focus();else if(wasAdding.current)addTrigger.current?.focus();wasAdding.current=adding;},[adding]);
 const [drafts,setDrafts]=useState<Record<string,string>>(()=>Object.fromEntries(workflow.stages.map(stage=>[stage.id,stage.name]))),[newName,setNewName]=useState(""),[,setError]=useState("");
 const locked=useRef(false),[localSaving,setLocalSaving]=useState(false),busy=saving||localSaving;
 const restoreAddFocus=useRef(false);
 useLayoutEffect(()=>{if(!busy&&restoreAddFocus.current){restoreAddFocus.current=false;addTrigger.current?.focus();}},[busy,workflow]);
 const [menuStage,setMenuStage]=useState<WorkflowStage|null>(null),menuTrigger=useRef<HTMLButtonElement|null>(null),menuRef=useRef<HTMLDivElement>(null);
 const [placement,setPlacement]=useState<ReturnType<typeof computeFloatingBox>>(null);
 const restoreMenuFocus=useRef(false);
 function closeMenu(restore=false){restoreMenuFocus.current=restore;setMenuStage(null);}
 useLayoutEffect(()=>{if(!menuStage&&!busy&&restoreMenuFocus.current){restoreMenuFocus.current=false;menuTrigger.current?.focus();}},[menuStage,busy]);
 useLayoutEffect(()=>{
  if(!menuStage)return;
  setPlacement(computeFloatingBox(menuTrigger.current?.getBoundingClientRect(),{floatingWidth:176,minHeight:146,maxHeight:166,align:'start'}));
 },[menuStage]);
 useLayoutEffect(()=>{if(menuStage&&placement)(menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')??menuRef.current?.querySelector<HTMLButtonElement>('button'))?.focus({preventScroll:true});},[menuStage,placement]);
 useEffect(()=>{
  if(!menuStage)return;
  const outside=(event:PointerEvent)=>{if(!menuRef.current?.contains(event.target as Node)&&!menuTrigger.current?.contains(event.target as Node))closeMenu();};
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!event.isComposing&&event.keyCode!==229){event.preventDefault();event.stopPropagation();closeMenu(true);}else if(event.key==='Tab'){event.preventDefault();event.stopPropagation();closeMenu(true);}};
  const scroll=(event:Event)=>{if(!menuRef.current?.contains(event.target as Node))closeMenu();};
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key,true);document.addEventListener('scroll',scroll,true);window.addEventListener('resize',scroll);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key,true);document.removeEventListener('scroll',scroll,true);window.removeEventListener('resize',scroll);};
 },[menuStage]);
 useEffect(()=>{setDrafts(Object.fromEntries(workflow.stages.map(stage=>[stage.id,stage.name])));},[workflow]);
 const dirty=Boolean(newName.trim())||workflow.stages.some(stage=>(drafts[stage.id]??stage.name)!==stage.name);
 useLayoutEffect(()=>{onExitDraftChange?.(dirty);},[dirty,onExitDraftChange]);useEffect(()=>()=>onExitDraftChange?.(false),[onExitDraftChange]);
 async function persist(stages:WorkflowStage[],notice:string):Promise<boolean>{
  if(saving||locked.current)return false;
  const invalid=validateWorkflowNames(stages);if(invalid){setError(invalid);onError?.(invalid);return false;}
  locked.current=true;setLocalSaving(true);setError("");
  try{const result=await onSave(stages.map(stage=>stage.id==='progress'||!stage.hidden?stage:{...stage,hidden:false}));if(!result.ok){setError(result.message);onError?.(result.message);return false;}onNotice?.(notice);return true;}
  catch(thrown){const message=thrown instanceof Error?thrown.message:String(thrown);setError(message);onError?.(message);return false;}
  finally{locked.current=false;setLocalSaving(false);}
 }
 function rename(stage:WorkflowStage){const name=(drafts[stage.id]??stage.name).trim();if(name===stage.name)return;void persist(workflow.stages.map(item=>item.id===stage.id?{...item,name}:item),"名称已保存");}
 const middle=workflow.stages.slice(1,-1);
 function reorder(from:number,to:number){if(busy||from===to)return;const stages=reorderWorkflowStages(workflow.stages,from+1,to+1);if(stages.every((stage,i)=>stage.id===workflow.stages[i].id))return;void persist(stages,"新位置已保存");}
 const {listRef,beginDrag,offsetOf,shiftOf}=useRowDrag({count:middle.length,onReorder:reorder,rowSelector:".workflow-middle"});
 const renderStage=(stage:WorkflowStage,index:number)=>{
     const fixed=index===0||index===workflow.stages.length-1,middleIndex=index-1,offset=!fixed?offsetOf(middleIndex):null,shift=!fixed?shiftOf(middleIndex):0;
     return <div key={stage.id} role="listitem" className={"managed-category workflow-stage-row"+(fixed?"":" workflow-middle")+(offset!==null?" is-dragging":"")} style={offset!==null?{transform:"translateY("+offset+"px)",zIndex:2}:shift?{transform:"translateY("+shift+"px)"}:undefined}>
       {fixed?<span className="managed-status-icon" aria-hidden="true"><WorkflowStageIcon stage={stage} size={20}/></span>:<button type="button" className="managed-status-icon workflow-icon-trigger" aria-label={'选择'+stage.name+'图标'} aria-haspopup="menu" aria-expanded={menuStage?.id===stage.id} disabled={busy} onClick={event=>{if(menuStage?.id===stage.id){closeMenu();return;}menuTrigger.current=event.currentTarget;setMenuStage(stage);}}><WorkflowStageIcon stage={stage} size={20}/></button>}
       <div className="workflow-stage-name">
        <input aria-label={stage.name+"名称"} title="点击名称修改，回车或移开后保存" value={drafts[stage.id]??stage.name} maxLength={16} disabled={busy} onChange={e=>setDrafts(current=>({...current,[stage.id]:e.target.value}))} onBlur={()=>rename(stage)} onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/>
       </div>
       {fixed?<div className="workflow-stage-actions"/>:<div className="workflow-stage-actions">
        {middle.length>1&&<button type="button" className="drag-handle" disabled={busy} aria-label={"拖动排序"+stage.name} title="拖动排序，或用上下方向键" onPointerDown={e=>beginDrag(e,middleIndex)} onKeyDown={e=>{if(e.key==="ArrowUp"||e.key==="ArrowDown"){e.preventDefault();reorder(middleIndex,middleIndex+(e.key==="ArrowUp"?-1:1));}}}><DotsSixVertical size={18}/></button>}
        {stage.id==='progress'&&<button type="button" className="icon-action visibility-toggle" disabled={busy} aria-label={(stage.hidden?'显示':'隐藏')+stage.name} aria-pressed={Boolean(stage.hidden)} onClick={()=>void persist(workflow.stages.map(item=>item.id===stage.id?{...item,hidden:!stage.hidden}:item),'状态显示已保存')}>{stage.hidden?<EyeSlash size={17}/>:<Eye size={17}/>}</button>}
        {stage.id!=='progress'&&<button type="button" className="icon-action category-delete workflow-stage-delete" disabled={busy} aria-label={'删除'+stage.name} onClick={()=>void persist(workflow.stages.filter(item=>item.id!==stage.id),'状态已删除').then(ok=>{if(ok)restoreAddFocus.current=true;})}><Trash size={17}/></button>}
       </div>}
      </div>;
 };
 const addControl=<div className="workflow-add-row manager-actions">
    {adding?<form className="workflow-add-stage" data-settings-escape="self" onKeyDown={event=>{if(event.key==='Escape'&&!event.nativeEvent.isComposing){event.preventDefault();event.stopPropagation();setNewName('');setAdding(false);setError('');}}} onSubmit={async e=>{
     e.preventDefault();const stage={id:"stage-"+crypto.randomUUID(),name:newName.trim()};
     if(await persist([...workflow.stages.slice(0,-1),stage,workflow.stages[workflow.stages.length-1]],"状态已添加")){setNewName("");setAdding(false);}
    }}>
     <input ref={addInput} aria-label="新状态名称" placeholder="例如：待验收" value={newName} maxLength={16} disabled={busy} onChange={e=>setNewName(e.target.value)}/>
     <button type="submit" disabled={busy||!newName.trim()}>添加</button>
     <button type="button" disabled={busy} onClick={()=>{setNewName("");setAdding(false);setError("");}}>取消</button>
    </form>:<button ref={addTrigger} type="button" className="secondary-button add-category-button workflow-add-trigger" disabled={busy||workflow.stages.length>=20} onClick={()=>setAdding(true)}><Plus size={18}/>添加状态</button>}
   </div>;
 return <div className="workflow-status-manager">
  <section className="workflow-flow-section category-manager" aria-label="任务流转">
   <div className="category-list workflow-stages" role="list" aria-label="任务流转顺序" ref={listRef}>
    {workflow.stages.map((stage,index)=><Fragment key={stage.id}>{index===workflow.stages.length-1&&addControl}{renderStage(stage,index)}</Fragment>)}
   </div>
  </section>
  {children&&<section className="workflow-navigation" aria-label="导航显示"><div className="workflow-auxiliary-divider"><span>下列不参与流转</span></div>{children}</section>}
  {menuStage&&placement&&createPortal(<div className="pometodo-portal"><div ref={menuRef} data-settings-escape="self" className="popover category-context-menu workflow-icon-menu" role="menu" aria-label={menuStage.name+'图标'} style={{...placement,width:176}} onKeyDown={event=>{const items=Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button')??[]),index=items.indexOf(document.activeElement as HTMLButtonElement);if(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();event.stopPropagation();items[workflowIconFocusIndex(index,event.key)]?.focus({preventScroll:true});}}}>
   {STAGE_ICONS.map(icon=><button type="button" role="menuitemradio" key={icon.id} aria-label={icon.label} aria-checked={(menuStage.icon??'dots')===icon.id} disabled={busy} onClick={()=>void persist(workflow.stages.map(stage=>stage.id===menuStage.id?{...stage,icon:icon.id}:stage),'状态图标已保存').then(ok=>{if(ok)closeMenu(true);})}><WorkflowStageIcon stage={{id:menuStage.id,icon:icon.id}} size={20}/></button>)}
  </div></div>,document.body)}
 </div>;
}
