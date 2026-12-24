import {useEffect,useRef,useState,type ReactElement,type ReactNode} from "react";
import type {WorkflowDefinition} from "../../../contracts/todo";
import type {WorkspaceTask} from "./formalTodoAdapter";
import type {WorkspaceTaskAction} from "./WorkspaceTaskCard";
import {workflowTaskPresentation} from "../workflowPresentation";
import {isOverviewCompletedToday} from "./overviewModel";
import {beginOverviewPointerDrag} from "./overviewPointerDrag";
import {DotsSixVertical} from "./icons";
import "./workflow-views.css";

export function groupWorkflowOverview(tasks:readonly WorkspaceTask[],workflow:WorkflowDefinition,now:Date):Record<string,WorkspaceTask[]> {
 const groups:Record<string,WorkspaceTask[]>=Object.fromEntries(workflow.stages.map(stage=>[stage.id,[]]));
 for(const task of tasks){if(task.status==="stopped"||task.task.archivedAt)continue;if(task.status==="completed"&&!isOverviewCompletedToday(task,now))continue;const id=workflowTaskPresentation(task.task,workflow).stageId;if(groups[id])groups[id].push(task);}
 return groups;
}
export interface WorkflowOverviewProps {
 tasks:readonly WorkspaceTask[];workflow:WorkflowDefinition;now?:Date;hiddenStageIds?:readonly string[];busyTaskIds?:readonly string[];
 onSelect(task:WorkspaceTask):void;onAction(task:WorkspaceTask,action:WorkspaceTaskAction):void;
 onMoveStage(task:WorkspaceTask,stageId:string):void;
 renderCard(task:WorkspaceTask,dragHandle:ReactNode):ReactNode;
}
export function WorkflowOverview({tasks,workflow,now=new Date(),hiddenStageIds=[],busyTaskIds=[],onMoveStage,renderCard}:WorkflowOverviewProps):ReactElement {
 const root=useRef<HTMLDivElement>(null),cleanup=useRef<(()=>void)|null>(null),[drag,setDrag]=useState<{taskId:string;target:string|null}|null>(null);
 useEffect(()=>()=>cleanup.current?.(),[]);useEffect(()=>{cleanup.current?.();},[workflow.revision]);
 const groups=groupWorkflowOverview(tasks,workflow,now),stages=workflow.stages.filter(stage=>!hiddenStageIds.includes(stage.id));
 return <div className="workspace-overview workflow-overview" ref={root}><div className="overview-board-viewport"><div className="workflow-stage-board" style={{gridTemplateColumns:`repeat(${Math.max(1,stages.length)},minmax(220px,1fr))`}}>{stages.map(stage=><section className={`overview-column${drag?.target===stage.id?" is-drop-target":""}`} key={stage.id} data-overview-column={stage.id}><header className="overview-column-head"><h2><span className={`overview-column-dot ${stage.id==="done"?"is-completed":""}`}/>{stage.name}{stage.id==="done"?" · 今天":""}</h2><span className="overview-column-count">{groups[stage.id].length}</span></header><div className="overview-column-list overview-column-cards">{groups[stage.id].map(task=>{const disabled=busyTaskIds.includes(task.id);const handle=<button type="button" className="overview-drag-handle" aria-label={`拖动${task.title}`} disabled={disabled} title="拖动更换阶段，或用左右方向键" onPointerDown={event=>{if(event.button!==0||disabled||!root.current)return;const card=event.currentTarget.closest<HTMLElement>(".task-card");if(!card)return;event.preventDefault();event.stopPropagation();cleanup.current?.();cleanup.current=beginOverviewPointerDrag(event.nativeEvent,card,root.current,{onStart:()=>setDrag({taskId:task.id,target:null}),onTarget:target=>setDrag({taskId:task.id,target}),onEnd:()=>{setDrag(null);cleanup.current=null;},onDrop:target=>{if(target!==stage.id&&workflow.stages.some(item=>item.id===target))onMoveStage(task,target);}});}} onKeyDown={event=>{if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight")return;event.preventDefault();event.stopPropagation();const index=stages.findIndex(item=>item.id===stage.id),target=stages[index+(event.key==="ArrowLeft"?-1:1)];if(target)onMoveStage(task,target.id);}}><DotsSixVertical size={18}/></button>;return <div className={`overview-card-shell${drag?.taskId===task.id?" is-dragging-source":""}`} key={task.id}>{renderCard(task,handle)}</div>;})}</div></section>)}</div></div></div>;
}
