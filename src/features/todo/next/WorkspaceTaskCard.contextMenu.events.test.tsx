import { isValidElement, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TodoTask } from "../../../contracts/todo";
import { toWorkspaceTask } from "./formalTodoAdapter";
import { WorkspaceTaskCard } from "./WorkspaceTaskCard";

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock("react", async importOriginal => ({
  ...await importOriginal<typeof import("react")>(),
  useState: (initial: unknown) => {
    const slot = hooks.cursor++;
    if (!(slot in hooks.slots)) hooks.slots[slot] = typeof initial === "function" ? initial() : initial;
    return [hooks.slots[slot], (next: unknown) => { hooks.slots[slot] = typeof next === "function" ? next(hooks.slots[slot]) : next; }];
  },
  useRef: (current: unknown) => {
    const slot = hooks.cursor++;
    if (!(slot in hooks.slots)) hooks.slots[slot] = { current };
    return hooks.slots[slot];
  },
  useEffect: () => undefined,
  useLayoutEffect: () => undefined,
}));
vi.mock("react-dom", () => ({ createPortal: (node: ReactNode) => node }));

// 事件接线测试使用虚构 DOM；选区几何及编辑继承由共享 policy 的单元测试覆盖。
interface FixtureElement {
  nodeType: number; tagName: string; parentElement: FixtureElement | null;
  ownerDocument: Document; getAttribute(name: string): string | null; contains(node: unknown): boolean;
  closest(selector: string): FixtureElement | null; getBoundingClientRect(): DOMRect;
}
function element(tagName: string, attributes: Record<string, string> = {}, parentElement: FixtureElement | null = null) {
  return baseElement(tagName, attributes, parentElement);
}
function baseElement(tagName: string, attributes: Record<string, string>, parentElement: FixtureElement | null): FixtureElement {
  const node = {
    nodeType: 1, tagName: tagName.toUpperCase(), parentElement,
    ownerDocument: document,
    getAttribute: (name: string) => attributes[name] ?? null,
    contains: (other: unknown): boolean => other === node || Boolean(other && node.contains((other as { parentElement: unknown }).parentElement)),
    closest: (selector: string) => {
      if (selector.includes(tagName) || (selector.includes('[contenteditable="true"]') && attributes.contenteditable === "true")) return node;
      return parentElement?.closest(selector) ?? null;
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, height: 80 }) as DOMRect,
  };
  return node;
}

const task: TodoTask = {
  id: "context-fixture", customerName: "", title: "虚构卡片", note: "",
  status: "pending", receivedAt: "2026-10-17T09:00:00+08:00", dueAt: null,
  reminderAt: null, completedAt: null, attachmentPaths: ["one.pdf", "two.pdf"],
};

beforeEach(() => {
  hooks.slots = []; hooks.cursor = 0;
  vi.stubGlobal("document", { body: {}, activeElement: null, getSelection: () => null });
});

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}
function fixture() {
  const onSelect = vi.fn();
  const render = () => {
    hooks.cursor = 0;
    return WorkspaceTaskCard({ task: toWorkspaceTask(task), categoryLabel: "未分类", categoryColor: "#888", selected: false,
      busy: false, onSelect, onAction: vi.fn(), onToggleUrgent: vi.fn(), onToggleWaiting: vi.fn(),
      onDelete: vi.fn(), onOpenAttachment: vi.fn(), onShowReminder: vi.fn() });
  };
  return { render, onSelect };
}
function contextEvent(target: unknown, currentTarget: unknown = target) {
  return { target, currentTarget, button: 2, clientX: 12, clientY: 15, preventDefault: vi.fn(), stopPropagation: vi.fn() };
}
function fire(card: ReactElement, handler: "onContextMenu" | "onClick" | "onKeyDown", event: unknown) {
  const props = card.props as HTMLAttributes<HTMLElement>;
  (props[handler] as ((event: unknown) => void) | undefined)?.(event);
}

function selectText(node: ReturnType<typeof element>) {
  const text = { nodeType: 3, parentElement: node, ownerDocument: document };
  const range = { startContainer: text, endContainer: text,
    intersectsNode: (target: unknown) => target === text || (target as ReturnType<typeof element>).contains(text),
    getClientRects: () => [{ left: 10, right: 30, top: 10, bottom: 20 }] };
  const selection = { isCollapsed: false, rangeCount: 1, anchorNode: text, focusNode: text,
    toString: () => "虚构选区", getRangeAt: () => range };
  Object.assign(document, { getSelection: () => selection });
}

