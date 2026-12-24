import { TODO_TAB_KEYS, type TodoTabExtraKey, type TodoTabKey, type TodoTabLabelKey, type TodoTabLabels } from "../../contracts/todoTabs";
import type { WorkspaceView } from "./next/workspaceGroups";

export const DEFAULT_TODO_TAB_ORDER: TodoTabKey[] = [...TODO_TAB_KEYS];
export const TODO_TAB_WINDOW_BASE_MIN_WIDTH = 400;
export const TODO_TAB_WINDOW_SAFE_GAP = 20;

/** 侧栏条目的视图键 ↔ 设置里的状态标签键：同一件事的两个名字，只在这一处对应。
    「已搁置」在侧栏叫 stopped、在设置里存的是 archived，改名要落到同一个键上。 */
/** 能改名、能隐藏的那几个视图键；「待回复」是标记不是状态，没有对应的设置项。 */
export type LabeledView = Exclude<WorkspaceView, "waiting">;

export const VIEW_TO_TAB_KEY: Record<LabeledView, TodoTabLabelKey> = {
  today: "today",
  pending: "pending",
  "in-progress": "in_progress",
  stopped: "archived",
  completed: "completed",
};

/** 改一个状态的显示名：在现有标签上覆盖该键，其余标签保持不动。 */
export function withTabLabel(labels: TodoTabLabels | undefined, key: TodoTabLabelKey, value: string): TodoTabLabels {
  return { ...(labels ?? {}), [key]: value };
}

/** 两份标签映射是否完全一致（键集合与值都要一样）。
    用来判断"这次改名到底改没改"——没改就不该写库、更不该提示已保存。 */
export function sameTodoTabLabels(a: TodoTabLabels, b: TodoTabLabels): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if ((a[key as TodoTabLabelKey] ?? "") !== (b[key as TodoTabLabelKey] ?? "")) return false;
  }
  return true;
}

/** 恢复默认名称：把这个键从映射里去掉——留下空字符串会被校验当成非法值拒收。 */
export function withoutTabLabel(labels: TodoTabLabels | undefined, key: TodoTabLabelKey): TodoTabLabels {
  const next = { ...(labels ?? {}) };
  delete next[key];
  return next;
}

/** 已经改过名字的状态（按侧栏的视图键给出）；侧栏据此决定是否显示「恢复默认名称」。
    入参按 unknown 收：这份映射来自后端设置，不能假定里面只有认识的键。 */
export function customizedViews(labels: unknown): LabeledView[] {
  const labeled = new Set<TodoTabLabelKey>(Object.keys(normalizeTodoTabLabels(labels)) as TodoTabLabelKey[]);
  return (Object.keys(VIEW_TO_TAB_KEY) as LabeledView[]).filter((view) => labeled.has(VIEW_TO_TAB_KEY[view]));
}

const DEFAULT_LABELS: Record<Exclude<TodoTabKey, "today"> | TodoTabExtraKey, string> = {
  pending: "未开始",
  in_progress: "进行中",
  completed: "已完成",
  archived: "已搁置",
};

function rawTabItems(value: string | readonly string[] | undefined): string[] {
  if (Array.isArray(value)) return [...value];
  return typeof value === "string" ? value.split(",").map((item) => item.trim()) : [];
}

export function normalizeTodoTabOrder(value?: string | readonly string[]): TodoTabKey[] {
  const unique = rawTabItems(value).filter(
    (item, index, items): item is TodoTabKey =>
      TODO_TAB_KEYS.includes(item as TodoTabKey) && items.indexOf(item) === index,
  );
  return [...unique, ...DEFAULT_TODO_TAB_ORDER.filter((item) => !unique.includes(item))];
}

export function normalizeTodoTabLabels(value: unknown): TodoTabLabels {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: TodoTabLabels = {};
  for (const key of [...TODO_TAB_KEYS, "archived"] as const) {
    const raw = (value as Record<string, unknown>)[key];
    if (typeof raw !== "string") continue;
    const label = raw.trim();
    if (label) result[key] = label;
  }
  return result;
}

/** 隐藏的状态键：只保留已知键并去重，未知项直接忽略（与标签归一化同一套口径）。 */
export function normalizeTodoTabHidden(value: unknown): TodoTabLabelKey[] {
  if (!Array.isArray(value)) return [];
  const result: TodoTabLabelKey[] = [];
  for (const item of value) {
    const key = item as TodoTabLabelKey;
    if (typeof item !== "string") continue;
    if (!([...TODO_TAB_KEYS, "archived"] as string[]).includes(key)) continue;
    if (!result.includes(key)) result.push(key);
  }
  return result;
}

/** 浮球定位到隐藏状态时只在当前浏览期间补出入口，不改持久化的隐藏偏好。 */
export function isTodoTabVisible(
  key: TodoTabLabelKey,
  hidden: readonly TodoTabLabelKey[],
  count: number,
  revealedView: LabeledView | null,
): boolean {
  return (revealedView !== null && VIEW_TO_TAB_KEY[revealedView] === key)
    || (count > 0 && !hidden.includes(key));
}

export function validateTodoTabLabel(value: string):
  | { ok: true; value: string }
  | { ok: false; error: string } {
  const label = value.trim();
  if (!label) return { ok: false, error: "标签名不能为空。" };
  return { ok: true, value: label };
}

export function todoTabWindowMinWidth(
  tabContentWidth: number,
  actionWidth: number,
  horizontalInset = 0,
  actionGap = 0,
) {
  return Math.max(
    TODO_TAB_WINDOW_BASE_MIN_WIDTH,
    Math.ceil(tabContentWidth + actionWidth + horizontalInset + actionGap + TODO_TAB_WINDOW_SAFE_GAP),
  );
}

export function prepareTodoTabLabelCommit(current: string, draft: string) {
  const result = validateTodoTabLabel(draft);
  if (!result.ok) return result;
  return {
    ok: true as const,
    value: result.value,
    changed: result.value !== current.trim(),
  };
}

export function prepareTodoTabLabelsCommit(
  current: Readonly<Record<TodoTabLabelKey, string>>,
  draft: Readonly<Record<TodoTabLabelKey, string>>,
  savedLabels: TodoTabLabels,
) {
  const next = { ...savedLabels };
  let changed = false;
  for (const key of [...TODO_TAB_KEYS, "archived"] as const) {
    // 已搁置标签只在存在已搁置任务时渲染；保存普通标签时不能把缺席的键当成空字符串校验。
    const currentLabel = current[key];
    if (typeof currentLabel !== "string") continue;
    const result = prepareTodoTabLabelCommit(currentLabel, draft[key] ?? currentLabel);
    if (!result.ok) return result;
    if (result.changed) {
      next[key] = result.value;
      changed = true;
    }
  }
  return { ok: true as const, value: next, changed };
}

export function moveTodoTab(order: readonly TodoTabKey[], fromKey: TodoTabKey, toKey: TodoTabKey) {
  const next = normalizeTodoTabOrder(order);
  const fromIndex = next.indexOf(fromKey);
  const toIndex = next.indexOf(toKey);
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return next;
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function getTodoTabLabel(key: TodoTabLabelKey, labels: TodoTabLabels, todayWord: string) {
  return labels[key] ?? (key === "today" ? todayWord : DEFAULT_LABELS[key]);
}

export function getTodoTabDisplayLabel(currentLabel: string, draftLabel: string | undefined, editing: boolean) {
  return editing ? draftLabel ?? currentLabel : currentLabel;
}
