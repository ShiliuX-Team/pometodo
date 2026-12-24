/**
 * 任务列表：按 4173 的分组方式渲染任务卡。
 * 已完成按日期分组并可折叠，今日优先分加急／已逾期，再按真实进度分组。
 */
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { CaretDown, CaretRight } from "./icons";
import { WorkspaceTaskCard, type WorkspaceTaskAction } from "./WorkspaceTaskCard";
import { TASK_CATEGORY_COLORS } from "./categoryColors";
import XiaoMoFaceIcon from "../../settings/components/XiaoMoFaceIcon";
import type { AttachmentMeta } from "../../../contracts/todo";
import type { WorkspaceGroup } from "./workspaceGroups";
import type { WorkspaceTask } from "./formalTodoAdapter";
import { categoryKey } from "../todoModel";

/** 「接管搜索框」结果区顶部那一行的状态；由 searchGuess.guessHintFor / prepareNoteFor 生成。 */
export interface SearchGuessNote {
  tone: "searching" | "settled";
  text: string;
}

export interface WorkspaceTaskListProps {
  groups: WorkspaceGroup[];
  showStageLabel?:boolean;
  completedHistory?:boolean;
  /** 当前搜索词：用来在卡片上把命中的片段高亮出来。 */
  query?: string;
  /** 「接管搜索框」提示行（仅小沫皮肤、开搜且功能开启时传）；没话可说就是 null——整格不渲染、不留高度。 */
  guessNote?: SearchGuessNote | null;
  /**
   * 「接管搜索框」腿 1：分类名／状态词的**等值命中**（确定的结果，不是猜的）。
   * 按普通卡片追加在字面命中之后，不挂小沫角标，也不吃猜的那三条预算。
   */
  fieldTasks?: readonly WorkspaceTask[];
  /** 「接管搜索框」小沫按意思猜出来的条目：只追加在字面命中之后。 */
  guessedTasks?: readonly WorkspaceTask[];
  /** 当前可见的任务总量上限，保证分组完整的前提下分批显示。 */
  limit: number;
  selectedTaskId: string | null;
  highlightedTaskId: string | null;
  busyTaskIds: readonly string[];
  attachmentDropBusyTaskIds?: readonly string[];
  onDropAttachments?(taskId: string, files: File[]): Promise<void>;
  onSelect(task: WorkspaceTask): void;
  onAction(task: WorkspaceTask, action: WorkspaceTaskAction): void;
  onToggleUrgent(task: WorkspaceTask): void;
  onToggleWaiting(task: WorkspaceTask): void;
  onDelete(task: WorkspaceTask): void;
  onOpenAttachment(path: string): void;
  /** 附件编号 → 原名／大小，卡片附件浮层显示文件名用。 */
  attachmentMeta?: Record<string, AttachmentMeta>;
  onShowReminder(task: WorkspaceTask, anchor?: DOMRect): void;
  onShowDue?(task: WorkspaceTask, anchor?: DOMRect): void;
  onShowSteps?(task: WorkspaceTask): void;
  onLoadMore(): void;
  listRef: React.RefObject<HTMLDivElement | null>;
  sentinelRef: React.RefObject<HTMLDivElement | null>;
  hasMore: boolean;
  hiddenCount: number;
  /** 分类在设置里定下的颜色（键是分类原始名）；没设过的分类回落到按名字派生的默认色。 */
  categoryColors?: Record<string, string>;
}

function GroupHeader({ label, count, collapsible, tone, expanded, onClick }: { label: string; count: number; collapsible: boolean; tone?: string; expanded: boolean; onClick(): void }): ReactElement {
  const content = (
    <>
      {/* 行首那一个标记用两种形态区分性质，位置统一在左边：
          · 可折叠的分组 → 展开/收起箭头（用户一看就知道能点）
          · 静态分组   → 语义色圆点（逾期红、进行中主色蓝、其余浅灰）
          两种分组因此有一致的"标记 + 名称 + 数量"结构，只是标记语义不同。 */}
      {!collapsible && <span className={`group-dot tone-${tone ?? "plain"}`} aria-hidden="true" />}
      <span>{label}</span>
      {/* 标题与条数之间的一条淡线：把两端连成一个完整的"表头"，
          条数因此被推到最右——多个分组时它们在同一列对齐，便于横向比较各组的量。 */}
      <span className="group-line" aria-hidden="true" />
      <span className="group-count">{count} 条</span>
      {/* 折叠箭头放在最右端：左侧的阅读起点和"已逾期"这类静态分组保持一致，
          箭头只作为"这一组能收起"的提示，不抢在日期前面。 */}
      {collapsible && (expanded ? <CaretDown size={15} /> : <CaretRight size={15} />)}
    </>
  );
  const className = `group-header ${collapsible ? "is-collapsible" : ""} ${tone ? `tone-${tone}` : ""}`.trim();
  return collapsible
    ? <button className={className} type="button" onClick={onClick}>{content}</button>
    : <div className={className}>{content}</div>;
}

