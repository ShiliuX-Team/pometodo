import {describe,expect,it} from "vitest";
import {rowTargetAtOffset,rowDisplacement} from "./rowDragGeometry";

const rows=[{top:0,height:100},{top:104,height:34},{top:142,height:70}];
describe("可变行高步骤拖序",()=>{
  it("按真实行框中心选择目标，支持长行与短行双向跨越",()=>{
    expect(rowTargetAtOffset(rows,0,0)).toBe(0);
    expect(rowTargetAtOffset(rows,0,75)).toBe(1);
    expect(rowTargetAtOffset(rows,0,127)).toBe(2);
    expect(rowTargetAtOffset(rows,2,-56)).toBe(1);
    expect(rowTargetAtOffset(rows,2,-127)).toBe(0);
    expect(rowTargetAtOffset(rows,1,500)).toBe(2);
  });
  it("让位使用活动行本身高度及相邻间隙，不使用头两行步长代替所有行",()=>{
    expect(rowDisplacement(rows,0)).toBe(104);
    expect(rowDisplacement(rows,1)).toBe(38);
    expect(rowDisplacement(rows,2)).toBe(74);
  });
});
