import type {TodoTask,WorkflowDefinition} from '../../contracts/todo';
import type {TodoTabLabelKey} from '../../contracts/todoTabs';
import type {StatusTab} from './next/WorkspaceSidebar';
import {workflowTaskPresentation} from './workflowPresentation';

export function filterWorkflowStage<T extends TodoTask>(tasks:T[],stageId:string|null,workflow:WorkflowDefinition):T[]{
 return stageId?tasks.filter(task=>!task.archivedAt&&workflowTaskPresentation(task,workflow).stageId===stageId):tasks;
}

/** 两种形态只改变排版，入口名称、顺序及数量来自同一份配置和筛选池。 */
export function buildWorkflowNavigation(workflow:WorkflowDefinition,tasks:TodoTask[],auxiliary:{today:number;stopped:number;todayLabel:string;stoppedLabel:string;hidden:readonly TodoTabLabelKey[];revealStage?:string|null}):StatusTab[]{
 const tabs:StatusTab[]=workflow.stages.filter(stage=>stage.id!=='progress'||!stage.hidden||stage.id===auxiliary.revealStage).map(stage=>({id:stage.id==='pending'?'pending':stage.id==='done'?'completed':'in-progress',stageId:stage.id,icon:stage.icon,label:stage.name,count:filterWorkflowStage(tasks,stage.id,workflow).length}));
 if(!auxiliary.hidden.includes('today'))tabs.unshift({id:'today',label:auxiliary.todayLabel,count:auxiliary.today});
 if(!auxiliary.hidden.includes('archived'))tabs.push({id:'stopped',label:auxiliary.stoppedLabel,count:auxiliary.stopped});
 return tabs;
}
