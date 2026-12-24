import {isValidElement,type ReactElement,type ReactNode} from "react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {WorkspaceEditor,type WorkspaceDraft,type WorkspaceEditorProps} from "./WorkspaceEditor";
import {EditorDateDialog} from "./EditorDateDialog";
import {presetRepeat} from "./repeatPresentation";

const hooks=vi.hoisted(()=>({slots:[] as unknown[],cursor:0}));
vi.mock("react",async load=>({...await load<typeof import("react")>(),
  useState:(initial:unknown)=>{const index=hooks.cursor++;if(!(index in hooks.slots))hooks.slots[index]=typeof initial==="function"?initial():initial;return[hooks.slots[index],(next:unknown)=>{hooks.slots[index]=typeof next==="function"?next(hooks.slots[index]):next;}];},
  useRef:(current:unknown)=>{const index=hooks.cursor++;if(!(index in hooks.slots))hooks.slots[index]={current};return hooks.slots[index];},
  useId:()=>"repeat-test",useCallback:(callback:unknown)=>callback,useEffect:()=>{},useLayoutEffect:()=>{},
}));
vi.mock("react-dom",()=>({createPortal:(node:ReactNode)=>node}));
function nodes(node:ReactNode):ReactElement<Record<string,unknown>>[]{if(Array.isArray(node))return node.flatMap(nodes);return isValidElement<Record<string,unknown>>(node)?[node,...nodes(node.props.children as ReactNode)]:[];}
function text(node:ReactNode):string {if(Array.isArray(node))return node.map(text).join("");if(isValidElement<{children?:ReactNode}>(node))return text(node.props.children);return typeof node==="string"?node:"";}
function click(node:ReactElement<Record<string,unknown>>){expect(node,"对应操作应当可见").toBeDefined();(node.props.onClick as ()=>void)();}
function renderDialog(date="",time="",repeat=presetRepeat("none",date)){
  const onDraft=vi.fn(),onClose=vi.fn();
  const props={kind:"due" as const,date,time,repeat,onDraft,onClose};
  const render=()=>{hooks.cursor=0;return EditorDateDialog(props);};
  click(nodes(render()).find(node=>String(node.props.className).includes("editor-repeat-entry"))!);
  const option=(label:string)=>nodes(render()).find(node=>node.props.role==="menuitemradio"&&text(node.props.children as ReactNode).startsWith(label))!;
  return{render,option,onDraft,onClose};
}
beforeEach(()=>{hooks.slots=[];hooks.cursor=0;vi.useFakeTimers();vi.setSystemTime(new Date(2026,9,19,0,15));vi.stubGlobal("document",{documentElement:{dataset:{}},body:{}});vi.stubGlobal("localStorage",{getItem:()=>null});});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

