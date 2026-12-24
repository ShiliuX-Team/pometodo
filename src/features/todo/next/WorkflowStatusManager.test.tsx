import {describe,it,expect} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {WorkflowStatusManager,validateWorkflowNames,reorderWorkflowStages} from "./WorkflowStatusManager";
const stages=[{id:"pending",name:"未开始"},{id:"progress",name:"进行中"},{id:"review",name:"待验收"},{id:"done",name:"已完成"}];
describe("workflow manager",()=>{
 it('单个中间阶段没有排序把手，两个中间阶段显示两个把手，端点不再标起止',()=>{
  const render=(items:typeof stages)=>renderToStaticMarkup(<WorkflowStatusManager workflow={{revision:1,stages:items}} saving={false} onSave={async()=>({ok:true})}/>);
  const single=render(stages.filter(s=>s.id!=='review'));expect(single).not.toContain('拖动排序');expect(single).not.toContain('workflow-stage-role');
  expect(render(stages).match(/class="drag-handle"/g)).toHaveLength(2);
 });
 it("keeps just the state list and same-page auxiliary rows",()=>{
  const html=renderToStaticMarkup(<WorkflowStatusManager workflow={{revision:1,stages}} saving={false} onSave={async()=>({ok:true})}><p>今日显示设置</p></WorkflowStatusManager>);
  expect(html).toContain('aria-label="任务流转"');expect(html).toContain('aria-label="导航显示"');
  expect(html).not.toContain('workflow-description');expect(html).not.toContain('<h3>导航显示</h3>');expect(html).toContain('下列不参与流转');
  expect(html).not.toContain('workflow-stage-number');expect(html).not.toContain('<h3>任务流转</h3>');
  expect(html.indexOf('添加状态')).toBeLessThan(html.indexOf('已完成名称'));
  expect(html.indexOf('添加状态')).toBeGreaterThan(html.indexOf('待验收名称'));
  expect(html).not.toContain('aria-label="隐藏待验收"');
  expect(html).toContain('aria-label="选择进行中图标"');expect(html).toContain('aria-haspopup="menu"');
  expect(html).not.toContain('更多操作');expect(html).toContain('aria-label="隐藏进行中"');
  expect(html).toContain('aria-label="删除待验收"');expect(html).not.toContain('aria-label="删除进行中"');
  expect(html).not.toContain('aria-label="选择未开始图标"');expect(html).not.toContain('aria-label="选择已完成图标"');
 });
 it("retains fixed endpoints and required progress",()=>{expect(reorderWorkflowStages(stages,0,2)).toEqual(stages);expect(reorderWorkflowStages(stages,1,3)).toEqual(stages);expect(reorderWorkflowStages(stages,1,2).map(s=>s.id)).toEqual(["pending","review","progress","done"]);});
 it("rejects blank and duplicate names",()=>{expect(validateWorkflowNames([{id:"a",name:" "}])).toBeTruthy();expect(validateWorkflowNames([{id:"a",name:"同名"},{id:"b",name:"同名"}])).toBeTruthy();expect(validateWorkflowNames(stages)).toBeNull();});
 it("keeps auxiliary rows and metadata without endpoint badges",()=>{const html=renderToStaticMarkup(<WorkflowStatusManager workflow={{revision:2,stages}} saving={false} onSave={async()=>({ok:true})}><p>今日显示设置</p></WorkflowStatusManager>);expect(html).not.toContain('workflow-stage-role');expect(html).toContain("今日显示设置");const customized=stages.map(stage=>stage.id==='review'?{...stage,hidden:true,icon:'flag' as const}:stage);expect(reorderWorkflowStages(customized,2,1)[1]).toEqual({id:'review',name:'待验收',hidden:true,icon:'flag'});});
});