export function WorkspaceTaskList({
  groups,
  showStageLabel=false,
  completedHistory=false,
  query,
  guessNote = null,
  fieldTasks = [],
  guessedTasks = [],
  limit,
  selectedTaskId,
  highlightedTaskId,
  busyTaskIds,
  attachmentDropBusyTaskIds = [],
  onDropAttachments,
  onSelect,
  onAction,
  onToggleUrgent,
  onToggleWaiting,
  onDelete,
  onOpenAttachment,
  attachmentMeta,
  onShowReminder,
  onShowDue,
  onShowSteps,
  onLoadMore,
  listRef,
  sentinelRef,
  hasMore,
  hiddenCount,
  categoryColors,
}: WorkspaceTaskListProps): ReactElement {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!highlightedTaskId) return;
    const group = groups.find((item) => item.tasks.some((task) => task.id === highlightedTaskId));
    if (group) setCollapsed((current) => (current[group.key] ?? !group.defaultExpanded) ? { ...current, [group.key]: false } : current);
  }, [groups, highlightedTaskId]);

  const visibleGroups = useMemo(() => {
    let remaining = Math.max(0, limit);
    return groups
      .map((group) => {
        const tasks = group.tasks.slice(0, Math.max(0, remaining));
        remaining -= tasks.length;
        return { ...group, tasks };
      })
      .filter((group) => group.tasks.length > 0);
  }, [groups, limit]);

  return (
    <div className="task-list-frame">
    <div className="task-list" aria-live="polite" ref={listRef}>
      {/* 「接管搜索框」结果区顶部这一行：搜索中＝1.2em 线条小沫（恒蓝）＋「小沫在帮你找…」，
          一直显示到结果落定；落定后就地换成灰字。**只有字面命中（小沫并没有介入）时这里根本没有话要说，
          就整格不渲染、不留高度**（作者 2026-09-26），不再拿一行空白占着位置。
          猜的条目一律追加在下面那两段的末尾，不改动字面命中的位置与顺序，
          已经在看的卡片不会因为它们到达而上移。图标与文字用 translateY 对齐基线。 */}
      {guessNote && (
        <p className="guess-note">
          <XiaoMoFaceIcon />
          {guessNote.text}
        </p>
      )}
      {visibleGroups.map((group) => {
        // 没点过的组按 defaultExpanded（例如已完成的「更早」默认折叠）；点过就以用户的选择为准。
        const isCollapsed = collapsed[group.key] ?? !group.defaultExpanded;
        const expanded = group.collapsible ? !isCollapsed : true;
        const hideHeader = group.label === "" || group.tone === "urgent";
        return (
          <section className={`task-group ${group.label ? "" : "is-ungrouped"}`} key={group.key}>
            {group.label && !hideHeader && (
              <GroupHeader
                label={group.label}
                count={group.tasks.length}
                collapsible={group.collapsible}
                tone={group.tone}
                expanded={expanded}
                onClick={() => setCollapsed((current) => ({ ...current, [group.key]: !isCollapsed }))}
              />
            )}
            <div className={`collapse-wrap ${(!group.label || expanded) ? "is-open" : ""}`} aria-hidden={Boolean(group.label) && !expanded}>
              <div className="collapse-inner">
                {group.tasks.map((task) => (
                  <WorkspaceTaskCard
                    showStageLabel={showStageLabel}
                    completedHistory={completedHistory}
                    key={task.id}
                    task={task}
                    query={query}
                    categoryLabel={task.category || "未分类"}
                    categoryColor={categoryColors?.[task.category] || categoryColorOf(task.category)}
                    selected={selectedTaskId === task.id}
                    busy={busyTaskIds.includes(task.id)}
                    attachmentDropBusy={attachmentDropBusyTaskIds.includes(task.id)}
                    onDropAttachments={onDropAttachments}
                    highlighted={highlightedTaskId === task.id}
                    onSelect={onSelect}
                    onAction={onAction}
                    onToggleUrgent={onToggleUrgent}
                    onToggleWaiting={onToggleWaiting}
                    onDelete={onDelete}
                    onOpenAttachment={onOpenAttachment}
                    attachmentMeta={attachmentMeta}
                    onShowReminder={onShowReminder}
                    onShowDue={onShowDue}
                    onShowSteps={onShowSteps}
                  />
                ))}
              </div>
            </div>
          </section>
        );
      })}
      {/* 「接管搜索框」腿 1：分类名／状态词的等值命中。它是**确定的**，不是小沫猜的，
          所以卡片就是普通卡片（不传 guessed、不挂角标），只追加在字面命中之后、不插队；
          同样不渲染分组标题，避免它被塞进今天／昨天这类日期分组下面。 */}
      {fieldTasks.length > 0 && (
        <section className="task-group is-field-match" aria-label="按分类与状态找到的待办">
          <div className="collapse-wrap is-open">
            <div className="collapse-inner">
              {fieldTasks.map((task) => (
                <WorkspaceTaskCard
                  showStageLabel={showStageLabel}
                  completedHistory={completedHistory}
                  key={`field-${task.id}`}
                  task={task}
                  query={query}
                  categoryLabel={task.category || "未分类"}
                  categoryColor={categoryColors?.[task.category] || categoryColorOf(task.category)}
                  selected={selectedTaskId === task.id}
                  busy={busyTaskIds.includes(task.id)}
                  attachmentDropBusy={attachmentDropBusyTaskIds.includes(task.id)}
                  onDropAttachments={onDropAttachments}
                  highlighted={highlightedTaskId === task.id}
                  onSelect={onSelect}
                  onAction={onAction}
                  onToggleUrgent={onToggleUrgent}
                  onToggleWaiting={onToggleWaiting}
                  onDelete={onDelete}
                  onOpenAttachment={onOpenAttachment}
                  attachmentMeta={attachmentMeta}
                  onShowReminder={onShowReminder}
                  onShowDue={onShowDue}
                  onShowSteps={onShowSteps}
                />
              ))}
            </div>
          </div>
        </section>
      )}
      {/* 「接管搜索框」：小沫猜的只追加在字面命中之后，不插队、不移动已有条目，也不塞进日期分组标题下面；
          这一组不渲染分组标题，卡片仍是同一套 WorkspaceTaskCard，只是右上角多一枚沫脸角标。 */}
      {guessedTasks.length > 0 && (
        <section className="task-group is-guessed" aria-label="小沫猜的相关待办">
          <div className="collapse-wrap is-open">
            <div className="collapse-inner">
              {guessedTasks.map((task) => (
                <WorkspaceTaskCard
                  showStageLabel={showStageLabel}
                  completedHistory={completedHistory}
                  key={`guess-${task.id}`}
                  task={task}
                  guessed
                  query={query}
                  categoryLabel={task.category || "未分类"}
                  categoryColor={categoryColors?.[task.category] || categoryColorOf(task.category)}
                  selected={selectedTaskId === task.id}
                  busy={busyTaskIds.includes(task.id)}
                  attachmentDropBusy={attachmentDropBusyTaskIds.includes(task.id)}
                  onDropAttachments={onDropAttachments}
                  highlighted={highlightedTaskId === task.id}
                  onSelect={onSelect}
                  onAction={onAction}
                  onToggleUrgent={onToggleUrgent}
                  onToggleWaiting={onToggleWaiting}
                  onDelete={onDelete}
                  onOpenAttachment={onOpenAttachment}
                  attachmentMeta={attachmentMeta}
                  onShowReminder={onShowReminder}
                  onShowDue={onShowDue}
                  onShowSteps={onShowSteps}
                />
              ))}
            </div>
          </div>
        </section>
      )}
      {hasMore && (
        <>
          <div ref={sentinelRef} className="todo-list-sentinel" />
          <button className="load-more-weeks" type="button" onClick={onLoadMore}>
            <CaretDown size={16} />查看更多（还有 {hiddenCount} 项）
          </button>
        </>
      )}
    </div>
    </div>
  );
}

