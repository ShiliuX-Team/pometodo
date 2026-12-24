import {useEffect,useLayoutEffect,useState,type ReactNode} from 'react';
import type {TodoServices,WorkflowDefinition} from '../../../contracts/todo';
import {WorkflowStatusManager} from './WorkflowStatusManager';
export function WorkflowSettingsSection({services,children,onError,onNotice,onExitDraftChange,onBusyChange}:{services:TodoServices;children?:ReactNode;onError?(message:string):void;onNotice?(message:string):void;onExitDraftChange?(dirty:boolean):void;onBusyChange?(busy:boolean):void}){
 const [workflow,setWorkflow]=useState<WorkflowDefinition|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useLayoutEffect(()=>{onBusyChange?.(busy);},[busy,onBusyChange]);useEffect(()=>()=>onBusyChange?.(false),[onBusyChange]);
 async function load(){try{const value=await services.getWorkflow!();setWorkflow(value);setError('');}catch(e){setError(e instanceof Error?e.message:'状态流转读取失败');}}
 useEffect(()=>{void load();},[services]);
 if(!workflow)return <div>{error?<p role="alert">{error}<button type="button" onClick={()=>void load()}>重试</button></p>:<p>正在读取状态…</p>}</div>;
 return <WorkflowStatusManager workflow={workflow} saving={busy} onExitDraftChange={onExitDraftChange} onError={onError} onNotice={onNotice} onSave={async stages=>{setBusy(true);try{const saved=await services.setWorkflow!(stages,workflow.revision);setWorkflow(saved);return {ok:true};}catch(e){return {ok:false,message:e instanceof Error?e.message:'状态保存失败'};}finally{setBusy(false);}}}>{children}</WorkflowStatusManager>;
}
