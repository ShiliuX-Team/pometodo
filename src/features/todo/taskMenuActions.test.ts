import { describe, expect, it } from "vitest";
import { getTaskMenuActions, selectTaskMenuActions } from "./taskMenuActions";

describe("任务菜单统一语义", () => {
  it('三点菜单只移除当前卡片已有的内联动作，未开始一键完成保留',()=>{
    const pending=getTaskMenuActions({status:'pending',urgent:false,waiting:false,hasSteps:false,workflowInfo:{advanceLabel:'开始',canUndo:false}});
    expect(selectTaskMenuActions(pending,'more',['start']).map(action=>action.id)).toEqual(['complete-now','urgent','steps','stop','delete']);
    const progress=getTaskMenuActions({status:'in_progress',urgent:false,waiting:false,hasSteps:false,workflowInfo:{advanceLabel:'下一步',advanceKind:'next',canUndo:true}});
    expect(selectTaskMenuActions(progress,'more',['complete','reopen']).map(action=>action.id)).toEqual(['urgent','steps','stop','delete']);
    expect(selectTaskMenuActions(progress,'more',['complete']).map(action=>action.id)).toEqual(['reopen','urgent','steps','stop','delete']);
    expect(progress.map(action=>action.id)).toEqual(['complete','reopen','urgent','steps','stop','delete']);
  });
  it('右键菜单完整保留动作和顺序，没有内联动作的三点菜单也不减项',()=>{
    const actions=getTaskMenuActions({status:'in_progress',urgent:false,waiting:false,hasSteps:false});
    expect(selectTaskMenuActions(actions,'context',['complete','reopen'])).toEqual(actions);
    const completed=getTaskMenuActions({status:'completed',urgent:false,waiting:false,hasSteps:false});
    expect(selectTaskMenuActions(completed,'more',[]).map(action=>action.id)).toEqual(['reopen','delete']);
  });
  it('已完成撤回显示真实目标，未开始即便传入历史也不出现返回',()=>{
    expect(getTaskMenuActions({status:'completed',urgent:false,waiting:false,hasSteps:false,workflowInfo:{advanceLabel:'完成',canUndo:true,undoLabel:'撤回',undoTitle:'退回验收'}})[0]).toEqual({id:'reopen',label:'撤回',title:'退回验收'});
    expect(getTaskMenuActions({status:'pending',urgent:false,waiting:false,hasSteps:false,workflowInfo:{advanceLabel:'开始',canUndo:true,undoLabel:'恢复到制作'}}).some(a=>a.id==='reopen')).toBe(false);
  });
  it("流转未开始保留一键完成，旧进行中保留退回入口", () => {
    expect(getTaskMenuActions({status:'pending',urgent:false,waiting:false,hasSteps:false,workflowInfo:{advanceLabel:'开始',canUndo:false}}).slice(0,2)).toEqual([{id:'start',label:'开始'},{id:'complete-now',label:'完成'}]);
    expect(getTaskMenuActions({status:'in_progress',urgent:false,waiting:false,hasSteps:false,workflowInfo:{advanceLabel:'下一步',advanceKind:'next',advanceTitle:'下一步：验收',canUndo:true,undoLabel:'撤回',undoTitle:'退回未开始'}}).slice(0,2)).toEqual([{id:'complete',label:'下一步',title:'下一步：验收',icon:'next'},{id:'reopen',label:'撤回',title:'退回未开始'}]);
  });
  it("未开始提供完成，已有步骤保留步骤入口", () => {
    expect(getTaskMenuActions({ status: "pending", urgent: false, waiting: false, hasSteps: false }).map(item => item.id))
      .toEqual(["start", "complete", "urgent", "steps", "stop", "delete"]);
    expect(getTaskMenuActions({ status: "in_progress", urgent: true, waiting: true, hasSteps: true }).map(item => item.label))
      .toEqual(["完成", "撤回", "取消待回复", "搁置", "删除"]);
  });
  it('普通菜单不再新增待回复，保留旧标记取消及未加急的开启入口',()=>{
    const ordinary=getTaskMenuActions({status:'in_progress',urgent:false,waiting:false,hasSteps:false});
    expect(ordinary.some(item=>item.id==='waiting')).toBe(false);
    expect(ordinary.find(item=>item.id==='urgent')?.label).toBe('加急');
    const marked=getTaskMenuActions({status:'pending',urgent:true,waiting:true,hasSteps:false});
    expect(marked.some(item=>item.id==='urgent')).toBe(false);
    expect(marked.find(item=>item.id==='waiting')?.label).toBe('取消待回复');
  });
});
