import { describe, expect, it } from "vitest";
import type { TodoDraft, TodoServices, TodoTask } from "../../contracts/todo";
import { createTodoControllerCore } from "./useTodoController";

function makeTask(overrides: Partial<TodoTask> = {}): TodoTask {
  return {
    id: "task-1",
    customerName: "示例客户",
    title: "准备示例文档",
    note: "",
    status: "pending",
    receivedAt: "2026-09-05T09:00:00.000Z",
    dueAt: null,
    urgentAt: null,
    completedAt: null,
    attachmentPaths: [],
    ...overrides,
  };
}

it("总览能从同一个任务定位入口读取搁置任务并恢复", async () => {
  const held = makeTask({ archivedAt: "2026-09-05T10:00:00Z" });
  const core = createTodoControllerCore(makeServices({ listArchived: async () => [held] }));
  await core.loadArchived();
  expect(core.getTaskById(held.id)).toEqual(held);
});

/** 「今日」是按当天算的（加急 / 已逾期 / 今天到期），所以测试里的日期得跟着当天走；
    写成固定日期的话，跑测试那天一过，它就不属于"今天"了。 */
function localDayOffset(days: number, hour = 9): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).toISOString();
}

function makeServices(overrides: Partial<TodoServices> = {}): TodoServices {
  return {
    listTasks: () => Promise.resolve([]),
    listArchived: () => Promise.resolve([]),
    createTask: () => Promise.resolve(makeTask()),
    updateTask: () => Promise.resolve(makeTask()),
    setTaskStatus: () => Promise.resolve(makeTask()),
    setTaskUrgent: () => Promise.resolve(makeTask()),
    setTaskWaiting: () => Promise.resolve(makeTask()),
    archiveTask: () => Promise.resolve(makeTask()),
    restoreTask: () => Promise.resolve(makeTask()),
    deleteTask: () => Promise.resolve(),
    recognizeClipboard: () =>
      Promise.resolve({ kind: "empty", message: "剪贴板没有可用内容" }),
    recognizeAttachment: () =>
      Promise.resolve({ kind: "empty", message: "附件识别未完成" }),
    saveClipboardAttachment: () => Promise.resolve([]),
    getAttachmentDataUrl: () => Promise.resolve("data:image/png;base64,stub"),
    importAttachmentFile: () => Promise.resolve("stub-file.pdf"),
    getAttachmentMeta: () => Promise.resolve({}),
    ...overrides,
  };
}

const sampleDraft: TodoDraft = {
  customerName: "新客户",
  title: "新任务",
  note: "",
  receivedAt: "2026-09-05T00:00:00.000Z",
  dueAt: null,
  attachmentPaths: [],
};

it('业务阶段推进走原生事务并带当前版本，冲突不改任务',async()=>{
 const task=makeTask({status:'in_progress',updatedAt:'version1'}),calls:unknown[]=[];
 const core=createTodoControllerCore(makeServices({listTasks:async()=>[task],advanceTask:async(id,version)=>{calls.push([id,version]);return {...task,updatedAt:'version2',workflow:{stageId:'review',startedAt:null,history:[]}};},undoTask:async()=>{throw new Error('任务已更新');}}));
 await core.loadTasks();expect(await core.runWorkflow(task.id,'advance')).toEqual({ok:true});
 expect(calls).toEqual([[task.id,'version1']]);expect(core.getTaskById(task.id)?.workflow?.stageId).toBe('review');
 expect(await core.runWorkflow(task.id,'undo')).toEqual({ok:false,message:'任务已更新'});expect(core.getTaskById(task.id)?.workflow?.stageId).toBe('review');expect(core.getState().busyTaskIds).toEqual([]);
});

