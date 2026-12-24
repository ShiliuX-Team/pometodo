import type { TodoTask } from "../../contracts/todo";

/** 按已保存卡片计数，归档与普通列表重叠时不重复计算。 */
export function countSourceUsage(tasks: readonly Pick<TodoTask, "id" | "customerName">[]): Record<string, number> {
  const counts: Record<string, number> = Object.create(null);
  const seen = new Set<string>();
  for (const task of tasks) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    const name = task.customerName.trim();
    if (name) counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
}

/** 只截断菜单显示，不改来源原文或保存值。 */
export function sourceOptionLabel(name: string): string {
  const chars = Array.from(name);
  return chars.length > 12 ? `${chars.slice(0, 12).join("")}…` : name;
}

/** 筛选完整名称，保留最近使用顺序、原文与保存值。 */
export function filterSourceSuggestions<T extends { label: string }>(items: readonly T[], query: string): T[] {
  const normalize = (text: string) => text.normalize("NFKC").toLocaleLowerCase();
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  return items.filter(item => terms.every(term => normalize(item.label).includes(term)));
}

/** 来源菜单保留旧候选，并把已保存待办中的来源按最近更新时间置顶。 */
export function collectSourceSuggestions(
  tasks: readonly Pick<TodoTask, "customerName" | "updatedAt">[],
  legacySuggestions: readonly string[],
): string[] {
  const recentTasks = tasks
    .map((task, index) => ({ task, index }))
    .sort((a, b) => {
      const timeA = Date.parse(a.task.updatedAt ?? "") || 0;
      const timeB = Date.parse(b.task.updatedAt ?? "") || 0;
      return timeB - timeA || a.index - b.index;
    });
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of [...recentTasks.map(({ task }) => task.customerName), ...legacySuggestions]) {
    const value = name.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}
