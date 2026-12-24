import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSidebar, StatusNav, type WorkspaceSidebarProps } from "./WorkspaceSidebar";
import { SidebarContextMenu } from "./SidebarContextMenu";
import { ResponsiveWorkspace } from "./ResponsiveWorkspace";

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
}));
vi.mock("react-dom", () => ({ createPortal: (node: ReactNode) => node }));

beforeEach(() => {
  hooks.slots = []; hooks.cursor = 0;
  vi.stubGlobal("document", { body: {}, getSelection: () => null });
  vi.stubGlobal("window", { innerWidth: 800, innerHeight: 600 });
});
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}
function event(tagName = "BUTTON") {
  return { target: { nodeType: 1, tagName, ownerDocument: document, parentElement: null, getAttribute: () => null },
    button: 2, clientX: 15, clientY: 20, preventDefault: vi.fn(), stopPropagation: vi.fn() };
}
const props: WorkspaceSidebarProps = {
  focusTabs: [{ id: "today", label: "今日", count: 2 }], tabs: [{ id: "pending", label: "未开始", count: 2 }],
  activeView: "pending", sources: [{ id: "示例分类", label: "示例分类", color: "#888" }], activeSource: "all",
  sourceCounts: { "示例分类": 2 }, visibleCount: 2, theme: "light", sidebarCollapsed: false,
  onSelectView: vi.fn(), onSelectSource: vi.fn(), onNewTask: vi.fn(), onRenameCategory: vi.fn(), onRenameStatus: vi.fn(),
};
function render() { hooks.cursor = 0; return WorkspaceSidebar(props); }
function invoke(node: ReactElement<Record<string, unknown>>, handler: string, event: unknown) {
  (node.props[handler] as (event: unknown) => void)(event);
}
function categoryRow() {
  return elements(render()).find(node => node.props.className === "sidebar-category-row")!;
}

describe("侧栏统一右键接线", () => {
  it("分类行重命名输入先保留原生菜单，不重新打开分类菜单", () => {
    invoke(categoryRow(), "onContextMenu", event());
    const menu = elements(render()).find(node => node.type === SidebarContextMenu)!;
    invoke(menu, "onRename", undefined);
    const row = categoryRow();
    expect(elements(row).some(node => node.type === "input")).toBe(true);
    const renameEvent = event("INPUT");
    invoke(row, "onContextMenu", renameEvent);
    expect(renameEvent.preventDefault).not.toHaveBeenCalled();
    expect(elements(render()).some(node => node.type === SidebarContextMenu)).toBe(false);
  });

  it("状态行重命名输入也先保留原生菜单", () => {
    const status = elements(render()).find(node => node.type === StatusNav && (node.props.tabs as { id: string }[])[0]?.id === "pending")!;
    invoke(elements(StatusNav(status.props as unknown as Parameters<typeof StatusNav>[0])).find(node => node.props.className === "sidebar-category-row")!, "onContextMenu", event());
    const menu = elements(render()).find(node => node.type === SidebarContextMenu)!;
    invoke(menu, "onRename", undefined);
    const renaming = elements(render()).find(node => node.type === StatusNav && (node.props.tabs as { id: string }[])[0]?.id === "pending")!;
    const row = elements(StatusNav(renaming.props as unknown as Parameters<typeof StatusNav>[0])).find(node => node.props.className === "sidebar-category-row")!;
    expect(elements(row).some(node => node.type === "input")).toBe(true);
    const renameEvent = event("INPUT");
    invoke(row, "onContextMenu", renameEvent);
    expect(renameEvent.preventDefault).not.toHaveBeenCalled();
    expect(elements(render()).some(node => node.type === SidebarContextMenu)).toBe(false);
  });

  it("外层导航把编辑、选区与空白判断交回 document 统一处理", () => {
    hooks.slots = []; hooks.cursor = 0;
    const workspace = ResponsiveWorkspace({ sidebarCollapsed: false, sidebarVisible: true, sidebarReserved: false });
    const navigation = elements(workspace).find(node => node.props.className === "sidebar-navigation")!;
    expect(navigation.props.onContextMenu).toBeUndefined();
  });

  it("业务菜单内部阻断二次默认菜单和背后对象菜单", () => {
    hooks.slots = []; hooks.cursor = 0;
    const menu = SidebarContextMenu({ menu: { kind: "status", id: "pending", label: "未开始", customized: false, x: 10, y: 10 },
      onClose: vi.fn(), onRename: vi.fn(), onPickColor: vi.fn(), onToggleHidden: vi.fn(), onResetLabel: vi.fn() });
    const context = event();
    invoke(elements(menu).find(node => node.props.role === "menu")!, "onContextMenu", context);
    expect(context.preventDefault).toHaveBeenCalledOnce();
    expect(context.stopPropagation).toHaveBeenCalledOnce();
  });
});
