import type { TodoStatus } from "../../contracts/todo";

export interface TaskMenuAction {
  id: "start" | "urgent" | "waiting" | "stop" | "complete" | "complete-now" | "delete" | "reopen" | "restore" | "steps";
  label: string;
  title?:string;
  icon?:'next';
  danger?: boolean;
}

/** 三点只呈现内联按钮以外的动作，右键保留完整操作入口。 */
export function selectTaskMenuActions(actions:TaskMenuAction[],surface:'more'|'context',inlineActions:readonly TaskMenuAction['id'][]):TaskMenuAction[] {
  return surface==='context'?actions:actions.filter(action=>!inlineActions.includes(action.id));
}

/** 主卡与浮球只在展示和执行入口上不同，状态菜单在这里统一生成。 */
export function getTaskMenuActions(task: {status:TodoStatus|"stopped";urgent:boolean;waiting:boolean;hasSteps:boolean;workflowInfo?:{advanceLabel:string;advanceKind?:'start'|'next'|'complete';advanceTitle?:string;canUndo:boolean;undoLabel?:string;undoTitle?:string}}):TaskMenuAction[] {
  const actions:TaskMenuAction[]=[];
  if(task.status==="pending") actions.push({id:"start",label:"开始"},{id:"complete",label:"完成"});
  if(task.status==="in_progress") actions.push({id:"complete",label:"完成"},{id:"reopen",label:"撤回"});
  if(task.status==="completed"&&(!task.workflowInfo||task.workflowInfo.canUndo)) actions.push({id:"reopen",label:'撤回',...(task.workflowInfo?.undoTitle?{title:task.workflowInfo.undoTitle}:{})});
  if(task.workflowInfo&&(task.status==='pending'||task.status==='in_progress')){
    const info=task.workflowInfo,kind=info.advanceKind??(task.status==='pending'?'start':info.advanceLabel.startsWith('下一步')?'next':'complete');
    actions.splice(0,actions.length,{id:task.status==='pending'?'start':'complete',label:kind==='start'?'开始':kind==='next'?'下一步':'完成',...(info.advanceTitle?{title:info.advanceTitle}:{}),...(kind==='next'?{icon:'next' as const}:{})},...(task.status==='pending'?[{id:'complete-now' as const,label:'完成'}]:[]),...(task.status!=='pending'&&info.canUndo?[{id:'reopen' as const,label:'撤回',...(info.undoTitle?{title:info.undoTitle}:{})}]:[]));
  }
  if(task.status==="pending"||task.status==="in_progress") {
    if(!task.urgent) actions.push({id:"urgent",label:"加急"});
    if(!task.hasSteps) actions.push({id:"steps",label:"步骤"});
  }
  if((task.status==="pending"||task.status==="in_progress")&&task.waiting) actions.push({id:"waiting",label:"取消待回复"});
  if(task.status==="pending"||task.status==="in_progress") actions.push({id:"stop",label:"搁置"});
  actions.push({id:"delete",label:"删除",danger:true});
  return actions;
}
