import {describe,it,expect} from 'vitest';
import {workflowTaskPresentation,defaultWorkflow} from './workflowPresentation';
import type {TodoTask} from '../../contracts/todo';
describe('业务阶段展示',()=>{
 const task={id:'a',status:'in_progress',completedAt:null,customerName:'',title:'虚构任务',note:'',receivedAt:'2026-10-24T00:00:00Z',dueAt:null,attachmentPaths:[]} as TodoTask;
 it('未开始保留历史但不显示撤销，已回填的系统进行中无历史也能退回',()=>{
  const history=[{stageId:'progress',startedAt:null,completedAt:null}];
  expect(workflowTaskPresentation({...task,status:'pending',workflow:{stageId:'pending',startedAt:null,history}},defaultWorkflow).canUndo).toBe(false);
  expect(workflowTaskPresentation({...task,workflow:{stageId:'progress',startedAt:null,history:[]}},defaultWorkflow)).toMatchObject({canUndo:true,undoLabel:'撤回',undoTitle:'退回未开始'});
  expect(workflowTaskPresentation({...task,status:'completed',workflow:{stageId:'done',startedAt:null,history:[]}},defaultWorkflow)).toMatchObject({canUndo:true,undoLabel:'撤回',undoTitle:'退回未开始'});
 });
 it('返回按真实目标名称，不按当前顺序猜测，未知自定义前序不提供返回',()=>{
  const config={revision:1,stages:[{id:'pending',name:'待安排'},{id:'review',name:'验收'},{id:'progress',name:'制作'},{id:'done',name:'归档完成'}]};
  const flow={stageId:'review',startedAt:null,history:[{stageId:'progress',startedAt:null,completedAt:null}]};
  expect(workflowTaskPresentation({...task,workflow:flow},config)).toMatchObject({canUndo:true,undoLabel:'撤回',undoTitle:'退回制作'});
  expect(workflowTaskPresentation({...task,workflow:{...flow,history:[]}},config).canUndo).toBe(false);
  expect(workflowTaskPresentation({...task,workflow:{...flow,history:[{stageId:'done',startedAt:null,completedAt:null}]}},config).undoTitle).toBe('恢复到归档完成');
  expect(workflowTaskPresentation({...task,status:'completed'},config).undoTitle).toBe('退回待安排');
 });
 it('缺工作流的旧任务保留三态映射，不虚构历史',()=>{
  expect(workflowTaskPresentation(task,defaultWorkflow)).toMatchObject({stageId:'progress',label:'进行中',advanceLabel:'完成',advanceKind:'complete',canUndo:true,undoLabel:'撤回',undoTitle:'退回未开始'});
 });
 it('中间步骤只提示下一环节，只有终点显示完成',()=>{
  const config={revision:1,stages:[{id:'pending',name:'未开始'},{id:'progress',name:'制作'},{id:'review',name:'验收'},{id:'done',name:'已完成'}]};
  expect(workflowTaskPresentation({...task,workflow:{stageId:'progress',startedAt:null,history:[]}},config)).toMatchObject({label:'制作',advanceLabel:'下一步',advanceKind:'next',advanceTitle:'下一步：验收'});
  expect(workflowTaskPresentation({...task,workflow:{stageId:'review',startedAt:null,history:[]}},config)).toMatchObject({advanceLabel:'完成'});
 });
 it('仅真实历史允许逐次撤销；旧任务终态仍可撤回',()=>{
  expect(workflowTaskPresentation({...task,status:'completed'},defaultWorkflow).canUndo).toBe(true);
  expect(workflowTaskPresentation({...task,workflow:{stageId:'progress',startedAt:null,history:[{stageId:'pending',startedAt:null,completedAt:null}]}},defaultWorkflow).canUndo).toBe(true);
 });
});
