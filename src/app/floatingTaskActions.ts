import type {TodoServices,TodoTask} from "../contracts/todo";
import type {TaskMenuAction} from "../features/todo/taskMenuActions";

/** 完成始终走核心状态事务；重复任务下一期由原事务原子生成。 */
export async function performFloatingTaskAction(services:TodoServices,snapshot:TodoTask,action:TaskMenuAction["id"]):Promise<{tasks:TodoTask[]|null;saved?:TodoTask;refreshFailed?:boolean}> {
  const task=(await services.listTasks()).find(item=>item.id===snapshot.id);
  if(!task)throw new Error("任务已不存在，请关闭后重试");
  let saved:TodoTask|undefined;
  if(action==="complete"||action==="start"||action==="reopen") saved=services.advanceTask&&services.undoTask?await (action==='reopen'?services.undoTask:services.advanceTask)(task.id,task.updatedAt):await services.setTaskStatus(task.id,action==="complete"?"completed":action==="start"?"in_progress":"pending",task.updatedAt);
  else if(action==="complete-now") saved=await services.setTaskStatus(task.id,"completed",task.updatedAt);
  else if(action==="urgent") saved=await services.setTaskUrgent(task.id,!task.urgentAt);
  else if(action==="waiting") saved=await services.setTaskWaiting(task.id,!task.waitingAt);
  else if(action==="stop") saved=await services.archiveTask(task.id);
  else if(action==="restore") saved=await services.restoreTask(task.id);
  else if(action==="delete") await services.deleteTask(task.id);
  else throw new Error("该操作需要打开任务详情");
  try{return {tasks:await services.listTasks(),saved};}
  catch{return {tasks:null,saved,refreshFailed:true};}
}
