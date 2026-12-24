import {useEffect,useRef,useState} from "react";
import type {CardFileDropEvent} from "./cardFileDrop";

export type PanelFileDropRoute="card"|"editor"|"new"|"draft"|"inactive"|"ignore";
export interface PanelFileDropEvent extends CardFileDropEvent {target:EventTarget|null;currentTarget:HTMLElement;clientY?:number;}

/** DOM落点决定所有权；编辑中的草稿优先，Portal不属于本面板。 */
export function panelFileDropRoute(target:Element|null,root:HTMLElement,editing:boolean,clientY?:number):PanelFileDropRoute {
  if(!target?.closest||!root.contains(target))return "ignore";
  if(editing)return target.closest(".add-page")?"editor":"draft";
  if(target.closest(".task-card"))return "card";
  if(target.closest("[data-new-task-drop-zone]"))return "new";
  // 命中范围包含应用内上沿/标题栏，反馈只画在工具区；不把卡片间隙算作新建。
  if(typeof clientY==="number") {
    const zone=root.querySelector<HTMLElement>("[data-new-task-drop-zone]")?.getBoundingClientRect();
    const bounds=root.getBoundingClientRect();
    if(zone&&zone.width>0&&zone.height>0&&clientY>=bounds.top&&clientY<=Math.min(bounds.bottom,zone.bottom))return "new";
  }
  return "inactive";
}

export function createPanelFileDropHandlers(options:{
  route(event:PanelFileDropEvent):PanelFileDropRoute;
  blocked():boolean;
  onFiles(files:File[],route:"new"|"draft"):Promise<void>;
  onActiveChange(route:"new"|"draft"|null):void;
}) {
  let depth=0,pending=false;
  const hasFiles=(event:PanelFileDropEvent)=>Array.from(event.dataTransfer?.types??[]).includes("Files");
  const reset=()=>{depth=0;options.onActiveChange(null);};
  function hover(event:PanelFileDropEvent){
    const route=options.route(event);
    if(route==="card"||route==="editor"||route==="ignore"){options.onActiveChange(null);return;}
    event.preventDefault();event.stopPropagation();
    const blocked=route==="inactive"||pending||options.blocked();
    if(event.dataTransfer)event.dataTransfer.dropEffect=blocked?"none":"copy";
    options.onActiveChange(blocked?null:route);
  }
  return {
    reset,
    onDragEnterCapture(event:PanelFileDropEvent){if(!hasFiles(event))return;depth++;hover(event);},
    onDragOverCapture(event:PanelFileDropEvent){if(hasFiles(event))hover(event);},
    onDragLeaveCapture(event:PanelFileDropEvent){if(!hasFiles(event))return;depth=Math.max(0,depth-1);if(!depth)options.onActiveChange(null);},
    async onDropCapture(event:PanelFileDropEvent){
      if(!hasFiles(event))return;
      reset();
      const route=options.route(event);
      if(route==="card"||route==="editor"||route==="ignore")return;
      event.preventDefault();event.stopPropagation();
      if(route==="inactive"||pending||options.blocked())return;
      const files=Array.from(event.dataTransfer?.files??[]);if(!files.length)return;
      pending=true;
      try{await options.onFiles(files,route);}finally{pending=false;}
    },
  };
}

export function usePanelFileDrop(options:{editing:boolean;blocked:boolean;onFiles(files:File[],route:"new"|"draft"):Promise<void>}) {
  const latest=useRef(options);latest.current=options;
  const [destination,setDestination]=useState<"new"|"draft"|null>(null);
  const ref=useRef<ReturnType<typeof createPanelFileDropHandlers>|null>(null);
  if(!ref.current)ref.current=createPanelFileDropHandlers({
    route:event=>panelFileDropRoute(event.target as Element|null,event.currentTarget,latest.current.editing,event.clientY),
    blocked:()=>latest.current.blocked||Boolean(document.querySelector(".date-dialog-mask")),
    onFiles:(files,route)=>latest.current.onFiles(files,route),
    onActiveChange:setDestination,
  });
  const handlers=ref.current;
  useEffect(()=>{if(options.blocked)handlers.reset();},[options.blocked,handlers]);
  useEffect(()=>{
    if(!destination)return;
    window.addEventListener("blur",handlers.reset);document.addEventListener("dragend",handlers.reset);document.addEventListener("drop",handlers.reset,true);
    return()=>{window.removeEventListener("blur",handlers.reset);document.removeEventListener("dragend",handlers.reset);document.removeEventListener("drop",handlers.reset,true);};
  },[destination,handlers]);
  return {destination:options.blocked?null:destination,handlers:{...handlers,onDropCapture:(event:PanelFileDropEvent)=>{void handlers.onDropCapture(event).catch(()=>undefined);}}};
}
