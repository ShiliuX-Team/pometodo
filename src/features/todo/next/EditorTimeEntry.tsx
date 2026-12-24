import {useEffect,useId,useRef,useState,type ReactElement,type KeyboardEvent} from "react";
import {CaretDown,CaretUp,X} from "./icons";
import {normalizeTimeInput,stepTime,timePartAt} from "./timeInput";

export function EditorTimeEntry({value,onChange,prefix,disabled=false,onExpandedChange,descriptionId,onValidityChange,liveDraft=false}:{value:string;onChange(value:string):void;prefix:string;disabled?:boolean;onExpandedChange?(expanded:boolean):void;descriptionId?:string;onValidityChange?(valid:boolean):void;liveDraft?:boolean}):ReactElement {
  const [expanded,setExpanded]=useState(false),[draft,setDraft]=useState(value),[error,setError]=useState(false);
  const input=useRef<HTMLInputElement>(null),trigger=useRef<HTMLButtonElement>(null),opened=useRef(false),id=useId();
  const editBaseline=useRef(value);
  useEffect(()=>{if(expanded){opened.current=true;input.current?.focus({preventScroll:true});input.current?.select();}else if(opened.current)trigger.current?.focus({preventScroll:true});},[expanded]);
  useEffect(()=>{onExpandedChange?.(expanded);return()=>onExpandedChange?.(false);},[expanded,onExpandedChange]);
  function commit():boolean {const next=normalizeTimeInput(draft);if(next===null){setError(true);onValidityChange?.(false);return false;}setDraft(next);setError(false);onValidityChange?.(true);onChange(next);return true;}
  function restore(){const previous=liveDraft?editBaseline.current:value;setDraft(previous);setError(false);onValidityChange?.(true);if(liveDraft)onChange(previous);}
  function collapse(){if(!commit())restore();setExpanded(false);}
  function keys(event:KeyboardEvent<HTMLInputElement>){
    if(event.key==="Enter"){event.preventDefault();event.stopPropagation();if(commit())setExpanded(false);}
    if(event.key==="Escape"){event.preventDefault();event.stopPropagation();restore();setExpanded(false);}
    if(event.key==="ArrowUp"||event.key==="ArrowDown") {
      event.preventDefault();const hour=timePartAt(draft,event.currentTarget.selectionStart??0)==="hour";
      const next=stepTime(draft,(event.key==="ArrowUp"?1:-1)*(event.shiftKey&&!hour?5:1),hour?"hour":"minute");
      if(next===null){setError(true);onValidityChange?.(false);return;}setDraft(next);setError(false);onValidityChange?.(true);onChange(next);
      requestAnimationFrame(()=>input.current?.setSelectionRange(hour?0:3,hour?2:5));
    }
  }
  return <div className="editor-time-entry">{expanded?<><div className="editor-time-row"><label className={error?"has-error":""} htmlFor={id}>{error?"时间格式有误":"时间"}</label><div className={`editor-time-input${error?" has-error":""}`}><input ref={input} id={id} type="text" inputMode="numeric" autoComplete="off" spellCheck={false} placeholder="HH:MM" aria-label={`输入${prefix}`} aria-invalid={error} aria-describedby={error?`${id}-error`:descriptionId} value={draft} onChange={event=>{const next=event.target.value,normalized=normalizeTimeInput(next),valid=normalized!==null;setDraft(next);setError(onValidityChange?!valid:false);onValidityChange?.(valid);if(liveDraft&&normalized!==null)onChange(normalized);}} onKeyDown={keys} onBlur={commit}/>{(draft||value)&&<button type="button" className="editor-inline-icon" aria-label="清除时间" onMouseDown={event=>event.preventDefault()} onClick={()=>{setDraft("");setError(false);onValidityChange?.(true);onChange("");setExpanded(false);}}><X size={12}/></button>}</div><button type="button" className="editor-inline-icon" aria-label="收起时间" onMouseDown={event=>event.preventDefault()} onClick={collapse}><CaretUp size={12}/></button></div>{error&&<p className="editor-time-error" id={`${id}-error`} role="alert">请输入 00:00–23:59，例如 09:30</p>}</>:<button ref={trigger} className="editor-setting-row" type="button" disabled={disabled} title={disabled?"先选择日期":undefined} aria-expanded={false} aria-label={`时间：${value||"未设置"}`} onClick={()=>{editBaseline.current=value;setDraft(value);setError(false);onValidityChange?.(true);setExpanded(true);}}><span>时间</span><span>{value||"未设置"}</span><CaretDown size={12}/></button>}</div>;
}
