import { describe, expect, it } from "vitest";
import type { TodoTask, TodoStatus } from "../../../contracts/todo";
import { toWorkspaceTask } from "./formalTodoAdapter";
import { createOverviewActionRunner, type OverviewActionController } from "./overviewActions";

const NOW = new Date(2026, 8, 22, 10, 30, 0);

function task(overrides: Partial<TodoTask> = {}): TodoTask {
  return {
    id: "task-1",
    customerName: "城南广告",
    title: "整理报价清单",
    note: "",
    status: "pending",
    receivedAt: new Date(2026, 8, 20, 9, 0, 0).toISOString(),
    dueAt: null,
    reminderAt: null,
    completedAt: null,
    attachmentPaths: [],
    archivedAt: null,
    ...overrides,
  };
}

function fakeController(initial: TodoTask, options: { waitFailure?: boolean; statusFailure?: boolean; archiveFailure?: boolean; restoreFailure?: boolean } = {}) {
  let current = { ...initial };
  const calls: string[] = [];
  const controller: OverviewActionController = {
    async archiveTask(id) {
      calls.push(`archive:${id}`);
      if (options.archiveFailure) return { ok: false, message: "搁置保存失败" };
      current = { ...current, archivedAt: NOW.toISOString(), reminderAt: null, reminderNextAt: null, updatedAt: `${calls.length}` };
      return { ok: true };
    },
    async restoreTask(id) {
      calls.push(`restore:${id}`);
      if (options.restoreFailure) return { ok: false, message: "恢复保存失败" };
      current = { ...current, archivedAt: null, status: "pending", completedAt: null, updatedAt: `${calls.length}` };
      return { ok: true };
    },
    getTaskById(id) {
      return current.id === id ? current : undefined;
    },
    async setTaskStatus(id, status: TodoStatus) {
      calls.push(`status:${id}:${status}`);
      if (options.statusFailure) return { ok: false, message: "状态保存失败" };
      current = {
        ...current,
        status,
        completedAt: status === "completed" ? NOW.toISOString() : null,
        updatedAt: `${calls.length}`,
      };
      return { ok: true };
    },
    async setTaskWaiting(id, waiting) {
      calls.push(`waiting:${id}:${waiting}`);
      if (options.waitFailure) return { ok: false, message: "待回复保存失败" };
      current = { ...current, waitingAt: waiting ? NOW.toISOString() : null, updatedAt: `${calls.length}` };
      return { ok: true };
    },
  };
  return {
    controller,
    calls,
    get current() { return current; },
    setCurrent(next: TodoTask) { current = next; },
  };
}

function view(item: TodoTask) {
  return toWorkspaceTask(item, { now: NOW, archived: Boolean(item.archivedAt) });
}

