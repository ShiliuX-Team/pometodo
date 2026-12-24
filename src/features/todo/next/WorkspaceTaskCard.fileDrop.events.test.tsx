import { isValidElement, type DragEvent, type HTMLAttributes, type MouseEvent, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TodoTask } from "../../../contracts/todo";
import { toWorkspaceTask } from "./formalTodoAdapter";
import { WorkspaceTaskCard } from "./WorkspaceTaskCard";
import { TaskStepRing } from "./TaskStepRing";

// Node 环境只检查真实卡片的事件接线；完整拖放状态由 helper 测试覆盖。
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

const task: TodoTask = {
  id: "captured-target", customerName: "", title: "示例卡片", note: "", status: "pending",
  receivedAt: "2026-10-17T09:00:00+08:00", dueAt: null, reminderAt: null,
  completedAt: null, attachmentPaths: [],
};

beforeEach(() => { hooks.slots = []; hooks.cursor = 0; });

function allElements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(allElements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...allElements(node.props.children as ReactNode)];
}

function busyFixture(attachmentDropBusy: boolean, onDropAttachments: (id: string, files: File[]) => Promise<void> = vi.fn(async () => undefined)) {
  const actions = { onSelect: vi.fn(), onAction: vi.fn(), onToggleUrgent: vi.fn(), onToggleWaiting: vi.fn(),
    onDelete: vi.fn(), onOpenAttachment: vi.fn(), onShowReminder: vi.fn(), onShowSteps: vi.fn() };
  const workspace = toWorkspaceTask({ ...task, attachmentPaths: ["example.pdf"], urgentAt: "2026-10-17T09:00:00+08:00",
    steps: [{ id: "step", text: "示例步骤", completed: false }], reminderAt: "2026-10-18T09:00:00+08:00" }, { now: new Date("2026-10-17T10:00:00+08:00") });
  const render = () => {
    hooks.cursor = 0;
    return WorkspaceTaskCard({ task: workspace, categoryLabel: "未分类", categoryColor: "#888", selected: false,
      busy: false, attachmentDropBusy, onDropAttachments, dragHandle: <button type="button">拖动</button>, ...actions });
  };
  return { actions, render };
}

function tryCardActions(card: ReactElement) {
  const props = card.props as HTMLAttributes<HTMLElement>;
  const pointer = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
  props.onPointerDownCapture?.(pointer as unknown as Parameters<NonNullable<HTMLAttributes<HTMLElement>["onPointerDownCapture"]>>[0]);
  expect(pointer.preventDefault).toHaveBeenCalledOnce();
  expect(pointer.stopPropagation).toHaveBeenCalledOnce();
  const target = { closest: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, height: 80 }) };
  props.onClick?.({ target } as unknown as MouseEvent<HTMLElement>);
  for (const key of ["Enter", " ", "ContextMenu"]) props.onKeyDown?.({
    target, currentTarget: target, key, preventDefault: vi.fn(),
  } as unknown as KeyboardEvent<HTMLElement>);
  const elements = allElements(card);
  const buttons = elements.filter(element => element.type === "button" || element.type === TaskStepRing);
  expect(buttons.length).toBeGreaterThanOrEqual(7);
  for (const button of buttons) {
    expect(button.props.disabled).toBe(true);
    (button.props.onClick as ((event: { stopPropagation(): void }) => void) | undefined)?.({ stopPropagation: vi.fn() });
  }
}

describe("真实卡片的文件 drop 事件接线", () => {
  it("使用当前任务编号上抛 File[]，drop 不传播或触发编辑", () => {
    const onSelect = vi.fn();
    const onDropAttachments = vi.fn(async (_id: string, _files: File[]) => undefined);
    const card = WorkspaceTaskCard({
      task: toWorkspaceTask(task), categoryLabel: "未分类", categoryColor: "#888", selected: false, busy: false,
      onSelect, onDropAttachments, onAction: vi.fn(), onToggleUrgent: vi.fn(), onToggleWaiting: vi.fn(),
      onDelete: vi.fn(), onOpenAttachment: vi.fn(), onShowReminder: vi.fn(),
    });
    const file = new File(["示例"], "示例.txt");
    const event = {
      dataTransfer: { types: ["Files"], files: [file], dropEffect: "none" },
      preventDefault: vi.fn(), stopPropagation: vi.fn(),
    };
    const props = card.props as HTMLAttributes<HTMLElement>;
    props.onDrop?.(event as unknown as DragEvent<HTMLElement>);
    expect(onDropAttachments).toHaveBeenCalledWith("captured-target", [file]);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("父层附件导入忙碌时，点击、键盘和全部工具动作均受保护", () => {
    const { actions, render } = busyFixture(true);
    tryCardActions(render());
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
  });

  it("异步导入已开始但父层尚未给 busy 时，本地 pending 也保护旧草稿入口", async () => {
    let finish!: () => void;
    const onDropAttachments = vi.fn((_id: string, _files: File[]) => new Promise<void>(resolve => { finish = resolve; }));
    const { actions, render } = busyFixture(false, onDropAttachments);
    const card = render();
    const props = card.props as HTMLAttributes<HTMLElement>;
    props.onDrop?.({ dataTransfer: { types: ["Files"], files: [new File(["示例"], "示例.txt")] },
      preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as DragEvent<HTMLElement>);
    expect(onDropAttachments).toHaveBeenCalledOnce();
    tryCardActions(render());
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
    finish(); await Promise.resolve(); await Promise.resolve();
    const after = render();
    expect((after.props as { className: string }).className).not.toContain("is-busy");
  });
});
