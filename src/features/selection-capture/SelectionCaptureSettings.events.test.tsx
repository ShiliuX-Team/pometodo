import {isValidElement,type ReactElement,type ReactNode} from 'react';
import {beforeEach,expect,it,vi} from 'vitest';
import type {SelectionSnapshot,SelectionServices} from '../../contracts/selectionCapture';
import {SelectionCaptureSettings} from './SelectionCaptureSettings';
import {SelectionActionManager} from './SelectionActionManager';
const hooks=vi.hoisted(()=>({values:[] as unknown[],cursor:0}));
vi.mock('react',async original=>({...await original<typeof import('react')>(),useEffect:()=>{},useLayoutEffect:()=>{},useState:(initial:unknown)=>{const i=hooks.cursor++;if(!(i in hooks.values))hooks.values[i]=initial;return[hooks.values[i],(next:unknown)=>{hooks.values[i]=typeof next==='function'?next(hooks.values[i]):next;}];},useRef:(initial:unknown)=>{const i=hooks.cursor++;if(!(i in hooks.values))hooks.values[i]={current:initial};return hooks.values[i];}}));
const fixture:SelectionSnapshot={epoch:1,capture:null,mode:'quiet',pinned:false,status:'正在启动划词按钮…',maxHeight:400,theme:'light',preferences:{enabled:true,excludedApps:[],actions:[{id:'generate',visible:true},{id:'copy',visible:true}]}};
function find(node:ReactNode,type:unknown):ReactElement<Record<string,unknown>>|undefined{if(Array.isArray(node)){for(const child of node){const result=find(child,type);if(result)return result;}}else if(isValidElement(node)){if(node.type===type)return node as ReactElement<Record<string,unknown>>;return find((node.props as {children?:ReactNode}).children,type);}}
function label(node:ReactNode,name:string):ReactElement<Record<string,unknown>>|undefined{if(Array.isArray(node)){for(const child of node){const result=label(child,name);if(result)return result;}}else if(isValidElement(node)){const props=node.props as Record<string,unknown>;if(props['aria-label']===name)return node as ReactElement<Record<string,unknown>>;return label(props.children as ReactNode,name)??label(props.control as ReactNode,name);}}
function render(services:SelectionServices){hooks.cursor=0;return SelectionCaptureSettings({services});}
beforeEach(()=>{hooks.cursor=0;hooks.values=[structuredClone(fixture),false,'',true];});
it('commits a dropped order before a slow persistence response, and restores it on failure',async()=>{
 let reject!:(error:unknown)=>void;const save=new Promise<SelectionSnapshot>((_,no)=>{reject=no;}),services={preferences:vi.fn(()=>save)} as unknown as SelectionServices;
 const before=render(services),manager=find(before,SelectionActionManager)!;
 (manager.props.onChange as (items:unknown)=>void)([fixture.preferences.actions[1],fixture.preferences.actions[0]]);
 const next=find(render(services),SelectionActionManager)!;
 expect((next.props.items as {id:string}[]).map(item=>item.id)).toEqual(['copy','generate']);
 reject(new Error('fixture save failure'));for(let n=0;n<6;n++)await Promise.resolve();
 expect((find(render(services),SelectionActionManager)!.props.items as {id:string}[]).map(item=>item.id)).toEqual(['generate','copy']);
});
it('does not render healthy or transitional status text but preserves failures',()=>{
 const services={} as SelectionServices;
 for(const status of ['正在启动划词按钮…','正在等待上一次取词正常结束…','划词按钮已开启']){hooks.values[0]={...fixture,status};expect(find(render(services),'p')).toBeUndefined();}
 hooks.values[0]={...fixture,status:'系统未能开启划词监听'};expect(find(render(services),'p')?.props.children).toBe('系统未能开启划词监听');
});
it('hides every dependent setting when the toolbar is off and preserves exclusions for re-enabling',()=>{
 const services={} as SelectionServices;
 hooks.values[0]={...fixture,preferences:{...fixture.preferences,enabled:false,excludedApps:['fixture-chat.exe']}};
 expect(find(render(services),'section')).toBeUndefined();
 expect(find(render(services),SelectionActionManager)).toBeUndefined();
 hooks.values[0]={...fixture,preferences:{...fixture.preferences,enabled:true,excludedApps:['fixture-chat.exe']}};
 expect(label(render(services),'不显示的应用')).toBeDefined();
});
it('显示与排序和不显示的应用是同级标题，展开互不影响',()=>{
 const services={} as SelectionServices;
 hooks.values[0]={...fixture,preferences:{...fixture.preferences,excludedApps:['fixture-chat.exe']}};hooks.values[3]=false;hooks.values[4]=false;
 let tree=render(services);expect(label(tree,'显示与排序')).toBeDefined();expect(label(tree,'不显示的应用')).toBeDefined();
 expect(find(tree,SelectionActionManager)).toBeUndefined();expect(label(tree,'恢复 fixture-chat.exe 的划词工具条')).toBeUndefined();
 (find(label(tree,'显示与排序'),'button')!.props.onClick as ()=>void)();
 tree=render(services);expect(find(tree,SelectionActionManager)).toBeDefined();expect(label(tree,'恢复 fixture-chat.exe 的划词工具条')).toBeUndefined();
 (find(label(tree,'不显示的应用'),'button')!.props.onClick as ()=>void)();
 tree=render(services);expect(find(tree,SelectionActionManager)).toBeDefined();expect(label(tree,'恢复 fixture-chat.exe 的划词工具条')).toBeDefined();
});
