import {describe,it,expect} from "vitest";
import type {TodoTask} from "../../../contracts/todo";
import {calendarDays,localDateKey,recordGroups,recordDate,shiftRecordMonth,selectRecordTasks} from "./workRecordViewsModel";
const task=(id:string,extra:Partial<TodoTask>={}):TodoTask=>({id,title:id,customerName:"",note:"",receivedAt:"2026-10-01T10:00:00+08:00",dueAt:null,completedAt:null,status:"pending",attachmentPaths:[],...extra});
describe("work records real data presentation",()=>{
 it("does not invent missing creation time from receivedAt",()=>{expect(recordDate(task("a"),"createdAt")).toBeNull();});
 it("completion scope requires completed state and actual timestamp",()=>{const tasks=[task("old",{status:"completed",completedAt:"2026-10-02T10:00:00+08:00"}),task("not",{completedAt:"2026-10-02T10:00:00+08:00"}),task("missing",{status:"completed"})];expect(selectRecordTasks(tasks,{basis:"completedAt",range:"month",month:"2026-10"}).map(t=>t.id)).toEqual(["old"]);});
 it("keeps completed records with unknown completion time last only in all history",()=>{
  const tasks=[task("missing-z",{status:"completed"}),task("old",{status:"completed",completedAt:new Date(2025,0,2).toISOString()}),task("active"),task("invalid",{status:"completed",completedAt:"broken"}),task("new",{status:"completed",completedAt:new Date(2026,9,24).toISOString()})];
  const selected=selectRecordTasks(tasks,{basis:"completedAt",range:"all",month:"2026-10"});
  expect(selected.map(t=>t.id)).toEqual(["new","old","invalid","missing-z"]);
  expect(recordDate(selected[2],"completedAt")).toBeNull();expect(tasks[0].completedAt).toBeNull();
 });
 it("does not put unknown completion dates into month or custom ranges or other date bases",()=>{
  const missing=task("missing",{status:"completed"});
  expect(selectRecordTasks([missing],{basis:"completedAt",range:"month",month:"2026-10"})).toEqual([]);
  expect(selectRecordTasks([missing],{basis:"completedAt",range:"custom",month:"2026-10",from:"2026-10-01",to:"2026-10-31"})).toEqual([]);
  for(const basis of ["createdAt","dueAt"] as const)expect(selectRecordTasks([missing],{basis,range:"all",month:"2026-10"})).toEqual([]);
 });
 it("groups missing completion times under an explicit unknown sentinel after dated records",()=>{
  const missing=task("missing",{status:"completed"}),dated=task("dated",{status:"completed",completedAt:new Date(2026,9,24).toISOString()});
  const groups=recordGroups([missing,dated,task("active")],"completedAt");
  expect(groups.map(group=>group.day)).toEqual(["2026-10-24","unknown-completion"]);
  expect(groups[1].tasks).toEqual([missing]);expect(recordGroups([missing],"createdAt")).toEqual([]);
 });
 it("custom endpoints include both full civil days and sort newest first",()=>{const tasks=[task("a",{dueAt:new Date(2026,9,2,0).toISOString()}),task("b",{dueAt:new Date(2026,9,3,23,59).toISOString()}),task("c",{dueAt:new Date(2026,9,4,0).toISOString()})];expect(selectRecordTasks(tasks,{basis:"dueAt",range:"custom",month:"2026-10",from:"2026-10-02",to:"2026-10-03"}).map(t=>t.id)).toEqual(["b","a"]);});
 it("history contains older years; groups stay chronological without mutations",()=>{const a=task("a",{createdAt:new Date(2025,0,2,1).toISOString()}),b=task("b",{createdAt:new Date(2026,9,3,1).toISOString()});const input=[a,b];const selected=selectRecordTasks(input,{basis:"createdAt",range:"all",month:"2026-10"});expect(recordGroups(selected,"createdAt").map(g=>g.day)).toEqual(["2026-10-03","2025-01-02"]);expect(input).toEqual([a,b]);});
 it("uses civil dates and a Monday-first complete calendar",()=>{expect(localDateKey(new Date(2026,9,24,0,1))).toBe("2026-10-24");const cells=calendarDays("2026-10");expect(cells).toHaveLength(35);expect(cells.slice(0,3)).toEqual([null,null,null]);expect(cells[3]).toBe("2026-10-01");expect(cells[33]).toBe("2026-10-31");});
 it("month shifts correctly across years",()=>{expect(shiftRecordMonth("2026-01",-1)).toBe("2025-12");expect(shiftRecordMonth("2026-12",1)).toBe("2027-01");});
 it("rejects malformed timestamps and reversed custom ranges",()=>{expect(recordDate(task("bad",{dueAt:"broken"}),"dueAt")).toBeNull();expect(selectRecordTasks([task("a",{dueAt:new Date(2026,9,2).toISOString()})],{basis:"dueAt",range:"custom",month:"2026-10",from:"2026-10-03",to:"2026-10-01"})).toEqual([]);});
 it("keeps same-day records ordered by the actual instant",()=>{const earlier=task("early",{createdAt:new Date(2026,9,2,8).toISOString()}),later=task("late",{createdAt:new Date(2026,9,2,18).toISOString()});const result=selectRecordTasks([earlier,later],{basis:"createdAt",range:"month",month:"2026-10"});expect(recordGroups(result,"createdAt")[0].tasks.map(t=>t.id)).toEqual(["late","early"]);});
});
