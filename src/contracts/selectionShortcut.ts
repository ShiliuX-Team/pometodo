import type { TodoRecognitionResult } from "./todo";

export interface SelectionShortcutSnapshot {
  shortcut: string | null;
  active: boolean;
  error: string | null;
}

/** 原生热键在按下瞬间记录的前台窗口，避免服务预检等待期间焦点转移到别的程序。 */
export interface SelectionShortcutRequest {
  keyCode: string;
  targetWindow: string | null;
  targetProcessId: number | null;
}

/** 每次全局整理结果使用递增编号，避免 React StrictMode 重放导致重复应用。 */
export interface SelectionShortcutDelivery {
  requestId: number;
  result: TodoRecognitionResult;
}
