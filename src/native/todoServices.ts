import type { TodoServices } from "../contracts/todo";

export type InvokeCommand = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

export function nativeError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (typeof error === "string" && error.trim()) return new Error(error);
  return new Error("操作未完成，请稍后重试");
}

export function createTodoServices(invoke: InvokeCommand): TodoServices {
  async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    try { return await invoke<T>(command, args); }
    catch (error) { throw nativeError(error); }
  }
  return {
    getWorkflow:()=>call('pometodo_get_workflow'),
    setWorkflow:(stages,expectedRevision)=>call('pometodo_set_workflow',{stages,expectedRevision}),
    advanceTask:(id,expectedUpdatedAt)=>call('pometodo_advance_task',{id,expectedUpdatedAt}),
    undoTask:(id,expectedUpdatedAt)=>call('pometodo_undo_task',{id,expectedUpdatedAt}),
    moveTaskStage:(id,stageId,expectedUpdatedAt)=>call('pometodo_move_task_stage',{id,stageId,expectedUpdatedAt}),
    listTasks: () => call("pometodo_list_tasks"),
    listArchived: () => call("pometodo_list_archived"),
    createTask: (draft) => call("pometodo_create_task", { draft }),
    updateTask: (id, draft, expectedUpdatedAt) => call("pometodo_update_task", { id, draft, ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }) }),
    appendTaskAttachments: (id, paths) => call("pometodo_append_attachments", { id, paths }),
    setTaskStatus: (id, status, expectedUpdatedAt) => call("pometodo_set_status", { id, status, ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }) }),
    setTaskSteps: (id, steps, completedStepId, expectedUpdatedAt) => call("pometodo_set_steps", { id, steps, completedStepId, expectedUpdatedAt:expectedUpdatedAt ?? null }),
    setTaskUrgent: (id, urgent) => call("pometodo_set_urgent", { id, urgent }),
    setTaskWaiting: (id, waiting) => call("pometodo_set_waiting", { id, waiting }),
    archiveTask: (id) => call("pometodo_archive_task", { id }),
    restoreTask: (id) => call("pometodo_restore_task", { id }),
    deleteTask: (id) => call("pometodo_delete_task", { id }),
    recognizeClipboard: () => call("pometodo_recognize_clipboard"),
    recognizeAttachment: (id: string) => call("pometodo_recognize_attachment", { id }),
    saveClipboardAttachment: () => call("pometodo_save_clipboard_attachment"),
    getAttachmentDataUrl: (path) => call("pometodo_attachment_data_url", { path }),
    importAttachmentFile: (name: string, data: string) => call("pometodo_import_attachment_file", { name, data }),
    getAttachmentMeta: () => call("pometodo_attachment_meta"),
  };
}
