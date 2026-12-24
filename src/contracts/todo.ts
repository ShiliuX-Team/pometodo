/**
 * PomeTodo 界面与原生待办服务的数据接口。
 * 日期是 ISO 时间字符串；表单显示时按本地日历转换，dueAt 可为 null。
 * attachmentPaths 由原生服务发放，UI 将其作为不透明标识传回服务。
 */
export type TodoStatus = "pending" | "in_progress" | "completed";
export type TodoFilter = "today" | TodoStatus;
export type TodoStatusCounts = Record<TodoFilter, number>;

export interface TodoStep { id: string; text: string; completed: boolean; }
export interface StepCompletion { previousStatus: TodoStatus; triggerStepId: string; }

export type WorkflowIcon = 'circle'|'dots'|'clock'|'flag'|'star'|'checklist'|'circle-alert'|'circle-plus'|'circle-question'|'circle-star'|'hourglass';
export interface WorkflowStage { id:string; name:string; icon?:WorkflowIcon; hidden?:boolean; }
export interface WorkflowDefinition { revision:number; stages:WorkflowStage[]; }
export interface WorkflowHistoryEntry { stageId:string; startedAt:string|null; completedAt:string|null; }
export interface WorkflowTaskState { stageId:string; startedAt:string|null; history:WorkflowHistoryEntry[]; }

export interface RepeatRule {
  unit: "day" | "week" | "month" | "year";
  interval: number;
  /** 首次计划的本地日历日期，YYYY-MM-DD；周一为0。 */
  anchor: string;
  weekdays: number[];
  monthDay: number | "last";
  until: string | null;
  mode: "fixed" | "completion";
}

export interface RepeatCompletion {
  childId: string;
  childVersion: number;
  previousReminderAt: string | null;
}

export interface TodoTask {
  /** 原生事务及同步管理的业务阶段；旧任务缺省时按三态映射。 */
  workflow?:WorkflowTaskState|null;
  id: string;
  repeat?: RepeatRule | null;
  repeatCompletion?: RepeatCompletion | null;
  repeatSourceId?: string | null;
  /** 任务步骤；旧任务缺省为空，原生同步保留未知／明确清空的区别。 */
  steps?: TodoStep[];
  stepCompletion?: StepCompletion | null;
  customerName: string;
  /** 任务分类（工作、生活…）；与客户/来源是两个独立维度，空表示未分类。 */
  category?: string;
  title: string;
  note: string;
  status: TodoStatus;
  /** 原生存储返回的真实创建时间，只读且不随编辑改变；旧数据视图可缺省。 */
  createdAt?: string;
  receivedAt: string;
  /** 开始时间：计划的开工时间点，与交付时间独立；空表示未设置。 */
  startAt?: string | null;
  dueAt: string | null;
  /** 单条一次性提醒，与交付日期分开；旧任务为空。 */
  reminderAt?: string | null;
  reminderRevision?: number;
  /** 真实下次触发时间：当前只有用户点「10分钟后再提醒」才会晚于 reminderAt（硬编码免打扰已撤，改为显式设置时再接回来）。 */
  reminderNextAt?: string | null;
  urgentAt?: string | null;
  /** 待回复标记：不为空表示东西已交出去、正在等对方回音；任务状态本身不变。 */
  waitingAt?: string | null;
  completedAt: string | null;
  attachmentPaths: string[];
  updatedAt?: string;
  /** 未完成任务的独立归档标记；非空时不进入普通列表、搜索、统计与浮球。 */
  archivedAt?: string | null;
}

/** 新建和编辑共用；不包含 ID、完成时间、版本等服务端管理的字段。 */
export interface TodoDraft {
  /** 省略保留原规则，null明确取消重复。 */
  repeat?: RepeatRule | null;
  steps?: TodoStep[];
  completedStepId?: string | null;
  customerName: string;
  /** 分类独立于客户/来源；不传按未分类处理。 */
  category?: string;
  title: string;
  note: string;
  receivedAt: string;
  /** 开始时间；与交付时间独立。 */
  startAt?: string | null;
  dueAt: string | null;
  reminderAt?: string | null;
  attachmentPaths: string[];
}

export interface TodoRecognitionDraft {
  customerName?: string | null;
  title?: string | null;
  note?: string | null;
  receivedAt?: string | null;
  /** null 表示明确没有交付日期并清空默认值；未提供则保留手工值。 */
  dueAt?: string | null;
  attachmentPaths?: string[] | null;
}

