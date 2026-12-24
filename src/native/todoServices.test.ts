import { describe, expect, it } from "vitest";
import { createTodoServices, type InvokeCommand } from "./todoServices";
import type { TodoDraft, TodoTask } from "../contracts/todo";

const draft: TodoDraft = { customerName: "示例客户", title: "示例任务", note: "", receivedAt: "2026-09-06T09:00:00+08:00", dueAt: null, attachmentPaths: [] };
const task: TodoTask = { ...draft, id: "test-id", status: "pending", completedAt: null };

describe("真实宿主服务适配", () => {
  it("浮球撤销状态仅指定时透传版本，普通状态操作参数不变",async()=>{
    const calls:unknown[]=[];
    const service=createTodoServices(async<T>(_command:string,args?:Record<string,unknown>)=>{calls.push(args);return task as T;});
    await service.setTaskStatus(task.id,"pending","latest-version");
    await service.setTaskStatus(task.id,"completed");
    expect(calls).toEqual([{id:task.id,status:"pending",expectedUpdatedAt:"latest-version"},{id:task.id,status:"completed"}]);
  });
  it("快捷字段更新仅在指定时透传任务版本，旧编辑保存参数保持不变",async()=>{
    const calls:unknown[]=[];
    const service=createTodoServices(async<T>(_command:string,args?:Record<string,unknown>)=>{calls.push(args);return task as T;});
    await service.updateTask(task.id,draft,"2026-10-21T10:00:00Z");
    await service.updateTask(task.id,draft);
    expect(calls).toEqual([{id:task.id,draft,expectedUpdatedAt:"2026-10-21T10:00:00Z"},{id:task.id,draft}]);
  });
  it("卡片附件只向原子追加命令发送任务编号和附件编号", async () => {
    const calls: { command: string; args?: Record<string, unknown> }[] = [];
    const invoke: InvokeCommand = async <T>(command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      return task as T;
    };
    const saved = await createTodoServices(invoke).appendTaskAttachments!("test-id", ["opaque.pdf"]);
    expect(saved).toEqual(task);
    expect(calls).toEqual([{ command: "pometodo_append_attachments", args: { id: "test-id", paths: ["opaque.pdf"] } }]);
  });

  it("原子追加附件失败保留原生原因且不改用整条任务更新", async () => {
    const commands: string[] = [];
    const invoke: InvokeCommand = async (command: string) => { commands.push(command); throw "这条待办不存在或已删除"; };
    await expect(createTodoServices(invoke).appendTaskAttachments!("missing", ["opaque.pdf"]))
      .rejects.toThrow("这条待办不存在或已删除");
    expect(commands).toEqual(["pometodo_append_attachments"]);
  });

  it("重复规则对象与明确取消原样交给原生命令", async () => {
    const payloads: unknown[] = [];
    const invoke: InvokeCommand = async <T>(_command: string, args?: Record<string, unknown>) => { payloads.push(args?.draft); return task as T; };
    const service = createTodoServices(invoke);
    const repeated: TodoDraft = { ...draft, dueAt: "2026-10-31T08:00:00Z", repeat: { unit: "month", interval: 1, anchor: "2026-10-31", weekdays: [5], monthDay: 31, until: null, mode: "fixed" } };
    await service.createTask(repeated);
    await service.updateTask("test-id", { ...repeated, repeat: null });
    expect(payloads).toEqual([repeated, { ...repeated, repeat: null }]);
  });
  it("将空日期原样交给存储，返回原生保存结果而不重复加载", async () => {
    const calls: { command: string; args?: Record<string, unknown> }[] = [];
    const invoke: InvokeCommand = async <T>(command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      return task as T;
    };
    const saved = await createTodoServices(invoke).createTask(draft);
    expect(saved).toEqual(task);
    expect(calls).toEqual([{ command: "pometodo_create_task", args: { draft } }]);
  });

  it("把 Tauri 的字符串失败变成 Error，保留可读原因并且不重试", async () => {
    let attempts = 0;
    const invoke: InvokeCommand = async () => { attempts += 1; throw "磁盘空间不足"; };
    await expect(createTodoServices(invoke).createTask(draft)).rejects.toThrow("磁盘空间不足");
    expect(attempts).toBe(1);
  });

  it("保留 local 与 empty 识别结果，不冒充 AI 成功", async () => {
    const local = { kind: "local", draft: { note: "虚构原文" }, message: "已读取文字" };
    const localInvoke: InvokeCommand = async <T>() => local as T;
    expect(await createTodoServices(localInvoke).recognizeClipboard()).toEqual(local);
    const empty = { kind: "empty", message: "剪贴板没有内容" };
    const emptyInvoke: InvokeCommand = async <T>() => empty as T;
    expect(await createTodoServices(emptyInvoke).recognizeClipboard()).toEqual(empty);
  });

  it("所有状态和附件操作都通过 PomeTodo 自己的命令", async () => {
    const calls: string[] = [];
    const invoke: InvokeCommand = async <T>(command: string) => { calls.push(command); return undefined as T; };
    const service = createTodoServices(invoke);
    await service.listTasks();
    await service.updateTask("test-id", draft);
    await service.setTaskStatus("test-id", "completed");
    await service.setTaskUrgent("test-id", true);
    await service.deleteTask("test-id");
    await service.saveClipboardAttachment();
    await service.getAttachmentDataUrl("opaque.png");
    expect(calls).toEqual([
      "pometodo_list_tasks", "pometodo_update_task", "pometodo_set_status", "pometodo_set_urgent",
      "pometodo_delete_task", "pometodo_save_clipboard_attachment", "pometodo_attachment_data_url",
    ]);
  });

  it("归档、恢复与归档列表都调用独立命令", async () => {
    const calls: string[] = [];
    const invoke: InvokeCommand = async <T>(command: string) => { calls.push(command); return task as T; };
    const service = createTodoServices(invoke);
    await service.listArchived();
    await service.archiveTask("test-id");
    await service.restoreTask("test-id");
    expect(calls).toEqual([
      "pometodo_list_archived", "pometodo_archive_task", "pometodo_restore_task",
    ]);
  });
});
