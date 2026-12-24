import type {TodoTask} from "../../../contracts/todo";

export type RecordDateBasis = "completedAt" | "createdAt" | "dueAt";
export type RecordRange = "month" | "all" | "custom";
export const UNKNOWN_COMPLETION_DAY = "unknown-completion";
export interface RecordScope {basis:RecordDateBasis;range:RecordRange;month:string;from?:string;to?:string}
export function localDateKey(date:Date):string {
 return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
}
/** A missing creation/completion field stays unknown; never substitute receivedAt. */
export function recordDate(task:TodoTask,basis:RecordDateBasis):Date|null {
 if(basis==="completedAt"&&task.status!=="completed")return null;
 const value=task[basis];if(!value)return null;
 const date=new Date(value);return Number.isFinite(date.getTime())?date:null;
}
export function selectRecordTasks(tasks:readonly TodoTask[],scope:RecordScope):TodoTask[] {
 const rows=tasks.map(task=>{const date=recordDate(task,scope.basis);return {task,date,day:date?localDateKey(date):null};});
 return rows.filter(({task,day})=>{
  if(!day)return scope.basis==="completedAt"&&scope.range==="all"&&task.status==="completed";
  if(scope.range==="all")return true;
  if(scope.range==="month")return day.slice(0,7)===scope.month;
  return Boolean(scope.from&&scope.to&&scope.from<=scope.to&&day>=scope.from&&day<=scope.to);
 })
 .sort((a,b)=>(a.date&&b.date?b.date.getTime()-a.date.getTime():a.date?-1:b.date?1:0)||a.task.id.localeCompare(b.task.id)).map(row=>row.task);
}
export function recordGroups(tasks:readonly TodoTask[],basis:RecordDateBasis):{day:string;tasks:TodoTask[]}[] {
 const groups=new Map<string,TodoTask[]>();
 for(const task of tasks){const date=recordDate(task,basis);const day=date?localDateKey(date):basis==="completedAt"&&task.status==="completed"?UNKNOWN_COMPLETION_DAY:null;if(!day)continue;const group=groups.get(day)??[];group.push(task);groups.set(day,group);}
 return [...groups.entries()].sort(([a],[b])=>a===UNKNOWN_COMPLETION_DAY?1:b===UNKNOWN_COMPLETION_DAY?-1:b.localeCompare(a)).map(([day,items])=>({day,tasks:items}));
}
export function shiftRecordMonth(month:string,amount:number):string {
 const [year,index]=month.split("-").map(Number);const date=new Date(year,index-1+amount,1,12);return localDateKey(date).slice(0,7);
}
export function calendarDays(month:string):(string|null)[] {
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return [];
 const [year,index]=month.split("-").map(Number),first=new Date(year,index-1,1,12),offset=(first.getDay()+6)%7,days=new Date(year,index,0,12).getDate();
 return Array.from({length:Math.ceil((offset+days)/7)*7},(_,i)=>i<offset||i>=offset+days?null:`${month}-${String(i-offset+1).padStart(2,"0")}`);
}
export function dueDateKey(task:TodoTask):string|null {const date=recordDate(task,"dueAt");return date?localDateKey(date):null;}
