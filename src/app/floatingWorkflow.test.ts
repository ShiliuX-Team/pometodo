import {it,expect,vi} from 'vitest';
import {performFloatingTaskAction} from './floatingTaskActions';
import type {TodoServices,TodoTask} from '../contracts/todo';
it('浮球菜单一键完成直接到终点，且用最新版本校验',async()=>{
 const task={id:'a',status:'pending',updatedAt:'current'} as TodoTask;
 const advanceTask=vi.fn(),undoTask=vi.fn(),setTaskStatus=vi.fn().mockResolvedValue({...task,status:'completed'});
 const services={listTasks:async()=>[task],advanceTask,undoTask,setTaskStatus} as unknown as TodoServices;
 await performFloatingTaskAction(services,{...task,updatedAt:'old'},'complete-now');
 expect(setTaskStatus).toHaveBeenCalledWith('a','completed','current');expect(advanceTask).not.toHaveBeenCalled();
});
it('浮球开始完成共用逐阶段推进，撤销读真实历史，不直接写完成态',async()=>{
 const task={id:'a',status:'in_progress',updatedAt:'current'} as TodoTask;
 const advanceTask=vi.fn().mockResolvedValue({...task,workflow:{stageId:'review',startedAt:null,history:[]}}),undoTask=vi.fn().mockResolvedValue(task),setTaskStatus=vi.fn();
 const services={listTasks:async()=>[task],advanceTask,undoTask,setTaskStatus} as unknown as TodoServices;
 await performFloatingTaskAction(services,task,'complete');await performFloatingTaskAction(services,task,'reopen');
 expect(advanceTask).toHaveBeenCalledWith('a','current');expect(undoTask).toHaveBeenCalledWith('a','current');expect(setTaskStatus).not.toHaveBeenCalled();
});
