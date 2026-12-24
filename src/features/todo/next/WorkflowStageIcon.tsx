import type {WorkflowStage} from '../../../contracts/todo';
import {PendingMark,DoneMark,InProgressMark} from './workspaceIcons';
import {ListChecks} from './icons';
import {AUTHOR_HOURGLASS,AUTHOR_CIRCLE_ALERT,AUTHOR_CIRCLE_QUESTION,AUTHOR_CIRCLE_STAR} from './authorWorkflowGlyphs';
export const WORKFLOW_ICON_OPTIONS=[
 {id:'dots',label:'圆点'},{id:'clock',label:'时钟'},
 {id:'circle-alert',label:'圆圈警示'},{id:'circle-plus',label:'圆圈加号'},
 {id:'circle-question',label:'圆圈问号'},{id:'circle-star',label:'圆圈星星'},
 {id:'hourglass',label:'沙漏'},{id:'flag',label:'旗帜'},{id:'star',label:'星标'},
] as const;
export function WorkflowStageIcon({stage,size=18}:{stage:Pick<WorkflowStage,'id'|'icon'>;size?:number}){
 if(stage.id==='pending')return <PendingMark size={size}/>;
 if(stage.id==='done')return <DoneMark size={size}/>;
 if(stage.icon==='checklist')return <ListChecks size={size}/>;
 if(!stage.icon||stage.icon==='dots')return <InProgressMark size={size}/>;
 const circle=stage.icon==='circle'||stage.icon==='clock'||stage.icon?.startsWith('circle-');
 return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
  {circle&&<circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8"/>}
  {stage.icon==='clock'&&<path d="M12 6.8v5.4h4"/>}
  {stage.icon==='circle-plus'&&<path d="M7.5 12h9M12 7.5v9"/>}
  {stage.icon==='circle-alert'&&<path d={AUTHOR_CIRCLE_ALERT} transform="scale(.0234375)" stroke="none" fill="currentColor"/>}
  {stage.icon==='circle-question'&&<path d={AUTHOR_CIRCLE_QUESTION} transform="translate(1.76 1.76) scale(.02)" stroke="none" fill="currentColor"/>}
  {stage.icon==='circle-star'&&<path d={AUTHOR_CIRCLE_STAR} transform="translate(-1.312 .9) scale(.026)" stroke="none" fill="currentColor"/>}
  {stage.icon==='hourglass'&&<path d={AUTHOR_HOURGLASS} transform="translate(2 2) scale(.01953125)" stroke="none" fill="currentColor"/>}
  {stage.icon==='flag'&&<path d="M5 21V4M5 4c5-4 9 4 14 0v10c-5 4-9-4-14 0"/>}
  {stage.icon==='star'&&<path d="m12 3 2.8 5.7 6.3.9-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.2-.9Z"/>}
 </svg>;
}