/** 只有 kind=ai 可以显示“AI 整理成功”；local 可保留失败时已捕获的内容，failure=true 时不得显示成功。 */
export type TodoRecognitionResult =
  | { kind: "ai"; draft: TodoRecognitionDraft; message?: string }
  | { kind: "local"; draft: TodoRecognitionDraft; message: string; failure?: boolean }
  | { kind: "empty"; message: string };

/**
 * 宿主注入稳定的 services 对象。
 * 写操作 resolve 表示已持久化，并返回保存后的任务；失败 reject Error，message 可供用户阅读。
 * UI 按返回值更新列表，不在一次成功保存后强制重新读取再将读取失败当作保存失败。
 * 不吞掉错误，不用 UI 本地缓存冒充持久化；次数计算完全不属于本接口的 UI 实现。
 */
export interface TodoServices {
  getWorkflow?():Promise<WorkflowDefinition>;
  setWorkflow?(stages:WorkflowStage[],expectedRevision:number):Promise<WorkflowDefinition>;
  advanceTask?(id:string,expectedUpdatedAt?:string):Promise<TodoTask>;
  undoTask?(id:string,expectedUpdatedAt?:string):Promise<TodoTask>;
  moveTaskStage?(id:string,stageId:string,expectedUpdatedAt?:string):Promise<TodoTask>;
  listTasks(): Promise<TodoTask[]>;
  listArchived(): Promise<TodoTask[]>;
  createTask(draft: TodoDraft): Promise<TodoTask>;
  updateTask(id: string, draft: TodoDraft, expectedUpdatedAt?: string): Promise<TodoTask>;
  /** 只追加托管附件，读取最新任务清单，不覆盖导入期间的其他编辑。 */
  appendTaskAttachments?(id: string, paths: string[]): Promise<TodoTask>;
  setTaskStatus(id: string, status: TodoStatus, expectedUpdatedAt?: string): Promise<TodoTask>;
  setTaskSteps?(id: string, steps: TodoStep[], completedStepId: string | null, expectedUpdatedAt?: string): Promise<TodoTask>;
  setTaskUrgent(id: string, urgent: boolean): Promise<TodoTask>;
  setTaskWaiting(id: string, waiting: boolean): Promise<TodoTask>;
  archiveTask(id: string): Promise<TodoTask>;
  restoreTask(id: string): Promise<TodoTask>;
  deleteTask(id: string): Promise<void>;
  recognizeClipboard(): Promise<TodoRecognitionResult>;
  /** 识别附件箱中指定截图（附件优先）。 */
  recognizeAttachment(id: string): Promise<TodoRecognitionResult>;
  /** 保存剪贴板中的全部可持久化内容；图片会规范化为 PNG，其它文件保留原格式。 */
  saveClipboardAttachment(): Promise<string[]>;
  getAttachmentDataUrl(path: string): Promise<string>;
  /** 导入任意格式附件（PDF、表格、压缩包…）：原样落盘，扩展名保留。 */
  importAttachmentFile(name: string, data: string): Promise<string>;
  /** 附件编号 → 原名／大小，供界面显示"用户认得出的文件名"。 */
  getAttachmentMeta(): Promise<Record<string, AttachmentMeta>>;
}

/** 附件的展示信息；任务引用仍使用原生服务返回的不透明编号。 */
export interface AttachmentMeta {
  name: string;
  size: number;
}

/** Existing task actions carried by the floating window's open-main request. */
export type TodoTaskOpenIntent = "edit" | "steps" | "due" | "reminder";
export interface TaskFocusRequest { taskId: string; intent?: TodoTaskOpenIntent; requestId: number; }

export interface TodoPageProps {
  services: TodoServices;
  /** 宿主打开设置时保留草稿，同时暂停后台快捷键。 */
  active?: boolean;
  refreshRequest?: number;
  customerSuggestions?: string[];
  /** sltool 快捷日期选项 JSON；未给出时沿用原模块默认值。 */
  quickDueOptions?: string;
  /** 原生事件由宿主接收。每次请求递增 requestId，UI 定位已有任务而不重复创建。 */
  focusTaskRequest?: TaskFocusRequest;
  /** 快捷整理草稿完成渲染后回执宿主，小沫据此再播报完成。 */
  onSelectionShortcutOpened?(requestId: number): void;
}
