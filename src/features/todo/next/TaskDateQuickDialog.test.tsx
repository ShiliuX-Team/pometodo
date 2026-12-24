import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TodoTask } from "../../../contracts/todo";
import type { EditorDateValue } from "./EditorDateDialog";
import { TaskDateQuickDialog } from "./TaskDateQuickDialog";

const hooks=vi.hoisted(()=>({slots:[] as unknown[],cursor:0}));
vi.mock("react",async original=>({...await original<typeof import("react")>(),
  useState:(initial:unknown)=>{const slot=hooks.cursor++;if(!(slot in hooks.slots))hooks.slots[slot]=typeof initial==="function"?initial():initial;return [hooks.slots[slot],(next:unknown)=>{hooks.slots[slot]=typeof next==="function"?next(hooks.slots[slot]):next;}];},
  useRef:(current:unknown)=>{const slot=hooks.cursor++;if(!(slot in hooks.slots))hooks.slots[slot]={current};return hooks.slots[slot];},
}));
const task:TodoTask={id:"quick",customerName:"",title:"虚构任务",note:"",status:"pending",receivedAt:"2026-10-01",dueAt:new Date(2026,9,22,16).toISOString(),reminderAt:new Date(2026,9,21,9).toISOString(),completedAt:null,attachmentPaths:[]};
beforeEach(()=>{hooks.slots=[];hooks.cursor=0;});afterEach(()=>vi.restoreAllMocks());
function fixture(onSave=vi.fn(async():Promise<void>=>undefined),onClose=vi.fn(async():Promise<void>=>undefined)) {
  const render=()=>{hooks.cursor=0;return (TaskDateQuickDialog({task,kind:"due",onSave,onClose}) as ReactElement<{onDraft(value:EditorDateValue):void;onDismiss(value:EditorDateValue):Promise<void>;onClear():Promise<void>;onClose():void;saving:boolean;error:string}>).props;};
  return {render,onSave,onClose};
}
describe("列表快捷日期编辑的提交边界",()=>{
  it("选择日期不提前落盘；收起时只提交日期补丁",async()=>{
    const f=fixture();const next={date:"2026-10-25",time:"14:30",repeat:null};
    f.render().onDraft(next);expect(f.onSave).not.toHaveBeenCalled();
    await f.render().onDismiss(next);
    expect(f.onSave).toHaveBeenCalledWith({kind:"due",dueAt:new Date(2026,9,25,14,30).toISOString(),repeat:null});
  });
  it("保存失败保留窗口与错误，保存中拒绝重复提交和关闭",async()=>{
    let reject!:(error:Error)=>void;
    const f=fixture(vi.fn(()=>new Promise<void>((_resolve,rejectPromise)=>{reject=rejectPromise;})));
    const value={date:"2026-10-25",time:"14:30",repeat:null};
    const first=f.render().onDismiss(value);
    expect(f.render().saving).toBe(true);
    await f.render().onDismiss(value);
    expect(f.onSave).toHaveBeenCalledOnce();expect(f.onClose).not.toHaveBeenCalled();
    reject(new Error("模拟写入失败"));await first;
    expect(f.render().error).toBe("模拟写入失败");expect(f.render().saving).toBe(false);expect(f.onClose).not.toHaveBeenCalled();
  });
  it("取消交付只清局部草稿，收起提交交付清空与取消重复",async()=>{
    const f=fixture();const empty={date:"",time:"",repeat:null};
    expect(f.render().onClear).toBeUndefined();f.render().onDraft(empty);expect(f.onSave).not.toHaveBeenCalled();
    await f.render().onDismiss(empty);
    expect(f.onSave).toHaveBeenCalledWith({kind:"due",dueAt:null,repeat:null});expect(f.onClose).toHaveBeenCalledOnce();
  });
  it("打开无更改直接收起，不写入",async()=>{
    const f=fixture();await f.render().onDismiss({date:"2026-10-22",time:"16:00",repeat:null});
    expect(f.onSave).not.toHaveBeenCalled();expect(f.onClose).toHaveBeenCalledOnce();
  });
  it("保存成功但宿主收起失败时保留窗口，重试不重复写入",async()=>{
    let closes=0;const onClose=vi.fn(async()=>{if(++closes===1)throw Error("关闭未完成");});
    const f=fixture(undefined,onClose);const value={date:"2026-10-25",time:"14:30",repeat:null};
    await f.render().onDismiss(value);expect(f.render().error).toBe("关闭未完成");
    await f.render().onDismiss(value);expect(f.onSave).toHaveBeenCalledOnce();expect(onClose).toHaveBeenCalledTimes(2);
  });
  it("选择超过重复截止日期的临时草稿不令重渲染抛错，保存仍拒绝",async()=>{
    const repeated:TodoTask={...task,repeat:{unit:"day",interval:1,anchor:"2026-10-22",weekdays:[],monthDay:22,until:"2026-10-24",mode:"fixed"}};
    const onSave=vi.fn(async()=>undefined),onClose=vi.fn();
    const render=()=>{hooks.cursor=0;return (TaskDateQuickDialog({task:repeated,kind:"due",onSave,onClose}) as ReactElement<{onDraft(value:EditorDateValue):void;onDismiss(value:EditorDateValue):Promise<void>;error:string}>).props;};
    const invalid={date:"2026-10-25",time:"16:00",repeat:repeated.repeat!};
    render().onDraft(invalid);expect(()=>render()).not.toThrow();
    await render().onDismiss(invalid);expect(onSave).not.toHaveBeenCalled();expect(onClose).not.toHaveBeenCalled();expect(render().error).toBe("请检查交付日期和重复设置");
  });
});
