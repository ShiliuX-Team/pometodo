/** 主页快捷键提示只做一次性本机引导，不写入任务数据。 */
export const TODO_SHORTCUT_HINT_STORAGE_KEY = "pometodo.todo-shortcut-hint-seen";

interface HintStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function shouldShowTodoShortcutHint(storage: HintStorage | null | undefined): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(TODO_SHORTCUT_HINT_STORAGE_KEY) !== "1";
  } catch {
    // 本机存储被禁用时只在当前挂载周期给一次短暂引导，不影响页面功能。
    return true;
  }
}

export function markTodoShortcutHintShown(storage: HintStorage | null | undefined): void {
  if (!storage) return;
  try {
    storage.setItem(TODO_SHORTCUT_HINT_STORAGE_KEY, "1");
  } catch {
    // 引导状态保存失败不应阻断待办页面。
  }
}