it("快捷更新透传指定版本，过期拒绝保留原任务并释放忙碌",async()=>{
  const previous=makeTask({updatedAt:"2026-10-21T10:00:00Z",note:"同步后的正文",steps:[{id:"s",text:"原步骤",completed:false}],attachmentPaths:["old.png"]});
  const versions:(string|undefined)[]=[];
  const core=createTodoControllerCore(makeServices({listTasks:async()=>[previous],updateTask:async(_id,_draft,expected)=>{
    versions.push(expected);
    if(expected!==previous.updatedAt)throw new Error("任务已更新，请关闭后重试");
    return {...previous,dueAt:"2026-10-22T08:00:00Z"};
  }}));
  await core.loadTasks();
  expect(await core.updateTask(previous.id,sampleDraft,"old-version")).toEqual({ok:false,message:"任务已更新，请关闭后重试"});
  expect(core.getTaskById(previous.id)).toEqual(previous);
  expect(core.getState().saving).toBe(false);expect(core.getState().busyTaskIds).toEqual([]);
  expect(await core.updateTask(previous.id,sampleDraft,previous.updatedAt)).toEqual({ok:true});
  expect(versions).toEqual(["old-version",previous.updatedAt]);
});

it("带版本状态撤销透传原版本，冲突保留任务",async()=>{
  const previous=makeTask({status:"completed",updatedAt:"latest-version"});
  const versions:(string|undefined)[]=[];
  const core=createTodoControllerCore(makeServices({listTasks:async()=>[previous],setTaskStatus:async(_id,status,expected)=>{
    versions.push(expected);if(expected!==previous.updatedAt)throw new Error("任务已更新，请关闭后重试");return {...previous,status};
  }}));
  await core.loadTasks();
  expect(await core.setTaskStatus(previous.id,"pending","old-version")).toEqual({ok:false,message:"任务已更新，请关闭后重试"});
  expect(core.getTaskById(previous.id)).toEqual(previous);expect(core.getState().busyTaskIds).toEqual([]);
  expect(await core.setTaskStatus(previous.id,"pending",previous.updatedAt)).toEqual({ok:true});
  expect(versions).toEqual(["old-version","latest-version"]);
});

it("追加附件使用窄接口返回的最新任务，并阻止同卡重复写入", async () => {
  const previous=makeTask();
  let release!:(task:TodoTask)=>void;
  let calls=0;
  const core=createTodoControllerCore(makeServices({
    listTasks:async()=>[previous],
    updateTask:async()=>{throw new Error("不能整体更新任务");},
    appendTaskAttachments:async(id,paths)=>{calls++;expect(id).toBe(previous.id);expect(paths).toEqual(["new.pdf"]);return new Promise(resolve=>{release=resolve;});},
  }));
  await core.loadTasks();
  const pending=core.appendTaskAttachments(previous.id,["new.pdf"]);
  expect(core.getState().busyTaskIds).toContain(previous.id);
  expect((await core.appendTaskAttachments(previous.id,["new.pdf"])).ok).toBe(false);
  const latest=makeTask({title:"导入期间更新的标题",attachmentPaths:["old.png","new.pdf"]});
  release(latest);
  expect(await pending).toEqual({ok:true});
  expect(calls).toBe(1);
  expect(core.getTaskById(previous.id)).toEqual(latest);
  expect(core.getState().busyTaskIds).toEqual([]);
});

it("附件追加失败保留已有任务，不回退到整体更新", async()=>{
  const previous=makeTask({attachmentPaths:["old.png"]});
  const core=createTodoControllerCore(makeServices({listTasks:async()=>[previous],appendTaskAttachments:async()=>{throw new Error("目标任务已删除");}}));
  await core.loadTasks();
  expect(await core.appendTaskAttachments(previous.id,["new.pdf"])).toEqual({ok:false,message:"目标任务已删除"});
  expect(core.getTaskById(previous.id)).toEqual(previous);
  expect(core.getState().busyTaskIds).toEqual([]);
});

