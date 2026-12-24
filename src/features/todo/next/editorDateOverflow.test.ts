import { describe, expect, it } from "vitest";
import { readEditorDateOverflow } from "./editorDateOverflow";

function fixture(states: { displayed?: boolean; visibility?: string; left?: number; width?: number }[]) {
  const bounds = { left: 0, right: 300, top: 0, bottom: 30, width: 300, height: 30 };
  const buttons = states.map((state, index) => ({
    dataset: { quickDateIndex: String(index) },
    ownerDocument: { defaultView: { getComputedStyle: () => ({ visibility: state.visibility ?? "visible" }) } },
    getClientRects: () => state.displayed === false ? [] : [bounds],
    getBoundingClientRect: () => ({ ...bounds, left: state.left ?? index * 50, width: state.width ?? 44,
      right: (state.left ?? index * 50) + (state.width ?? 44) }),
  }));
  const group = { getClientRects: () => [bounds], getBoundingClientRect: () => bounds, querySelectorAll: () => buttons };
  return { getClientRects: () => [bounds], querySelector: () => group } as unknown as HTMLElement;
}

describe("快捷日期使用真实行框与 CSS 可见性", () => {
  it("全部按钮有完整行框时没有 overflow，不按固定索引搬走", () => {
    expect(readEditorDateOverflow(fixture([{}, {}, {}, {}, {}]), 5, false)).toEqual([]);
  });
  it("CSS display:none 没有行框，仅这些按钮进入补充项", () => {
    expect(readEditorDateOverflow(fixture([{}, {}, {}, { displayed: false }, { displayed: false }]), 5, false)).toEqual([3, 4]);
  });
  it("有行框但 visibility 隐藏的按钮仍进入补充项", () => {
    expect(readEditorDateOverflow(fixture([{}, { visibility: "hidden" }, { visibility: "collapse" }]), 3, false)).toEqual([1, 2]);
  });
  it("被快捷组裁切、宽度为零的按钮不能当作可用入口", () => {
    expect(readEditorDateOverflow(fixture([{}, { left: 280 }, { width: 0 }]), 3, false)).toEqual([1, 2]);
  });
  it("小于半像素的布局取整不产生补充项", () => {
    expect(readEditorDateOverflow(fixture([{ left: 256.3, width: 44 }]), 1, false)).toEqual([]);
  });
  it("无 DOM、SSR 或未布局不猜测隐藏项", () => {
    expect(readEditorDateOverflow(null, 5, false)).toEqual([]);
    expect(readEditorDateOverflow({ getClientRects: () => [] } as unknown as HTMLElement, 5, false)).toEqual([]);
  });
  it("摘要替代组是明确的结构隐藏，无布局时也保留所有快捷日期", () => {
    expect(readEditorDateOverflow(null, 5, true)).toEqual([0, 1, 2, 3, 4]);
  });
});
