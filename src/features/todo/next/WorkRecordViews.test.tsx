import {describe,it,expect} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import type {TodoTask} from "../../../contracts/todo";
import {WorkRecordList,WorkCalendar} from "./WorkRecordViews";
const noop=()=>{};
const task:TodoTask={id:"real-a",title:"真实字段任务",customerName:"",category:"设计制作",note:"",status:"completed",receivedAt:new Date(2026,9,1).toISOString(),dueAt:new Date(2026,9,24).toISOString(),completedAt:new Date(2026,9,24,12).toISOString(),attachmentPaths:[]};
describe("work record views presentation contract",()=>{
 it("shows unknown completion time after dated history without inventing a completion date",()=>{
  const unknown={...task,id:"unknown",title:"无完成时间旧任务",completedAt:null};
  const html=renderToStaticMarkup(<WorkRecordList tasks={[unknown,task]} month="2026-10" onMonth={noop} basis="completedAt" onBasis={noop} range="all" onEdit={noop}/>);
  expect(html).toContain("<h2>完成时间未知</h2>");expect(html).toContain('aria-label="编辑无完成时间旧任务"');
  expect(html.indexOf('data-task-id="real-a"')).toBeLessThan(html.indexOf("<h2>完成时间未知</h2>"));
  expect(html).not.toContain("NaN");expect(html).not.toContain("2026年10月1日");
  const monthHtml=renderToStaticMarkup(<WorkRecordList tasks={[unknown]} month="2026-10" onMonth={noop} basis="completedAt" onBasis={noop} range="month" onEdit={noop}/>);
  expect(monthHtml).not.toContain("完成时间未知");expect(monthHtml).not.toContain('data-task-id="unknown"');
 });
 it("record dots follow category color for completed and active tasks alike",()=>{const html=renderToStaticMarkup(<WorkRecordList tasks={[task,{...task,id:'active',status:'pending'}]} month="2026-10" onMonth={noop} basis="dueAt" onBasis={noop} range="month" onEdit={noop} taskColor={()=>"#72a2c8"}/>);expect(html.match(/--wr-task-color:#72a2c8/g)).toHaveLength(2);expect(html).not.toContain('wr-record-dot done');expect(html).toContain('已完成');expect(html).toContain('未开始');});
 it("calendar items use the existing category palette supplied by the task page",()=>{const html=renderToStaticMarkup(<WorkCalendar tasks={[task]} month="2026-10" onMonth={noop} selectedDay={null} onDay={noop} onEdit={noop} renderCard={t=><div>{t.title}</div>} taskColor={()=>"#72a2c8"}/>);expect(html).toContain("--wr-task-color:#72a2c8");});
 it("omits duplicate monthly count and daily count/year repetition",()=>{const html=renderToStaticMarkup(<WorkRecordList tasks={[task]} month="2026-10" onMonth={noop} basis="completedAt" onBasis={noop} range="month" onRange={noop} from="2026-10-01" to="2026-10-31" onFrom={noop} onTo={noop} onEdit={noop}/>);expect(html).toContain('class="wr-record-period"');expect(html).not.toContain("wr-record-count");expect(html).not.toContain("完成 1 项");expect(html).toContain("10月24日");expect(html).not.toContain("2026年10月24日");expect(html).not.toContain("<h2>10月24日<small>");expect(html).not.toContain('type="date"');expect(html).not.toContain("<select");expect(html).toContain('aria-label="编辑真实字段任务"');});
 it("marks today and renders real due date without inventing unscheduled rows",()=>{const html=renderToStaticMarkup(<WorkCalendar tasks={[task]} month="2026-10" onMonth={noop} selectedDay={null} onDay={noop} onEdit={noop} renderCard={t=><div>{t.title}</div>} now={new Date(2026,9,24,12)}/>);expect(html).toContain('data-calendar-day="2026-10-24"');expect(html).toContain("wr-date-number is-today");expect(html).toContain("真实字段任务");expect(html).not.toContain("未排期任务</h2>");});
 it("shows undated tasks only when explicitly selected",()=>{const html=renderToStaticMarkup(<WorkCalendar tasks={[{...task,dueAt:null}]} month="2026-10" onMonth={noop} selectedDay="undated" onDay={noop} onEdit={noop} renderCard={t=><div>{t.title}</div>}/>);expect(html).toContain("未排期任务</h2>");expect(html).toContain("真实字段任务");});
});
