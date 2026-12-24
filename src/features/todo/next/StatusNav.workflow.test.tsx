import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {ReactElement} from 'react';
import {StatusNav,type StatusTab} from './WorkspaceSidebar';

const tabs:StatusTab[]=[{id:'in-progress',stageId:'progress',label:'进行中',count:1},{id:'in-progress',stageId:'review',label:'待验收',count:0}];
describe('共用导航的独立阶段身份',()=>{
 it.each([false,true])('横竖导航只选中真实阶段 vertical=%s',vertical=>{
  const html=renderToStaticMarkup(<StatusNav tabs={tabs} activeView="in-progress" activeStageId="review" onSelect={()=>{}} vertical={vertical}/>);
  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  expect(html).toMatch(/is-active[^>]+aria-label="待验收 0"/);
 });
 it('点击阶段向调用者传递独立stageId',()=>{
  const calls:unknown[][]=[];
  const nav=StatusNav({tabs,activeView:'in-progress',activeStageId:'review',onSelect:(...args)=>calls.push(args)});
  const buttons=(nav as ReactElement<{children:[unknown,ReactElement<{children:ReactElement<{onClick():void}>}>[]]}>).props.children[1];
  buttons[1].props.children.props.onClick();
  expect(calls).toEqual([['in-progress','review']]);
 });
});
