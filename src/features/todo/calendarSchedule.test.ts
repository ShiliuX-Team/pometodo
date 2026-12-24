import {it,expect} from 'vitest';
import {calendarScheduleDraft,calendarUndoDraft,readCalendarScheduleUndo} from './calendarSchedule';
import type {TodoTask} from '../../contracts/todo';
const task={id:'a',title:'卡片',customerName:'',note:'原文',status:'in_progress',dueAt:null,receivedAt:'2026-10-20T09:00:00Z',completedAt:null,urgentAt:null,attachmentPaths:['file'],steps:[{id:'step',text:'事项',completed:false}]} as TodoTask;
it('未排期安排只改due，非法日期和已有排期拒绝',()=>{
 const {draft,undo}=calendarScheduleDraft(task,'2026-10-24');expect(draft).toMatchObject({title:task.title,note:task.note,steps:task.steps,attachmentPaths:task.attachmentPaths});expect(draft.dueAt).not.toBeNull();
 expect(()=>calendarScheduleDraft(task,'2026-02-30')).toThrow();expect(()=>calendarScheduleDraft({...task,dueAt:draft.dueAt},'2026-10-25')).toThrow();expect(undo.id).toBe('a');
});
it('撤销合并最新字段且不覆盖后续改期',()=>{
 const {draft,undo}=calendarScheduleDraft(task,'2026-10-24');
 const latest={...task,dueAt:draft.dueAt,note:'后改备注'};
 expect(calendarUndoDraft(latest,undo)).toMatchObject({note:'后改备注',dueAt:null});
 expect(()=>calendarUndoDraft({...latest,dueAt:'2026-10-25T00:00:00Z'},undo)).toThrow();
});
it('持久化撤销令牌可往返，非法缓存不进入真实写入',()=>{
 const {undo}=calendarScheduleDraft(task,'2026-10-24');expect(readCalendarScheduleUndo(JSON.stringify(undo))).toEqual(undo);expect(readCalendarScheduleUndo('{')).toBeNull();expect(readCalendarScheduleUndo(JSON.stringify({...undo,dueAt:'bad'}))).toBeNull();
});
