/**
 * 待办控制器：列表加载、搜索筛选、写入与剪贴板调用的状态管理。
 * 核心状态机不依赖 React，可在测试中注入成功/失败的假服务直接驱动；
 * hook 层通过 useSyncExternalStore 订阅，服务失败以结果返回给界面提示，
 * 不吞掉错误，也不在成功写入后把重新加载失败当作保存失败。
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { completionAction } from "../../app/xiaoqi/completion";
import type {
  AttachmentMeta,
  TodoDraft,
  TodoFilter,
  TodoRecognitionDraft,
  TodoServices,
  TodoStatus,
  TodoStatusCounts,
  TodoTask,
  TodoStep,
} from "../../contracts/todo";
import {
  getFilteredTodoTasks,
  getTodoStatusCounts,
  getVisibleTodoTasks,
} from "./todoModel";
import { resolveSearchMatcher } from "./conditionQuery";
import { readableTodoError, todoTexts } from "./todoTexts";

export type TodoWriteResult = { ok: true } | { ok: false; message: string };

export type TodoAttachmentSaveResult =
  | { ok: true; paths: string[] }
  | { ok: false; message: string };

/** local 保留捕获内容，failure 标记整理未完成；异常以 error 返回。 */
export type TodoRecognitionOutcome =
  | { kind: "ai"; draft: TodoRecognitionDraft; message?: string }
  | { kind: "local"; draft: TodoRecognitionDraft; message: string; failure?: boolean }
  | { kind: "empty"; message: string }
  | { kind: "error"; message: string };

export interface TodoControllerState {
  loading: boolean;
  loadError: string | null;
  search: string;
  status: TodoFilter;
  /** 列表排序（设置里选）：按交付时间或按添加时间。 */
  sortOrder: "due" | "added";
  tasks: TodoTask[];
  visibleTasks: TodoTask[];
  counts: TodoStatusCounts;
  archivedTasks: TodoTask[];
  archivedLoadError: string | null;
  saving: boolean;
  recognizing: boolean;
  busyTaskIds: readonly string[];
  deletingTaskId: string | null;
  addingAttachment: boolean;
}

const EMPTY_COUNTS: TodoStatusCounts = { today: 0, pending: 0, in_progress: 0, completed: 0 };

function upsertTask(tasks: TodoTask[], saved: TodoTask) {
  const index = tasks.findIndex((task) => task.id === saved.id);
  if (index < 0) return [...tasks, saved];
  const next = [...tasks];
  next[index] = saved;
  return next;
}

export interface TodoControllerCore {
  subscribe(listener: () => void): () => void;
  getState(): TodoControllerState;
  recompute(): void;
  dispose(): void;
  setSearch(value: string): void;
  setStatus(value: TodoFilter): void;
  setSortOrder(value: "due" | "added"): void;
  loadTasks(): Promise<void>;
  loadArchived(): Promise<void>;
  ensureTask(id: string): Promise<TodoTask | null>;
  getTaskById(id: string): TodoTask | undefined;
  createTask(draft: TodoDraft): Promise<TodoWriteResult>;
  updateTask(id: string, draft: TodoDraft, expectedUpdatedAt?: string): Promise<TodoWriteResult>;
  appendTaskAttachments(id: string, paths: string[]): Promise<TodoWriteResult>;
  setTaskStatus(id: string, status: TodoStatus, expectedUpdatedAt?: string): Promise<TodoWriteResult>;
  runWorkflow(id:string,action:'advance'|'undo'|'move',stageId?:string):Promise<TodoWriteResult>;
  setTaskSteps(id: string, steps: TodoStep[], completedStepId: string | null, expectedUpdatedAt?: string): Promise<TodoWriteResult>;
  setTaskUrgent(id: string, urgent: boolean): Promise<TodoWriteResult>;
  setTaskWaiting(id: string, waiting: boolean): Promise<TodoWriteResult>;
  archiveTask(id: string): Promise<TodoWriteResult>;
  restoreTask(id: string): Promise<TodoWriteResult>;
  deleteTask(id: string): Promise<TodoWriteResult>;
  recognizeClipboard(): Promise<TodoRecognitionOutcome | null>;
  /** 识别附件箱中指定截图（附件优先，替代读剪贴板）。 */
  recognizeAttachment(id: string): Promise<TodoRecognitionOutcome | null>;
  saveClipboardAttachment(): Promise<TodoAttachmentSaveResult>;
  getAttachmentDataUrl(path: string): Promise<string>;
  importAttachmentFile(name: string, data: string): Promise<string>;
  getAttachmentMeta(): Promise<Record<string, AttachmentMeta>>;
}