describe("工作台总览写入动作", () => {
  it("拖入搁置只调用既有归档，恢复回到未开始且不恢复旧提醒", async () => {
    const fake = fakeController(task({ status: "in_progress", reminderAt: NOW.toISOString() }));
    const runner = createOverviewActionRunner(fake.controller);
    const held = await runner.move(view(fake.current), "in-progress", "stopped");
    expect(held).toEqual({ ok: true, text: "这条待办的提醒已取消" });
    expect(fake.calls).toEqual(["archive:task-1"]);
    expect(fake.current.archivedAt).toBeTruthy();
    expect(await runner.move(view(fake.current), "stopped", "pending")).toEqual({ ok: true, noop: false });
    expect(fake.calls).toEqual(["archive:task-1", "restore:task-1"]);
    expect(fake.current.status).toBe("pending");
    expect(fake.current.reminderAt).toBeNull();
  });

  it.each(["pending", "in-progress", "waiting", "completed"] as const)("已搁置拖到%s先恢复再执行目标行为", async (target) => {
    const fake = fakeController(task({ status: "in_progress", archivedAt: NOW.toISOString(), startAt: NOW.toISOString(), attachmentPaths: ["test.pdf"] }));
    const result = await createOverviewActionRunner(fake.controller).move(view(fake.current), "stopped", target);
    expect(result.ok).toBe(true);
    expect(result).toEqual({ ok: true, noop: false });
    expect(fake.calls[0]).toBe("restore:task-1");
    expect(fake.current.archivedAt).toBeNull();
    expect(fake.current.status).toBe(target === "in-progress" ? "in_progress" : target === "completed" ? "completed" : "pending");
    expect(Boolean(fake.current.waitingAt)).toBe(target === "waiting");
    expect(fake.current.attachmentPaths).toEqual(["test.pdf"]);
    expect(fake.current.startAt).toBe(NOW.toISOString());
  });

  it("恢复到活动列会清除保留的待回复标记，保持目标列准确", async () => {
    const fake = fakeController(task({ archivedAt: NOW.toISOString(), waitingAt: NOW.toISOString() }));
    expect((await createOverviewActionRunner(fake.controller).move(view(fake.current), "stopped", "pending")).ok).toBe(true);
    expect(fake.calls).toEqual(["restore:task-1", "waiting:task-1:false"]);
    expect(fake.current.waitingAt).toBeNull();
  });

  it("搁置或恢复保存失败时不执行后续写入，也不假称移动成功", async () => {
    const active = fakeController(task(), { archiveFailure: true });
    expect(await createOverviewActionRunner(active.controller).move(view(active.current), "pending", "stopped"))
      .toMatchObject({ ok: false, message: "搁置保存失败" });
    expect(active.current.archivedAt).toBeNull();
    const held = fakeController(task({ archivedAt: NOW.toISOString() }), { restoreFailure: true });
    expect(await createOverviewActionRunner(held.controller).move(view(held.current), "stopped", "in-progress"))
      .toMatchObject({ ok: false, message: "恢复保存失败" });
    expect(held.calls).toEqual(["restore:task-1"]);
    expect(held.current.archivedAt).toBeTruthy();
  });

  it("恢复成功但目标状态写入失败时保留真实恢复结果并明确报错", async () => {
    const fake = fakeController(task({ archivedAt: NOW.toISOString() }), { statusFailure: true });
    expect(await createOverviewActionRunner(fake.controller).move(view(fake.current), "stopped", "in-progress"))
      .toMatchObject({ ok: false, message: expect.stringContaining("已恢复") });
    expect(fake.current.archivedAt).toBeNull();
    expect(fake.current.status).toBe("pending");
    expect(fake.calls).toEqual(["restore:task-1", "status:task-1:in_progress"]);
  });

  it("完成任务不能直接搁置，过期搁置卡片不会覆盖更新后的任务", async () => {
    const fake = fakeController(task({ status: "completed" }));
    expect((await createOverviewActionRunner(fake.controller).move(view(fake.current), "completed", "stopped")).ok).toBe(false);
    expect(fake.calls).toEqual([]);
    const held = fakeController(task({ archivedAt: NOW.toISOString() }));
    const old = view(held.current);
    held.setCurrent({ ...held.current, title: "刚修改过" });
    expect((await createOverviewActionRunner(held.controller).move(old, "stopped", "pending")).ok).toBe(false);
    expect(held.calls).toEqual([]);
  });
  it("同列落点不写库，完成列不能直接标记待回复", async () => {
    const same = fakeController(task({ status: "pending" }));
    const runner = createOverviewActionRunner(same.controller);
    const pending = view(same.current);

    expect((await runner.move(pending, "pending", "pending")).ok).toBe(true);
    expect(same.calls).toEqual([]);

    const done = fakeController(task({ status: "completed", completedAt: NOW.toISOString() }));
    const doneRunner = createOverviewActionRunner(done.controller);
    const result = await doneRunner.move(view(done.current), "completed", "waiting");
    expect(result).toMatchObject({ ok: false, message: "请先重新打开，再标记待回复" });
    expect(done.calls).toEqual([]);
  });

  it("普通状态移动只写状态，不生成成功提示或附带反向操作", async () => {
    const fake = fakeController(task());
    const runner = createOverviewActionRunner(fake.controller);
    const result = await runner.move(view(fake.current), "pending", "in-progress");

    expect(result).toEqual({ ok: true });
    expect(fake.calls).toEqual(["status:task-1:in_progress"]);
    expect(await runner.move(view(fake.current), "in-progress", "pending")).toEqual({ ok: true });
    expect(fake.calls).toEqual(["status:task-1:in_progress", "status:task-1:pending"]);
  });

  it("完成只写完成状态，不重复清待回复，并明确提醒副作用", async () => {
    const fake = fakeController(task({ status: "in_progress", waitingAt: NOW.toISOString(), reminderAt: NOW.toISOString() }));
    const runner = createOverviewActionRunner(fake.controller);
    const result = await runner.move(view(fake.current), "in-progress", "completed");

    expect(result).toEqual({ ok: true, text: "这条待办的提醒已取消" });
    expect(fake.calls).toEqual(["status:task-1:completed"]);
  });

  it("待回复移到另一个活动状态时先改状态，清标记失败则保留真实第一步", async () => {
    const fake = fakeController(task({ status: "in_progress", waitingAt: NOW.toISOString() }), { waitFailure: true });
    const runner = createOverviewActionRunner(fake.controller);
    const result = await runner.move(view(fake.current), "waiting", "pending");

    expect(result).toMatchObject({ ok: false, message: "进度已改为未开始，待回复标记未取消，请重试" });
    expect(fake.calls).toEqual(["status:task-1:pending", "waiting:task-1:false"]);
    expect(fake.current.status).toBe("pending");
    expect(fake.current.waitingAt).toBeTruthy();
  });

  it("待回复回到原状态只清标记，移到已完成只写完成状态", async () => {
    const sameStatus = fakeController(task({ status: "in_progress", waitingAt: NOW.toISOString() }));
    const sameStatusRunner = createOverviewActionRunner(sameStatus.controller);
    const cleared = await sameStatusRunner.move(view(sameStatus.current), "waiting", "in-progress");
    expect(cleared).toEqual({ ok: true });
    expect(sameStatus.calls).toEqual(["waiting:task-1:false"]);

    const completed = fakeController(task({ status: "in_progress", waitingAt: NOW.toISOString() }));
    const completedRunner = createOverviewActionRunner(completed.controller);
    const finished = await completedRunner.move(view(completed.current), "waiting", "completed");
    expect(finished).toEqual({ ok: true });
    expect(completed.calls).toEqual(["status:task-1:completed"]);
  });

  it("同一任务正在写入时不重复提交", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const fake = fakeController(task());
    const original = fake.controller.setTaskStatus;
    fake.controller.setTaskStatus = async (...args) => {
      const result = original(...args);
      await pending;
      return result;
    };
    const runner = createOverviewActionRunner(fake.controller);
    const first = runner.move(view(fake.current), "pending", "in-progress");
    const second = await runner.move(view(fake.current), "pending", "in-progress");
    expect(second).toMatchObject({ ok: false, message: "这条任务正在保存，请稍候" });
    release();
    await first;
    expect(fake.calls).toEqual(["status:task-1:in_progress"]);
  });

  it("拖动期间任务已被更新时不覆盖新内容", async () => {
    const fake = fakeController(task());
    const runner = createOverviewActionRunner(fake.controller);
    const old = view(fake.current);
    fake.setCurrent({ ...fake.current, title: "用户刚编辑过" });

    expect(await runner.move(old, "pending", "in-progress"))
      .toMatchObject({ ok: false, message: "任务已更新，请直接操作当前任务" });
    expect(fake.calls).toEqual([]);
  });

  it.each([
    ["pending", "waiting", "pending"],
    ["in-progress", "stopped", "in_progress"],
    ["in-progress", "completed", "in_progress"],
    ["completed", "pending", "completed"],
    ["completed", "in-progress", "completed"],
  ] as const)("无提醒的%s到%s成功不显示状态提示", async (from, to, status) => {
    const fake = fakeController(task({ status }));
    expect(await createOverviewActionRunner(fake.controller).move(view(fake.current), from, to))
      .toEqual({ ok: true });
  });

  it("仅剩下一次提醒时完成也提示取消，但普通开始不提示提醒改变", async () => {
    const fake = fakeController(task({ reminderNextAt: NOW.toISOString() }));
    const runner = createOverviewActionRunner(fake.controller);
    expect(await runner.move(view(fake.current), "pending", "in-progress")).toEqual({ ok: true });
    expect(await runner.move(view(fake.current), "in-progress", "completed"))
      .toEqual({ ok: true, text: "这条待办的提醒已取消" });
  });
});
