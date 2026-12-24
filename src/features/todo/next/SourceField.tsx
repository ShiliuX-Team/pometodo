import {useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties,type KeyboardEvent} from "react";
import {createPortal} from "react-dom";
import {filterSourceSuggestions,sourceOptionLabel} from "../sourceSuggestions";
import {computeFloatingBox} from "./floatingBox";
import {CaretDown} from "./icons";
import type {WorkspaceSource} from "./WorkspaceSidebar";
import "./source-menu.css";

/** Editable source picker: the input remains usable when no saved source matches. */
export function SourceField({value,sources,open,onOpenChange,onChange}:{
  value:string;sources:WorkspaceSource[];open:boolean;onOpenChange(open:boolean):void;onChange(value:string):void;
}) {
  const field=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null),menu=useRef<HTMLDivElement>(null);
  const id=useId(),[query,setQuery]=useState(""),[active,setActive]=useState(-1),[placement,setPlacement]=useState<CSSProperties|null>(null);
  const options=filterSourceSuggestions(sources,query);
  const expanded=open&&sources.length>0;
  function close(){onOpenChange(false);setActive(-1);}
  function choose(item:WorkspaceSource){onChange(item.id);close();input.current?.focus({preventScroll:true});}

  useLayoutEffect(()=>{
    if(!expanded){setPlacement(null);return;}
    const position=()=>{
      const anchor=field.current?.getBoundingClientRect();if(!anchor)return;
      if(anchor.bottom<=0||anchor.top>=innerHeight){onOpenChange(false);return;}
      const box=computeFloatingBox(anchor,{align:"start",floatingWidth:anchor.width,maxHeight:252,minHeight:Math.min(252,Math.max(48,options.length*34+14))});
      if(box){const {flip:_,...bounds}=box;setPlacement({position:"fixed",...bounds,width:Math.min(anchor.width,box.maxWidth)});}
    };
    const scroll=(event:Event)=>{if(!menu.current?.contains(event.target as Node))position();};
    position();window.addEventListener("resize",position);window.addEventListener("scroll",scroll,true);
    const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(position):null;
    if(field.current)observer?.observe(field.current);
    return()=>{observer?.disconnect();window.removeEventListener("resize",position);window.removeEventListener("scroll",scroll,true);};
  },[expanded,options.length,onOpenChange]);
  useEffect(()=>{
    if(!expanded)return;
    const outside=(event:PointerEvent)=>{const target=event.target as Node;if(!field.current?.contains(target)&&!menu.current?.contains(target))onOpenChange(false);};
    document.addEventListener("pointerdown",outside);
    return()=>document.removeEventListener("pointerdown",outside);
  },[expanded,onOpenChange]);
  useLayoutEffect(()=>{
    const list=menu.current,item=list?.querySelector<HTMLElement>(`[data-option-index="${active}"]`);
    if(!list||!item)return;
    const box=list.getBoundingClientRect(),row=item.getBoundingClientRect();
    if(row.top<box.top+6)list.scrollTop-=box.top+6-row.top;
    else if(row.bottom>box.bottom-6)list.scrollTop+=row.bottom-box.bottom+6;
  },[active,placement]);
  function keys(event:KeyboardEvent<HTMLInputElement>){
    // Escape first belongs to the IME candidate window, never the parent editor.
    if(event.nativeEvent.isComposing){if(event.key==="Escape")event.stopPropagation();return;}
    if(event.key==="ArrowDown"||event.key==="ArrowUp"){
      event.preventDefault();event.stopPropagation();
      if(!expanded){setQuery("");onOpenChange(true);setActive(event.key==="ArrowDown"?0:sources.length-1);}
      else setActive(index=>options.length?(index<0?(event.key==="ArrowDown"?0:options.length-1):(index+(event.key==="ArrowDown"?1:-1)+options.length)%options.length):-1);
    }else if(expanded&&event.key==="Enter"){
      event.preventDefault();event.stopPropagation();if(options[active])choose(options[active]);else close();
    }else if(expanded&&event.key==="Escape"){
      event.preventDefault();event.stopPropagation();close();
    }else if(event.key==="Tab")close();
  }
  return <div className="quick-category-field source-field" ref={field}>
    <div className="input-with-icon source-input">
      <input ref={input} id="task-source" value={value} role="combobox" aria-autocomplete="list" aria-expanded={expanded}
        aria-controls={expanded?id:undefined} aria-activedescendant={expanded&&options[active]?`${id}-${active}`:undefined}
        onChange={event=>{onChange(event.target.value);setQuery(event.target.value);setActive(-1);onOpenChange(sources.length>0);}}
        onKeyDown={keys} autoComplete="off" spellCheck={false} placeholder="客户或项目名称"/>
      {sources.length>0&&<button type="button" className="source-toggle" aria-label="选择最近来源" aria-haspopup="listbox" aria-expanded={expanded} aria-controls={expanded?id:undefined}
        onClick={()=>{setQuery("");setActive(-1);onOpenChange(!expanded);input.current?.focus({preventScroll:true});}}><CaretDown size={15}/></button>}
    </div>
    {expanded&&placement&&createPortal(<div className="pometodo-portal"><div ref={menu} id={id} className="mini-select-menu editor-source-menu" role="listbox" aria-label="选择来源" style={placement} data-editor-overlay="source">
      {options.map((item,index)=><button id={`${id}-${index}`} key={item.id} type="button" role="option" tabIndex={-1} data-option-index={index} aria-selected={item.id===value}
        title={item.label} aria-label={`${item.label}，${item.usageCount??0}张卡片`} className={`mini-select-item${item.id===value?" is-selected":""}${active===index?" is-active":""}`}
        onPointerDown={event=>event.preventDefault()} onClick={()=>choose(item)}>
        <span className="source-option-label">{sourceOptionLabel(item.label)}</span><span className="source-option-count" aria-hidden="true">{item.usageCount??0}</span>
      </button>)}
      {!options.length&&<div className="source-menu-empty" role="status">没有匹配来源，可直接使用输入的名称</div>}
    </div></div>,document.body)}
  </div>;
}