describe("重复入口与首次日期",()=>{
  it("日历内无日期选每天，补本机今天并保留日期弹窗",()=>{
    const dialog=renderDialog();click(dialog.option("每天"));
    expect(dialog.onDraft).toHaveBeenCalledWith({date:"2026-10-19",time:"",repeat:expect.objectContaining({unit:"day",anchor:"2026-10-19"})});
    expect(dialog.onClose).not.toHaveBeenCalled();
  });
  it("已有日期和时间，设置每天原样保留",()=>{
    const dialog=renderDialog("2026-11-03","16:30");click(dialog.option("每天"));
    expect(dialog.onDraft).toHaveBeenCalledWith({date:"2026-11-03",time:"16:30",repeat:expect.objectContaining({anchor:"2026-11-03"})});
  });
  it("仅打开和关闭不补日期、不变更重复规则",()=>{
    const dialog=renderDialog();click(nodes(dialog.render()).find(node=>node.props["aria-label"]==="关闭日期选择")!);
    expect(dialog.onDraft).not.toHaveBeenCalled();expect(dialog.onClose).toHaveBeenCalledOnce();
  });
  it("不重复不为无日期任务补今天",()=>{
    const dialog=renderDialog();click(dialog.option("不重复"));
    expect(dialog.onDraft).toHaveBeenCalledWith({date:"",time:"",repeat:null});
  });
  for(const exit of ["close","escape"] as const) it(`自定义未改内容${exit}不写入默认规则`,()=>{
    const dialog=renderDialog();click(nodes(dialog.render()).find(node=>node.props.role==="menuitem"&&text(node.props.children as ReactNode)==="自定义…")!);
    const tree=dialog.render();
    if(exit==="close")click(nodes(tree).find(node=>node.props["aria-label"]==="关闭日期选择")!);
    else (nodes(tree).find(node=>String(node.props.className).includes("editor-date-mask"))!.props.onKeyDown as (event:unknown)=>void)({key:"Escape",defaultPrevented:false,preventDefault:vi.fn(),stopPropagation:vi.fn()});
    expect(dialog.onDraft).not.toHaveBeenCalled();
  });
  it("每周和每月仍从已有日期生成明确规则",()=>{
    for(const [label,expected] of [["每周",{unit:"week",weekdays:[1]}],["每月",{unit:"month",monthDay:3}]] as const){
      hooks.slots=[];const dialog=renderDialog("2026-11-03");click(dialog.option(label));
      expect(dialog.onDraft).toHaveBeenCalledWith({date:"2026-11-03",time:"",repeat:expect.objectContaining({...expected,anchor:"2026-11-03"})});
    }
  });
  it("原日期弹层未选日期时也可打开重复，并保持补入的日期状态",()=>{
    const onDraft=vi.fn(),props={kind:"due" as const,date:"",time:"",repeat:null,onDraft,onClose:vi.fn()};
    const render=()=>{hooks.cursor=0;return EditorDateDialog(props);};
    const trigger=nodes(render()).find(node=>String(node.props.className).includes("editor-repeat-entry"))!;
    expect(trigger.props.disabled).not.toBe(true);click(trigger);
    click(nodes(render()).find(node=>node.props.role==="menuitemradio"&&text(node.props.children as ReactNode).startsWith("每天"))!);
    expect(onDraft.mock.lastCall?.[0].date).toBe("2026-10-19");
    const timeEntry=nodes(render()).find(node=>typeof node.type==="function"&&node.type.name==="EditorTimeEntry")!;
    (timeEntry.props.onChange as (time:string)=>void)("14:30");
    expect(onDraft.mock.lastCall?.[0]).toMatchObject({date:"2026-10-19",time:"14:30",repeat:{unit:"day"}});
  });
  for(const variant of ["quick","full"] as const) for(const editing of [false,true]) it(`${variant} ${editing?"编辑":"新增"}不显示独立重复按钮，仍保留原日历入口`,()=>{
    const draft:WorkspaceDraft={title:"示例",customerName:"",category:"",note:"",receivedAt:"2026-10-19",startDate:"2026-11-01",startTime:"09:00",dueDate:"",dueTime:"",reminderAt:"",attachmentPaths:[]};
    const onChange=vi.fn();
    const props:WorkspaceEditorProps={variant,editing,draft,originalDraft:draft,titleError:false,saving:false,addingAttachment:false,smartStage:"idle",smartArrangeAvailable:false,smartLabel:"示例",thumbnails:{},sources:[],categories:[],onChange,onSave:vi.fn(),onCancel:vi.fn(),onOpenFullEditor:vi.fn(),onStartSmartArrange:vi.fn(),onRetrySmartArrange:vi.fn(),onPasteScreenshot:vi.fn(),onAddAttachments:vi.fn(),onRemoveAttachment:vi.fn()};
    const render=()=>{hooks.cursor=0;return WorkspaceEditor(props);};
    expect(nodes(render()).some(node=>node.props["aria-label"]==="设置重复")).toBe(false);
    click(nodes(render()).find(node=>node.props["aria-label"]==="当前记录开始时间，点击切换到交付时间")!);
    const entry=nodes(render()).find(node=>node.props["aria-label"]==="选择具体日期");expect(entry).toBeDefined();click(entry!);
    const dialog=nodes(render()).find(node=>node.type===EditorDateDialog)!;
    expect(dialog.props).toMatchObject({kind:"due",date:"",time:""});
    expect(dialog.props.initialPage).not.toBe("repeat");
    expect(onChange).not.toHaveBeenCalled();
    (dialog.props.onDraft as (value:unknown)=>void)({date:"2026-10-19",time:"",repeat:presetRepeat("daily","2026-10-19")});
    expect(onChange).toHaveBeenCalledWith("dueDate","2026-10-19");expect(onChange.mock.calls.some(call=>call[0]==="startDate"||call[0]==="startTime")).toBe(false);
  });
});