export function createTodoControllerCore(services: TodoServices, onTaskAction?: (action: import("../../contracts/taskActionFeedback").TaskActionFeedback) => void): TodoControllerCore {
  function reportAction(action: import("../../contracts/taskActionFeedback").TaskActionFeedback) {
    // 回执失败不影响已经保存成功的任务。
    try { onTaskAction?.(action); } catch { /* 非持久化界面反馈 */ }
  }
  const listeners = new Set<() => void>();
  let loadSeq = 0;
  let archivedSeq = 0;
  let archivedWriteVersion = 0;
  const writesDuringLoad = new Map<number, Set<string>>();
  let now = new Date();
  let state: TodoControllerState = {
    loading: false,
    loadError: null,
    search: "",
    status: "today",
    sortOrder: "due",
    tasks: [],
    visibleTasks: [],
    counts: EMPTY_COUNTS,
    archivedTasks: [],
    archivedLoadError: null,
    saving: false,
    recognizing: false,
    busyTaskIds: [],
    deletingTaskId: null,
    addingAttachment: false,
  };

  function emit() {
    for (const listener of listeners) listener();
  }

  function recordWrite(id: string) {
    for (const changedIds of writesDuringLoad.values()) changedIds.add(id);
  }

  function patch(partial: Partial<TodoControllerState>) {
    now = new Date();
    const next = { ...state, ...partial };
    // 字面命中 ∪ 条件命中：翻不出条件时 resolveSearchMatcher 就是原来那个 matchTodoSearch。
    const pool = next.search.trim() ? [...next.tasks, ...next.archivedTasks] : next.tasks;
    const matched = pool.filter(resolveSearchMatcher(next.search, now));
    state = {
      ...next,
      visibleTasks: getVisibleTodoTasks(next.search.trim() ? matched : getFilteredTodoTasks(matched, next.status, now), next.sortOrder),
      counts: getTodoStatusCounts(next.tasks, now),
    };
    emit();
  }

  async function refreshRepeatTransition(previous: TodoTask | undefined, saved: TodoTask) {
    // 同一次原生事务还可能创建／撤除下次任务；普通状态写入仍只用返回记录。
    // loadTasks自己记录读取错误，不能把已持久化成功改报成写入失败。
    if (previous?.status !== saved.status && (previous?.status === "completed" || saved.status === "completed") &&
      (previous?.repeat || saved.repeat || previous?.repeatCompletion || saved.repeatCompletion)) {
      await core.loadTasks();
    }
  }

  const core: TodoControllerCore = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getState() {
      return state;
    },
    recompute() {
      patch({});
    },
    dispose() {
      listeners.clear();
    },
    setSearch(value) {
      patch({ search: value });
    },
    setStatus(value) {
      patch({ status: value });
    },
    setSortOrder(value) {
      if (state.sortOrder !== value) patch({ sortOrder: value });
    },
    async loadTasks() {
      const seq = ++loadSeq;
      const changedIds = new Set<string>();
      writesDuringLoad.set(seq, changedIds);
      patch({ loading: true });
      try {
        const tasks = await services.listTasks();
        if (seq !== loadSeq) return;
        // A disk write may finish before an older list response reaches the UI.
        // Keep those saved records (and deletions) while loading untouched tasks.
        const merged = tasks.filter((task) => !changedIds.has(task.id));
        merged.push(...state.tasks.filter((task) => changedIds.has(task.id)));
        patch({ loading: false, loadError: null, tasks: merged });
      } catch (error) {
        if (seq !== loadSeq) return;
        patch({ loading: false, loadError: readableTodoError(error, todoTexts.loadFailed) });
      } finally {
        writesDuringLoad.delete(seq);
      }
    },
    async loadArchived() {
      const seq = ++archivedSeq;
      const versionAtStart = archivedWriteVersion;
      try {
        const archived = await services.listArchived();
        // 归档/恢复期间有本地写入时，以本地结果为准，避免旧快照覆盖。
        if (seq !== archivedSeq || archivedWriteVersion !== versionAtStart) return;
        patch({ archivedTasks: archived, archivedLoadError: null });
      } catch (error) {
        // 失败保留上次资料；不能把读取失败显示成没有搁置任务。
        if (seq === archivedSeq && versionAtStart === archivedWriteVersion) {
          patch({ archivedLoadError: readableTodoError(error, "无法读取已搁置任务") });
        }
      }
    },
    async ensureTask(id) {
      const found = state.tasks.find((task) => task.id === id);
      if (found) return found;
      await core.loadTasks();
      return state.tasks.find((task) => task.id === id) ?? null;
    },
    getTaskById(id) {
      return state.tasks.find((task) => task.id === id) ?? state.archivedTasks.find((task) => task.id === id);
    },
    async createTask(draft) {
      if (state.saving || state.recognizing) return { ok: false, message: todoTexts.actionBusy };
      patch({ saving: true });
      try {
        const saved = await services.createTask(draft);
        recordWrite(saved.id);
        patch({ saving: false, tasks: upsertTask(state.tasks, saved) });
        await refreshRepeatTransition(undefined, saved);
        if (saved.status === "completed") reportAction(completionAction(undefined,state.tasks));
        else reportAction("create");
        return { ok: true };
      } catch (error) {
        patch({ saving: false });
        return { ok: false, message: readableTodoError(error, todoTexts.saveFailed) };
      }
    },
    async updateTask(id, draft, expectedUpdatedAt) {
      if (state.saving || state.recognizing || state.busyTaskIds.includes(id)) return { ok: false, message: todoTexts.actionBusy };
      patch({ saving: true, busyTaskIds: [...state.busyTaskIds, id] });
      const previous = core.getTaskById(id);
      try {
        const saved = expectedUpdatedAt === undefined
          ? await services.updateTask(id, draft)
          : await services.updateTask(id, draft, expectedUpdatedAt);
        recordWrite(id);
        if (saved.archivedAt || state.archivedTasks.some((task) => task.id === id)) archivedWriteVersion += 1;
        patch({
          saving: false,
          busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id),
          tasks: saved.archivedAt ? state.tasks.filter((task) => task.id !== id) : upsertTask(state.tasks, saved),
          archivedTasks: saved.archivedAt ? upsertTask(state.archivedTasks, saved) : state.archivedTasks.filter((task) => task.id !== id),
        });
        await refreshRepeatTransition(previous, saved);
        if (previous?.status !== "completed" && saved.status === "completed") reportAction(completionAction(previous,state.tasks));
        return { ok: true };
      } catch (error) {
        patch({ saving: false, busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id) });
        return { ok: false, message: readableTodoError(error, todoTexts.saveFailed) };
      }
    },
    async setTaskStatus(id, status, expectedUpdatedAt) {
      if (state.busyTaskIds.includes(id)) return { ok: false, message: todoTexts.actionBusy };
      const previousTask = state.tasks.find(task => task.id === id);
      const previous = previousTask?.status;
      patch({ busyTaskIds: [...state.busyTaskIds, id] });
      try {
        const saved = expectedUpdatedAt === undefined
          ? await services.setTaskStatus(id, status)
          : await services.setTaskStatus(id, status, expectedUpdatedAt);
        recordWrite(id);
        patch({
          busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id),
          tasks: upsertTask(state.tasks, saved),
        });
        await refreshRepeatTransition(previousTask, saved);
        if (previous !== saved.status) reportAction(previous === "completed" ? "reopen" : saved.status === "in_progress" ? "start" : saved.status === "completed" ? completionAction(previousTask, state.tasks) : "reopen");
        return { ok: true };
      } catch (error) {
        patch({ busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id) });
        return { ok: false, message: readableTodoError(error, todoTexts.saveFailed) };
      }
    },
    async runWorkflow(id,action,stageId){
      if(state.saving||state.recognizing||state.busyTaskIds.includes(id))return {ok:false,message:todoTexts.actionBusy};
      const previous=core.getTaskById(id);if(!previous)return {ok:false,message:'任务已不存在'};
      const operation=action==='advance'?services.advanceTask:action==='undo'?services.undoTask:services.moveTaskStage;
      if(!operation)return {ok:false,message:'当前服务不支持状态流转'};
      patch({busyTaskIds:[...state.busyTaskIds,id]});
      try{
        const saved=action==='move'?await services.moveTaskStage!(id,stageId!,previous.updatedAt):await (action==='advance'?services.advanceTask!:services.undoTask!)(id,previous.updatedAt);
        recordWrite(id);patch({busyTaskIds:state.busyTaskIds.filter(x=>x!==id),tasks:upsertTask(state.tasks,saved)});
        await refreshRepeatTransition(previous,saved);
        if(previous.status!==saved.status)reportAction(saved.status==='completed'?completionAction(previous,state.tasks):previous.status==='completed'?'reopen':saved.status==='in_progress'?'start':'reopen');
        return {ok:true};
      }catch(error){patch({busyTaskIds:state.busyTaskIds.filter(x=>x!==id)});return {ok:false,message:readableTodoError(error,todoTexts.saveFailed)};}
    },
    async setTaskSteps(id, steps, completedStepId, expectedUpdatedAt) {
      if (state.saving || state.recognizing || state.busyTaskIds.includes(id)) return {ok:false,message:todoTexts.actionBusy};
      if (!services.setTaskSteps) return {ok:false,message:"当前服务不支持任务步骤"};
      const previous = core.getTaskById(id);
      patch({busyTaskIds:[...state.busyTaskIds,id]});
      try {
        const saved = await services.setTaskSteps(id, steps, completedStepId, expectedUpdatedAt ?? previous?.updatedAt);
        recordWrite(id);
        patch({busyTaskIds:state.busyTaskIds.filter(busyId=>busyId!==id),tasks:upsertTask(state.tasks,saved)});
        await refreshRepeatTransition(previous, saved);
        if (previous?.status !== "completed" && saved.status === "completed") reportAction(completionAction(previous,state.tasks));
        return {ok:true};
      } catch (error) {
        patch({busyTaskIds:state.busyTaskIds.filter(busyId=>busyId!==id)});
        return {ok:false,message:readableTodoError(error,todoTexts.saveFailed)};
      }
    },
    async setTaskUrgent(id, urgent) {
      if (state.busyTaskIds.includes(id)) return { ok: false, message: todoTexts.actionBusy };
      patch({ busyTaskIds: [...state.busyTaskIds, id] });
      try {
        const saved = await services.setTaskUrgent(id, urgent);
        recordWrite(id);
        patch({
          busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id),
          tasks: upsertTask(state.tasks, saved),
        });
        return { ok: true };
      } catch (error) {
        patch({ busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id) });
        return { ok: false, message: readableTodoError(error, todoTexts.saveFailed) };
      }
    },
    async setTaskWaiting(id, waiting) {
      if (state.busyTaskIds.includes(id)) return { ok: false, message: todoTexts.actionBusy };
      const previous = Boolean(state.tasks.find(task => task.id === id)?.waitingAt);
      patch({ busyTaskIds: [...state.busyTaskIds, id] });
      try {
        const saved = await services.setTaskWaiting(id, waiting);
        recordWrite(id);
        patch({
          busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id),
          tasks: upsertTask(state.tasks, saved),
        });
        if (previous !== Boolean(saved.waitingAt)) reportAction(saved.waitingAt ? "waiting" : "waiting-cancel");
        return { ok: true };
      } catch (error) {
        patch({ busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id) });
        return { ok: false, message: readableTodoError(error, todoTexts.saveFailed) };
      }
    },
    async archiveTask(id) {
      if (state.busyTaskIds.includes(id) || state.deletingTaskId) return { ok: false, message: todoTexts.actionBusy };
      patch({ busyTaskIds: [...state.busyTaskIds, id] });
      try {
        const saved = await services.archiveTask(id);
        recordWrite(id);
        archivedWriteVersion += 1;
        patch({
          busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id),
          tasks: state.tasks.filter((task) => task.id !== id),
          archivedTasks: upsertTask(state.archivedTasks, saved),
        });
        reportAction("hold");
        return { ok: true };
      } catch (error) {
        patch({ busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id) });
        return { ok: false, message: readableTodoError(error, todoTexts.saveFailed) };
      }
    },
    async restoreTask(id) {
      if (state.busyTaskIds.includes(id) || state.deletingTaskId) return { ok: false, message: todoTexts.actionBusy };
      patch({ busyTaskIds: [...state.busyTaskIds, id] });
      try {
        const saved = await services.restoreTask(id);
        recordWrite(id);
        archivedWriteVersion += 1;
        patch({
          busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id),
          tasks: upsertTask(state.tasks, saved),
          archivedTasks: state.archivedTasks.filter((task) => task.id !== id),
        });
        reportAction("restore");
        return { ok: true };
      } catch (error) {
        patch({ busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id) });
        return { ok: false, message: readableTodoError(error, todoTexts.saveFailed) };
      }
    },
    async deleteTask(id) {
      if (state.deletingTaskId || state.busyTaskIds.includes(id)) return { ok: false, message: todoTexts.actionBusy };
      patch({ deletingTaskId: id, busyTaskIds: [...state.busyTaskIds, id] });
      try {
        await services.deleteTask(id);
        recordWrite(id);
        if (state.archivedTasks.some((task) => task.id === id)) archivedWriteVersion += 1;
        patch({
          deletingTaskId: null,
          busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id),
          tasks: state.tasks.filter((task) => task.id !== id),
          archivedTasks: state.archivedTasks.filter((task) => task.id !== id),
        });
        return { ok: true };
      } catch (error) {
        patch({ deletingTaskId: null, busyTaskIds: state.busyTaskIds.filter((busyId) => busyId !== id) });
        return { ok: false, message: readableTodoError(error, todoTexts.saveFailed) };
      }
    },
    /** 识别或保存中的草稿不接受新识别，调用方忽略本次触发。 */
    async recognizeAttachment(id: string) {
      if (state.recognizing || state.saving) return null;
      patch({ recognizing: true });
      try {
        const result = await services.recognizeAttachment(id);
        if (result.kind === "ai") return result;
        if (result.kind === "local") {
          return result;
        }
        return { kind: "empty", message: result.message };
      } catch (error) {
        return {
          kind: "error",
          message: readableTodoError(error, todoTexts.recognizeClipboardFailure),
        };
      } finally {
        patch({ recognizing: false });
      }
    },
    async recognizeClipboard() {
      if (state.recognizing || state.saving) return null;
      patch({ recognizing: true });
      try {
        const result = await services.recognizeClipboard();
        if (result.kind === "ai") return result;
        if (result.kind === "local") {
          return result;
        }
        return { kind: "empty", message: result.message };
      } catch (error) {
        return {
          kind: "error",
          message: readableTodoError(error, todoTexts.recognizeClipboardFailure),
        };
      } finally {
        patch({ recognizing: false });
      }
    },
    async saveClipboardAttachment() {
      if (state.addingAttachment) return { ok: false, message: todoTexts.actionBusy };
      patch({ addingAttachment: true });
      try {
        const paths = await services.saveClipboardAttachment();
        return { ok: true, paths };
      } catch (error) {
        return { ok: false, message: readableTodoError(error, todoTexts.addAttachmentFailed) };
      } finally {
        patch({ addingAttachment: false });
      }
    },
    async appendTaskAttachments(id, paths) {
      if (state.saving || state.recognizing || state.busyTaskIds.includes(id)) return {ok:false,message:todoTexts.actionBusy};
      if (!services.appendTaskAttachments) return {ok:false,message:"当前客户端暂不支持卡片添加附件"};
      patch({busyTaskIds:[...state.busyTaskIds,id]});
      try {
        const saved=await services.appendTaskAttachments(id,paths);
        recordWrite(id);
        archivedWriteVersion+=1;
        patch(saved.archivedAt
          ? {tasks:state.tasks.filter(task=>task.id!==id),archivedTasks:upsertTask(state.archivedTasks,saved)}
          : {tasks:upsertTask(state.tasks,saved),archivedTasks:state.archivedTasks.filter(task=>task.id!==id)});
        return {ok:true};
      } catch(error) {
        return {ok:false,message:readableTodoError(error,todoTexts.addAttachmentFailed)};
      } finally {patch({busyTaskIds:state.busyTaskIds.filter(value=>value!==id)});}
    },
    getAttachmentDataUrl(path: string) {
      return services.getAttachmentDataUrl(path);
    },
    importAttachmentFile(name: string, data: string) {
      return services.importAttachmentFile(name, data);
    },
    getAttachmentMeta() {
      return services.getAttachmentMeta();
    },
  };

  return core;
}

export function useTodoController(services: TodoServices, onTaskAction?: (action: import("../../contracts/taskActionFeedback").TaskActionFeedback) => void) {
  const core = useMemo(() => createTodoControllerCore(services, onTaskAction), [services, onTaskAction]);
  const state = useSyncExternalStore(core.subscribe, core.getState, core.getState);
  const [initialLoadSettled, setInitialLoadSettled] = useState(false);

  useEffect(() => {
    let mounted = true;
    setInitialLoadSettled(false);
    void core.loadTasks().finally(() => { if (mounted) setInitialLoadSettled(true); });
    return () => { mounted = false; core.dispose(); };
  }, [core]);

  useEffect(() => {
    const timer = window.setInterval(() => core.recompute(), 60000);
    return () => window.clearInterval(timer);
  }, [core]);

  return { core, state, initialLoadSettled };
}
