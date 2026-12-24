import {useEffect,useRef} from 'react';
import type {SelectionServices,SelectionSpeech} from '../../contracts/selectionCapture';
import {SelectionSpeechPlayer} from './selectionSpeechPlayer';
export function useSelectionSpeech(enabled:boolean,speech:SelectionSpeech|null,services:SelectionServices){
 const player=useRef<SelectionSpeechPlayer|null>(null);
 const serviceRef=useRef(services);serviceRef.current=services;
 useEffect(()=>{
  if(!enabled)return;
  const owner=new SelectionSpeechPlayer({request:(id,text)=>serviceRef.current.speech(id,text,crypto.randomUUID()),status:(id,phase)=>{void serviceRef.current.speechStatus(id,phase).catch(()=>{});},audio:base64=>{
   const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:'audio/mpeg'}));
   const audio=new Audio(url);return{player:audio,release:()=>{audio.onended=null;audio.onerror=null;audio.removeAttribute('src');audio.load();URL.revokeObjectURL(url);}};
  }});player.current=owner;return()=>{owner.stop();player.current=null;};
 },[enabled]);
 useEffect(()=>{if(enabled)player.current?.sync(speech);},[enabled,speech]);
}
