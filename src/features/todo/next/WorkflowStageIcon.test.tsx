import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {WorkflowStageIcon,WORKFLOW_ICON_OPTIONS} from './WorkflowStageIcon';
import {TaskNextIcon} from '../../../components/TaskActionIcons';
import {workflowIconFocusIndex} from './WorkflowStatusManager';
describe('作者图标统一规范',()=>{
 it('九个图标连续三列排列，上下键指向邻行',()=>{
  expect(workflowIconFocusIndex(3,'ArrowDown')).toBe(6);
  expect(workflowIconFocusIndex(6,'ArrowUp')).toBe(3);
  expect(workflowIconFocusIndex(4,'ArrowDown')).toBe(7);
 });
 it('圆环同半径同描边，圆形选项在非圆形之前且无旧清单',()=>{
  expect(WORKFLOW_ICON_OPTIONS.map(icon=>icon.id)).not.toContain('checklist');
  expect(WORKFLOW_ICON_OPTIONS.map(icon=>icon.id)).not.toContain('circle');
  const circles=['dots','clock','circle-alert','circle-plus','circle-question','circle-star'];
  expect(WORKFLOW_ICON_OPTIONS.slice(0,circles.length).map(icon=>icon.id)).toEqual(circles);
  for(const icon of circles){
   const html=renderToStaticMarkup(<WorkflowStageIcon stage={{id:'review',icon:icon as never}} size={20}/>);
   expect(html).toContain('<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"');
  }
  expect(WORKFLOW_ICON_OPTIONS.some(icon=>icon.id==='hourglass')).toBe(true);
 });
 it('下一步只有向右箭头，无竖线且颜色尺寸跟随入口',()=>{
  const html=renderToStaticMarkup(<TaskNextIcon size={18}/>);
  expect(html).toContain('width="18" height="18"');
  expect(html).toContain('d="M5 12h14m-6-6 6 6-6 6"');
  expect(html).toContain('stroke="currentColor"');expect(html).toContain('stroke-width="1.6"');
  expect(html).not.toContain('v682.666666');
 });
});
