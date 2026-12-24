import {describe,it,expect} from "vitest";
import {groupWorkflowOverview,WorkflowOverview} from "./WorkflowOverview";
import {renderToStaticMarkup} from "react-dom/server";
import {toWorkspaceTask} from "./formalTodoAdapter";
import type {TodoTask,WorkflowDefinition} from "../../../contracts/todo";
const workflow:WorkflowDefinition={revision:1,stages:[{id:"pending",name:"未开始"},{id:"progress",name:"进行中"},{id:"review",name:"待验收"},{id:"done",name:"已完成"}]};
const task=(id:string,extra:Partial<TodoTask>={})=>toWorkspaceTask({id,title:id,customerName:"",note:"",receivedAt:new Date(2026,9,1).toISOString(),dueAt:null,completedAt:null,status:"pending",attachmentPaths:[],...extra});
const now=new Date(2026,9,24,12);
describe("workflow overview",()=>{
 it("groups actual workflow stages, excludes earlier completion only from board",()=>{const groups=groupWorkflowOverview([task("r",{status:"in_progress",workflow:{stageId:"review",startedAt:null,history:[]}}),task("done",{status:"completed",completedAt:new Date(2026,9,24,9).toISOString()}),task("old",{status:"completed",completedAt:new Date(2026,9,23,9).toISOString()}),task("legacy",{status:"in_progress"})],workflow,now);expect(groups.review.map(t=>t.id)).toEqual(["r"]);expect(groups.progress.map(t=>t.id)).toEqual(["legacy"]);expect(groups.done.map(t=>t.id)).toEqual(["done"]);});
 it("renders stage columns and supplied real card content",()=>{const html=renderToStaticMarkup(<WorkflowOverview tasks={[task("a")]} workflow={workflow} now={now} onSelect={()=>{}} onAction={()=>{}} onMoveStage={()=>{}} renderCard={(t,handle)=><div>{handle}{t.title}</div>}/>);expect(html).toContain('data-overview-column="review"');expect(html).toContain("待验收");expect(html).toContain("已完成 · 今天");expect(html).toContain('aria-label="拖动a"');});
});
