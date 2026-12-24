import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {WorkspaceTaskCard} from './WorkspaceTaskCard';
import {toWorkspaceTask} from './formalTodoAdapter';
import type {TodoTask} from '../../../contracts/todo';
const task={id:'sample',title:'虚构任务',customerName:'示例来源',category:'工作',note:'',status:'pending',receivedAt:'2026-10-25T00:00:00Z',dueAt:null,completedAt:null,attachmentPaths:[]} as TodoTask;
const noop=()=>{};
describe('混合列表明确当前阶段',()=>{
 it('轻量完成卡用完成时间替代交付及逾期，保留附件',()=>{
  const shown=toWorkspaceTask({...task,status:'completed',completedAt:'2025-12-19T08:20:00+08:00',dueAt:'2025-01-01T00:00:00Z',attachmentPaths:['a.pdf']});
  const html=renderToStaticMarkup(<WorkspaceTaskCard task={shown} completedHistory categoryLabel="工作" categoryColor="#abc" selected={false} busy={false} onSelect={noop} onAction={noop} onToggleUrgent={noop} onToggleWaiting={noop} onDelete={noop} onOpenAttachment={noop} onShowReminder={noop}/>);
  expect(html).toContain('completed-history-card');expect(html).toContain('完成于 2025年12月19日');
  expect(html).not.toContain('修改交付日期');expect(html).toContain('查看 1 个附件');
 });
 it('普通列表加急闪电也能直接取消',()=>{
  const html=renderToStaticMarkup(<WorkspaceTaskCard task={toWorkspaceTask({...task,urgentAt:'2026-10-25T00:00:00Z'})} categoryLabel="工作" categoryColor="#abc" selected={false} busy={false} onSelect={noop} onAction={noop} onToggleUrgent={noop} onToggleWaiting={noop} onDelete={noop} onOpenAttachment={noop} onShowReminder={noop}/>);
  expect(html).toMatch(/<button[^>]*class="task-urgent-badge as-button"[^>]*aria-label="取消加急"/);
 });
 it('下一步用作者箭头和中性色，目标完成才使用绿色对钩',()=>{
  const workflow={revision:1,stages:[{id:'pending',name:'未开始'},{id:'progress',name:'进行中'},{id:'review',name:'待验收'},{id:'done',name:'已完成'}]};
  const render=(id:string)=>renderToStaticMarkup(<WorkspaceTaskCard task={toWorkspaceTask({...task,status:'in_progress',workflow:{stageId:id,startedAt:null,history:[]}},{workflow})} categoryLabel="工作" categoryColor="#abc" selected={false} busy={false} onSelect={noop} onAction={noop} onToggleUrgent={noop} onToggleWaiting={noop} onDelete={noop} onOpenAttachment={noop} onShowReminder={noop}/>);
  const next=render('progress');expect(next).toContain('aria-label="下一步"');expect(next).toContain('title="下一步：待验收"');expect(next).toContain('M5 12h14m-6-6 6 6-6 6');expect(next).not.toContain('secondary-action is-complete-action');expect(render('review')).toContain('secondary-action is-complete-action');
 });
 it('按需显示当前状态，专用状态列表不重复',()=>{
  const props={task:toWorkspaceTask(task),categoryLabel:'工作',categoryColor:'#abc',selected:false,busy:false,onSelect:noop,onAction:noop,onToggleUrgent:noop,onToggleWaiting:noop,onDelete:noop,onOpenAttachment:noop,onShowReminder:noop};
  expect(renderToStaticMarkup(<WorkspaceTaskCard {...props} showStageLabel/>)).toContain('aria-label="当前状态：未开始"');
  expect(renderToStaticMarkup(<WorkspaceTaskCard {...props}/>)).not.toContain('当前状态：');
 });
 it('搁置后的恢复动作保留撤回图标',()=>{
  const workflow={revision:1,stages:[{id:'pending',name:'未开始'},{id:'progress',name:'进行中'},{id:'review',name:'待验收'},{id:'done',name:'已完成'}]};
  const shown=toWorkspaceTask({...task,status:'in_progress',archivedAt:'2026-10-25T01:00:00Z',workflow:{stageId:'progress',startedAt:null,history:[]}},{workflow,archived:true});
  const html=renderToStaticMarkup(<WorkspaceTaskCard task={shown} categoryLabel="工作" categoryColor="#abc" selected={false} busy={false} onSelect={noop} onAction={noop} onToggleUrgent={noop} onToggleWaiting={noop} onDelete={noop} onOpenAttachment={noop} onShowReminder={noop}/>);
  expect(html).toContain('aria-label="撤回"');expect(html).not.toContain('M5 12h14m-6-6 6 6-6 6');
 });
});