it("附件导入期间任务被搁置，返回记录只留在最新状态列表",async()=>{
  const previous=makeTask();
  const archived=makeTask({archivedAt:"2026-10-17T00:00:00Z",attachmentPaths:["new.pdf"]});
  const core=createTodoControllerCore(makeServices({listTasks:async()=>[previous],appendTaskAttachments:async()=>archived}));
  await core.loadTasks();
  expect(await core.appendTaskAttachments(previous.id,["new.pdf"])).toEqual({ok:true});
  expect(core.getState().tasks).toEqual([]);
  expect(core.getState().archivedTasks).toEqual([archived]);
});

it("步骤保存失败保留任务，成功自动完成复用完成反馈", async () => {
  const previous = makeTask({status:"in_progress",updatedAt:"2026-10-15T01:00:00Z"});
  const actions: string[] = [];
  let fail = true;
  const services = makeServices({listTasks:async()=>[previous]});
  Object.assign(services, {setTaskSteps:async()=>{
    if (fail) throw new Error("磁盘写入失败");
    return makeTask({status:"completed",completedAt:new Date().toISOString()});
  }});
  const core = createTodoControllerCore(services, action=>actions.push(action));
  await core.loadTasks();
  expect(await core.setTaskSteps(previous.id, [], null)).toEqual({ok:false,message:"磁盘写入失败"});
  expect(core.getTaskById(previous.id)).toEqual(previous);
  expect(actions).toEqual([]);
  fail = false;
  expect(await core.setTaskSteps(previous.id, [], null)).toEqual({ok:true});
  expect(core.getTaskById(previous.id)?.status).toBe("completed");
  expect(actions).toHaveLength(1);
});

