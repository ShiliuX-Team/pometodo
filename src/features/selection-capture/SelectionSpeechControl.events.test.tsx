import {isValidElement,type ReactElement,type ReactNode} from 'react';
import {beforeEach,expect,it,vi} from 'vitest';
import type {SelectionServices} from '../../contracts/selectionCapture';
import {SelectionSpeechControl} from './SelectionSpeechControl';
const hooks=vi.hoisted(()=>({values:[] as unknown[],cursor:0}));
vi.mock('react',async original=>({...await original<typeof import('react')>(),useLayoutEffect:()=>{},useState:(initial:unknown)=>[initial,()=>{}],useRef:(initial:unknown)=>{const i=hooks.cursor++;if(!(i in hooks.values))hooks.values[i]={current:initial};return hooks.values[i];}}));
function find(node:ReactNode,label:string):ReactElement<Record<string,unknown>>|undefined{if(Array.isArray(node)){for(const child of node){const result=find(child,label);if(result)return result;}}else if(isValidElement(node)){const element=node as ReactElement<Record<string,unknown>>;if(element.props['aria-label']===label)return element;return find(element.props.children as ReactNode,label);}}
function fixture(){
 const speechControl=vi.fn(async()=>{}),drag=vi.fn(async()=>{});
 const tree=SelectionSpeechControl({speech:{id:9,epoch:1,captureId:1,translated:false,text:'虚构朗读',paused:false,phase:'playing'},services:{speechControl} as unknown as SelectionServices,drag});
 const bar=find(tree,'朗读控制')!,toggle=find(tree,'暂停朗读')!,close=find(tree,'关闭朗读')!;
 const capture=vi.fn(),release=vi.fn(),owner={setPointerCapture:capture,hasPointerCapture:()=>true,releasePointerCapture:release};
 const pointer=(x:number,y:number,button=0,onClose=false)=>({button,pointerId:4,clientX:x,clientY:y,currentTarget:{},target:{closest:(selector:string)=>selector==='button'?owner:onClose?{}:null},preventDefault:vi.fn()});
 const event=(name:string,value:unknown)=>{const handler=bar.props[name];expect(handler,`${name} must support moving the compact player`).toBeTypeOf('function');(handler as (value:unknown)=>void)(value);};
 const click=(element=toggle,detail=1)=>{const e={detail,preventDefault:vi.fn(),stopPropagation:vi.fn()};const handler=bar.props.onClickCapture;if(handler)(handler as (e:unknown)=>void)(e);if(!e.preventDefault.mock.calls.length)(element.props.onClick as ()=>void)();return e;};
 return{drag,speechControl,capture,release,pointer,event,click,close};
}
beforeEach(()=>{hooks.cursor=0;hooks.values=[];});
it('keeps a short click as pause and hands a real movement to native dragging once without toggling playback',()=>{
 const f=fixture();f.event('onPointerDown',f.pointer(20,20));f.event('onPointerMove',f.pointer(22,21));f.event('onPointerUp',f.pointer(22,21));f.click();
 expect(f.drag).not.toHaveBeenCalled();expect(f.speechControl).toHaveBeenCalledExactlyOnceWith(9,'pause');f.speechControl.mockClear();
 f.event('onPointerDown',f.pointer(20,20));f.event('onPointerMove',f.pointer(27,20));f.event('onPointerMove',f.pointer(35,20));f.event('onPointerUp',f.pointer(35,20));f.click();
 expect(f.drag).toHaveBeenCalledTimes(1);expect(f.release).toHaveBeenCalled();expect(f.speechControl).not.toHaveBeenCalled();
 // Native dragging may consume pointerup/click; the next independent click must still work.
 f.event('onPointerDown',f.pointer(20,20));f.event('onPointerUp',f.pointer(20,20));f.click();expect(f.speechControl).toHaveBeenCalledExactlyOnceWith(9,'pause');
});
it('excludes the close button and non-primary buttons from dragging, and cancels interrupted gestures',()=>{
 const f=fixture();f.event('onPointerDown',f.pointer(20,20,0,true));f.event('onPointerMove',f.pointer(50,20));f.click(f.close);
 expect(f.speechControl).toHaveBeenCalledExactlyOnceWith(9,'stop');expect(f.drag).not.toHaveBeenCalled();
 f.event('onPointerDown',f.pointer(20,20,2));f.event('onPointerMove',f.pointer(50,20));expect(f.drag).not.toHaveBeenCalled();
 f.event('onPointerDown',f.pointer(20,20));f.event('onPointerCancel',f.pointer(20,20));f.event('onPointerMove',f.pointer(50,20));expect(f.drag).not.toHaveBeenCalled();
});
it('never swallows keyboard activation after a native drag',()=>{
 const f=fixture();f.event('onPointerDown',f.pointer(20,20));f.event('onPointerMove',f.pointer(27,20));f.click(undefined,0);
 expect(f.speechControl).toHaveBeenCalledExactlyOnceWith(9,'pause');
});
it('allows the next close click even when native dragging consumed its release click',()=>{
 const f=fixture();f.event('onPointerDown',f.pointer(20,20));f.event('onPointerMove',f.pointer(27,20));
 f.event('onPointerDown',f.pointer(20,20,0,true));f.click(f.close);
 expect(f.speechControl).toHaveBeenCalledExactlyOnceWith(9,'stop');
});