/** 来源色条颜色：与侧栏来源圆点共用同一套调色板。 */
export const SOURCE_COLORS = TASK_CATEGORY_COLORS;

export function sourceColorOf(source: string): string {
  if (!source) return "rgba(0, 0, 0, 0.16)";
  let hash = 0;
  for (let index = 0; index < source.length; index += 1) hash = (hash * 31 + source.charCodeAt(index)) % 997;
  return SOURCE_COLORS[hash % SOURCE_COLORS.length];
}

/** 高保真里几个常用分类的固定颜色，其余分类按名称分配稳定颜色。 */
const CATEGORY_COLORS: Record<string, string> = {
  "工作": TASK_CATEGORY_COLORS[0],
  "生活": TASK_CATEGORY_COLORS[1],
  "学习": TASK_CATEGORY_COLORS[4],
  "客户对接": TASK_CATEGORY_COLORS[3],
  "杂事": TASK_CATEGORY_COLORS[2],
};

export function categoryColorOf(category: string): string {
  if (!category) return "rgba(0, 0, 0, 0.16)";
  // 按归一化后的名字取色，同一分类的不同大小写写法才不会分出一个颜色。
  return CATEGORY_COLORS[category] ?? sourceColorOf(categoryKey(category));
}

/** 分类候选项：已有的分类 + 未分类，顺序稳定；同一分类的不同写法只留第一条。 */
export function collectCategories(tasks: WorkspaceTask[], known: string[] = []): { id: string; label: string; color: string }[] {
  const labels: string[] = [...known];
  const seen = new Set(labels.map((label) => categoryKey(label)));
  for (const task of tasks) {
    const key = categoryKey(task.category);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    labels.push(task.category);
  }
  return [
    { id: "", label: "未分类", color: "rgba(0, 0, 0, 0.16)" },
    ...labels.map((label) => ({ id: label, label, color: categoryColorOf(label) })),
  ];
}

export function collectSources(tasks: WorkspaceTask[]): { id: string; label: string; color: string }[] {
  const labels: string[] = [];
  for (const task of tasks) {
    if (task.source && !labels.includes(task.source)) labels.push(task.source);
  }
  return labels
    .sort((a, b) => a.localeCompare(b, "zh-Hans-CN"))
    .map((label) => ({ id: label, label, color: sourceColorOf(label) }));
}