describe("todo controller core", () => {
  it("全局搜索包含各状态和搁置任务，清空后恢复原状态列表", async () => {
    const tasks = ["pending", "in_progress", "completed"].map((status) => makeTask({ id: status, status: status as TodoTask["status"], title: "跨状态样本" }));
    const held = makeTask({ id: "held", title: "跨状态样本", archivedAt: "2026-01-01T00:00:00Z" });
    const core = createTodoControllerCore(makeServices({ listTasks: async () => tasks, listArchived: async () => [held] }));
    await core.loadTasks();
    await core.loadArchived();
    core.setStatus("completed");
    core.setSearch("跨状态样本");
    expect(core.getState().visibleTasks.map(t => t.id).sort()).toEqual(["completed", "held", "in_progress", "pending"]);
    core.setSearch("");
    expect(core.getState().visibleTasks.map(t => t.id)).toEqual(["completed"]);
  });

  it("任务操作仅在保存成功后回执，刷新、重复状态和失败不回执", async () => {
    const actions: string[] = [];
    const core = createTodoControllerCore(makeServices({
      listTasks: async () => [makeTask()],
      setTaskStatus: async (_id, status) => makeTask({ status }),
      setTaskWaiting: async (_id, waiting) => makeTask({ waitingAt: waiting ? "2026-09-29T09:00:00Z" : null }),
    }), action => actions.push(action));
    await core.loadTasks();
    expect(actions).toEqual([]);
    await core.setTaskStatus("task-1", "in_progress");
    await core.setTaskStatus("task-1", "in_progress");
    await core.setTaskStatus("task-1", "completed");
    await core.setTaskStatus("task-1", "pending");
    await core.setTaskWaiting("task-1", true);
    await core.setTaskWaiting("task-1", true);
    await core.archiveTask("task-1");
    await core.restoreTask("task-1");
    expect(actions).toEqual(["start", "complete", "reopen", "waiting", "hold", "restore"]);
    const failed = createTodoControllerCore(makeServices({
      setTaskStatus: async () => { throw new Error("保存失败"); },
    }), action => actions.push(action));
    await failed.setTaskStatus("task-1", "completed");
    expect(actions).toHaveLength(6);
  });

  it("最后一件今日任务只发一次庆祝，重新打开再完成可再次庆祝", async () => {
    const actions: string[] = [];
    const today = makeTask({ dueAt: localDayOffset(0) });
    const core = createTodoControllerCore(makeServices({
      listTasks: async () => [today],
      setTaskStatus: async (_id, status) => ({ ...today, status }),
    }), action => actions.push(action));
    await core.loadTasks();
    await core.setTaskStatus(today.id, "completed");
    await core.setTaskStatus(today.id, "completed");
    await core.setTaskStatus(today.id, "pending");
    await core.setTaskStatus(today.id, "completed");
    expect(actions).toEqual(["today-complete", "reopen", "today-complete"]);
  });

  it("searches all statuses and restores the original filter when cleared", async () => {
    const tasks = [
      makeTask({ id: "pending", title: "星河展板", dueAt: "2099-01-01T00:00:00Z" }),
      makeTask({ id: "working", status: "in_progress", title: "确认展板", dueAt: localDayOffset(0) }),
      makeTask({ id: "done", status: "completed", note: "展板发票" }),
      makeTask({ id: "other", title: "其他事项", dueAt: localDayOffset(-3) }),
    ];
    const core = createTodoControllerCore(makeServices({ listTasks: async () => tasks }));
    await core.loadTasks();
    core.setSearch("展板");
    expect(core.getState().visibleTasks.map(t => t.id).sort()).toEqual(["done", "pending", "working"]);
    expect(core.getState().counts.pending).toBe(2);
    core.setSearch("未出现的关键字");
    expect(core.getState().visibleTasks).toEqual([]);
    core.setSearch("");
    expect(core.getState().status).toBe("today");
    expect(core.getState().visibleTasks.map(t => t.id).sort()).toEqual(["other", "working"]);
  });
  it.each(["create", "update", "status", "urgent", "delete"] as const)(
    "preserves a successful %s when an earlier list response arrives late",
    async (operation) => {
      let release!: (tasks: TodoTask[]) => void;
      const oldTask = makeTask();
      const saved = makeTask({ title: "已经保存的新内容", status: "in_progress" });
      const core = createTodoControllerCore(makeServices({
        listTasks: () => new Promise((resolve) => { release = resolve; }),
        createTask: () => Promise.resolve(saved),
        updateTask: () => Promise.resolve(saved),
        setTaskStatus: () => Promise.resolve(saved),
        setTaskUrgent: () => Promise.resolve(saved),
      }));
      const loading = core.loadTasks();
      if (operation === "create") await core.createTask(sampleDraft);
      if (operation === "update") await core.updateTask(oldTask.id, sampleDraft);
      if (operation === "status") await core.setTaskStatus(oldTask.id, "in_progress");
      if (operation === "urgent") await core.setTaskUrgent(oldTask.id, true);
      if (operation === "delete") await core.deleteTask(oldTask.id);
      const untouched = makeTask({ id: "existing-2" });
      release([...(operation === "create" ? [] : [oldTask]), untouched]);
      await loading;
      expect(core.getState().tasks.find((task) => task.id === oldTask.id))
        .toEqual(operation === "delete" ? undefined : saved);
      expect(core.getState().tasks).toContainEqual(untouched);
      expect(core.getState().loading).toBe(false);
    },
  );

  it("rejects status and deletion while the same task is being edited", async () => {
    let release!: (task: TodoTask) => void;
    const core = createTodoControllerCore(makeServices({
      updateTask: () => new Promise((resolve) => { release = resolve; }),
    }));
    const writing = core.updateTask("task-1", sampleDraft);
    expect(await core.setTaskStatus("task-1", "completed")).toMatchObject({ ok: false });
    expect(await core.deleteTask("task-1")).toMatchObject({ ok: false });
    release(makeTask());
    expect(await writing).toEqual({ ok: true });
    expect(core.getState().busyTaskIds).toEqual([]);
  });

  it("loads tasks once and derives today filter with counts", async () => {
    const tasks = [
      makeTask({ id: "1", status: "pending", dueAt: localDayOffset(-1) }),
      makeTask({ id: "2", status: "in_progress", dueAt: localDayOffset(0) }),
      makeTask({ id: "3", status: "completed", completedAt: "2026-09-05T10:00:00.000Z" }),
    ];
    const core = createTodoControllerCore(makeServices({ listTasks: () => Promise.resolve(tasks) }));

    await core.loadTasks();

    const state = core.getState();
    expect(state.loading).toBe(false);
    expect(state.loadError).toBeNull();
    expect(state.tasks).toHaveLength(3);
    expect(state.counts.completed).toBe(1);
    expect(state.visibleTasks.map((task) => task.id)).toEqual(["1", "2"]);
  });

  it("surfaces list loading failures instead of swallowing them", async () => {
    const core = createTodoControllerCore(
      makeServices({ listTasks: () => Promise.reject(new Error("数据库打不开")) }),
    );

    await core.loadTasks();

    const state = core.getState();
    expect(state.loading).toBe(false);
    expect(state.loadError).toBe("数据库打不开");
  });

  it("creates a task with the saved result and reports success", async () => {
    const actions:string[]=[];
    const saved = makeTask({ id: "new-1", title: "新任务" });
    const core = createTodoControllerCore(
      makeServices({ createTask: () => Promise.resolve(saved) }),action=>actions.push(action),
    );
    await core.loadTasks();

    const result = await core.createTask(sampleDraft);

    expect(result).toEqual({ ok: true });
    expect(core.getState().tasks.map((task) => task.id)).toContain("new-1");
    expect(core.getState().saving).toBe(false);
    expect(actions).toEqual(['create']);
  });

  it("keeps the list unchanged and reports the message when saving fails", async () => {
    const actions:string[]=[];
    const core = createTodoControllerCore(
      makeServices({
        listTasks: () => Promise.resolve([makeTask({ id: "1" })]),
        createTask: () => Promise.reject(new Error("磁盘已满")),
      }),action=>actions.push(action),
    );
    await core.loadTasks();

    const result = await core.createTask(sampleDraft);

    expect(result).toEqual({ ok: false, message: "磁盘已满" });
    expect(core.getState().tasks.map((task) => task.id)).toEqual(["1"]);
    expect(core.getState().saving).toBe(false);
    expect(actions).toEqual([]);
  });

  it("does not turn a committed create into a failed save when bubble feedback fails",async()=>{
    const core=createTodoControllerCore(makeServices(),()=>{throw new Error('feedback only');});
    expect(await core.createTask(sampleDraft)).toEqual({ok:true});
    expect(core.getState().tasks).toHaveLength(1);
  });

  it("reports only completion for an explicitly completed new task",async()=>{
    const actions:string[]=[];const core=createTodoControllerCore(makeServices({createTask:async()=>makeTask({status:'completed'})}),action=>actions.push(action));
    expect(await core.createTask(sampleDraft)).toEqual({ok:true});expect(actions).toEqual(['complete']);
  });

  it("rejects duplicate submits while a save is pending", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const core = createTodoControllerCore(
      makeServices({ createTask: () => gate.then(() => makeTask({ id: "new-1" })) }),
    );
    await core.loadTasks();

    const first = core.createTask(sampleDraft);
    const second = await core.createTask(sampleDraft);
    expect(second).toEqual({ ok: false, message: expect.stringContaining("请稍候") });
    release();
    await first;

    expect(core.getState().tasks).toHaveLength(1);
  });

  it.each(["create", "update"] as const)("does not start recognition while %s is saving the draft", async (operation) => {
    let release!: (task: TodoTask) => void;
    let recognitionCalls = 0;
    const pending = () => new Promise<TodoTask>((resolve) => { release = resolve; });
    const core = createTodoControllerCore(makeServices({
      createTask: pending,
      updateTask: pending,
      recognizeClipboard: async () => { recognitionCalls += 1; return { kind: "ai", draft: { title: "不应覆盖正在保存的草稿" } }; },
    }));
    const saving = operation === "create" ? core.createTask(sampleDraft) : core.updateTask("task-1", sampleDraft);
    try {
      expect(await core.recognizeClipboard()).toBeNull();
      expect(recognitionCalls).toBe(0);
      expect(core.getState().recognizing).toBe(false);
    } finally {
      release(makeTask());
      await saving;
    }
  });

  it.each(["create", "update"] as const)("rejects %s while recognition is still filling the draft", async (operation) => {
    let release!: () => void;
    let writes = 0;
    const save = async () => { writes += 1; return makeTask(); };
    const core = createTodoControllerCore(makeServices({
      createTask: save,
      updateTask: save,
      recognizeClipboard: () => new Promise((resolve) => { release = () => resolve({ kind: "ai", draft: { title: "识别完成后待核对" } }); }),
    }));
    const recognizing = core.recognizeClipboard();
    try {
      const result = operation === "create" ? await core.createTask(sampleDraft) : await core.updateTask("task-1", sampleDraft);
      expect(result).toMatchObject({ ok: false });
      expect(writes).toBe(0);
      expect(core.getState().saving).toBe(false);
    } finally {
      release();
      await recognizing;
    }
    const retry = operation === "create" ? await core.createTask(sampleDraft) : await core.updateTask("task-1", sampleDraft);
    expect(retry).toEqual({ ok: true });
    expect(writes).toBe(1);
  });

  it("replaces the task with the returned status after setTaskStatus", async () => {
    const updated = makeTask({ id: "1", status: "in_progress" });
    const core = createTodoControllerCore(
      makeServices({
        listTasks: () => Promise.resolve([makeTask({ id: "1" })]),
        setTaskStatus: () => Promise.resolve(updated),
      }),
    );
    await core.loadTasks();

    const result = await core.setTaskStatus("1", "in_progress");

    expect(result).toEqual({ ok: true });
    expect(core.getState().tasks[0].status).toBe("in_progress");
    expect(core.getState().busyTaskIds).toEqual([]);
  });

  it("keeps the task and reports the message when deletion fails", async () => {
    const core = createTodoControllerCore(
      makeServices({
        listTasks: () => Promise.resolve([makeTask({ id: "1" })]),
        deleteTask: () => Promise.reject(new Error("删除被拒绝")),
      }),
    );
    await core.loadTasks();

    const result = await core.deleteTask("1");

    expect(result).toEqual({ ok: false, message: "删除被拒绝" });
    expect(core.getState().tasks.map((task) => task.id)).toEqual(["1"]);
    expect(core.getState().deletingTaskId).toBeNull();
  });

  it("removes the task only after deletion succeeds", async () => {
    const core = createTodoControllerCore(
      makeServices({
        listTasks: () => Promise.resolve([makeTask({ id: "1" }), makeTask({ id: "2" })]),
      }),
    );
    await core.loadTasks();

    const result = await core.deleteTask("1");

    expect(result).toEqual({ ok: true });
    expect(core.getState().tasks.map((task) => task.id)).toEqual(["2"]);
  });

  it("returns the AI outcome for successful recognition", async () => {
    const draft = { customerName: "识别客户", title: "识别任务" };
    const core = createTodoControllerCore(
      makeServices({ recognizeClipboard: () => Promise.resolve({ kind: "ai", draft }) }),
    );

    const outcome = await core.recognizeClipboard();

    expect(outcome).toEqual({ kind: "ai", draft });
    expect(core.getState().recognizing).toBe(false);
  });

  it("reports empty clipboard content without turning it into an AI success", async () => {
    const core = createTodoControllerCore(
      makeServices({
        recognizeClipboard: () => Promise.resolve({ kind: "empty", message: "没有可用内容" }),
      }),
    );

    const outcome = await core.recognizeClipboard();

    expect(outcome).toEqual({ kind: "empty", message: "没有可用内容" });
  });

  it("preserves date warnings returned with an AI draft", async () => {
    const result = { kind: "ai" as const, draft: { title: "虚构任务", dueAt: null }, message: "交付日期未确定，请核对" };
    const core = createTodoControllerCore(makeServices({ recognizeClipboard: async () => result }));
    expect(await core.recognizeClipboard()).toEqual(result);
  });

  it("保留服务失败标记和截图草稿，不把失败改成读取完成", async () => {
    const result = { kind: "local" as const, draft: { attachmentPaths: ["synthetic-image"] }, message: "智能整理服务暂不可用，可稍后重试或手动填写", failure: true };
    const core = createTodoControllerCore(makeServices({
      recognizeClipboard: async () => result,
      recognizeAttachment: async () => result,
    }));
    expect(await core.recognizeClipboard()).toEqual(result);
    expect(await core.recognizeAttachment("synthetic-image")).toEqual(result);
    expect(core.getState().recognizing).toBe(false);
  });

  it("turns recognition exceptions into a readable error outcome", async () => {
    const core = createTodoControllerCore(
      makeServices({ recognizeClipboard: () => Promise.reject(new Error("AI 服务超时")) }),
    );

    const outcome = await core.recognizeClipboard();

    expect(outcome).toEqual({ kind: "error", message: "AI 服务超时" });
  });

  it("ignores recognition triggered while one is running", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const core = createTodoControllerCore(
      makeServices({
        recognizeClipboard: () => gate.then(() => ({ kind: "ai" as const, draft: {} })),
      }),
    );

    const first = core.recognizeClipboard();
    expect(await core.recognizeClipboard()).toBeNull();
    release();
    await first;
  });

  it("returns an empty attachment list as ok without an attachment", async () => {
    const core = createTodoControllerCore(makeServices());

    const result = await core.saveClipboardAttachment();

    expect(result).toEqual({ ok: true, paths: [] });
  });

  it("filters visible tasks by search across customer, title and note", async () => {
    const tasks = [
      makeTask({ id: "customer-hit", customerName: "李老板" }),
      makeTask({ id: "title-hit", title: "门头尺寸确认" }),
      makeTask({ id: "note-hit", note: "周四送到会馆" }),
      makeTask({ id: "miss", customerName: "王老师", title: "其他", note: "" }),
    ];
    const core = createTodoControllerCore(makeServices({ listTasks: () => Promise.resolve(tasks) }));
    await core.loadTasks();

    core.setSearch("会馆");
    expect(core.getState().visibleTasks.map((task) => task.id)).toEqual(["note-hit"]);

    core.setSearch("老板");
    expect(core.getState().visibleTasks.map((task) => task.id)).toEqual(["customer-hit"]);

    core.setSearch("");
    core.setStatus("completed");
    expect(core.getState().visibleTasks).toEqual([]);

    core.setStatus("pending");
    core.setSearch("");
    expect(core.getState().visibleTasks).toHaveLength(4);
  });

  it("locates an existing task by refreshing the list once", async () => {
    let calls = 0;
    const core = createTodoControllerCore(
      makeServices({
        listTasks: () => {
          calls += 1;
          return Promise.resolve(calls === 1 ? [] : [makeTask({ id: "late-arrival" })]);
        },
      }),
    );
    await core.loadTasks();

    const found = await core.ensureTask("late-arrival");

    expect(found?.id).toBe("late-arrival");
    expect(calls).toBe(2);
  });
});

