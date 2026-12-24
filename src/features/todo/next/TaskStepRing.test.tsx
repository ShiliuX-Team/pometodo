import { describe,it,expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TaskStepRing } from "./TaskStepRing";

describe("步骤圆环只表示有效步骤完成数",()=>{
  it("无步骤和空行不产生入口",()=>{
    expect(renderToStaticMarkup(<TaskStepRing title="普通任务" steps={[]} onClick={()=>{}}/>)).toBe("");
    expect(renderToStaticMarkup(<TaskStepRing title="空行" steps={[{id:"blank",text:"  ",completed:false}]} onClick={()=>{}}/>)).toBe("");
  });
  for(const total of [3,7]) it(`${total}步卡片等分并提供准确计数`,()=>{
    const steps=Array.from({length:total},(_,i)=>({id:String(i),text:`步骤${i}`,completed:i<2}));
    const markup=renderToStaticMarkup(<TaskStepRing title="交付" steps={steps} onClick={()=>{}}/>);
    expect(markup).toContain(`已完成2/${total}步`);
    expect(markup.match(/<circle /g)).toHaveLength(total);
    expect(markup.match(/class="is-done"/g)).toHaveLength(2);
  });
});
