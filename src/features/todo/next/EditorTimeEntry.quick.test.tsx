import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EditorTimeEntry } from "./EditorTimeEntry";
const hooks=vi.hoisted(()=>({slots:[] as unknown[],cursor:0}));
vi.mock("react",async original=>({...await original<typeof import("react")>(),useEffect:()=>undefined,useId:()=>"test-time",
  useState:(initial:unknown)=>{const slot=hooks.cursor++;if(!(slot in hooks.slots))hooks.slots[slot]=typeof initial==="function"?initial():initial;return [hooks.slots[slot],(next:unknown)=>{hooks.slots[slot]=typeof next==="function"?next(hooks.slots[slot]):next;}];},
  useRef:(current:unknown)=>{const slot=hooks.cursor++;if(!(slot in hooks.slots))hooks.slots[slot]={current};return hooks.slots[slot];},
}));
function elements(node:ReactNode):ReactElement<Record<string,unknown>>[] {if(Array.isArray(node))return node.flatMap(elements);return isValidElement<Record<string,unknown>>(node)?[node,...elements(node.props.children as ReactNode)]:[];}
beforeEach(()=>{hooks.slots=[];hooks.cursor=0;});
it("快捷确认能感知未提交的非法时间，撤销输入后恢复合法状态",()=>{
  const onValidityChange=vi.fn();
  const render=()=>{hooks.cursor=0;return elements(EditorTimeEntry({value:"16:00",prefix:"交付时间",onChange:vi.fn(),...{onValidityChange}}));};
  const trigger=render().find(node=>node.props["aria-label"]==="时间：16:00")!;
  (trigger.props.onClick as ()=>void)();
  const input=render().find(node=>node.type==="input")!;
  (input.props.onChange as (event:unknown)=>void)({target:{value:"25:00"}});
  expect(onValidityChange).toHaveBeenLastCalledWith(false);
  (render().find(node=>node.type==="input")!.props.onKeyDown as (event:unknown)=>void)({key:"Escape",preventDefault(){},stopPropagation(){}});
  expect(onValidityChange).toHaveBeenLastCalledWith(true);
});

it("快捷模式合法输入实时发布局部值，非法输入不发布，完整编辑器仍等失焦",()=>{
  const onChange=vi.fn();
  const render=(liveDraft:boolean)=>{hooks.cursor=0;return elements(EditorTimeEntry({value:"16:00",prefix:"交付时间",onChange,liveDraft}));};
  (render(true).find(node=>node.props["aria-label"]==="时间：16:00")!.props.onClick as ()=>void)();
  const change=(value:string,liveDraft=true)=>(render(liveDraft).find(node=>node.type==="input")!.props.onChange as (event:unknown)=>void)({target:{value}});
  change("1430");expect(onChange).toHaveBeenCalledWith("14:30");
  change("25:00");expect(onChange).toHaveBeenCalledOnce();
  change("0930",false);expect(onChange).toHaveBeenCalledOnce();
  (render(false).find(node=>node.type==="input")!.props.onBlur as ()=>void)();
  expect(onChange).toHaveBeenLastCalledWith("09:30");
});

it.each(["collapse","escape"])("逐字输入非法时间后%s恢复本次打开前值，不采用中间合法字符",action=>{
  let value="18:00";
  const render=()=>{hooks.cursor=0;return elements(EditorTimeEntry({value,prefix:"交付时间",onChange:next=>{value=next;},liveDraft:true,onValidityChange:()=>undefined}));};
  (render().find(node=>node.props["aria-label"]==="时间：18:00")!.props.onClick as ()=>void)();
  for(const text of ["","2","25","25:","25:0","25:00"])
    (render().find(node=>node.type==="input")!.props.onChange as (event:unknown)=>void)({target:{value:text}});
  expect(value).toBe("02:00");
  if(action==="collapse")
    (render().find(node=>node.props["aria-label"]==="收起时间")!.props.onClick as ()=>void)();
  else (render().find(node=>node.type==="input")!.props.onKeyDown as (event:unknown)=>void)({key:"Escape",preventDefault(){},stopPropagation(){}});
  expect(value).toBe("18:00");
});

it("折叠空值保持未设置，说明由日期弹窗统一呈现",()=>{
  const normal=elements(EditorTimeEntry({value:"",prefix:"交付时间",onChange:vi.fn()}));
  expect(normal.some(node=>node.props["aria-label"]==="时间：未设置")).toBe(true);
});
