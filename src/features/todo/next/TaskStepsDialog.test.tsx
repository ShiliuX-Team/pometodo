import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskStepsDialog, reorderStepItems, normalizedStepItems } from "./TaskStepsDialog";

vi.mock("react-dom", () => ({ createPortal: (children: unknown) => children }));
const effects=vi.hoisted(()=>({current:[] as (()=>void|(()=>void))[]}));
vi.mock("react",async original=>({...await original<typeof import("react")>(),useEffect:(effect:()=>void|(()=>void))=>effects.current.push(effect)}));

beforeAll(() => vi.stubGlobal("document", { body: {} }));
beforeEach(()=>{effects.current=[];vi.stubGlobal("document",{body:{}});});
afterAll(() => vi.unstubAllGlobals());

const props = {
  title: "门口教学展板",
  onCommit: async () => ({ ok: true as const }),
  onClose: () => undefined,
};

describe("步骤弹窗按当前内容提供操作", () => {
  it("步骤编辑节点卸载而焦点落到body后，Esc仍由弹窗统一关闭并阻止父层处理",()=>{
    const body={closest:()=>null,classList:{contains:()=>false},isConnected:true,focus:vi.fn()},listeners=new Map<string,(event:KeyboardEvent)=>void>();
    const addEventListener=vi.fn((type:string,handler:(event:KeyboardEvent)=>void)=>listeners.set(type,handler)),removeEventListener=vi.fn();
    vi.stubGlobal("document",{body,activeElement:body,querySelectorAll:()=>[],addEventListener,removeEventListener});
    const onClose=vi.fn(),onCommit=vi.fn(async()=>({ok:true as const}));
    renderToStaticMarkup(<TaskStepsDialog {...props} initialEditing steps={[{id:"one",text:"完整原文",completed:true}]} onClose={onClose} onCommit={onCommit}/>);
    const cleanups=effects.current.map(effect=>effect());
    const escape={key:"Escape",isComposing:false,preventDefault:vi.fn(),stopPropagation:vi.fn()} as unknown as KeyboardEvent;
    listeners.get("keydown")?.(escape);
    expect(onClose).toHaveBeenCalledOnce();expect(onCommit).not.toHaveBeenCalled();
    expect(escape.preventDefault).toHaveBeenCalledOnce();expect(escape.stopPropagation).toHaveBeenCalledOnce();
    cleanups.forEach(cleanup=>cleanup?.());expect(removeEventListener).toHaveBeenCalledWith("keydown",expect.any(Function),true);
  });
  it("body上的输入法Esc不关闭、不提交，也不向父编辑器传播",()=>{
    const body={closest:()=>null,classList:{contains:()=>false},isConnected:true,focus:vi.fn()},listeners=new Map<string,(event:KeyboardEvent)=>void>();
    vi.stubGlobal("document",{body,activeElement:body,querySelectorAll:()=>[],addEventListener:(type:string,handler:(event:KeyboardEvent)=>void)=>listeners.set(type,handler),removeEventListener:vi.fn()});
    const onClose=vi.fn(),onCommit=vi.fn(async()=>({ok:true as const}));
    renderToStaticMarkup(<TaskStepsDialog {...props} steps={[{id:"one",text:"原文",completed:false}]} onClose={onClose} onCommit={onCommit}/>);
    const cleanups=effects.current.map(effect=>effect());
    const escape={key:"Escape",isComposing:true,preventDefault:vi.fn(),stopPropagation:vi.fn()} as unknown as KeyboardEvent;listeners.get("keydown")?.(escape);
    expect(onClose).not.toHaveBeenCalled();expect(onCommit).not.toHaveBeenCalled();expect(escape.preventDefault).not.toHaveBeenCalled();expect(escape.stopPropagation).toHaveBeenCalledOnce();
    cleanups.forEach(cleanup=>cleanup?.());
  });
  it("编辑长步骤使用可换行多行输入，原文及200字限制保留",()=>{
    const text="需要核对的长步骤。".repeat(15);
    const html=renderToStaticMarkup(<TaskStepsDialog {...props} initialEditing steps={[{id:"long",text,completed:false}]}/>);
    expect(html).toContain('<textarea');
    expect(html).toContain('rows="1"');
    expect(html).toContain('maxLength="200"');
    expect(html).toContain(text);
  });
  it("排序保留ID及完成状态，结构改变后失效的旧索引不能写入空步骤", () => {
    const items=[{id:"one",text:"内容",completed:true},{id:"two",text:"设计",completed:false}];
    expect(reorderStepItems(items,0,1)).toEqual([items[1],items[0]]);
    expect(reorderStepItems(items,2,0)).toEqual(items);
    expect(reorderStepItems(items,0,2)).toEqual(items);
    expect(reorderStepItems(items,-1,0)).toEqual(items);
    expect(items.map(step=>step.id)).toEqual(["one","two"]);
  });
  for (const initialEditing of [false, true]) {
    it(`无步骤入口直接提供第一行输入（编排入口=${initialEditing}）`, () => {
      const html = renderToStaticMarkup(<TaskStepsDialog {...props} steps={[]} initialEditing={initialEditing} />);
      expect(html).toContain("<h2>门口教学展板</h2>");
      expect(html).toContain('aria-label="步骤1"');
      expect(html).toContain('placeholder="第一步要做什么"');
      expect(html).not.toContain("添加第一步");
      expect(html).not.toContain("把任务拆成几步");
      expect(html).not.toContain("编辑任务步骤");
      expect(html).not.toContain(">取消<");
      expect(html).not.toContain(">保存<");
      expect(html).not.toContain("拖动排序步骤");
      expect(html).not.toContain("删除步骤");
    });
  }

  it("占位文字跟随当前步骤顺序，并正确显示十以上的序号", () => {
    const steps = Array.from({ length: 100 }, (_, index) => ({ id: String(index), text: `内容${index + 1}`, completed: false }));
    const html = renderToStaticMarkup(<TaskStepsDialog {...props} steps={steps} initialEditing />);
    const placeholders = [...html.matchAll(/placeholder="([^"]*)"/g)].map(match => match[1]);
    for (const ordinal of ["一", "二", "三", "十", "十一", "二十", "二十一", "九十九", "一百"]) {
      expect(placeholders).toContain(`第${ordinal}步要做什么`);
    }
  });

  it("有内容的编排去掉保存与取消，不重复展示标题和进度", () => {
    const html = renderToStaticMarkup(<TaskStepsDialog {...props} initialEditing steps={[{ id: "one", text: "确定内容", completed: false }]} />);
    expect(html).toContain("<h2>门口教学展板</h2>");
    expect(html).toContain("添加一步");
    expect(html).not.toContain(">取消<");
    expect(html).not.toContain(">保存<");
    expect(html).not.toContain("已完成");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("拖动排序步骤");
    expect(html).toContain('aria-label="删除步骤1"');
    expect(html).not.toContain("上移步骤");
    expect(html).not.toContain("下移步骤");
  });

  it("回填过滤空白且保留ID、顺序和完成状态，不修改原稿",()=>{
    const items=[{id:"one",text:" 完成内容 ",completed:true},{id:"blank",text:"  ",completed:false},{id:"two",text:"第二步",completed:false}];
    expect(normalizedStepItems(items)).toEqual([{id:"one",text:"完成内容",completed:true},{id:"two",text:"第二步",completed:false}]);
    expect(items[0].text).toBe(" 完成内容 ");expect(items).toHaveLength(3);
  });

  it("至少两步才提供排序，空行仍可移除", () => {
    const html = renderToStaticMarkup(<TaskStepsDialog {...props} initialEditing steps={[
      { id: "one", text: "确定内容", completed: true },
      { id: "two", text: "", completed: false },
    ]} />);
    for (const index of [1, 2]) {
      expect(html).toContain(`aria-label="拖动排序步骤${index}"`);
      expect(html).toContain(`aria-label="删除步骤${index}"`);
    }
  });

  it("查看步骤时保留完成勾选与编辑入口，只用右上X关闭", () => {
    const html = renderToStaticMarkup(<TaskStepsDialog {...props} steps={[{ id: "one", text: "确定内容", completed: false }]} />);
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("关闭步骤弹窗");
    expect(html).toContain(">编辑<");
    expect(html).not.toContain(">关闭<");
    expect(html).not.toContain("删除步骤");
  });

  it("查看七步任务时底部计数紧随清单，编辑在同排，不重复横向进度条", () => {
    const steps=Array.from({length:7},(_,index)=>({id:String(index),text:`步骤${index+1}`,completed:index<2}));
    const html=renderToStaticMarkup(<TaskStepsDialog {...props} steps={steps} />);
    expect(html).toContain("已完成 2/7");
    expect(html).not.toContain('role="progressbar"');
    expect(html).not.toContain('steps-progress');
    expect(html.indexOf('class="steps-summary"')).toBeGreaterThan(html.lastIndexOf('aria-label="步骤7"'));
    expect(html).toMatch(/class="steps-summary"><p[^>]*role="status"[^>]*>已完成 2\/7<\/p><button[^>]*>编辑<\/button><\/div>/);
  });

  it("已完成任务仍可查看计数和撤回，不能进入编排", () => {
    const html = renderToStaticMarkup(<TaskStepsDialog {...props} initialEditing readOnly steps={[{ id: "one", text: "确定内容", completed: true }]} onRestore={async () => ({ ok: true })} />);
    expect(html).toContain("已完成 1/1");
    expect(html).toContain("撤回完成");
    expect(html).not.toContain("添加第一步");
    expect(html).not.toContain("编辑步骤");
  });
});