describe("卡片的统一右键优先级", () => {
  it("继承 contenteditable 的后代保留原生编辑菜单", () => {
    const { render } = fixture();
    const editor = element("div", { contenteditable: "" });
    const event = contextEvent(element("span", {}, editor));
    fire(render(), "onContextMenu", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(elements(render()).some(node => node.props["aria-label"] === "更多任务操作")).toBe(false);
  });

  it("文字输入的 Text 子节点也保留原生菜单", () => {
    const { render } = fixture();
    const input = element("textarea");
    const event = contextEvent({ nodeType: 3, parentElement: input, ownerDocument: document });
    fire(render(), "onContextMenu", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("选中文字的鼠标右键优先复制，拖选后的 click 不打开编辑", () => {
    const { render, onSelect } = fixture();
    const card = element("article");
    const title = element("h2", {}, card);
    selectText(title);
    const event = contextEvent(title, card);
    fire(render(), "onContextMenu", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    fire(render(), "onClick", event);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("其他卡片的残留选区不抢走本卡任务菜单", () => {
    const { render } = fixture();
    selectText(element("h2", {}, element("article")));
    const card = element("article");
    const event = contextEvent(element("h2", {}, card), card);
    fire(render(), "onContextMenu", event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it("contenteditable=false 岛与 checkbox 本体仍使用任务菜单", () => {
    const { render } = fixture();
    for (const target of [element("input", { type: "checkbox" }), element("span", { contenteditable: "false" }, element("div", { contenteditable: "true" }))]) {
      const event = contextEvent(target, element("article"));
      fire(render(), "onContextMenu", event);
      expect(event.preventDefault).toHaveBeenCalledOnce();
    }
  });

  it.each(["逾期提醒按钮", "完成按钮", "纸夹按钮"])("%s本体的 SVG 后代仍打开任务菜单", () => {
    const { render } = fixture();
    const card = element("article");
    const event = contextEvent(element("path", {}, element("svg", {}, element("button", {}, card))), card);
    fire(render(), "onContextMenu", event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(elements(render()).some(node => node.props["aria-label"] === "更多任务操作")).toBe(true);
  });

  it("展开附件列表隔离右键，不再冒泡到背后任务", () => {
    const { render } = fixture();
    const button = elements(render()).find(node => node.props["aria-label"] === "查看 2 个附件")!;
    (button.props.onClick as (event: unknown) => void)({ stopPropagation: vi.fn() });
    const menu = elements(render()).find(node => node.props["aria-label"] === "选择要打开的附件")!;
    const event = contextEvent(element("button"));
    (menu.props.onContextMenu as ((event: unknown) => void) | undefined)?.(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
  });

  it.each(["ContextMenu", "F10"])("卡片自身的%s打开原任务菜单", key => {
    const { render } = fixture();
    const card = element("article");
    fire(render(), "onKeyDown", { target: card, currentTarget: card, key, shiftKey: key === "F10", preventDefault: vi.fn() });
    expect(elements(render()).some(node => node.props["aria-label"] === "更多任务操作")).toBe(true);
  });

  it.each(["ContextMenu", "F10"])("卡片自身有相关文字选区时%s保留原生菜单", key => {
    const { render } = fixture();
    const card = element("article");
    selectText(element("h2", {}, card));
    Object.assign(document, { activeElement: card });
    const event = { target: card, currentTarget: card, key, shiftKey: key === "F10", preventDefault: vi.fn() };
    fire(render(), "onKeyDown", event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(elements(render()).some(node => node.props["aria-label"] === "更多任务操作")).toBe(false);
  });

  it.each(["ContextMenu", "F10"])("子按钮的%s交回浏览器合成 contextmenu，再打开同一任务菜单", key => {
    const { render } = fixture();
    const card = element("article");
    const button = element("button", {}, card);
    const keyboard = { target: button, currentTarget: card, key, shiftKey: key === "F10", preventDefault: vi.fn() };
    fire(render(), "onKeyDown", keyboard);
    expect(keyboard.preventDefault).not.toHaveBeenCalled();
    const context = { ...contextEvent(button, card), button: 0 };
    fire(render(), "onContextMenu", context);
    expect(context.preventDefault).toHaveBeenCalledOnce();
    expect(elements(render()).some(node => node.props["aria-label"] === "更多任务操作")).toBe(true);
  });
});
