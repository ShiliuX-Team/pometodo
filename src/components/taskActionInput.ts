import {useEffect} from "react";

const attribute="data-task-action-input";
const documents=new WeakMap<Document,{users:number;dispose:()=>void}>();

/** Keep logical focus on menu dismissal, while pointer activity ends keyboard action reveal.
 * Uses Radix menu's keydown → next pointermove/pointerdown mechanism, shared per document.
 */
export function installTaskActionInput(doc:Document):()=>void {
  let entry=documents.get(doc);
  if(!entry){
    const root=doc.documentElement,previous=root.getAttribute(attribute);
    let pointerArmed=false;
    const removePointer=()=>{
      doc.removeEventListener("pointermove",onPointer,{capture:true});
      doc.removeEventListener("pointerdown",onPointer,{capture:true});
      pointerArmed=false;
    };
    const onPointer=()=>{root.setAttribute(attribute,"pointer");removePointer();};
    const armPointer=()=>{
      if(pointerArmed)return;
      pointerArmed=true;
      doc.addEventListener("pointermove",onPointer,{capture:true});
      doc.addEventListener("pointerdown",onPointer,{capture:true});
    };
    const onKey=(event:KeyboardEvent)=>{
      if(["Shift","Control","Alt","Meta"].includes(event.key))return;
      root.setAttribute(attribute,"keyboard");armPointer();
    };
    doc.addEventListener("keydown",onKey,{capture:true});armPointer();
    entry={users:0,dispose:()=>{
      doc.removeEventListener("keydown",onKey,{capture:true});removePointer();
      if(previous===null)root.removeAttribute(attribute);else root.setAttribute(attribute,previous);
    }};
    documents.set(doc,entry);
  }
  entry.users+=1;
  let disposed=false;
  return ()=>{
    if(disposed)return;disposed=true;
    if(--entry.users===0){entry.dispose();documents.delete(doc);}
  };
}

export function useTaskActionInput():void {
  useEffect(()=>installTaskActionInput(document),[]);
}
