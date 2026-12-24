import type {SelectionSpeech} from '../../contracts/selectionCapture';
import {speechChunks} from './model';
export interface SpeechAudio {pause():void;play():Promise<void>;onended:((event:Event)=>unknown)|null;onerror:((event:Event|string)=>unknown)|null}
export interface SpeechPlayerDependencies {
 request(id:number,text:string):Promise<{audioBase64:string}>;
 audio(base64:string):{player:SpeechAudio;release():void};
 status(id:number,phase:string):void;
}
/** One owner in the permanent toolbar WebView, independent of selection/card lifetimes. */
export class SelectionSpeechPlayer {
 private session:SelectionSpeech|null=null;
 private generation=0;
 private audio:SpeechAudio|null=null;
 private release:(()=>void)|null=null;
 private finish:(()=>void)|null=null;
 private playing=false;
 private playAttempt=0;
 constructor(private dependencies:SpeechPlayerDependencies){}
 sync(session:SelectionSpeech|null){
  if(this.session?.id!==session?.id){this.stop();this.session=session?{...session}:null;if(session)void this.run(session,this.generation);return;}
  if(!session||!this.session)return;
  const changed=this.session.paused!==session.paused;this.session={...session};
  if(changed){if(session.paused){this.playAttempt++;this.audio?.pause();this.playing=false;}else void this.play(this.generation);}
 }
 stop(){this.generation++;this.playAttempt++;this.audio?.pause();this.audio=null;this.playing=false;this.finish?.();this.finish=null;this.release?.();this.release=null;this.session=null;}
 private async play(generation:number){
  const player=this.audio,id=this.session?.id;if(!player||!id||this.session?.paused||this.playing)return;
  this.playing=true;
  const attempt=++this.playAttempt,current=()=>this.generation===generation&&attempt===this.playAttempt&&this.audio===player;
  try{await player.play();if(!current())return;if(this.session?.paused){player.pause();this.playing=false;}else this.dependencies.status(id,'playing');}
  catch{if(current()){this.playing=false;this.session!.paused=true;this.dependencies.status(id,'paused');}}
 }
 private async run(session:SelectionSpeech,generation:number){
  const current=()=>generation===this.generation;
  const chunks=speechChunks(session.text);
  let next=chunks.length?this.dependencies.request(session.id,chunks[0]):null;
  try{for(let i=0;i<chunks.length&&current();i++){
   const result=await next!;if(!current())return;
   next=i+1<chunks.length?this.dependencies.request(session.id,chunks[i+1]):null;if(next)void next.catch(()=>{});
   const resource=this.dependencies.audio(result.audioBase64);this.audio=resource.player;this.release=resource.release;this.playing=false;
   await new Promise<void>((resolve,reject)=>{this.finish=resolve;resource.player.onended=()=>resolve();resource.player.onerror=()=>reject(new Error('audio'));void this.play(generation);});
   resource.player.onended=null;resource.player.onerror=null;
   if(!current())return;
   this.playAttempt++;this.audio=null;this.finish=null;this.release=null;resource.release();
  }if(current())this.dependencies.status(session.id,'ended');}
  catch{if(current()){this.audio?.pause();this.release?.();this.audio=null;this.release=null;this.finish=null;this.playing=false;this.dependencies.status(session.id,'error');}}
 }
}
