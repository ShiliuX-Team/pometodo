import { describe, expect, it } from "vitest";
import type { RepeatRule, TodoServices, TodoTask } from "../../contracts/todo";
import { createTodoControllerCore } from "./useTodoController";

const rule: RepeatRule = { unit: "day", interval: 1, anchor: "2026-10-17", weekdays: [5], monthDay: 17, until: null, mode: "fixed" };
function task(overrides: Partial<TodoTask> = {}): TodoTask {
  return { id: "parent", title: "隔离重复任务", customerName: "", note: "", status: "pending", receivedAt: "2026-10-17T00:00:00Z", dueAt: "2026-10-17T08:00:00Z", completedAt: null, urgentAt: null, attachmentPaths: [], repeat: rule, ...overrides };
}
function services(overrides: Partial<TodoServices>): TodoServices {
  return { listTasks: async () => [], listArchived: async () => [], createTask: async () => task(), updateTask: async () => task(), setTaskStatus: async () => task(), setTaskUrgent: async () => task(), setTaskWaiting: async () => task(), archiveTask: async () => task(), restoreTask: async () => task(), deleteTask: async () => {}, recognizeClipboard: async () => ({ kind: "empty", message: "" }), recognizeAttachment: async () => ({ kind: "empty", message: "" }), saveClipboardAttachment: async () => [], getAttachmentDataUrl: async () => "", importAttachmentFile: async () => "", getAttachmentMeta: async () => ({}), ...overrides };
}

describe("重复任务原子写入后的界面结果", () => {
  it("完成立即显示下次，撤回移除尚未改动的下次", async () => {
    let rows = [task()];
    const core = createTodoControllerCore(services({
      listTasks: async () => structuredClone(rows),
      setTaskStatus: async (_id, status) => {
        const parent = task({ status, completedAt: status === "completed" ? "2026-10-17T09:00:00Z" : null });
        rows = status === "completed" ? [parent, task({ id: "child", repeatSourceId: "parent", dueAt: "2026-10-18T08:00:00Z" })] : [parent];
        return parent;
      },
    }));
    await core.loadTasks();
    expect(await core.setTaskStatus("parent", "completed")).toEqual({ ok: true });
    expect(core.getState().tasks.map(row => row.id)).toEqual(["parent", "child"]);
    expect(await core.setTaskStatus("parent", "pending")).toEqual({ ok: true });
    expect(core.getState().tasks.map(row => row.id)).toEqual(["parent"]);
  });

  it("步骤勾选完成也读取同事务生成的下次", async () => {
    let rows = [task()];
    const core = createTodoControllerCore(services({
      listTasks: async () => structuredClone(rows),
      setTaskSteps: async () => {
        const parent = task({ status: "completed" });
        rows = [parent, task({ id: "child", repeatSourceId: "parent" })];
        return parent;
      },
    }));
    await core.loadTasks();
    expect(await core.setTaskSteps("parent", [], "last")).toEqual({ ok: true });
    expect(core.getTaskById("child")?.repeatSourceId).toBe("parent");
  });

  it("后续列表读取失败不把已完成的写入变成保存失败", async () => {
    let reads = 0;
    const core = createTodoControllerCore(services({
      listTasks: async () => { if (++reads > 1) throw new Error("读取暂时失败"); return [task()]; },
      setTaskStatus: async () => task({ status: "completed" }),
    }));
    await core.loadTasks();
    expect(await core.setTaskStatus("parent", "completed")).toEqual({ ok: true });
    expect(core.getTaskById("parent")?.status).toBe("completed");
    expect(core.getState().loadError).toContain("读取暂时失败");
  });
});
