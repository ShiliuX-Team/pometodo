import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceEditor, type WorkspaceDraft, type WorkspaceEditorProps } from "./WorkspaceEditor";
import { EditorDateDialog } from "./EditorDateDialog";

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void)[], observers: [] as (() => void)[] }));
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
  useCallback: (callback: unknown) => callback,
  useEffect: () => undefined,
  useLayoutEffect: (callback: () => undefined | (() => void), deps: unknown[]) => {
    const slot = hooks.cursor++;
    const previous = hooks.slots[slot] as { deps: unknown[]; cleanup?: () => void } | undefined;
    if (!previous || previous.deps.length !== deps.length || deps.some((dep, index) => !Object.is(dep, previous.deps[index]))) {
      hooks.effects.push(() => { previous?.cleanup?.(); hooks.slots[slot] = { deps, cleanup: callback() }; });
    }
  },
}));
vi.mock("./editorFeedback", async importOriginal => ({
  ...await importOriginal<typeof import("./editorFeedback")>(), fitEditorReminder: vi.fn(),
}));

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

function rowFixture(hidden: number[] = [], laidOut = true) {
  const state = { hidden: new Set(hidden) };
  const bounds = { left: 0, right: 300, top: 0, bottom: 30, width: 300, height: 30 };
  const ownerDocument = { defaultView: { getComputedStyle: () => ({ visibility: "visible" }) } };
  const buttons = Array.from({ length: 5 }, (_, index) => ({
    dataset: { quickDateIndex: String(index) }, ownerDocument,
    getClientRects: () => state.hidden.has(index) ? [] : [{ ...bounds, left: index * 50, right: index * 50 + 44, width: 44 }],
    getBoundingClientRect: () => ({ ...bounds, left: index * 50, right: index * 50 + 44, width: 44 }),
  }));
  const shortcuts = { getClientRects: () => laidOut ? [bounds] : [], getBoundingClientRect: () => bounds,
    querySelectorAll: () => buttons };
  const row = { getClientRects: () => laidOut ? [bounds] : [], querySelectorAll: () => buttons,
    querySelector: (selector: string) => selector === ".quick-date-shortcuts" ? shortcuts : selector === ".quick-date-tools" ? {} : null };
  return { row: row as unknown as HTMLElement, hide: (indices: number[]) => { state.hidden = new Set(indices); } };
}

const options = [{ label: "今天", days: 0 }, { label: "明天", days: 1 }, { label: "后天", days: 2 },
  { label: "+3天", days: 3 }, { label: "+9天", days: 9 }];

beforeEach(() => {
  hooks.slots = []; hooks.cursor = 0; hooks.effects = []; hooks.observers = [];
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-17T10:00:00+08:00"));
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", { documentElement: { dataset: {} }, fonts: new EventTarget() });
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { hooks.observers.push(callback); }
    observe() {} disconnect() {}
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function editor(variant: "quick" | "full", fixture: ReturnType<typeof rowFixture>, dueDate = "") {
  const draft: WorkspaceDraft = { customerName: "", category: "", title: "示例", note: "", receivedAt: "2026-10-17",
    startDate: "", startTime: "", dueDate, dueTime: "", reminderAt: "", attachmentPaths: [] };
  const onChange = vi.fn();
  const props: WorkspaceEditorProps = { variant, editing: true, draft, originalDraft: draft, titleError: false,
    saving: false, addingAttachment: false, smartStage: "idle", smartArrangeAvailable: false, smartLabel: "示例",
    thumbnails: {}, sources: [], categories: [], quickDueOptions: options, onChange, onSave: vi.fn(), onCancel: vi.fn(),
    onOpenFullEditor: vi.fn(), onStartSmartArrange: vi.fn(), onRetrySmartArrange: vi.fn(), onPasteScreenshot: vi.fn(),
    onAddAttachments: vi.fn(), onRemoveAttachment: vi.fn() };
  function render() {
    hooks.cursor = 0; hooks.effects = [];
    const tree = WorkspaceEditor(props);
    const control = elements(tree).find(node => String(node.props.className).includes("editor-date-controls-container"));
    (control!.props.ref as { current: HTMLElement | null }).current = fixture.row;
    hooks.effects.forEach(effect => effect());
    return tree;
  }
  const first = render();
  const trigger = elements(first).find(node => node.props["aria-label"] === (dueDate ? "修改交付日期" : "选择具体日期"));
  (trigger!.props.onClick as () => void)();
  const dialog = () => elements(render()).find(node => node.type === EditorDateDialog)!.props as {
    overflowDates: { label: string; value: string }[];
  };
  return { dialog, render };
}

describe("日期弹窗只补充主行实际不可见的快捷项", () => {
  for (const variant of ["quick", "full"] as const) {
    it(`${variant} 主行全部可见时，不重复出现额外快捷日期`, () => {
      expect(editor(variant, rowFixture()).dialog().overflowDates).toEqual([]);
    });
    it(`${variant} 按实际隐藏按钮补充，保留自定义偏移`, () => {
      expect(editor(variant, rowFixture([1, 4])).dialog().overflowDates).toEqual([
        { label: "明天", value: "2026-10-18" }, { label: "+9天", value: "2026-10-26" },
      ]);
    });
  }
  it("已打开弹窗随 Resize 更新补充项，不需要重新打开", () => {
    const fixture = rowFixture([3, 4]);
    const { dialog } = editor("full", fixture);
    expect(dialog().overflowDates.map(chip => chip.label)).toEqual(["+3天", "+9天"]);
    fixture.hide([]); window.dispatchEvent(new Event("resize"));
    expect(dialog().overflowDates).toEqual([]);
    fixture.hide([4]); window.dispatchEvent(new Event("resize"));
    expect(dialog().overflowDates.map(chip => chip.label)).toEqual(["+9天"]);
  });
  it("仅编辑栏容器变化时，ResizeObserver 同样更新已打开弹窗", () => {
    const fixture = rowFixture();
    const { dialog } = editor("quick", fixture);
    expect(dialog().overflowDates).toEqual([]);
    fixture.hide([3, 4]); hooks.observers.at(-1)!();
    expect(dialog().overflowDates.map(chip => chip.label)).toEqual(["+3天", "+9天"]);
  });
  it("摘要替代快捷组后，全部快捷项仍可从日历访问", () => {
    expect(editor("full", rowFixture(), "2026-10-19").dialog().overflowDates.map(chip => chip.label))
      .toEqual(options.map(chip => chip.label));
  });
  it("没有布局时不把零行框误判为窄屏隐藏", () => {
    expect(editor("quick", rowFixture([], false)).dialog().overflowDates).toEqual([]);
  });
});
