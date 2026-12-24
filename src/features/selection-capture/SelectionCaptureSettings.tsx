import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import type {SelectionSnapshot,SelectionPreferences,SelectionServices} from '../../contracts/selectionCapture';
import {createSelectionServices} from '../../native/selectionCaptureServices';
import SettingsRow from '../settings/components/SettingsRow';
import ToggleSwitch from '../settings/components/ToggleSwitch';
import {SelectionActionManager} from './SelectionActionManager';
import {CaretDown} from '../todo/next/icons';
import './selectionSettings.css';
import {subscribeSelection} from './selectionSubscription';
const native=createSelectionServices(invoke);
export function SelectionCaptureSettings({disabled=false,services=native,onBusyChange}:{disabled?:boolean;services?:SelectionServices;onBusyChange?(busy:boolean):void}){
 const[snapshot,setSnapshot]=useState<SelectionSnapshot|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[expanded,setExpanded]=useState(false),[excludedExpanded,setExcludedExpanded]=useState(false);const pending=useRef(false);
 useLayoutEffect(()=>{onBusyChange?.(busy);},[busy,onBusyChange]);
 useEffect(()=>()=>onBusyChange?.(false),[onBusyChange]);
 useEffect(()=>subscribeSelection<SelectionSnapshot>(receive=>listen<SelectionSnapshot>('pometodo-selection-state',event=>receive(event.payload)),()=>services.preferences(),value=>setSnapshot(current=>pending.current&&current?{...value,preferences:current.preferences}:value),e=>setError(e instanceof Error?e.message:String(e))),[services]);
 async function update(preferences:SelectionPreferences){if(pending.current)return;const previous=snapshot?.preferences;pending.current=true;setSnapshot(current=>current?{...current,preferences}:current);setBusy(true);setError('');try{setSnapshot(await services.preferences(preferences));}catch(e){setSnapshot(current=>current&&previous?{...current,preferences:previous}:current);setError(e instanceof Error?e.message:String(e));}finally{pending.current=false;setBusy(false);}}
 const prefs=snapshot?.preferences;
 return <div className="selection-settings">
  <SettingsRow title="划词工具条" control={<ToggleSwitch label="划词工具条" checked={prefs?.enabled??false} disabled={disabled||busy||!prefs} onToggle={enabled=>{if(!enabled){setExpanded(false);setExcludedExpanded(false);}if(prefs)void update({...prefs,enabled});}}/>}/>
  {prefs&&<>{prefs.enabled&&<section className="selection-settings-section" aria-label="显示与排序"><button className="selection-settings-expand" type="button" aria-expanded={expanded} disabled={disabled||busy} onClick={()=>setExpanded(value=>!value)}>显示与排序<CaretDown className="selection-expand-caret" size={14} aria-hidden="true"/></button>
   {expanded&&<SelectionActionManager items={prefs.actions} busy={disabled||busy} onChange={actions=>void update({...prefs,actions})}/>}</section>}
   {prefs.enabled&&prefs.excludedApps.length>0&&<section className="selection-settings-section" aria-label="不显示的应用"><button className="selection-settings-expand" type="button" aria-expanded={excludedExpanded} disabled={disabled||busy} onClick={()=>setExcludedExpanded(value=>!value)}>不显示的应用<CaretDown className="selection-expand-caret" size={14} aria-hidden="true"/></button>{excludedExpanded&&<div className="selection-excluded">{prefs.excludedApps.map(app=><SettingsRow key={app} title={app} control={<button className="secondary-button compact" type="button" disabled={disabled||busy} aria-label={`恢复 ${app} 的划词工具条`} onClick={()=>void update({...prefs,excludedApps:prefs.excludedApps.filter(item=>item!==app)})}>恢复</button>}/>)}</div>}</section>}
   {prefs.enabled&&snapshot.status&&!snapshot.status.startsWith('正在')&&!['划词按钮已开启','划词按钮已停止'].includes(snapshot.status)&&<p className="selection-settings-status" role="status">{snapshot.status}</p>}
  </>}
  {error&&<p className="selection-settings-status" role="alert">{error}</p>}
 </div>;
}
