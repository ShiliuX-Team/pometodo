import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactElement} from "react";
import {createPortal} from "react-dom";
import type {RepeatRule} from "../../../contracts/todo";
import {ArrowLeft,CaretDown,CaretRight,Check,X} from "./icons";
import {EditorCalendar} from "./EditorCalendar";
import {EditorTimeEntry} from "./EditorTimeEntry";
import {EditorSelect} from "./EditorSelect";
import {RepeatFrequencyRow} from "./RepeatFrequencyRow";
import {isValidRepeat,parseRepeatDate,presetRepeat,readRecentRepeat,repeatChoices,repeatDateLabel,repeatSummary,REPEAT_WEEKDAYS,reuseRepeat,sameRepeatPattern} from "./repeatPresentation";
import "./editor-date.css";
import {reminderEditorHint} from "./editorFeedback";
import {computeFloatingBox,type FloatingBox} from "./floatingBox";

export interface EditorDateValue {date:string;time:string;repeat:RepeatRule|null;}
interface Props extends EditorDateValue {kind:"due"|"start"|"reminder";initialPage?:"date"|"repeat";snoozeNote?:string;overflowDates?:{label:string;value:string}[];onDraft(value:EditorDateValue):void;onClose():void;onDismiss?(value:EditorDateValue):void;dismissRequest?:number;onClear?():void;saving?:boolean;error?:string;anchor?:DOMRect;}
export function EditorDateDialog({date:initialDate,time:initialTime,repeat:initialRepeat,kind,initialPage="date",snoozeNote,overflowDates,onDraft,onClose,onDismiss,onClear,saving=false,error,anchor,dismissRequest}:Props):ReactElement {
  const [date,setDate]=useState(initialDate),[time,setTime]=useState(initialTime),[rule,setRule]=useState(initialRepeat);
  const [timeExpanded,setTimeExpanded]=useState(false),[timeValid,setTimeValid]=useState(true),timeHintId=useId();
  const [repeatOnly,setRepeatOnly]=useState(initialPage==="repeat"&&kind==="due");
  const [page,setPage]=useState<"date"|"custom"|"end">("date"),[custom,setCustom]=useState<RepeatRule|null>(null),[menuOpen,setMenuOpen]=useState(initialPage==="repeat"&&kind==="due");
  const panel=useRef<HTMLElement>(null),backFocus=useRef(false),backdropDown=useRef(false),lastValidInterval=useRef(1);
  const customChanged=useRef(false);
  const [anchorBox,setAnchorBox]=useState<FloatingBox|null>(null);
  const [dismissError,setDismissError]=useState("");
  const lastDismissRequest=useRef(dismissRequest);
  const now=new Date(),today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
  const base=date||today,recent=readRecentRepeat(),last=reuseRepeat(recent,base),choices=repeatChoices(base,recent);
  useEffect(()=>{
    const prior=document.activeElement as HTMLElement|null;const backgrounds=Array.from(document.querySelectorAll<HTMLElement>(".pometodo-app")).filter(node=>!node.inert);backgrounds.forEach(node=>{node.inert=true;});panel.current?.focus({preventScroll:true});
    return()=>{backgrounds.forEach(node=>{node.inert=false;});if(prior?.isConnected)prior.focus({preventScroll:true});};
  },[]);
  useEffect(()=>{panel.current?.scrollTo({top:0});if(backFocus.current)(panel.current?.querySelector<HTMLButtonElement>(".editor-dialog-back")??panel.current?.querySelector<HTMLButtonElement>(".editor-setting-row"))?.focus();},[page]);
  useEffect(()=>{if(menuOpen)panel.current?.querySelector<HTMLButtonElement>('[role="menu"] button')?.focus();},[menuOpen]);
  useLayoutEffect(()=>{
    if(!anchor)return;
    const position=()=>{
      const rect=panel.current?.getBoundingClientRect();
      if(!rect||window.innerWidth<640){setAnchorBox(null);return;}
      const fullHeight=Math.max(rect.height,panel.current?.scrollHeight??0);
      const box=computeFloatingBox(anchor,{align:"start",floatingWidth:rect.width,minHeight:fullHeight,maxHeight:window.innerHeight-32,padding:16});
      // Keep the full calendar and action row visible; otherwise use the centered layout.
      const next=box&&box.maxHeight>=fullHeight?box:null;
      setAnchorBox(current=>JSON.stringify(current)===JSON.stringify(next)?current:next);
    };
    position();window.addEventListener("resize",position);
    const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(position);
    if(panel.current){observer?.observe(panel.current);const content=panel.current.querySelector(".editor-date-fields");if(content)observer?.observe(content);}
    return()=>{window.removeEventListener("resize",position);observer?.disconnect();};
  },[anchor,page,repeatOnly,error,timeExpanded,menuOpen,date]);
  function publishCustom(next:RepeatRule|null){if(!customChanged.current||!next||!isValidRepeat(next,base))return;setDate(base);setRule({...next,weekdays:[...next.weekdays]});setDismissError("");onDraft({date:base,time,repeat:next});}
  function normalizeCustom():RepeatRule|null {if(!custom)return null;const current=Number.isInteger(custom.interval)&&custom.interval>=1&&custom.interval<=99?custom:{...custom,interval:lastValidInterval.current};if(current!==custom)setCustom(current);return current;}
  function close(){
    if(saving)return;
    if(onDismiss){
      if(!timeValid){setDismissError("请输入有效时间后再收起");return;}
      const nextRule=page!=="date"&&customChanged.current?custom:rule;
      if(kind==="reminder"&&Boolean(date)!==Boolean(time)){setDismissError("请选择日期和具体提醒时间后再收起");return;}
      if(kind==="due"&&!isValidRepeat(nextRule,date)){setDismissError("请检查交付日期和重复设置后再收起");return;}
      setDismissError("");onDismiss({date,time,repeat:nextRule});return;
    }
    if(page!=="date")publishCustom(normalizeCustom());onClose();
  }
  function clear(){if(saving)return;setDate("");setTime("");setRule(null);setTimeValid(true);setDismissError("");const empty={date:"",time:"",repeat:null};onDraft(empty);if(onClear)onClear();else if(onDismiss)onDismiss(empty);else onClose();}
  useEffect(()=>{if(lastDismissRequest.current===dismissRequest)return;lastDismissRequest.current=dismissRequest;close();},[dismissRequest]);
  useEffect(()=>{
    if(!onDismiss||dismissRequest!==undefined)return;
    const blur=(event:FocusEvent)=>{if(event.target===window)close();};
    window.addEventListener("blur",blur);
    return()=>window.removeEventListener("blur",blur);
  },[onDismiss,dismissRequest,date,time,rule,page,custom,timeValid,saving]);
  function navigate(next:typeof page){if(page==="custom"){const current=normalizeCustom();if(next==="date")publishCustom(current);}setMenuOpen(next==="date"&&repeatOnly);backFocus.current=true;setPage(next);}
  function dismissMenu(){if(repeatOnly){onClose();return;}setMenuOpen(false);panel.current?.querySelector<HTMLButtonElement>(".editor-repeat-entry")?.focus();}
  function choose(next:RepeatRule|null){const nextDate=next?base:date;setDate(nextDate);setRule(next);if(isValidRepeat(next,nextDate))setDismissError("");onDraft({date:nextDate,time,repeat:next});dismissMenu();}
  function chooseDate(next:string){setDate(next);if(kind==="due"&&!next){setTime("");setRule(null);setTimeValid(true);setDismissError("");onDraft({date:"",time:"",repeat:null});}else {if(kind==="reminder"&&next&&time&&timeValid||kind==="due"&&isValidRepeat(rule,next))setDismissError("");onDraft({date:next,time,repeat:rule});}}
  function chooseTime(next:string){setTime(next);if(date&&next)setDismissError("");onDraft({date,time:next,repeat:rule});}
  function openCustom(){const next=structuredClone(rule??last??presetRepeat("weekly",base)!);customChanged.current=false;lastValidInterval.current=next.interval;setCustom(next);navigate("custom");}
  function updateCustom(patch:Partial<RepeatRule>){if(!custom)return;const next={...custom,...patch};customChanged.current=true;if(Number.isInteger(next.interval)&&next.interval>=1&&next.interval<=99)lastValidInterval.current=next.interval;setCustom(next);publishCustom(next);}
  const reminderHint=kind==="reminder"?reminderEditorHint(date,time,timeExpanded,snoozeNote):"";
  const repeatError=kind!=="due"?"":page==="date"?(!isValidRepeat(rule,date)?"交付日期晚于重复截止日期，请调整重复设置。":""):custom&&!isValidRepeat(custom,base)?(custom.unit==="week"&&custom.mode==="fixed"&&!custom.weekdays.length?"请选择至少一天":"请检查间隔和截止日期"):"";
  const localError=page!=="date"?repeatError||dismissError:dismissError||(!timeValid?"请输入 00:00–23:59，例如 09:30":repeatError);
  const footerError=error||localError;
  const footerNote=footerError||reminderHint;
  const title=page==="end"?"重复截止日期":page==="custom"||repeatOnly?"重复":kind==="reminder"?"设置提醒":`选择${kind==="start"?"开始":"交付"}日期`;
  return createPortal(<div className="pometodo-portal"><div className="date-dialog-mask editor-date-mask" data-editor-overlay={kind==="reminder"?"reminder":"date"} onMouseDown={event=>{backdropDown.current=event.target===event.currentTarget;}} onClick={event=>{event.stopPropagation();if(backdropDown.current&&event.target===event.currentTarget)close();}} onKeyDown={event=>{
    if(event.defaultPrevented)return;
    if(saving&&event.key==="Escape"){event.preventDefault();event.stopPropagation();return;}
    if(event.key==="Escape"){event.preventDefault();event.stopPropagation();if(menuOpen)dismissMenu();else if(page==="date")close();else navigate(page==="end"?"custom":"date");}
    if(event.key==="Tab"){const fields=Array.from(panel.current?.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled)")??[]).filter(node=>node.getClientRects().length);if(!fields.includes(document.activeElement as HTMLElement)){event.preventDefault();(event.shiftKey?fields.at(-1):fields[0])?.focus();}else if(event.shiftKey&&event.target===fields[0]){event.preventDefault();fields.at(-1)?.focus();}else if(!event.shiftKey&&event.target===fields.at(-1)){event.preventDefault();fields[0]?.focus();}}
  }}><section ref={panel} className={`date-dialog quick-date-dialog editor-date-dialog${page==="custom"||repeatOnly?" is-custom":""}${repeatOnly&&page==="date"?" is-repeat-only":""}`} style={anchorBox?{position:"fixed",top:anchorBox.top,bottom:anchorBox.bottom,left:anchorBox.left,right:anchorBox.right,maxHeight:anchorBox.maxHeight,maxWidth:anchorBox.maxWidth,transform:"none"}:undefined} role="dialog" aria-modal="true" aria-busy={saving||undefined} aria-label={title} tabIndex={-1} onPointerDownCapture={event=>{if(menuOpen&&!repeatOnly&&!(event.target as Element).closest(".editor-repeat-area"))setMenuOpen(false);}}><fieldset className="editor-date-fields" disabled={saving}><header className="quick-date-dialog-head"><div>{page!=="date"&&<button type="button" className="editor-inline-icon editor-dialog-back" aria-label="返回" onClick={()=>navigate(page==="end"?"custom":"date")}><ArrowLeft size={16}/></button>}<h2>{title}</h2></div><div className="editor-date-title-actions">{kind==="reminder"&&!!(date||time)&&<button type="button" className="editor-reminder-remove" disabled={saving} onClick={clear}>移除提醒</button>}<button type="button" className="quick-date-dialog-close" aria-label={repeatOnly?"关闭重复设置":kind==="reminder"?"关闭提醒选择":"关闭日期选择"} onClick={close}><X size={17}/></button></div></header>
    {repeatOnly&&page==="date"&&<button type="button" className="editor-setting-row editor-repeat-first-date" onClick={()=>{setRepeatOnly(false);setMenuOpen(false);}}><span>首次交付日期</span><span>{base===today?"今天":repeatDateLabel(base)}</span><CaretRight size={12}/></button>}{page==="end"&&custom?<EditorCalendar value={custom.until||base} minDate={base} onSelect={until=>{updateCustom({until});navigate("custom");}}/>:page==="date"?<>{!repeatOnly&&<>{!!overflowDates?.length&&<div className="date-dialog-chips quick-date-dialog-overflow" role="group" aria-label="更多快捷日期">{overflowDates.map(chip=><button type="button" className="date-chip" key={chip.label} onClick={()=>chooseDate(chip.value)}>{chip.label}</button>)}</div>}<EditorCalendar value={date} onSelect={chooseDate} toggleSelected={kind==="due"}/><EditorTimeEntry key={date?"dated":"undated"} value={time} onChange={chooseTime} prefix={kind==="reminder"?"提醒时间":kind==="start"?"开始时间":"交付时间"} disabled={!date} onExpandedChange={setTimeExpanded} onValidityChange={onDismiss?setTimeValid:undefined} liveDraft={!!onDismiss} descriptionId={kind==="reminder"&&footerNote?timeHintId:undefined}/></>}{kind==="due"&&<><div className="editor-repeat-area">{!repeatOnly&&<button type="button" className="editor-setting-row editor-repeat-entry" aria-haspopup="menu" aria-expanded={menuOpen} aria-label={`重复：${repeatSummary(rule)}`} onClick={()=>setMenuOpen(!menuOpen)} onKeyDown={event=>{if(event.key==="ArrowDown"){event.preventDefault();setMenuOpen(true);}}}><span>重复</span><span>{repeatSummary(rule)}</span><CaretDown size={12}/></button>}{menuOpen&&<div className="editor-repeat-menu" role="menu" aria-label="重复选项" onKeyDown={event=>{if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)){event.preventDefault();const fields=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button")),i=fields.indexOf(document.activeElement as HTMLButtonElement);fields[event.key==="Home"?0:event.key==="End"?fields.length-1:(i+(event.key==="ArrowDown"?1:-1)+fields.length)%fields.length]?.focus();}}}>{choices.options.map(item=><button type="button" role="menuitemradio" aria-checked={sameRepeatPattern(rule,item.rule)} key={item.id} onClick={()=>choose(item.rule)}><span>{repeatSummary(item.rule)}</span><span>{item.recent&&<small>上次使用</small>}{sameRepeatPattern(rule,item.rule)&&<Check size={14}/>}</span></button>)}{choices.extra&&<button type="button" role="menuitemradio" aria-checked={sameRepeatPattern(rule,choices.extra)} onClick={()=>choose(choices.extra)}><span>{repeatSummary(choices.extra)}</span><span><small>上次使用</small>{sameRepeatPattern(rule,choices.extra)&&<Check size={14}/>}</span></button>}<div className="editor-menu-separator"/><button type="button" role="menuitem" onClick={openCustom}><span>自定义…</span><CaretRight size={12}/></button></div>}</div></>}</>:custom&&<div className="repeat-custom-form"><RepeatFrequencyRow value={custom} onChange={updateCustom}/>{custom.unit==="week"&&custom.mode==="fixed"&&<div className="repeat-week-picker" role="group" aria-label="选择星期">{REPEAT_WEEKDAYS.map((day,index)=><button type="button" key={day} aria-label={`星期${day}`} aria-pressed={custom.weekdays.includes(index)} className={custom.weekdays.includes(index)?"is-chosen":""} onClick={()=>updateCustom({weekdays:custom.weekdays.includes(index)?custom.weekdays.filter(n=>n!==index):[...custom.weekdays,index].sort((a,b)=>a-b)})}>{day}</button>)}</div>}{custom.unit==="month"&&custom.mode==="fixed"&&<div className="repeat-custom-row"><span>日期</span><EditorSelect label="每月重复日期" value={String(custom.monthDay)} onChange={value=>updateCustom({monthDay:value==="last"?"last":Number(value)})} options={[...new Set([parseRepeatDate(custom.anchor)!.getUTCDate(),...(custom.monthDay==="last"?[]:[custom.monthDay])])].map(day=>({value:String(day),label:`每月${day}日`})).concat({value:"last",label:"每月最后一天"})}/></div>}{custom.unit==="year"&&custom.mode==="fixed"&&<div className="repeat-custom-row"><span>日期</span><span>{repeatDateLabel(custom.anchor)}</span></div>}<div className="repeat-secondary"><div className="repeat-custom-row"><span>重复截止</span><EditorSelect quiet label="重复截止" value={custom.until?"date":"never"} onChange={value=>value==="never"?updateCustom({until:null}):navigate("end")} options={[{value:"never",label:"不限制"},{value:"date",label:custom.until?repeatDateLabel(custom.until):"选择日期…"}]}/></div><div className="repeat-custom-row"><span>重复方式</span><EditorSelect quiet label="重复方式" value={custom.mode} onChange={mode=>updateCustom({mode:mode as RepeatRule["mode"]})} options={[{value:"fixed",label:"按日期重复"},{value:"completion",label:"完成后重复"}]}/></div></div></div>}
  </fieldset>{footerNote&&<div className="editor-date-note-slot"><p id={kind==="reminder"?timeHintId:undefined} className={`editor-date-note${footerError?" is-error":""}`} role={footerError?"alert":undefined}>{footerNote}</p></div>}
  </section></div></div>,document.body);
}
