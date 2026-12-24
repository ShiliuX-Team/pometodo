import type {TodoTask} from '../../contracts/todo';
import {applyTaskDateQuickPatch} from './next/taskDateQuickEdit';
import {toTodoIsoDate,toTodoDateInputValue} from './todoModel';
export interface CalendarScheduleUndo {id:string;beforeDueAt:string|null;dueAt:string;repeat:string;}
/** 只保存撤销令牌，任务正文和数据仍由原生库提供；不信任浏览器缓存。 */
export function readCalendarScheduleUndo(raw:string|null):CalendarScheduleUndo|null{
 try{const v=raw?JSON.parse(raw):null;return v&&typeof v.id==='string'&&v.id.length<=100&&typeof v.dueAt==='string'&&Number.isFinite(new Date(v.dueAt).getTime())&&(v.beforeDueAt===null||typeof v.beforeDueAt==='string')&&typeof v.repeat==='string'&&v.repeat.length<=4000?{id:v.id,beforeDueAt:v.beforeDueAt,dueAt:v.dueAt,repeat:v.repeat}:null;}catch{return null;}
}
export function calendarScheduleDraft(task:TodoTask,day:string){
 if(task.dueAt)throw new Error('任务已有排期，请刷新后重试');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||toTodoDateInputValue(day)!==day)throw new Error('请选择有效日期');
 const date=new Date(`${day}T12:00:00`);if(!Number.isFinite(date.getTime())||toTodoDateInputValue(date.toISOString())!==day)throw new Error('请选择有效日期');
 const dueAt=toTodoIsoDate(day);
 if(!dueAt)throw new Error('请选择有效日期');
 return {draft:applyTaskDateQuickPatch(task,{kind:'due',dueAt,repeat:task.repeat??null}),undo:{id:task.id,beforeDueAt:task.dueAt,dueAt,repeat:JSON.stringify(task.repeat??null)} satisfies CalendarScheduleUndo};
}
export function calendarUndoDraft(task:TodoTask,undo:CalendarScheduleUndo){
 if(task.id!==undo.id||task.dueAt!==undo.dueAt||JSON.stringify(task.repeat??null)!==undo.repeat)throw new Error('排期或重复规则已变动，本次撤销已失效');
 return applyTaskDateQuickPatch(task,{kind:'due',dueAt:undo.beforeDueAt,repeat:task.repeat??null});
}
