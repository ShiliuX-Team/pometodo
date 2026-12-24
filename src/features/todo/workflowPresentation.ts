import type {TodoTask,WorkflowDefinition} from '../../contracts/todo';
export const defaultWorkflow:WorkflowDefinition={revision:0,stages:[{id:'pending',name:'未开始'},{id:'progress',name:'进行中'},{id:'done',name:'已完成'}]};
/** 展示只读；任何状态、历史与时间写入都交回原生事务。 */
export function workflowTaskPresentation(task:TodoTask,config:WorkflowDefinition){
 const mapped=task.status==='pending'?'pending':task.status==='completed'?'done':'progress';
 const candidate=task.workflow?.stageId??mapped;
 const stages=config.stages;
 const index=stages.findIndex(s=>s.id===candidate);
 const stage=index>=0?stages[index]:stages.find(s=>s.id===mapped);
 const next=index>=0?stages[index+1]:stages.find(s=>s.id==='done');
 const previous=task.workflow?.history.at(-1);
 const legacyReturn=task.status==='completed'&&!previous
  ? task.stepCompletion?.previousStatus==='in_progress'?'progress':'pending'
  : task.status==='in_progress'&&candidate==='progress'&&!previous?'pending':null;
 const undoStageId=previous?.stageId??legacyReturn;
 const undoStage=stages.find(item=>item.id===undoStageId);
 const canUndo=task.status!=='pending'&&Boolean(undoStage);
 const undoTitle=undoStage?(undoStage.id==='done'?`恢复到${undoStage.name}`:`退回${undoStage.name}`):'暂无可返回状态';
 const advanceKind: 'start'|'next'|'complete'=task.status==='pending'?'start':next&&next.id!=='done'?'next':'complete';
 const advanceLabel=advanceKind==='start'?'开始':advanceKind==='next'?'下一步':'完成';
 const advanceTitle=next?`${advanceLabel}：${next.name}`:advanceLabel;
 return {stageId:stage?.id??mapped,label:stage?.name??defaultWorkflow.stages.find(s=>s.id===mapped)!.name,advanceKind,advanceLabel,advanceTitle,canUndo,undoLabel:'撤回',undoTitle};
}
