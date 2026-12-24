import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorDateDialog, type EditorDateValue } from "./EditorDateDialog";
import { EditorTimeEntry } from "./EditorTimeEntry";
import { EditorCalendar } from "./EditorCalendar";

const hooks=vi.hoisted(()=>({slots:[] as unknown[],cursor:0,effects:[] as (()=>void)[],passive:[] as (()=>void)[]}));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(), useEffect:(effect:()=>void)=>{hooks.passive.push(effect);}, useLayoutEffect:(effect:()=>void)=>{hooks.effects.push(effect);},
  useState:(initial:unknown)=>{const slot=hooks.cursor++;if(!(slot in hooks.slots))hooks.slots[slot]=typeof initial==="function"?initial():initial;return [hooks.slots[slot],(next:unknown)=>{hooks.slots[slot]=typeof next==="function"?next(hooks.slots[slot]):next;}];}, useRef:(current:unknown)=>{const slot=hooks.cursor++;if(!(slot in hooks.slots))hooks.slots[slot]={current};return hooks.slots[slot];}, useId:()=>"time-hint" }));
vi.mock("react-dom",()=>({createPortal:(node:ReactNode)=>node}));
beforeEach(()=>{hooks.slots=[];hooks.cursor=0;hooks.effects=[];hooks.passive=[];});
afterEach(()=>vi.unstubAllGlobals());
function elements(node:ReactNode):ReactElement<Record<string,unknown>>[] {
  if(Array.isArray(node))return node.flatMap(elements);
  return isValidElement<Record<string,unknown>>(node)?[node,...elements(node.props.children as ReactNode)]:[];
}
function dialog(extra:Record<string,unknown>={},keepState=false) {
  hooks.cursor=0;if(!keepState)hooks.slots=[];
  vi.stubGlobal("document",{body:{}});
  return elements(EditorDateDialog({kind:"due",date:"2026-10-22",time:"16:00",repeat:null,onDraft:vi.fn(),onClose:vi.fn(),...extra}));
}
describe("列表日期编辑的收起保存",()=>{
  it("角标上下都放不下完整日历时回到居中，避免普通窗口底栏被挤掉",()=>{
    vi.stubGlobal("window",{innerWidth:1159,innerHeight:686,addEventListener(){},removeEventListener(){}});
    const anchor={top:280,bottom:306,left:225,right:360,width:135,height:26} as DOMRect;
    const nodes=dialog({anchor,onDismiss:vi.fn()});
    const panel=nodes.find(node=>node.props.role==="dialog")!;
    (panel.props.ref as {current:unknown}).current={getBoundingClientRect:()=>({width:360,height:450}),querySelector:()=>null};
    hooks.effects.forEach(effect=>effect());
    const repositioned=dialog({anchor,onDismiss:vi.fn()},true).find(node=>node.props.role==="dialog")!;
    expect(repositioned.props.style).toBeUndefined();
  });
  it("交付无底部清除与确定取消；快捷模式关闭交出当前草稿",()=>{
    expect(dialog().some(node=>node.props.className==="editor-date-quick-actions")).toBe(false);
    const onDismiss=vi.fn(),onClear=vi.fn();
    const nodes=dialog({onDismiss,onClear});
    expect(nodes.some(node=>node.type==="button"&&["确定","取消"].includes(String(node.props.children)))).toBe(false);
    (nodes.find(node=>node.props["aria-label"]==="关闭日期选择")!.props.onClick as ()=>void)();
    expect(onDismiss).toHaveBeenCalledWith({date:"2026-10-22",time:"16:00",repeat:null} satisfies EditorDateValue);
    expect(nodes.some(node=>node.type==="button"&&node.props.children==="清除交付日期")).toBe(false);
    expect(onClear).not.toHaveBeenCalled();
  });
  it("快捷提醒缺时间时不能收起，保存期间不允许关闭",()=>{
    const onClose=vi.fn(),onDismiss=vi.fn();
    let nodes=dialog({kind:"reminder",time:"",onDismiss});
    (nodes.find(node=>node.props["aria-label"]==="关闭提醒选择")!.props.onClick as ()=>void)();
    expect(onDismiss).not.toHaveBeenCalled();
    nodes=dialog({saving:true,onDismiss,onClose});
    const close=nodes.find(node=>node.props["aria-label"]==="关闭日期选择")!;
    (close.props.onClick as ()=>void)();expect(onClose).not.toHaveBeenCalled();
  });
  it("临时非法时间阻止收起，合法时间在外点时交出新值",()=>{
    const onDismiss=vi.fn();const render=()=>dialog({onDismiss},true);
    const time=render().find(node=>node.type===EditorTimeEntry)!;
    (time.props.onValidityChange as (valid:boolean)=>void)(false);
    const close=()=>render().find(node=>node.props["aria-label"]==="关闭日期选择")!;
    (close().props.onClick as ()=>void)();expect(onDismiss).not.toHaveBeenCalled();
    const changed=render().find(node=>node.type===EditorTimeEntry)!;
    (changed.props.onChange as (time:string)=>void)("14:30");
    (changed.props.onValidityChange as (valid:boolean)=>void)(true);
    (close().props.onClick as ()=>void)();expect(onDismiss).toHaveBeenCalledWith({date:"2026-10-22",time:"14:30",repeat:null});
  });
  it("无效重复不能静默交出旧值并关闭，需明确提示",()=>{
    const onDismiss=vi.fn(),repeat={unit:"day",interval:1,anchor:"2026-10-22",weekdays:[],monthDay:22,until:"2026-10-21",mode:"fixed"};
    let nodes=dialog({onDismiss,repeat});
    (nodes.find(node=>node.props["aria-label"]==="关闭日期选择")!.props.onClick as ()=>void)();
    nodes=dialog({onDismiss,repeat},true);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(nodes.some(node=>node.props.role==="alert"&&node.props.children==="请检查交付日期和重复设置后再收起")).toBe(true);
    expect(nodes.filter(node=>node.props.className==="editor-date-note-slot")).toHaveLength(1);
    expect(nodes.filter(node=>node.type==="p"&&node.props.role==="alert")).toHaveLength(1);
  });
  it("宿主收起请求首次不触发，递增才交出草稿，保存中不触发",()=>{
    const onDismiss=vi.fn();
    dialog({onDismiss,dismissRequest:1});hooks.passive.at(-2)!();expect(onDismiss).not.toHaveBeenCalled();
    dialog({onDismiss,dismissRequest:2},true);hooks.passive.at(-2)!();expect(onDismiss).toHaveBeenCalledOnce();
    dialog({onDismiss,dismissRequest:3,saving:true},true);hooks.passive.at(-2)!();expect(onDismiss).toHaveBeenCalledOnce();
  });
  it("仅交付主日历可取消已选日；清空时间与重复，只发布表单草稿",()=>{
    const onDraft=vi.fn(),onClose=vi.fn(),repeat={unit:"day",interval:1,anchor:"2026-10-22",weekdays:[],monthDay:22,until:null,mode:"fixed"};
    let nodes=dialog({onDraft,onClose,repeat});
    const calendar=nodes.find(node=>node.type===EditorCalendar)!;
    expect(calendar.props.toggleSelected).toBe(true);
    (calendar.props.onSelect as (value:string)=>void)("");
    expect(onDraft).toHaveBeenLastCalledWith({date:"",time:"",repeat:null});expect(onClose).not.toHaveBeenCalled();
    nodes=dialog({onDraft,onClose,repeat},true);
    expect(nodes.find(node=>node.type===EditorTimeEntry)!.props.value).toBe("");
    for(const kind of ["reminder","start"])expect(dialog({kind}).find(node=>node.type===EditorCalendar)!.props.toggleSelected).toBe(false);
  });
  it("无说明不留底槽，完整编辑器标题栏移除提醒只清表单后收起",()=>{
    const onDraft=vi.fn(),onClose=vi.fn();
    const nodes=dialog({kind:"reminder",onDraft,onClose});
    expect(nodes.some(node=>node.props.className==="editor-date-note-slot")).toBe(false);
    const actions=nodes.find(node=>node.props.className==="editor-date-title-actions")!;
    const buttons=elements(actions).filter(node=>node.type==="button");
    expect(buttons[0].props.children).toBe("移除提醒");expect(buttons[1].props["aria-label"]).toBe("关闭提醒选择");
    const clear=nodes.find(node=>node.type==="button"&&node.props.children==="移除提醒")!;
    expect(clear).toBeDefined();(clear.props.onClick as ()=>void)();
    expect(onDraft).toHaveBeenCalledWith({date:"",time:"",repeat:null});expect(onClose).toHaveBeenCalledOnce();
  });
  it("只在实际有提醒说明时渲染说明行",()=>{
    const nodes=dialog({kind:"reminder",time:""});
    expect(nodes.some(node=>node.type==="p"&&node.props.children==="选择具体时间后生效")).toBe(true);
    expect(nodes.filter(node=>node.props.className==="editor-date-note-slot")).toHaveLength(1);
    const fields=nodes.find(node=>node.props.className==="editor-date-fields")!;
    expect(elements(fields).some(node=>node.props.className==="editor-date-note-slot")).toBe(false);
    expect(nodes.find(node=>node.type===EditorTimeEntry)!.props.emptyLabel).toBeUndefined();
    expect(dialog({kind:"reminder",snoozeNote:"这次会响：稍后"}).some(node=>node.type==="p"&&node.props.children==="这次会响：稍后")).toBe(true);
  });
  it("不完整提醒收起在统一底槽显示单条校验，合法修正后无底槽",()=>{
    const onDismiss=vi.fn();const render=()=>dialog({kind:"reminder",onDismiss},true);
    (render().find(node=>node.type===EditorTimeEntry)!.props.onChange as (time:string)=>void)("");
    (render().find(node=>node.props["aria-label"]==="关闭提醒选择")!.props.onClick as ()=>void)();
    let nodes=render();
    const hint=nodes.find(node=>String(node.props.className).split(" ").includes("editor-date-note"))!;
    expect(hint.props.children).toBe("请选择日期和具体提醒时间后再收起");expect(hint.props.role).toBe("alert");
    expect(nodes.find(node=>node.type===EditorTimeEntry)!.props.emptyLabel).toBeUndefined();
    expect(nodes.filter(node=>node.type==="p"&&node.props.children==="选择具体时间后生效")).toHaveLength(0);
    expect(nodes.filter(node=>node.props.className==="editor-date-note-slot")).toHaveLength(1);expect(onDismiss).not.toHaveBeenCalled();
    (nodes.find(node=>node.type===EditorTimeEntry)!.props.onChange as (time:string)=>void)("09:30");nodes=render();
    expect(nodes.some(node=>node.props.className==="editor-date-note-slot")).toBe(false);
    (nodes.find(node=>node.props["aria-label"]==="关闭提醒选择")!.props.onClick as ()=>void)();
    expect(onDismiss).toHaveBeenCalledWith({date:"2026-10-22",time:"09:30",repeat:null});
  });
  it("底槽错误优先单条，不吞掉服务保存错误或重复本地说明",()=>{
    const props={kind:"reminder",time:"",onDismiss:vi.fn(),error:"真实保存失败"};
    (dialog(props).find(node=>node.props["aria-label"]==="关闭提醒选择")!.props.onClick as ()=>void)();
    const nodes=dialog(props,true);
    expect(nodes.find(node=>String(node.props.className).split(" ").includes("editor-date-note"))!.props.children).toBe("真实保存失败");
    expect(nodes.filter(node=>node.props.className==="editor-date-note-slot")).toHaveLength(1);
    expect(nodes.filter(node=>node.type==="p"&&node.props.role==="alert")).toHaveLength(1);
    expect(nodes.some(node=>node.type==="p"&&node.props.children==="请选择日期和具体提醒时间后再收起")).toBe(false);
  });
  it("重复子页具体错误优先于此前收起的概括错误",()=>{
    const props={onDismiss:vi.fn(),repeat:{unit:"week",interval:1,anchor:"2026-10-22",weekdays:[3],monthDay:22,until:"2026-10-21",mode:"fixed"}};
    const render=()=>dialog(props,true);
    (render().find(node=>node.props["aria-label"]==="关闭日期选择")!.props.onClick as ()=>void)();
    (render().find(node=>String(node.props.className).includes("editor-repeat-entry"))!.props.onClick as ()=>void)();
    (render().find(node=>node.props.role==="menuitem")!.props.onClick as ()=>void)();
    (render().find(node=>node.props["aria-label"]==="星期四")!.props.onClick as ()=>void)();
    const notes=render().filter(node=>String(node.props.className).split(" ").includes("editor-date-note"));
    expect(notes).toHaveLength(1);expect(notes[0].props.children).toBe("请选择至少一天");
  });
});

describe("日历已选日取消边界",()=>{
  it("可取消日历重复点击传空值，普通及截止日历同日仍保留日期",()=>{
    const onSelect=vi.fn();
    const render=(toggleSelected?:boolean)=>{hooks.cursor=0;hooks.slots=[];return elements(EditorCalendar({value:"2026-10-22",onSelect,...{toggleSelected}}));};
    (render(true).find(node=>node.props["aria-label"]==="2026-10-22")!.props.onClick as ()=>void)();
    expect(onSelect).toHaveBeenLastCalledWith("");
    (render().find(node=>node.props["aria-label"]==="2026-10-22")!.props.onClick as ()=>void)();
    expect(onSelect).toHaveBeenLastCalledWith("2026-10-22");
  });
});
