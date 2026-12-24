import type {SelectionServices,SelectionSnapshot} from '../contracts/selectionCapture';
import {nativeError,type InvokeCommand} from './todoServices';
export function createSelectionServices(invoke:InvokeCommand):SelectionServices {
 const call=async<T>(name:string,args?:Record<string,unknown>):Promise<T>=>{try{return await invoke<T>(`pometodo_selection_${name}`,args);}catch(e){throw nativeError(e);}};
 const session=(s:SelectionSnapshot)=>{if(!s.capture)throw new Error('选区已失效');return{epoch:s.epoch,id:s.capture.id};};
 return {
  snapshot:()=>call('snapshot'),preferences:preferences=>call('preferences',{preferences:preferences??null}),
  open:(s,action)=>call('open',{...session(s),action}),copy:(s,text)=>call('copy',{...session(s),text:text??null}),
  dismiss:(escape=false)=>call('dismiss',{escape}),pin:pinned=>call('pin',{pinned}),resize:(s,width,height)=>call('resize',{...session(s),width,height}),
  present:s=>call('present',session(s)),exclude:s=>call('exclude',session(s)),settings:()=>call('settings'),recognize:s=>call('recognize',session(s)),
  receiptPresent:(id,width,height)=>call('receipt_present',{id,width,height}),receiptDismiss:id=>call('receipt_dismiss',{id}),
  save:(s,drafts)=>call('save',{...session(s),drafts}),append:(s,taskId)=>call('append',{...session(s),taskId}),
  translate:(s,targetLanguage)=>call('translate',{...session(s),targetLanguage}),
  speechStart:(s,translated)=>call('speech_start',{...session(s),translated}),speechControl:(id,action)=>call('speech_control',{id,action}),speechStatus:(id,phase)=>call('speech_status',{id,phase}),speech:(id,text,requestId)=>call('speech',{id,text,requestId}),
  speechPresent:(id,width,height)=>call('speech_present',{id,width,height}),
 };
}
