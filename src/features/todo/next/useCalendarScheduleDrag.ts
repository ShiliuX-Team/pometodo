import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from "react";

/** Presentation only: caller owns versioned persistence and undo. Same captured-pointer
 * and full-card preview mechanism as overviewPointerDrag; no task data is cloned/written. */
export function useCalendarScheduleDrag(onSchedule:(taskId:string,day:string)=>void) {
 const [drag,setDrag]=useState<{taskId:string;day:string|null}|null>(null);
 const cleanup=useRef<(()=>void)|null>(null),suppressClick=useRef(false),schedule=useRef(onSchedule);
 schedule.current=onSchedule;
 useEffect(()=>()=>cleanup.current?.(),[]);
 function begin(event:ReactPointerEvent<HTMLElement>,task:{id:string}) {
  if(event.button!==0)return;
  cleanup.current?.();event.preventDefault();event.stopPropagation();
  const handle=event.currentTarget,pointerId=event.pointerId,startX=event.clientX,startY=event.clientY;
  const card=handle.closest<HTMLElement>(".task-card"),rect=card?.getBoundingClientRect();
  let layer:HTMLDivElement|null=null,preview:HTMLDivElement|null=null,moved=false;
  suppressClick.current=false;
  const target=(x:number,y:number)=>document.elementFromPoint(x,y)?.closest<HTMLElement>("[data-calendar-day]")?.dataset.calendarDay??null;
  function movePreview(x:number,y:number){
   if(!preview||!rect)return;
   const left=Math.max(8,Math.min(x-(startX-rect.left),document.documentElement.clientWidth-rect.width-8));
   const top=Math.max(8,Math.min(y-(startY-rect.top),document.documentElement.clientHeight-rect.height-8));
   preview.style.transform=`translate3d(${left}px,${top}px,0)`;
  }
  function activate(){
   if(!card||!rect)return;
   layer=document.createElement("div");layer.className="pometodo-portal overview-drag-layer wr-calendar-drag-layer";layer.setAttribute("aria-hidden","true");layer.inert=true;
   preview=document.createElement("div");preview.className="workspace-overview overview-drag-preview";preview.style.width=`${rect.width}px`;
   const shell=document.createElement("div");shell.className="overview-card-shell";
   const clone=card.cloneNode(true) as HTMLElement;clone.classList.remove("is-selected","is-busy","is-calendar-dragging");clone.removeAttribute("data-task-id");
   for(const node of [clone,...clone.querySelectorAll<HTMLElement>("[id],[tabindex],button,a,input,textarea,select")]){node.removeAttribute("id");node.setAttribute("tabindex","-1");}
   shell.appendChild(clone);preview.appendChild(shell);layer.appendChild(preview);document.body.appendChild(layer);card.classList.add("is-calendar-dragging");
  }
  const move=(e:PointerEvent)=>{if(e.pointerId!==pointerId)return;if(e.buttons===0){cancel();return;}if(!moved&&Math.hypot(e.clientX-startX,e.clientY-startY)<5)return;if(!moved){moved=true;activate();}movePreview(e.clientX,e.clientY);setDrag({taskId:task.id,day:target(e.clientX,e.clientY)});};
  const finish=(e:PointerEvent)=>{if(e.pointerId!==pointerId)return;const day=target(e.clientX,e.clientY);suppressClick.current=moved;clear();if(moved&&day)schedule.current(task.id,day);};
  const cancel=()=>{suppressClick.current=moved;clear();};
  const key=(e:KeyboardEvent)=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();cancel();}};
  function clear(){handle.removeEventListener("pointermove",move);handle.removeEventListener("pointerup",finish);handle.removeEventListener("pointercancel",cancel);handle.removeEventListener("lostpointercapture",cancel);window.removeEventListener("blur",cancel);document.removeEventListener("keydown",key,true);if(handle.hasPointerCapture(pointerId))handle.releasePointerCapture(pointerId);layer?.remove();card?.classList.remove("is-calendar-dragging");setDrag(null);cleanup.current=null;}
  handle.setPointerCapture(pointerId);handle.addEventListener("pointermove",move);handle.addEventListener("pointerup",finish);handle.addEventListener("pointercancel",cancel);handle.addEventListener("lostpointercapture",cancel);window.addEventListener("blur",cancel);document.addEventListener("keydown",key,true);cleanup.current=clear;
 }
 function consumeClick(){const suppressed=suppressClick.current;suppressClick.current=false;return suppressed;}
 return {drag,begin,consumeClick,cancel:()=>cleanup.current?.()};
}
