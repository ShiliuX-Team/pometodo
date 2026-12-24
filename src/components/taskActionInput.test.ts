import {describe,expect,it} from "vitest";
import {installTaskActionInput} from "./taskActionInput";

function fixture(){
  const attributes=new Map<string,string>();
  const target=new EventTarget();
  const root={getAttribute:(key:string)=>attributes.get(key)??null,setAttribute:(key:string,value:string)=>attributes.set(key,value),removeAttribute:(key:string)=>attributes.delete(key)};
  const doc=Object.assign(target,{documentElement:root}) as unknown as Document;
  const key=(key:string)=>{const event=new Event("keydown");Object.assign(event,{key});target.dispatchEvent(event);};
  const pointer=(type="pointermove")=>target.dispatchEvent(new Event(type));
  return {doc,root,key,pointer,value:()=>root.getAttribute("data-task-action-input")};
}

describe("任务操作的输入方式",()=>{
  it("Esc回焦后移鼠切回指针方式，下次Tab恢复键盘方式",()=>{
    const f=fixture(),dispose=installTaskActionInput(f.doc);
    f.pointer();expect(f.value()).toBe("pointer");
    f.key("Escape");expect(f.value()).toBe("keyboard");
    f.pointer();expect(f.value()).toBe("pointer");
    f.key("Tab");expect(f.value()).toBe("keyboard");
    f.pointer("pointerdown");expect(f.value()).toBe("pointer");
    dispose();
  });
  it("多张卡片共享监听，最后一张卸载才清理并恢复原属性",()=>{
    const f=fixture();f.root.setAttribute("data-task-action-input","existing");
    const first=installTaskActionInput(f.doc),second=installTaskActionInput(f.doc);
    f.key("Tab");first();f.pointer();expect(f.value()).toBe("pointer");
    f.key("ArrowDown");expect(f.value()).toBe("keyboard");
    second();expect(f.value()).toBe("existing");f.pointer();f.key("Tab");expect(f.value()).toBe("existing");
  });
  it("修饰键不把鼠标操作误切回键盘，重复清理无副作用",()=>{
    const f=fixture(),dispose=installTaskActionInput(f.doc);f.pointer();
    for(const key of ["Shift","Control","Meta","Alt"]){f.key(key);expect(f.value()).toBe("pointer");}
    dispose();dispose();expect(f.value()).toBe(null);
    const again=installTaskActionInput(f.doc);f.key("Tab");expect(f.value()).toBe("keyboard");again();expect(f.value()).toBe(null);
  });
});
