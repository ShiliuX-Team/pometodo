import type { RepeatRule } from "../../contracts/todo";

/** 保留旧任务的未知来源；只有用户改变设置才认领重复字段。 */
export function repeatForSave(current: RepeatRule | null | undefined, original: RepeatRule | null | undefined, editing: boolean): RepeatRule | null | undefined {
  const value = current ?? null;
  if (editing && JSON.stringify(value) === JSON.stringify(original ?? null)) return undefined;
  return value ? structuredClone(value) : null;
}
