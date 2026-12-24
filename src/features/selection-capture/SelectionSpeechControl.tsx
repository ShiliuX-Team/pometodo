import {useLayoutEffect,useRef,useState,type PointerEvent} from 'react';
import type {SelectionServices,SelectionSpeech} from '../../contracts/selectionCapture';
import {SelectionReadIcon} from './SelectionActionIcons';
import {X} from '../todo/next/icons';
export function SelectionVoiceBars(){return <span className="sc-voice-bars" aria-hidden="true"><i/><i/><i/><i/></span>;}
export function SelectionSpeechControl({speech,services,drag}:{speech:SelectionSpeech;services:SelectionServices;drag():Promise<void>}){
 const root=useRef<HTMLDivElement>(null),alive=useRef(true),[error,setError]=useState('');
 const gesture=useRef<{id:number;x:number;y:number;owner:HTMLElement}|null>(null),suppressClick=useRef(false);
 useLayoutEffect(()=>{alive.current=true;let frame=0;const measure=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{const box=root.current?.querySelector('.sc-audio')?.getBoundingClientRect();if(box)void services.speechPresent(speech.id,box.width+24,box.height+24).catch(()=>{});});};const observer=new ResizeObserver(measure);if(root.current)observer.observe(root.current);measure();return()=>{alive.current=false;cancelAnimationFrame(frame);observer.disconnect();};},[speech.id,services]);
 async function control(action:'pause'|'resume'|'stop'){try{setError('');await services.speechControl(speech.id,action);}catch{if(alive.current)setError('操作未完成，请重试');}}
 function press(event:PointerEvent<HTMLDivElement>){
  if(event.button!==0)return;
  suppressClick.current=false;
  if((event.target as HTMLElement).closest('.sc-audio-close'))return;
  const owner=(event.target as HTMLElement).closest<HTMLButtonElement>('button')??event.currentTarget;
  gesture.current={id:event.pointerId,x:event.clientX,y:event.clientY,owner};
  owner.setPointerCapture(event.pointerId);
 }
 function release(event:PointerEvent<HTMLDivElement>){
  if(gesture.current?.id!==event.pointerId)return;
  const owner=gesture.current.owner;gesture.current=null;if(owner.hasPointerCapture(event.pointerId))owner.releasePointerCapture(event.pointerId);
 }
 function move(event:PointerEvent<HTMLDivElement>){
  const start=gesture.current;if(!start||start.id!==event.pointerId||Math.hypot(event.clientX-start.x,event.clientY-start.y)<4)return;
  suppressClick.current=true;release(event);event.preventDefault();
  void drag().catch(()=>{if(alive.current)setError('暂时无法移动，请重试');});
 }
 const reading=!speech.paused&&speech.phase!=='error',retry=speech.phase==='error';
 return <div className="sc-host sc-audio-host" ref={root}><div className="sc-toolbar sc-audio" role="toolbar" aria-label="朗读控制" onPointerDown={press} onPointerMove={move} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={event=>{if(gesture.current?.id===event.pointerId)gesture.current=null;}} onClickCapture={event=>{if(event.detail>0&&suppressClick.current){suppressClick.current=false;event.preventDefault();event.stopPropagation();}}}>
  <button className="sc-audio-toggle" type="button" aria-label={retry?'重试朗读':reading?'暂停朗读':'继续朗读'} title={error|| (retry?'朗读未完成，点击重试':reading?'暂停朗读':'继续朗读')} onClick={()=>void control(reading?'pause':'resume')}>{reading?<SelectionVoiceBars/>:<SelectionReadIcon size={16}/>}<span>{retry?'重试':reading?'朗读中':'朗读'}</span></button>
  <button className="sc-audio-close" type="button" aria-label="关闭朗读" title="关闭朗读" onClick={()=>void control('stop')}><span><X size={10}/></span></button>
 </div></div>;
}
