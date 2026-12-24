import {describe,it,expect} from 'vitest';
import {completionTimeLabel} from './completedHistoryPresentation';
describe('完成时间轻量展示',()=>{
 const now=new Date(2026,9,25,18);
 it('今天昨天和普通日期明确显示完成时刻',()=>{
  expect(completionTimeLabel(new Date(2026,9,25,14,20).toISOString(),now)).toBe('完成于 今天 14:20');
  expect(completionTimeLabel(new Date(2026,9,24,11,5).toISOString(),now)).toBe('完成于 昨天 11:05');
  expect(completionTimeLabel(new Date(2026,9,21,16,30).toISOString(),now)).toBe('完成于 10月21日 16:30');
 });
 it('跨年保留年份，未知或无效时间不伪造',()=>{
  expect(completionTimeLabel(new Date(2025,11,19,8,20).toISOString(),now)).toBe('完成于 2025年12月19日 08:20');
  expect(completionTimeLabel(null,now)).toBe('完成时间未知');
  expect(completionTimeLabel('broken',now)).toBe('完成时间未知');
 });
});
