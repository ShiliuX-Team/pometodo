import { describe, expect, it } from "vitest";
import type { TodoTask } from "../../../contracts/todo";
import { applyTaskDateQuickPatch, taskDateQuickPatch, taskDateQuickValue } from "./taskDateQuickEdit";

const task:TodoTask={id:"date-test",customerName:"虚构来源",category:"工作",title:"虚构任务",note:"保留备注",status:"pending",receivedAt:"2026-10-01T00:00:00Z",startAt:"2026-10-20T08:00:00Z",dueAt:new Date(2026,9,22,16,30).toISOString(),reminderAt:new Date(2026,9,21,9,0).toISOString(),completedAt:null,attachmentPaths:["opaque"],steps:[{id:"s",text:"原步骤",completed:false}],repeat:{unit:"day",interval:2,anchor:"2026-10-22",weekdays:[],monthDay:22,until:null,mode:"fixed"}};
describe("任务日期快捷修改字段边界",()=>{
  it("沿用核心约束：已完成重复任务先撤回才能改排期",()=>{
    const completed={...task,status:"completed" as const};
    expect(()=>applyTaskDateQuickPatch(completed,{kind:"reminder",reminderAt:null})).toThrow("请先撤回完成");
    expect(()=>applyTaskDateQuickPatch({...completed,repeat:null},{kind:"reminder",reminderAt:null})).not.toThrow();
  });
  it("按本地日期和时间回显，规则草稿独立于原任务",()=>{
    const due=taskDateQuickValue(task,"due");
    expect(due).toEqual({date:"2026-10-22",time:"16:30",repeat:task.repeat});
    due.repeat!.interval=4;expect(task.repeat!.interval).toBe(2);
    expect(taskDateQuickValue(task,"reminder")).toEqual({date:"2026-10-21",time:"09:00",repeat:null});
  });
  it("交付修改不改变提醒、开始、内容、附件及步骤",()=>{
    const patch=taskDateQuickPatch("due",{date:"2026-10-24",time:"14:30",repeat:task.repeat!});
    const result=applyTaskDateQuickPatch(task,patch);
    expect(result).toEqual({customerName:task.customerName,category:task.category,title:task.title,note:task.note,receivedAt:task.receivedAt,startAt:task.startAt,dueAt:new Date(2026,9,24,14,30).toISOString(),reminderAt:task.reminderAt,repeat:task.repeat,steps:task.steps,attachmentPaths:task.attachmentPaths});
    expect(Object.keys(patch).sort()).toEqual(["dueAt","kind","repeat"]);
  });
  it("清除交付同步取消重复，关闭提醒不触碰交付及重复",()=>{
    expect(taskDateQuickPatch("due",{date:"",time:"",repeat:task.repeat!})).toEqual({kind:"due",dueAt:null,repeat:null});
    const patch=taskDateQuickPatch("reminder",{date:"",time:"",repeat:null});
    expect(patch).toEqual({kind:"reminder",reminderAt:null});
    expect(applyTaskDateQuickPatch(task,patch)).toMatchObject({dueAt:task.dueAt,repeat:task.repeat,reminderAt:null});
  });
  it("拒绝日期不全、错误时间或无效重复，不以清空代替错误",()=>{
    expect(()=>taskDateQuickPatch("reminder",{date:"2026-10-22",time:"",repeat:null})).toThrow();
    expect(()=>taskDateQuickPatch("due",{date:"2026-02-30",time:"16:00",repeat:null})).toThrow();
    expect(()=>taskDateQuickPatch("due",{date:"2026-10-22",time:"25:00",repeat:null})).toThrow();
    expect(()=>taskDateQuickPatch("due",{date:"2026-10-22",time:"",repeat:{...task.repeat!,until:"2026-10-21"}})).toThrow();
  });
});
