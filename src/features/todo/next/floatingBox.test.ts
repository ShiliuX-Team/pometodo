import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeContextMenuBox, computeFloatingBox } from "./floatingBox";

const anchor = (left = 130, right = 168, top = 150, bottom = 180) => ({ left, right, top, bottom }) as DOMRect;

describe("共用浮层窗口边界", () => {
  beforeEach(() => vi.stubGlobal("window", { innerWidth: 400, innerHeight: 700 }));
  afterEach(() => vi.unstubAllGlobals());

  it("附件菜单右侧空间不足时整体向左移，两侧仍有边距", () => {
    expect(computeFloatingBox(anchor(), { align: "start", floatingWidth: 280 })).toMatchObject({
      left: 108, maxWidth: 376,
    });
  });

  it("空间充足时仍贴着附件按钮，短菜单不被拉宽", () => {
    expect(computeFloatingBox(anchor(), { align: "start", floatingWidth: 190 })).toMatchObject({ left: 130 });
  });

  it("末端对齐菜单靠近左边时避让，正常位置仍维持末端对齐", () => {
    expect(computeFloatingBox(anchor(12, 40), { floatingWidth: 180 })).toMatchObject({ right: 208 });
    expect(computeFloatingBox(anchor(320, 358), { floatingWidth: 180 })).toMatchObject({ right: 42 });
  });

  it("按钮贴近右边缘时菜单也保留右侧边距", () => {
    expect(computeFloatingBox(anchor(370, 398), { floatingWidth: 180 })).toMatchObject({ right: 12 });
  });

  it("窗口比菜单还窄时先限制宽度，start和end都落在可用范围", () => {
    window.innerWidth = 260;
    expect(computeFloatingBox(anchor(), { align: "start", floatingWidth: 280 })).toMatchObject({ left: 12, maxWidth: 236 });
    expect(computeFloatingBox(anchor(), { floatingWidth: 280 })).toMatchObject({ right: 12, maxWidth: 236 });
  });

  it("纵向翻转与空锚点行为保留", () => {
    expect(computeFloatingBox(anchor(100, 138, 600, 630), { floatingWidth: 280 })).toMatchObject({ bottom: 106, flip: true });
    expect(computeFloatingBox(null)).toBeNull();
  });

  it("右键靠近右下角时将完整菜单夹取到窗口内", () => {
    expect(computeContextMenuBox({x:390,y:690},180,240)).toMatchObject({left:208,top:448,maxHeight:360,maxWidth:376});
  });

  it("右键靠近左上角仍留出边距，正常位置贴着指针", () => {
    expect(computeContextMenuBox({x:0,y:0},180,200)).toMatchObject({left:12,top:12});
    expect(computeContextMenuBox({x:100,y:150},180,200)).toMatchObject({left:100,top:150});
  });

  it("短窄视口先限制菜单宽高并允许内部滚动", () => {
    window.innerWidth=260;window.innerHeight=180;
    expect(computeContextMenuBox({x:250,y:175},300,400)).toMatchObject({left:12,top:12,maxWidth:236,maxHeight:156});
  });

  it("三点按钮在短窗中也不因最小高度将菜单顶出视口", () => {
    window.innerHeight=180;
    expect(computeFloatingBox(anchor(100,130,100,130),{floatingWidth:180})).toMatchObject({bottom:86,maxHeight:82,flip:true});
  });
});
