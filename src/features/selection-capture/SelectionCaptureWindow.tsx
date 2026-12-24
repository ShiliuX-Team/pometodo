import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {getCurrentWindow} from '@tauri-apps/api/window';
import type {CategorySetting,SettingsSnapshot} from '../../contracts/settings';
import type {TodoTask} from '../../contracts/todo';
import type {SelectionAction,SelectionServices,SelectionSnapshot} from '../../contracts/selectionCapture';
import {createSelectionServices} from '../../native/selectionCaptureServices';
import {nativeError} from '../../native/todoServices';
import {CalendarBlank,CaretDown,Check,DotsThree,Info,MagnifyingGlass,PushPin,Sparkle,Tag,Trash,X,ArrowsClockwise} from '../todo/next/icons';
import {PomeTodoMark} from '../todo/next/PomeTodoMark';
import {EditorCalendar} from '../todo/next/EditorCalendar';
import {EditorTimeEntry} from '../todo/next/EditorTimeEntry';
import {actionLabels,makeDrafts,savedDraft,toolbarActions,type CaptureDraft} from './model';
import './selectionCapture.css';
import {subscribeSelection} from './selectionSubscription';
import {presentMeasuredToolbar,ToolbarSizeCoordinator} from './selectionPresentation';
import {SelectionMoreMenu} from './SelectionMoreMenu';
import {SelectionCopyIcon,SelectionReadIcon,SelectionTranslateIcon} from './SelectionActionIcons';
import {SelectionReceipt} from './SelectionReceipt';
import {useSelectionSpeech} from './useSelectionSpeech';
import {SelectionSpeechControl,SelectionVoiceBars as VoiceBars} from './SelectionSpeechControl';
const native=createSelectionServices(invoke);
const icons={generate:Sparkle,copy:SelectionCopyIcon,readAloud:SelectionReadIcon,translate:SelectionTranslateIcon,append:Tag};
const languages=[['zh-CN','中文'],['en-US','English'],['ja-JP','日本語'],['ko-KR','한국어'],['fr-FR','Français'],['de-DE','Deutsch'],['es-ES','Español'],['ru-RU','Русский']];
function IconButton({label,children,onClick,pressed,disabled=false}:{label:string;children:ReactNode;onClick():void;pressed?:boolean;disabled?:boolean}){return <button className="sc-icon" type="button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick} disabled={disabled}>{children}</button>;}
export interface SelectionWindowData {loadSettings():Promise<SettingsSnapshot>;listTasks():Promise<TodoTask[]>;drag():Promise<void>}
const data:SelectionWindowData={loadSettings:()=>invoke('pometodo_settings_load'),listTasks:()=>invoke('pometodo_list_tasks'),drag:()=>getCurrentWindow().startDragging()};

export function SelectionCaptureWindow({services=native,initialSnapshot,source=data,toolbar=new URLSearchParams(location.search).get('window')==='selection-toolbar'}:{services?:SelectionServices;initialSnapshot?:SelectionSnapshot;source?:SelectionWindowData;toolbar?:boolean}){
 const[snapshot,setSnapshot]=useState<SelectionSnapshot|null>(initialSnapshot??null),[error,setError]=useState('');
 useSelectionSpeech(toolbar,snapshot?.speech??null,services);
 useEffect(()=>{if(initialSnapshot){setSnapshot(initialSnapshot);return;}return subscribeSelection<SelectionSnapshot>(receive=>listen<SelectionSnapshot>('pometodo-selection-state',event=>receive(event.payload)),()=>services.snapshot(),setSnapshot,e=>setError(nativeError(e).message));},[services,initialSnapshot]);
 useLayoutEffect(()=>{const theme=snapshot?.theme??'system',media=matchMedia('(prefers-color-scheme: dark)');const apply=()=>{document.documentElement.dataset.selectionTheme=theme==='dark'||theme==='system'&&media.matches?'dark':'light';document.documentElement.dataset.theme=document.documentElement.dataset.selectionTheme;};apply();media.addEventListener('change',apply);return()=>media.removeEventListener('change',apply);},[snapshot?.theme]);
 if(toolbar&&snapshot?.receipt)return <SelectionReceipt key={snapshot.receipt.id} receipt={snapshot.receipt} services={services}/>;
 if(toolbar&&!snapshot?.capture&&snapshot?.speech)return <SelectionSpeechControl key={snapshot.speech.id} speech={snapshot.speech} services={services} drag={source.drag}/>;
 if(!snapshot?.capture||(toolbar?snapshot.mode!=='toolbar':!['generate','append','translate'].includes(snapshot.mode)))return error?<p role="alert">{error}</p>:null;
 return <SelectionSurface key={`${snapshot.epoch}/${snapshot.capture.id}/${toolbar?'toolbar':snapshot.mode}`} snapshot={snapshot} services={services} source={source} toolbar={toolbar}/>;
}

function SelectionSurface({snapshot,services,source,toolbar}:{snapshot:SelectionSnapshot;services:SelectionServices;source:SelectionWindowData;toolbar:boolean}){
 const[menu,setMenu]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[drafts,setDrafts]=useState<CaptureDraft[]>([]),[categories,setCategories]=useState<CategorySetting[]>([]),[tasks,setTasks]=useState<TodoTask[]>([]),[query,setQuery]=useState(''),[target,setTarget]=useState<string|null>(null),[field,setField]=useState<string|null>(null),[pinned,setPinned]=useState(snapshot.pinned),[language,setLanguage]=useState(/[\u3400-\u9fff]/.test(snapshot.capture!.text)?'en-US':'zh-CN'),[translation,setTranslation]=useState(''),[startingSpeech,setStartingSpeech]=useState(false);
 const root=useRef<HTMLDivElement>(null),panel=useRef<HTMLElement>(null),popover=useRef<HTMLDivElement>(null),anchor=useRef<HTMLElement|null>(null),[popoverPoint,setPopoverPoint]=useState({left:12,top:80}),working=useRef(false),alive=useRef(true),lastSize=useRef('');
 const capture=snapshot.capture!,mode=snapshot.mode,maxHeight=Math.max(140,snapshot.maxHeight||624);
 const toolbarShown=useRef(false);
 const sizeCoordinator=useRef<ToolbarSizeCoordinator|null>(null);
 useEffect(()=>()=>{sizeCoordinator.current?.dispose();},[]);
 const report=(e:unknown)=>{if(alive.current)setError(nativeError(e).message);};
 async function perform(task:()=>Promise<unknown>){if(working.current)return;working.current=true;setBusy(true);setError('');try{await task();}catch(e){report(e);}finally{working.current=false;if(alive.current)setBusy(false);}}
 async function recognize(){await perform(async()=>{const result=await services.recognize(snapshot);if(!alive.current)return;setDrafts(makeDrafts(result));if(!result.length)setNotice('这段文字中暂未识别到待办');});}
 async function translate(targetLanguage=language){await perform(async()=>{setTranslation('');const old=snapshot.speech;if(old?.translated&&old.epoch===snapshot.epoch&&old.captureId===capture.id)await services.speechControl(old.id,'stop');const result=await services.translate(snapshot,targetLanguage);if(alive.current)setTranslation(result.targetText);});}
 const currentSpeech=snapshot.speech?.epoch===snapshot.epoch&&snapshot.speech.captureId===capture.id&&snapshot.speech.translated===!toolbar?snapshot.speech:null;
 const reading=startingSpeech||Boolean(currentSpeech&&!currentSpeech.paused&&currentSpeech.phase!=='error');
 useEffect(()=>{if(currentSpeech?.phase==='error')setError('朗读未完成，请点击重试');},[currentSpeech?.id,currentSpeech?.phase]);
 async function toggleSpeech(){if(startingSpeech)return;setError('');try{if(currentSpeech&&currentSpeech.phase!=='error'){await services.speechControl(currentSpeech.id,currentSpeech.paused?'resume':'pause');}else{setStartingSpeech(true);await services.speechStart(snapshot,!toolbar);}}catch(e){report(e);}finally{if(alive.current)setStartingSpeech(false);}}
 useEffect(()=>{alive.current=true;let cancelled=false;queueMicrotask(()=>{if(cancelled)return;if(!toolbar){void source.loadSettings().then(value=>{if(alive.current)setCategories(value.categories.filter(item=>!item.hidden));}).catch(report);if(mode==='generate')void recognize();if(mode==='translate')void translate();if(mode==='append')void perform(async()=>{const result=await source.listTasks();if(alive.current)setTasks(result.filter(task=>!task.archivedAt&&task.status!=='completed'));});}});return()=>{cancelled=true;alive.current=false;};},[]);
 useEffect(()=>{function outside(event:Event){if(popover.current?.contains(event.target as Node)||anchor.current?.contains(event.target as Node))return;setField(null);}
  if(field){document.addEventListener(field.startsWith('date')?'click':'pointerdown',outside,true);document.addEventListener('focusin',outside);}
  return()=>{document.removeEventListener('click',outside,true);document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',outside);};},[field]);
 useEffect(()=>{function keys(event:KeyboardEvent){if(event.key==='Escape'){event.preventDefault();if(field){setField(null);return;}if(menu){setMenu(false);return;}if(pinned){setNotice('取消置顶后可用 Esc 收起');return;}void services.dismiss(true).catch(report);}if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)&&mode==='generate'&&drafts.length){event.preventDefault();void save();}}
  document.addEventListener('keydown',keys);return()=>document.removeEventListener('keydown',keys);},[field,menu,pinned,drafts,busy]);
 useLayoutEffect(()=>{const element=root.current;if(!element)return;let frame=0,revision=0,active=true;
  const measure=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
   const bar=element.querySelector<HTMLElement>('.sc-toolbar');
   const box=(toolbar?bar:panel.current)?.getBoundingClientRect();if(!box)return;
   const natural=element.querySelector('.sc-toolbar-content')?.getBoundingClientRect();
   const barWidth=toolbar?Math.min((natural?.width??0)+20,(snapshot.maxWidth??620)-24):0;
   let height=box.height+24,width=toolbar?barWidth+24:438;
   if(menu||field){const popup=element.querySelector('.sc-popover,.sc-more')?.getBoundingClientRect();if(popup){
     if(field&&anchor.current){const trigger=anchor.current.getBoundingClientRect();const below=trigger.bottom+7,above=trigger.top-popup.height-7;const top=below+popup.height<=maxHeight-12?below:above>=12?above:Math.max(12,maxHeight-popup.height-12);const left=Math.max(12,Math.min(trigger.left,window.innerWidth-popup.width-12));if(Math.abs(top-popoverPoint.top)>.5||Math.abs(left-popoverPoint.left)>.5)setPopoverPoint({top,left});}
     height=Math.max(height,popup.bottom+12);if(toolbar)width=Math.max(width,popup.width+24);
    }}
   const feedback=toolbar?element.querySelector('.sc-toolbar-notice')?.getBoundingClientRect():null;if(feedback)height=Math.max(height,feedback.bottom+12);
   height=Math.min(height,maxHeight);const key=`${Math.ceil(width)}/${Math.ceil(height)}`;if(lastSize.current===key)return;lastSize.current=key;
   if(!toolbar){void services.resize(snapshot,width,height).catch(report);return;}
   if(toolbarShown.current){sizeCoordinator.current?.update({width,height,bar:barWidth});return;}
   if(bar)bar.style.width=`${barWidth}px`;
   const attempt=++revision;
   void presentMeasuredToolbar(key,{
    prepare:()=>services.resize(snapshot,width,height),paint:()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())),
    current:()=>active&&alive.current&&revision===attempt,
    measure:()=>{const r=element.querySelector('.sc-toolbar-content')?.getBoundingClientRect();return r?`${Math.ceil(Math.max(Math.min(r.width+20,(snapshot.maxWidth??620)-24)+24,menu?(element.querySelector('.sc-more')?.getBoundingClientRect().width??0)+24:0))}/${Math.ceil(Math.min(height,maxHeight))}`:'';},
    present:()=>services.present(snapshot),
   }).then(result=>{if(!active||revision!==attempt)return;if(result==='shown'){
    toolbarShown.current=true;sizeCoordinator.current=new ToolbarSizeCoordinator({width,height,bar:barWidth},{resize:(w,h)=>services.resize(snapshot,w,h),error:report,animate:async target=>{
     if(!bar||!alive.current)return;const from=bar.getBoundingClientRect().width;bar.style.width=`${target}px`;
     if(Math.abs(from-target)<.5)return;
     const animation=bar.animate([{width:`${from}px`},{width:`${target}px`}],{duration:matchMedia('(prefers-reduced-motion: reduce)').matches?100:160,easing:'cubic-bezier(.2,.7,.2,1)'});try{await animation.finished;}catch{};
    }});
   }else if(result==='changed'){lastSize.current='';measure();}}).catch(e=>{if(active)report(e);});
  });};const observer=new ResizeObserver(measure);observer.observe(element);const bar=element.querySelector('.sc-toolbar-content');if(bar)observer.observe(bar);if(panel.current)observer.observe(panel.current);if(popover.current)observer.observe(popover.current);measure();return()=>{active=false;observer.disconnect();cancelAnimationFrame(frame);if(toolbar&&!toolbarShown.current)lastSize.current='';};},[menu,field,drafts,translation,busy,maxHeight,snapshot.maxWidth,popoverPoint.top,popoverPoint.left,error,notice,reading]);
 function openField(name:string,event:React.MouseEvent<HTMLElement>){anchor.current=event.currentTarget;const rect=event.currentTarget.getBoundingClientRect();setPopoverPoint({left:Math.max(12,Math.min(rect.left,window.innerWidth-256)),top:Math.max(12,Math.min(rect.bottom+7,maxHeight-(name.startsWith('date')?290:220)))});setField(field===name?null:name);}
 function update(key:string,patch:Partial<CaptureDraft>){if(working.current)return;setDrafts(items=>items.map(item=>item.key===key?{...item,...patch}:item));setError('');}
 async function save(){if(!drafts.length||drafts.some(item=>!item.title.trim())){setError('请先填写待办内容');return;}setField(null);await perform(()=>services.save(snapshot,drafts.map(savedDraft)));}
 async function copy(text?:string){try{await services.copy(snapshot,text);if(!alive.current)return;setError('');if(!toolbar)setNotice('已复制');}catch(e){report(e);}}
 async function action(action:SelectionAction){setMenu(false);if(action==='copy'){await copy();return;}if(action==='readAloud'){await toggleSpeech();return;}try{await services.open(snapshot,action);}catch(e){report(e);}}
 const actions=toolbarActions(snapshot.preferences.actions);
 const dateDraft=field?.startsWith('date:')?drafts.find(item=>item.key===field.slice(5)):null,categoryDraft=field?.startsWith('category:')?drafts.find(item=>item.key===field.slice(9)):null;
 function options(draft:CaptureDraft){return <div className="sc-options"><button disabled={busy} className={`sc-option${draft.date?'':' sc-date-empty'}`} type="button" aria-label={`日期：${draft.date||'未设置'}`} aria-expanded={field===`date:${draft.key}`} onClick={event=>openField(`date:${draft.key}`,event)}><CalendarBlank size={15}/>{draft.date&&<span>{Number(draft.date.slice(5,7))}月{Number(draft.date.slice(8,10))}日{draft.time&&` ${draft.time}`}</span>}</button><button className="sc-option sc-category" disabled={busy} type="button" aria-label={`分类：${categories.find(item=>item.originalName===draft.category)?.displayName||'未分类'}`} aria-expanded={field===`category:${draft.key}`} onClick={event=>openField(`category:${draft.key}`,event)}><Tag size={15}/><span>{categories.find(item=>item.originalName===draft.category)?.displayName||'分类'}</span><CaretDown size={11}/></button></div>;}
 return <div ref={root} className="sc-host" style={{'--sc-max-height':`${maxHeight}px`} as CSSProperties}>
  {toolbar?<><div className="sc-toolbar" role="toolbar" aria-label="划词工具条"><div className="sc-toolbar-content">{actions.inline.map(item=>{const Icon=icons[item.id];const active=item.id==='readAloud'&&reading;return <button type="button" key={item.id} aria-label={item.id==='readAloud'&&currentSpeech?(currentSpeech.paused?'继续朗读':'暂停朗读'):actionLabels[item.id]} title={item.id==='readAloud'&&currentSpeech?.phase==='error'?'朗读失败，点击重试':undefined} onClick={()=>void action(item.id)}>{active?<VoiceBars/>:<Icon size={16}/>}<span>{active?'朗读中':item.id==='append'?'追加待办':actionLabels[item.id]}</span></button>;})}<IconButton label="更多划词操作" onClick={()=>setMenu(!menu)}><DotsThree size={20}/></IconButton></div></div>{menu&&<SelectionMoreMenu actions={actions.more} onAction={item=>void action(item)} onExclude={()=>void services.exclude(snapshot).catch(report)} onSettings={()=>void services.settings().catch(report)}/>}{(notice||error)&&<div className="sc-toolbar-notice" role={error?'alert':'status'}>{error||notice}</div>}</>:
   <section className="sc-panel" ref={panel} role="dialog" aria-label={actionLabels[mode as SelectionAction]??'划词浮窗'}>
    <header className="sc-header" onPointerDown={event=>{if(event.button===0&&!(event.target as HTMLElement).closest('button'))void source.drag().catch(report);}}><span className="sc-heading"><PomeTodoMark className="sc-brand-mark"/>{actionLabels[mode as SelectionAction]??'划词浮窗'}</span><div><IconButton label={pinned?'取消置顶':'置顶'} pressed={pinned} disabled={busy} onClick={()=>void services.pin(!pinned).then(()=>setPinned(!pinned)).catch(report)}><PushPin size={18} weight={pinned?'fill':'regular'}/></IconButton><IconButton label="关闭浮窗" disabled={busy} onClick={()=>{void services.dismiss().catch(report);}}><X size={19}/></IconButton></div></header>
    <div className="sc-body">
     {mode==='generate'&&<>{busy&&!drafts.length?<div className="sc-loading sc-generation-message" role="status">正在整理…</div>:drafts.map((draft,index)=><article className="sc-draft" key={draft.key}>{drafts.length>1&&<><span className="sc-draft-label">待办 {index+1}</span><button type="button" className="sc-remove sc-icon" disabled={busy} aria-label={`删除待办 ${index+1}`} onClick={()=>{setDrafts(items=>items.filter(item=>item.key!==draft.key));setField(null);}}><Trash size={17}/></button></>}<textarea aria-label={`待办 ${index+1} 内容`} value={draft.title} rows={2} disabled={busy} onChange={event=>update(draft.key,{title:event.target.value})} onInput={event=>{event.currentTarget.style.height='auto';event.currentTarget.style.height=`${event.currentTarget.scrollHeight}px`;}}/>{drafts.length>1&&options(draft)}</article>)}{!busy&&!drafts.length&&<div className="sc-empty sc-generation-message"><p>{notice||'未能整理出待办'}</p></div>}</>}
     {mode==='append'&&<><label className="sc-search"><MagnifyingGlass size={16}/><input aria-label="搜索已有待办" placeholder="搜索已有待办" value={query} onChange={event=>setQuery(event.target.value)}/></label><div className="sc-existing">{tasks.filter(task=>`${task.title} ${task.customerName}`.toLowerCase().includes(query.toLowerCase())).map(task=><button type="button" key={task.id} className={target===task.id?'is-selected':''} onClick={()=>setTarget(task.id)}><span>{task.title}</span>{target===task.id&&<Check size={16}/>}</button>)}{!busy&&!tasks.length&&<p className="sc-empty">暂无可追加的待办</p>}</div></>}
     {mode==='translate'&&<><div className="sc-languages"><span className="sc-language sc-language-source">自动检测</span><span aria-hidden="true">→</span><button className="sc-language" type="button" disabled={busy} onClick={event=>openField('language',event)}>{languages.find(item=>item[0]===language)?.[1]}<CaretDown size={13}/></button></div><div className="sc-translation" aria-live="polite">{busy?'正在翻译…':translation||'暂未取得译文'}</div></>}
     {error&&<p className="sc-error" role="alert">{error}</p>}
    </div>
    <footer className="sc-footer">{mode==='generate'&&<>{!drafts.length?<><IconButton label="重新整理" disabled={busy} onClick={()=>void recognize()}><ArrowsClockwise size={16}/></IconButton><button className="sc-save" type="button" disabled={busy} onClick={()=>{setDrafts(makeDrafts([{title:capture.text}]));setError('');setNotice('');}}>手动填写</button></>:<>{drafts.length===1&&options(drafts[0])}<button className="sc-save" type="button" disabled={busy} onClick={()=>void save()}>{busy?'正在保存…':drafts.length>1?`保存 ${drafts.length} 项待办`:'保存待办'}</button></>}</>}{mode==='append'&&<><span className="sc-append-hint"><Info size={15}/>选中的文字将追加到备注</span><button className="sc-save" type="button" disabled={busy||!target} onClick={()=>void perform(()=>services.append(snapshot,target!))}>{busy?'正在追加…':'追加到待办'}</button></>}{mode==='translate'&&<><IconButton label={currentSpeech?(currentSpeech.paused?'继续朗读译文':'暂停朗读译文'):'朗读译文'} disabled={!translation||busy||!['zh-CN','en-US'].includes(language)} onClick={()=>void toggleSpeech()}>{reading?<VoiceBars/>:<SelectionReadIcon size={16}/>}</IconButton><IconButton label="复制译文" disabled={!translation||busy} onClick={()=>void copy(translation)}><SelectionCopyIcon size={16}/></IconButton><IconButton label="重新翻译" disabled={busy} onClick={()=>void translate()}><ArrowsClockwise size={16}/></IconButton></>}{notice&&mode!=='generate'&&<span className="sc-hint" role="status">{notice}</span>}</footer>
   </section>}
  {field&&<div className={`sc-popover${dateDraft?' sc-date-popover':''}`} ref={popover} style={popoverPoint} role="dialog" aria-label={dateDraft?'选择日期':categoryDraft?'选择分类':'目标语言'}>
   {dateDraft&&<><EditorCalendar value={dateDraft.date} onSelect={date=>{update(dateDraft.key,{date:dateDraft.date===date?'':date,time:dateDraft.date===date?'':dateDraft.time});}}/><EditorTimeEntry value={dateDraft.time} prefix="待办时间" disabled={busy||!dateDraft.date} onChange={time=>update(dateDraft.key,{time})}/></>}
   {categoryDraft&&<><button type="button" onClick={()=>{update(categoryDraft.key,{category:''});setField(null);}}>未分类</button>{categories.map(item=><button type="button" key={item.originalName} onClick={()=>{update(categoryDraft.key,{category:item.originalName});setField(null);}}>{item.displayName}{categoryDraft.category===item.originalName&&<Check size={14}/>}</button>)}</>}
   {field==='language'&&languages.map(([id,label])=><button type="button" key={id} onClick={()=>{setLanguage(id);setField(null);void translate(id);}}>{label}{language===id&&<Check size={14}/>}</button>)}
  </div>}
 </div>;
}
