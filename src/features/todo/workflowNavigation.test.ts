import {describe,it,expect} from 'vitest';
import type {TodoTask,WorkflowDefinition} from '../../contracts/todo';
import {buildWorkflowNavigation,filterWorkflowStage} from './workflowNavigation';

const workflow:WorkflowDefinition={revision:1,stages:[{id:'pending',name:'未开始'},{id:'review',name:'待验收'},{id:'progress',name:'进行中'},{id:'empty',name:'空阶段'},{id:'done',name:'完成'}]};
const task=(id:string,stageId:string,status:TodoTask['status']='in_progress'):TodoTask=>({id,title:id,status,customerName:'',note:'',receivedAt:'2026-10-24T00:00:00Z',dueAt:null,completedAt:status==='completed'?'2026-10-24T01:00:00Z':null,attachmentPaths:[],workflow:{stageId,startedAt:null,history:[]}});
describe('两模式共用业务阶段导航',()=>{
 it('历史隐藏的自定义阶段仍可达，只有系统进行中支持隐藏',()=>{
  const configured={...workflow,stages:workflow.stages.map(s=>({...s,hidden:s.id==='review'||s.id==='progress'}))};
  const tabs=buildWorkflowNavigation(configured,[],{today:0,stopped:0,todayLabel:'今日',stoppedLabel:'搁置',hidden:[]});
  expect(tabs.some(t=>t.stageId==='review')).toBe(true);expect(tabs.some(t=>t.stageId==='progress')).toBe(false);
 });
 it('保留全部配置阶段和零计数，今日固定首位、搁置固定末位',()=>{
  const tabs=buildWorkflowNavigation(workflow,[task('a','review'),task('b','progress'),task('done','done','completed')],{today:2,stopped:1,todayLabel:'今天',stoppedLabel:'已搁置',hidden:[]});
  expect(tabs.map(tab=>tab.stageId??tab.id)).toEqual(['today','pending','review','progress','empty','done','stopped']);
  expect(tabs.map(tab=>tab.count)).toEqual([2,0,1,1,0,1,1]);
  expect(tabs[1].label).toBe('未开始');expect(tabs[2].label).toBe('待验收');
 });
 it('辅助入口只受显示偏好控制，零项仍可保留，不改变阶段',()=>{
  const tabs=buildWorkflowNavigation(workflow,[],{today:0,stopped:0,todayLabel:'今日',stoppedLabel:'归档',hidden:['today','archived']});
  expect(tabs.map(tab=>tab.stageId)).toEqual(workflow.stages.map(stage=>stage.id));
 });
 it('分类搜索后的同一任务池按真实阶段筛选并排除搁置',()=>{
  const archived={...task('archived','review'),archivedAt:'2026-10-24'};
  const pool=[task('review','review'),task('progress','progress'),archived];
  expect(filterWorkflowStage(pool,'review',workflow).map(item=>item.id)).toEqual(['review']);
  expect(buildWorkflowNavigation(workflow,pool,{today:0,stopped:1,todayLabel:'今日',stoppedLabel:'搁置',hidden:[]}).find(tab=>tab.stageId==='review')?.count).toBe(1);
  expect(filterWorkflowStage(pool,null,workflow)).toBe(pool);
 });
});