describe("todo archive controller", () => {
  it("搁置读取失败保留已有卡片并记录错误，重新读取成功后清除错误", async () => {
    const held = makeTask({ archivedAt: "2026-09-05T10:00:00Z" });
    let fail = false;
    const core = createTodoControllerCore(makeServices({ listArchived: async () => {
      if (fail) throw new Error("读取失败");
      return [held];
    } }));
    await core.loadArchived();
    fail = true;
    await core.loadArchived();
    expect(core.getState().archivedTasks).toEqual([held]);
    expect(core.getState().archivedLoadError).toContain("读取失败");
    fail = false;
    await core.loadArchived();
    expect(core.getState().archivedLoadError).toBeNull();
  });
  it.each(["update", "delete"])("搁置任务%s同步维护双池，加载中的旧搁置快照不能覆盖写入", async (operation) => {
    const held = makeTask({ title: "旧内容", archivedAt: "2026-09-05T10:00:00Z" });
    const saved = { ...held, title: "新内容" };
    let reads = 0;
    let release!: (tasks: TodoTask[]) => void;
    const core = createTodoControllerCore(makeServices({
      listArchived: () => ++reads === 1 ? Promise.resolve([held]) : new Promise((resolve) => { release = resolve; }),
      updateTask: async () => saved,
    }));
    await core.loadArchived();
    const loading = core.loadArchived();
    const result = operation === "update" ? await core.updateTask(held.id, sampleDraft) : await core.deleteTask(held.id);
    expect(result.ok).toBe(true);
    expect(core.getState().tasks).toEqual([]);
    expect(core.getState().archivedTasks).toEqual(operation === "update" ? [saved] : []);
    release([held]);
    await loading;
    expect(core.getState().archivedTasks).toEqual(operation === "update" ? [saved] : []);
  });
  it("hides the archived task from the list and shows it in archivedTasks", async () => {
    const archived = makeTask({ id: "to-archive", archivedAt: "2026-09-10T02:00:00.000Z" });
    const core = createTodoControllerCore(makeServices({
      listTasks: async () => [makeTask({ id: "keep" })],
      archiveTask: async () => archived,
    }));
    await core.loadTasks();
    expect(core.getState().tasks.map(task => task.id)).toEqual(["keep"]);

    const result = await core.archiveTask("to-archive");

    expect(result).toEqual({ ok: true });
    expect(core.getState().tasks.map(task => task.id)).toEqual(["keep"]);
    expect(core.getState().archivedTasks.map(task => task.id)).toEqual(["to-archive"]);
  });

  it("restores the task to pending and updates both lists", async () => {
    const restored = makeTask({ id: "restored", status: "pending" });
    const core = createTodoControllerCore(makeServices({
      listTasks: async () => [],
      listArchived: async () => [makeTask({ id: "restored", archivedAt: "2026-09-10T02:00:00.000Z" })],
      restoreTask: async () => restored,
    }));
    await core.loadTasks();
    await core.loadArchived();
    expect(core.getState().archivedTasks).toHaveLength(1);

    const result = await core.restoreTask("restored");

    expect(result).toEqual({ ok: true });
    expect(core.getState().archivedTasks).toEqual([]);
    expect(core.getState().tasks.map(task => task.id)).toEqual(["restored"]);
    expect(core.getState().counts.pending).toBe(1);
  });

  it("keeps archivedTasks unchanged when archive or restore fails", async () => {
    const core = createTodoControllerCore(makeServices({
      archiveTask: async () => { throw new Error("磁盘已满"); },
      restoreTask: async () => { throw new Error("任务不存在"); },
    }));
    await core.loadArchived();

    const failedArchive = await core.archiveTask("missing");
    const failedRestore = await core.restoreTask("missing");

    expect(failedArchive).toMatchObject({ ok: false, message: "磁盘已满" });
    expect(failedRestore).toMatchObject({ ok: false, message: "任务不存在" });
    expect(core.getState().busyTaskIds).toEqual([]);
  });

  it("loads archived tasks but does not let a stale load overwrite a write", async () => {
    let releaseArchived!: (rows: TodoTask[]) => void;
    const core = createTodoControllerCore(makeServices({
      listArchived: () => new Promise(resolve => { releaseArchived = resolve; }),
      restoreTask: async () => makeTask({ id: "restored", status: "pending" }),
    }));
    const loading = core.loadArchived();
    const restoring = core.restoreTask("restored");
    await restoring;
    releaseArchived([makeTask({ id: "restored", archivedAt: "2026-09-10T02:00:00.000Z" })]);
    await loading;

    expect(core.getState().archivedTasks).toEqual([]);
    expect(core.getState().tasks.map(task => task.id)).toEqual(["restored"]);
  });
});
