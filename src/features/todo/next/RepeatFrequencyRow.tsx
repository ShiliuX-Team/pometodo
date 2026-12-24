import {useEffect,useRef,useState,type ReactElement} from "react";
import type {RepeatRule} from "../../../contracts/todo";
import {CaretDown,CaretUp} from "./icons";
import {EditorSelect} from "./EditorSelect";

export function RepeatFrequencyRow({value,onChange}:{value:RepeatRule;onChange(value:Partial<RepeatRule>):void}):ReactElement {
  const [editing,setEditing]=useState(false);const input=useRef<HTMLInputElement>(null),trigger=useRef<HTMLButtonElement>(null),opened=useRef(false),lastValid=useRef(value.interval);
  const valid=Number.isInteger(value.interval)&&value.interval>=1&&value.interval<=99;
  const summary=value.interval===1?{day:"每天",week:"每周",month:"每月",year:"每年"}[value.unit]:`每${value.interval}${{day:"天",week:"周",month:"个月",year:"年"}[value.unit]}`;
  useEffect(()=>{if(editing){opened.current=true;input.current?.focus({preventScroll:true});input.current?.select();}else if(opened.current)trigger.current?.focus({preventScroll:true});},[editing]);
  function close(restore:boolean){if(!valid){if(!restore)return;onChange({interval:lastValid.current});}setEditing(false);}
  return <div className="repeat-custom-row repeat-frequency"><span>频率</span>{editing?<div className="repeat-frequency-editor" onKeyDown={event=>{if(event.defaultPrevented)return;if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close(true);}if(event.key==="Enter"&&event.target===input.current){event.preventDefault();event.stopPropagation();close(false);}}}><input ref={input} aria-label="重复间隔" type="number" min="1" max="99" value={Number.isFinite(value.interval)?value.interval:""} onChange={event=>{const next=event.target.value===""?Number.NaN:Number(event.target.value);if(Number.isInteger(next)&&next>=1&&next<=99)lastValid.current=next;onChange({interval:next});}}/><EditorSelect label="重复单位" value={value.unit} onChange={unit=>onChange({unit:unit as RepeatRule["unit"]})} options={[{value:"day",label:"天"},{value:"week",label:"周"},{value:"month",label:"个月"},{value:"year",label:"年"}]}/><button type="button" className="editor-inline-icon" aria-label="收起频率设置" onClick={()=>close(true)}><CaretUp size={13}/></button></div>:<button ref={trigger} type="button" className="repeat-frequency-trigger" aria-label={`频率：${summary}`} aria-expanded={false} onClick={()=>{lastValid.current=value.interval;setEditing(true);}}><span>{summary}</span><CaretDown size={13}/></button>}</div>;
}
