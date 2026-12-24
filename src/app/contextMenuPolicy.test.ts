import { describe, expect, it, vi } from "vitest";
import { contextMenuTargetElement, hasRelatedTextSelection, installContextMenuFallback, isTextEditingTarget, shouldUseNativeContextMenu } from "./contextMenuPolicy";

function fixture() {
  let selection: Selection | null = null;
  const listeners = new Map<string, EventListener>();
  const doc = {
    activeElement: null as Element | null,
    getSelection: () => selection,
    addEventListener: vi.fn((type: string, listener: EventListener) => listeners.set(type, listener)),
    removeEventListener: vi.fn((type: string) => listeners.delete(type)),
  } as unknown as Document;
  function element(tag = "div", attributes: Record<string, string> = {}, parent: Element | null = null): Element {
    const node = {
      nodeType: 1, tagName: tag.toUpperCase(), parentElement: parent, ownerDocument: doc,
      getAttribute: (name: string) => attributes[name] ?? null,
      contains: (other: Node | null): boolean => other === node || Boolean(other && node.contains(other.parentElement)),
    } as unknown as Element;
    return node;
  }
  function text(parent: Element): Text { return { nodeType: 3, parentElement: parent, ownerDocument: doc } as Text; }
  function select(node: Node, options: { collapsed?: boolean; value?: string; rects?: DOMRect[]; anchor?: Node } = {}) {
    const range = { startContainer: node, endContainer: node,
      intersectsNode: (target: Node) => target === node || target.contains(node),
      getClientRects: () => options.rects ?? [{ left: 10, right: 60, top: 10, bottom: 30 }],
    } as unknown as Range;
    selection = { isCollapsed: options.collapsed ?? false, rangeCount: 1, anchorNode: options.anchor ?? node, focusNode: node,
      toString: () => options.value ?? "虚构文字", getRangeAt: () => range } as unknown as Selection;
  }
  return { doc, element, text, select, listeners };
}

describe("统一右键的原生编辑优先级", () => {
  it.each(["text", "search", "email", "url", "tel", "password", "number", "date", "time"])("%s 输入沿用原生编辑能力", type => {
    const f = fixture();
    expect(isTextEditingTarget(f.element("input", { type, readonly: "" }))).toBe(true);
  });
  it.each(["checkbox", "radio", "range", "file", "button", "submit", "reset", "color", "hidden"])("%s 输入不被误认作文字编辑", type => {
    const f = fixture();
    expect(isTextEditingTarget(f.element("input", { type }))).toBe(false);
  });
  it("兼容 Text 父元素、SVG 和 contenteditable 继承与 false 岛", () => {
    const f = fixture();
    const editable = f.element("div", { contenteditable: "plaintext-only" });
    const svg = f.element("path", {}, f.element("svg", {}, editable));
    expect(contextMenuTargetElement(f.text(svg))).toBe(svg);
    expect(isTextEditingTarget(f.text(svg))).toBe(true);
    const island = f.element("span", { contenteditable: "false" }, editable);
    expect(isTextEditingTarget(f.element("span", {}, island))).toBe(false);
    expect(isTextEditingTarget(f.element("span", { contenteditable: "" }, island))).toBe(true);
    expect(isTextEditingTarget(f.element("textarea"))).toBe(true);
    expect(isTextEditingTarget(f.element("button"))).toBe(false);
  });
});

describe("相关选区必须属于落点", () => {
  it("鼠标要求同时命中选区所属节点及文字几何范围", () => {
    const f = fixture();
    const card = f.element();
    const title = f.element("h2", {}, card);
    f.select(f.text(title));
    expect(hasRelatedTextSelection({ target: title, button: 2, clientX: 20, clientY: 20 })).toBe(true);
    expect(hasRelatedTextSelection({ target: card, button: 2, clientX: 80, clientY: 20 })).toBe(false);
    expect(hasRelatedTextSelection({ target: f.element("button", {}, card), button: 2, clientX: 20, clientY: 20 })).toBe(false);
    expect(hasRelatedTextSelection({ target: f.element(), button: 2, clientX: 20, clientY: 20 })).toBe(false);
    f.select(f.text(title), { rects: [] });
    expect(hasRelatedTextSelection({ target: title, button: 2, clientX: 20, clientY: 20 })).toBe(false);
  });
  it("拒绝折叠、空白及其他 document 的选区", () => {
    const f = fixture();
    const target = f.element();
    const event = { target, button: 2, clientX: 20, clientY: 20 };
    f.select(f.text(target), { collapsed: true });
    expect(hasRelatedTextSelection(event)).toBe(false);
    f.select(f.text(target), { value: " \n" });
    expect(hasRelatedTextSelection(event)).toBe(false);
    f.select(f.text(target), { anchor: fixture().text(target) });
    expect(hasRelatedTextSelection(event)).toBe(false);
  });
  it("键盘按焦点与选区范围判定，按钮焦点不借用同卡其他文字选区", () => {
    const f = fixture();
    const card = f.element();
    f.select(f.text(f.element("h2", {}, card)));
    Object.assign(f.doc, { activeElement: card });
    expect(shouldUseNativeContextMenu({ target: card }, "keyboard")).toBe(true);
    const button = f.element("button", {}, card);
    Object.assign(f.doc, { activeElement: button });
    expect(shouldUseNativeContextMenu({ target: button }, "keyboard")).toBe(false);
    expect(hasRelatedTextSelection({ target: card }, "target")).toBe(true);
  });
});

describe("document 冒泡末端的默认菜单兜底", () => {
  it("只在业务未处理时阻止空白/普通按钮，保留编辑与相关选区，并可卸载", () => {
    const f = fixture();
    const remove = installContextMenuFallback(f.doc);
    expect(f.doc.addEventListener).toHaveBeenCalledWith("contextmenu", expect.any(Function));
    expect(f.listeners.has("keydown")).toBe(false);
    function dispatch(target: Element, defaultPrevented = false) {
      const event = { target, button: 2, clientX: 20, clientY: 20, defaultPrevented, preventDefault: vi.fn() };
      f.listeners.get("contextmenu")!(event as unknown as Event);
      return event;
    }
    expect(dispatch(f.element()).preventDefault).toHaveBeenCalledOnce();
    expect(dispatch(f.element("button")).preventDefault).toHaveBeenCalledOnce();
    expect(dispatch(f.element(), true).preventDefault).not.toHaveBeenCalled();
    expect(dispatch(f.element("input")).preventDefault).not.toHaveBeenCalled();
    const portalText = f.element("span");
    f.select(f.text(portalText));
    expect(dispatch(portalText).preventDefault).not.toHaveBeenCalled();
    remove();
    expect(f.listeners.has("contextmenu")).toBe(false);
  });
});
