import { createRef, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TodoTask } from "../../../contracts/todo";
import type { WorkspaceTaskCardProps } from "./WorkspaceTaskCard";
import { WorkspaceTaskList } from "./WorkspaceTaskList";
import { WorkspaceOverview } from "./WorkspaceOverview";
import { toWorkspaceTask } from "./formalTodoAdapter";

const captured = vi.hoisted(() => ({ cards: [] as WorkspaceTaskCardProps[] }));
vi.mock("./WorkspaceTaskCard", async importOriginal => ({
  ...await importOriginal<typeof import("./WorkspaceTaskCard")>(),
  WorkspaceTaskCard: (props: WorkspaceTaskCardProps) => {
    captured.cards.push(props);
    return <article data-task-id={props.task.id} />;
  },
}));

function task(id: string) {
  const item: TodoTask = {
    id, customerName: "", title: `示例${id}`, note: "", status: "pending",
    receivedAt: "2026-10-17T09:00:00+08:00", dueAt: null, reminderAt: null,
    completedAt: null, attachmentPaths: [],
  };
  return toWorkspaceTask(item);
}

const actions = {
  onSelect: () => undefined, onAction: () => undefined, onToggleUrgent: () => undefined,
  onToggleWaiting: () => undefined, onDelete: () => undefined, onOpenAttachment: () => undefined,
  onShowReminder: () => undefined,
};

beforeEach(() => { captured.cards = []; });

describe("两种任务容器共用附件接收接口", () => {
  it("列表普通、字段命中和猜测卡片均透传接口及各自导入状态", () => {
    const onDropAttachments = vi.fn(async (_id: string, _files: File[]) => undefined);
    const extra = { onDropAttachments, attachmentDropBusyTaskIds: ["field"] };
    renderToStaticMarkup(<WorkspaceTaskList {...actions} {...extra}
      groups={[{ key: "plain", label: "", tone: "plain", collapsible: false, defaultExpanded: true, tasks: [task("plain")] }]}
      fieldTasks={[task("field")]} guessedTasks={[task("guess")]}
      limit={10} selectedTaskId={null} highlightedTaskId={null} busyTaskIds={[]}
      listRef={createRef<HTMLDivElement>()} sentinelRef={createRef<HTMLDivElement>()}
      hasMore={false} hiddenCount={0} onLoadMore={() => undefined}
    />);
    expect(captured.cards.map(card => card.task.id)).toEqual(["plain", "field", "guess"]);
    expect(captured.cards.map(card => card.onDropAttachments)).toEqual([onDropAttachments, onDropAttachments, onDropAttachments]);
    expect(captured.cards.map(card => card.attachmentDropBusy)).toEqual([false, true, false]);
    expect(captured.cards.every(card => !card.busy)).toBe(true);
  });

  it("总览透传文件接口，保留独立 Pointer 手柄", () => {
    const onDropAttachments = vi.fn(async (_id: string, _files: File[]) => undefined);
    const extra = { onDropAttachments, attachmentDropBusyTaskIds: ["overview"] };
    renderToStaticMarkup(<WorkspaceOverview {...actions} {...extra}
      tasks={[task("overview")]} columns={["pending", "in-progress"]}
      labels={{ pending: "未开始", "in-progress": "进行中", waiting: "待回复", completed: "已完成", stopped: "已搁置" }}
      now={new Date("2026-10-17T12:00:00+08:00")}
      selectedTaskId={null} highlightedTaskId={null} busyTaskIds={[]} onMove={() => undefined}
    />);
    expect(captured.cards).toHaveLength(1);
    expect(captured.cards[0].onDropAttachments).toBe(onDropAttachments);
    expect(captured.cards[0].attachmentDropBusy).toBe(true);
    const handle = captured.cards[0].dragHandle as ReactElement<{
      onPointerDown: unknown; onDragStart: (event: { preventDefault(): void }) => void;
    }>;
    expect(handle.props.onPointerDown).toBeTypeOf("function");
    const preventDefault = vi.fn();
    handle.props.onDragStart({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
  });
});
