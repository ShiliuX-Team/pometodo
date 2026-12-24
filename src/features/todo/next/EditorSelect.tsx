import {useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties,type ReactElement,type KeyboardEvent} from "react";
import {createPortal} from "react-dom";
import {CaretDown,Check} from "./icons";

/** Uses the existing TimePart visual system, with keyboard/focus support for repeat fields. */
export function EditorSelect({value,onChange,label,options,quiet=false}:{value:string;onChange(value:string):void;label:string;options:{value:string;label:string}[];quiet?:boolean}):ReactElement {
  const [open,setOpen]=useState(false),[placement,setPlacement]=useState<CSSProperties|null>(null);
  const wrap=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null),id=useId();
  function close(restore=false){setOpen(false);if(restore)trigger.current?.focus();}
  useLayoutEffect(()=>{
    if(!open){setPlacement(null);return;}const anchor=trigger.current?.getBoundingClientRect();if(!anchor)return;
    const below=innerHeight-anchor.bottom-4,above=anchor.top-4,up=below<Math.min(220,options.length*32+10)&&above>below,width=Math.min(anchor.width,innerWidth-16);
    setPlacement({position:"fixed",left:Math.max(8,Math.min(anchor.left,innerWidth-width-8)),width,maxHeight:Math.max(64,Math.min(220,(up?above:below)-8)),...(up?{bottom:innerHeight-anchor.top+4}:{top:anchor.bottom+4})});
  },[open,options.length]);
  useEffect(()=>{
    if(!open)return;const outside=(event:PointerEvent)=>{if(!wrap.current?.contains(event.target as Node)&&!menu.current?.contains(event.target as Node))close();};
    const scroll=(event:Event)=>{if(!menu.current?.contains(event.target as Node))close();};const resize=()=>close();
    document.addEventListener("pointerdown",outside);window.addEventListener("scroll",scroll,true);window.addEventListener("resize",resize);
    return()=>{document.removeEventListener("pointerdown",outside);window.removeEventListener("scroll",scroll,true);window.removeEventListener("resize",resize);};
  },[open]);
  useEffect(()=>{if(open&&placement){const option=menu.current?.querySelector<HTMLElement>('[aria-selected="true"]')??menu.current?.querySelector<HTMLElement>("button");option?.focus({preventScroll:true});option?.scrollIntoView({block:"nearest"});}},[open,placement]);
  function menuKeys(event:KeyboardEvent<HTMLDivElement>){
    if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close(true);}
    const fields=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("button")??[]),index=fields.indexOf(document.activeElement as HTMLButtonElement);
    if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)){event.preventDefault();event.stopPropagation();fields[event.key==="Home"?0:event.key==="End"?fields.length-1:(index+(event.key==="ArrowDown"?1:-1)+fields.length)%fields.length]?.focus();}
    if(event.key==="Tab") {event.preventDefault();event.stopPropagation();const dialog=trigger.current?.closest('[role="dialog"]');const focusable=Array.from(dialog?.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled)")??[]).filter(node=>node.getClientRects().length),i=focusable.indexOf(trigger.current!);close();focusable[(i+(event.shiftKey?-1:1)+focusable.length)%focusable.length]?.focus();}
  }
  return <div className={`mini-select editor-select${quiet?" is-quiet":""}`} ref={wrap}><button ref={trigger} className="mini-select-trigger" type="button" aria-haspopup="listbox" aria-expanded={open} aria-controls={id} aria-label={label} onClick={()=>setOpen(!open)} onKeyDown={event=>{if(event.key==="ArrowDown"||event.key==="ArrowUp"){event.preventDefault();setOpen(true);}}}><span>{options.find(option=>option.value===value)?.label??"--"}</span><CaretDown size={13}/></button>{open&&placement&&createPortal(<div className="pometodo-portal"><div ref={menu} id={id} className="mini-select-menu editor-select-menu" role="listbox" aria-label={label} style={placement} data-editor-overlay="select" onKeyDown={menuKeys}>{options.map(option=><button key={option.value} type="button" role="option" tabIndex={-1} aria-selected={option.value===value} className={`mini-select-item${option.value===value?" is-selected":""}`} onClick={()=>{onChange(option.value);close(true);}}><span>{option.label}</span>{option.value===value&&<Check size={14}/>}</button>)}</div></div>,document.body)}</div>;
}
