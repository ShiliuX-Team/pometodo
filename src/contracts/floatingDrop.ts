import type { TodoRecognitionDraft } from "./todo";

/**
 * 浮球→主窗口的跨窗口契约：把图片／文件拖到球上之后，球只负责接收，
 * 核对与落库一律回到主窗口的待办表单，靠这一个载荷把话带过去。
 *
 * 放在 contracts 而不是 `app/xiaoqi/drop.ts`，因为两个窗口都要读它：
 * 球那侧由 `buildDropHandoff` 生成，主窗口那侧只读不解读 `draft`。
 * `requestId` 每次落放递增，接收方靠它去重（同一个事件不许渲染两遍）。
 */
export interface FloatingDropHandoff {
  requestId: number;
  /**
   * `new-task`＝打开新增待办页并把这一张填进去；
   * `append-attachment`＝用户正在编辑某条任务，只把文件追加到那条的附件上，不新建不跳转。
   */
  mode: "append-attachment" | "new-task";
  /** `append-attachment` 时的目标任务；`new-task` 时为 null。 */
  taskId: string | null;
  /** 已经收进附件箱的编号（原生发的不透明标识，界面只当字符串用）。 */
  attachmentPaths: string[];
  /** 整理成功时的字段包；没整理成功就是 null。字段全部可选，见 TodoRecognitionDraft。 */
  draft: TodoRecognitionDraft | null;
  /** 右下角那句：成功是"整理好了"，失败一定带"本次未扣次数"。球上念的是同一句。 */
  notice: string;
  /** 只有 AI 整理成功才为 true：界面只有这时才许写"AI 整理"。 */
  arranged: boolean;
}

/**
 * 主窗口对某一份交接的回音：球等不到它、或收到 `ok: false`，就在球上补一句"没接住"。
 * 不 ack 不等于成功——球不许念完"整理好了"就当这一张已经落进待办。
 */
export interface FloatingDropAck {
  /** 回的是哪一次落放：一批几张先后回来，不许把上一张的回音算在这一张头上。 */
  requestId: number;
  /** true = 附件确实挂上草稿了；false = 没挂上（编辑器不在那条、正在落盘、被附件箱拒了）。 */
  ok: boolean;
}
