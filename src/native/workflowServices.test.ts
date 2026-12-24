import {it,expect,vi} from 'vitest';
import {createTodoServices} from './todoServices';
it('工作流原生命令携带乐观版本，配置独立于旧导航键',async()=>{
 const invoke=vi.fn().mockResolvedValue({});const s=createTodoServices(invoke);
 await s.advanceTask!('task','v1');await s.undoTask!('task','v2');await s.moveTaskStage!('task','review','v3');await s.getWorkflow!();await s.setWorkflow!([{id:'pending',name:'待办'}],4);
 expect(invoke.mock.calls).toEqual([
  ['pometodo_advance_task',{id:'task',expectedUpdatedAt:'v1'}],['pometodo_undo_task',{id:'task',expectedUpdatedAt:'v2'}],['pometodo_move_task_stage',{id:'task',stageId:'review',expectedUpdatedAt:'v3'}],['pometodo_get_workflow',undefined],['pometodo_set_workflow',{stages:[{id:'pending',name:'待办'}],expectedRevision:4}]
 ]);
});
