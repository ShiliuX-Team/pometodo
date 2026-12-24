import { categoryKey } from "./todoModel";

export const NEW_TASK_CATEGORY_KEY = "pometodo.new-task-category.v1";
type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

/** 分类列表中的新增沿用当前分类；全部任务中的新增沿用上次成功新建的分类。 */
export function newTaskCategory(storage: PreferenceStorage | null, filter: string, available: readonly string[]): string {
  let remembered = "";
  try { remembered = storage?.getItem(NEW_TASK_CATEGORY_KEY) ?? ""; } catch { /* 偏好不可读不阻止新增。 */ }
  const candidate = filter === "all" ? remembered : filter;
  return available.find(id => categoryKey(id) === categoryKey(candidate)) ?? "";
}

/** 只在新任务成功保存后调用；编辑、取消及失败不覆盖新增偏好。 */
export function rememberNewTaskCategory(storage: PreferenceStorage | null, category: string): void {
  try { storage?.setItem(NEW_TASK_CATEGORY_KEY, category.trim()); } catch { /* 偏好保存失败不改变任务保存结果。 */ }
}
