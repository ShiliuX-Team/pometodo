import {describe,expect,it} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {FloatingNoticeCard} from "./FloatingNoticeCard";

const items=[{id:"snooze",label:"稍后提醒",detail:"30分钟后"},{id:"ignore",label:"忽略本次",separateBefore:true}];
const render=(props:Partial<Parameters<typeof FloatingNoticeCard>[0]>={})=>renderToStaticMarkup(<FloatingNoticeCard title="虚构长标题" fact="今天交付" customerName="不占行的来源" tone="today" items={items} onOpen={()=>{}} onAction={()=>{}} {...props}/>);
describe("提醒提示卡共用迷你结构",()=>{
 it("中间阶段推进使用中性下一步图标，完成才绿色",()=>{
  const next=render({primaryAction:"complete",primaryLabel:"下一步",primaryKind:"next"});
  expect(next).not.toContain("is-complete-action");
  expect(next).toContain('d="M5 12h14m-6-6 6 6-6 6"');
  expect(render({primaryAction:"complete",primaryKind:"complete"})).toContain("is-complete-action");
 });
 it("标题可打开，日期事实在第二行，来源不再占行",()=>{
  const html=render();
  expect(html).toContain('class="pome-float-task pome-float-notice"');
  expect(html).toContain('class="pome-float-task-open"');
  expect(html).not.toContain("不占行的来源");
  expect(html.indexOf("pome-float-notice-date")).toBeGreaterThan(html.indexOf('class="pome-float-task-bottom"'));
  expect(html).toContain('class="pome-float-task-signals"');
 });
 it("查看和更多是保留用途的图标按钮，不带旧蓝色大pill结构",()=>{
  const html=render();expect(html).toContain('class="pome-float-task-actions"');
  expect(html).toContain('aria-label="查看"');expect(html).toContain('aria-label="更多操作"');
  expect(html).toContain('aria-haspopup="menu"');expect(html).not.toContain("pome-float-reminder-actions");
  expect(html).not.toContain('aria-label="完成任务"');
 });
 it("提醒明确显示到点状态及可选收起入口，普通事实不会丢失",()=>{
  const reminder=render({reminder:true,fact:"提醒时间已到",tone:"normal",onDismiss:()=>{}});
  expect(reminder).toContain("pome-float-reminder-mark");expect(reminder).toContain("提醒已到");
  expect(reminder).toContain("is-reminder-notice");
  expect(reminder.indexOf("pome-float-reminder-mark")).toBeGreaterThan(reminder.indexOf('class="pome-float-task-signals"'));
  expect(reminder).toContain('aria-label="收起提醒"');
  expect(render({tone:"normal",fact:"稍后核对安排"})).toContain("稍后核对安排");
 });
});
