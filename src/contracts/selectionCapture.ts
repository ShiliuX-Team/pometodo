import type {TodoDraft,TodoRecognitionDraft,TodoTask} from './todo';
export type SelectionAction='generate'|'copy'|'readAloud'|'translate'|'append';
export interface SelectionActionItem {id:SelectionAction;visible:boolean}
export interface SelectionPreferences {enabled:boolean;excludedApps:string[];actions:SelectionActionItem[]}
export interface SelectionCapture {id:number;text:string;app:string;rect:[number,number,number,number];exact:boolean}
export interface SelectionReceipt {id:number;text:string}
export interface SelectionSpeech {id:number;epoch:number;captureId:number;translated:boolean;text:string;paused:boolean;phase:string}
export interface SelectionSnapshot {epoch:number;capture:SelectionCapture|null;mode:string;pinned:boolean;preferences:SelectionPreferences;status:string;maxHeight:number;maxWidth?:number;theme:string;receipt?:SelectionReceipt|null;speech?:SelectionSpeech|null}
export interface SelectionServices {
 snapshot():Promise<SelectionSnapshot>;
 preferences(preferences?:SelectionPreferences):Promise<SelectionSnapshot>;
 open(snapshot:SelectionSnapshot,action:SelectionAction):Promise<void>;
 copy(snapshot:SelectionSnapshot,text?:string):Promise<void>;
 dismiss(escape?:boolean):Promise<boolean>;
 pin(pinned:boolean):Promise<void>;
 resize(snapshot:SelectionSnapshot,width:number,height:number):Promise<void>;
 present(snapshot:SelectionSnapshot):Promise<void>;
 receiptPresent(id:number,width:number,height:number):Promise<void>;
 receiptDismiss(id:number):Promise<void>;
 exclude(snapshot:SelectionSnapshot):Promise<void>;
 settings():Promise<void>;
 recognize(snapshot:SelectionSnapshot):Promise<TodoRecognitionDraft[]>;
 save(snapshot:SelectionSnapshot,drafts:TodoDraft[]):Promise<TodoTask[]>;
 append(snapshot:SelectionSnapshot,taskId:string):Promise<TodoTask>;
 translate(snapshot:SelectionSnapshot,targetLanguage:string):Promise<{targetText:string}>;
 speechStart(snapshot:SelectionSnapshot,translated:boolean):Promise<SelectionSpeech>;
 speechControl(id:number,action:'pause'|'resume'|'stop'):Promise<void>;
 speechStatus(id:number,phase:string):Promise<void>;
 speechPresent(id:number,width:number,height:number):Promise<void>;
 speech(id:number,text:string,requestId:string):Promise<{audioBase64:string;format:'mp3'}>;
}
