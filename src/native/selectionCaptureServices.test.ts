import {expect,it} from 'vitest';
import {createSelectionServices} from './selectionCaptureServices';
import type {SelectionSnapshot} from '../contracts/selectionCapture';
it('binds utility, save and resize to the captured session without recopying',async()=>{
 const calls:unknown[]=[];const services=createSelectionServices(async<T>(command:string,args?:Record<string,unknown>)=>{calls.push([command,args]);return undefined as T;});
 const snapshot={epoch:7,capture:{id:9}} as SelectionSnapshot;
 await services.resize(snapshot,438,300);await services.copy(snapshot,'译文');await services.translate(snapshot,'zh-CN');
 expect(calls).toEqual([['pometodo_selection_resize',{epoch:7,id:9,width:438,height:300}],['pometodo_selection_copy',{epoch:7,id:9,text:'译文'}],['pometodo_selection_translate',{epoch:7,id:9,targetLanguage:'zh-CN'}]]);
});
it('shows a measured toolbar using the same session without resizing it again',async()=>{
 const calls:unknown[]=[];const services=createSelectionServices(async<T>(command:string,args?:Record<string,unknown>)=>{calls.push([command,args]);return undefined as T;});
 await services.present({epoch:7,capture:{id:9}} as SelectionSnapshot);
 expect(calls).toEqual([['pometodo_selection_present',{epoch:7,id:9}]]);
});
it('binds audio chunks to the immutable speech token and receipts to their own id',async()=>{
 const calls:unknown[]=[];const services=createSelectionServices(async<T>(command:string,args?:Record<string,unknown>)=>{calls.push([command,args]);return undefined as T;});
 await services.speech(32,'虚构音频','fixture');await services.receiptDismiss(7);await services.speechControl(32,'pause');
 expect(calls).toEqual([['pometodo_selection_speech',{id:32,text:'虚构音频',requestId:'fixture'}],['pometodo_selection_receipt_dismiss',{id:7}],['pometodo_selection_speech_control',{id:32,action:'pause'}]]);
});
it('presents compact audio by speech id after the selection is gone',async()=>{
 const calls:unknown[]=[];const services=createSelectionServices(async<T>(command:string,args?:Record<string,unknown>)=>{calls.push([command,args]);return undefined as T;});
 await services.speechPresent(32,152,66);
 expect(calls).toEqual([['pometodo_selection_speech_present',{id:32,width:152,height:66}]]);
});
