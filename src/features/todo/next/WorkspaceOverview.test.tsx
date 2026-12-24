import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TodoTask } from "../../../contracts/todo";
import { toWorkspaceTask } from "./formalTodoAdapter";
import {
  canExpandOverviewSidebar,
  getOverviewLayoutMetrics,
  isOverviewDropAllowed,
  overviewDropHint,
  WorkspaceOverview,
  OverviewColumnMenu,
} from "./WorkspaceOverview";
import { getWorkspaceTaskMenuActions } from "./WorkspaceTaskCard";
import type { OverviewColumnId } from "./overviewModel";

const NOW = new Date(2026, 8, 22, 10, 30, 0);

function task(overrides: Partial<TodoTask> = {}): TodoTask {
  return {
    id: "task-1",
    customerName: "城南广告",
    title: "整理报价清单",
    note: "备注",
    status: "pending",
    receivedAt: new Date(2026, 8, 20, 9, 0, 0).toISOString(),
    dueAt: null,
    reminderAt: null,
    completedAt: null,
    attachmentPaths: [],
    archivedAt: null,
    ...overrides,
  };
}

const labels = {
  pending: "未开始",
  "in-progress": "进行中",
  waiting: "待回复",
  completed: "已完成 · 今天",
  stopped: "已搁置",
};

function renderBoard(tasks: TodoTask[], columns: readonly OverviewColumnId[] = ["pending", "in-progress", "completed"], highlightedTaskId: string | null = null) {
  return renderToStaticMarkup(
    <WorkspaceOverview
      tasks={tasks.map((item) => toWorkspaceTask(item, { now: NOW, archived: Boolean(item.archivedAt) }))}
      columns={[...columns]}
      labels={labels}
      now={NOW}
      query=""
      selectedTaskId={null}
      highlightedTaskId={highlightedTaskId}
      busyTaskIds={[]}
      onSelect={() => undefined}
      onAction={() => undefined}
      onToggleUrgent={() => undefined}
      onToggleWaiting={() => undefined}
      onDelete={() => undefined}
      onOpenAttachment={() => undefined}
      onShowReminder={() => undefined}
      onMove={() => undefined}
    />,
  );
}

describe("工作台总览板面", () => {
  it("总览保留用户列顺序，开启搁置列后显示历史搁置任务", () => {
    const html = renderBoard([
      task({ id: "working", status: "in_progress", title: "处理中的任务" }),
      task({ id: "held", archivedAt: new Date(2026, 7, 1).toISOString(), title: "暂停的任务" }),
    ], ["in-progress", "stopped", "pending"]);
    expect(html.indexOf('<h2>进行中</h2>')).toBeLessThan(html.indexOf('<h2>已搁置</h2>'));
    expect(html.indexOf('<h2>已搁置</h2>')).toBeLessThan(html.indexOf('<h2>未开始</h2>'));
    expect(html.match(/data-task-id="held"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="拖动暂停的任务"');
    expect(html).toContain('<h2>已搁置</h2><span class="overview-column-count">1</span>');
    expect(renderBoard([task({ title: "暂停的任务", archivedAt: NOW.toISOString() })])).not.toContain("暂停的任务");
  });
  it("保存定位使用蓝框而不是忙碌变淡，卡片操作仍可用", () => {
    const html = renderBoard([task()], undefined, "task-1");
    expect(html).toMatch(/<article[^>]+class="[^"]*is-location-highlighted/);
    expect(html).not.toContain("is-busy");
    expect(html).not.toContain("disabled=\"\"");
  });

  it("只有总览容器为展开侧栏预留出缓冲宽度时才允许展开", () => {
    expect(canExpandOverviewSidebar(null)).toBe(false);
    expect(canExpandOverviewSidebar({ width: 1240, columnsRequiredWidth: 1120 })).toBe(false);
    expect(canExpandOverviewSidebar({ width: 1380, columnsRequiredWidth: 1120 })).toBe(true);
  });

  it("四列允许弹性窄于舒适列宽，板面最小宽度独立于侧栏空间判定", () => {
    const compactFour = getOverviewLayoutMetrics(1020, 4);
    const edgeFour = getOverviewLayoutMetrics(1000, 4);
    const minimumWorkbenchFour = getOverviewLayoutMetrics(945, 4);
    const extremeNarrowFour = getOverviewLayoutMetrics(600, 4);
    const wideFour = getOverviewLayoutMetrics(1600, 4);

    expect(compactFour.compact).toBe(true);
    expect(compactFour.preferredColumnWidth).toBe(240);
    expect(compactFour.boardMinimumWidth).toBe(824);
    expect(edgeFour.boardMinimumWidth).toBe(824);
    expect(minimumWorkbenchFour.boardMinimumWidth).toBe(824);
    expect(minimumWorkbenchFour.columnsRequiredWidth).toBe(984);
    expect(extremeNarrowFour.boardMinimumWidth).toBe(824);
    expect(wideFour.boardMinimumWidth).toBe(842);
    expect(wideFour.editorRequiredWidth).toBeGreaterThan(wideFour.columnsRequiredWidth);
  });

  it("五列在工作台最小宽度保持看板最小列宽，空间不足交给横向滚动", () => {
    expect(getOverviewLayoutMetrics(962, 5)).toMatchObject({
      compact: true,
      boardMinimumWidth: 1032,
    });
    expect(getOverviewLayoutMetrics(600, 4)).toMatchObject({ boardMinimumWidth: 824 });
  });

  it("渲染三列标题、实际数量，并复用正式任务卡", () => {
    const html = renderBoard([
      task({ id: "pending", title: "未开始任务" }),
      task({ id: "working", status: "in_progress", title: "进行中任务" }),
      task({ id: "done", status: "completed", completedAt: NOW.toISOString(), title: "今天完成" }),
      task({ id: "old", status: "completed", completedAt: new Date(2026, 8, 21, 23).toISOString(), title: "昨天完成" }),
    ]);

    expect(html).toContain("未开始");
    expect(html).toContain("进行中");
    expect(html).toContain("已完成 · 今天");
    expect(html).toContain("overview-board-viewport");
    expect(html).toContain("未开始任务");
    expect(html).toContain("进行中任务");
    expect(html).toContain("今天完成");
    expect(html).not.toContain("昨天完成");
    expect(html).toContain('class="task-card');
    expect(html).not.toContain("overview-earlier-link");
    expect(html).not.toContain("查看更早");
  });

  it("列头只保留中性标记、状态名和右侧数量，不使用另一套状态色点", () => {
    const html = renderBoard([task({ id: "pending", title: "未开始任务" })]);

    expect(html).toContain('<h2>未开始</h2><span class="overview-column-count">1</span>');
    expect(html).toContain('class="overview-column-dot"');
    expect(html).not.toContain('overview-column-dot is-');
    expect(html).not.toContain("overview-column-drag-handle");
    expect(html).not.toContain("拖动未开始列");
  });

  it("附件图标化后仍通过悬停和可访问名称读到完整数量", () => {
    const html = renderBoard([task({ attachmentPaths: ["one.pdf", "two.pdf", "three.pdf"] })]);
    expect(html).toContain('aria-label="查看 3 个附件" title="查看 3 个附件"');
  });

  it.each(["城南广告", ""])("顶部操作与来源或标题共用一行，来源为%s", (customerName) => {
    const html = renderBoard([task({ customerName, title: "紧凑卡片", urgentAt: NOW.toISOString() })]);
    expect(html.includes('class="overview-card-heading"')).toBe(true);
    expect(html.indexOf('class="task-card-content"')).toBeLessThan(html.indexOf('class="task-top-actions"'));
    expect(html.indexOf('class="task-top-actions"')).toBeLessThan(html.indexOf('class="overview-card-heading-text"'));
    expect(html.match(/<h2>紧凑卡片<\/h2>/g)).toHaveLength(1);
  });

  it("总览采用与列表和侧栏相同的默认分类色，日期和状态不改变分类条", () => {
    const html = renderBoard([
      task({ id: "work", category: "工作", dueAt: new Date(2026, 8, 20).toISOString() }),
      task({ id: "study", category: "学习", status: "completed", completedAt: NOW.toISOString() }),
    ]);
    expect(html).toContain('--category-color:#72a2c8');
    expect(html).toContain('--category-color:#9b82c0');
  });

  it("空列默认只显示轻量提示，并为合法拖动提供短动作文案", () => {
    const html = renderBoard([task({ id: "working", status: "in_progress" })], ["pending", "in-progress"]);

    expect(html).toContain('class="overview-empty-drop" aria-live="polite">暂无任务</div>');
    expect(html).not.toContain("拖到这里");
    const pending = toWorkspaceTask(task({ status: "pending" }), { now: NOW });
    expect(overviewDropHint(pending, "in-progress")).toBe("开始处理");
    expect(overviewDropHint(pending, "completed")).toBe("标记完成");
  });

  it("待回复列开启时卡片只出现一次，更多菜单保留常用操作并去掉移动到整组", () => {
    const html = renderBoard([
      task({ id: "waiting", status: "in_progress", waitingAt: NOW.toISOString(), title: "等客户回信" }),
    ], ["pending", "in-progress", "waiting", "completed"]);

    expect(html.match(/data-task-id="waiting"/g)).toHaveLength(1);
    expect(html).toContain("待回复");
    expect(html).not.toContain("overview-move-control");
    expect(html).not.toContain("移动…");
    const actions = getWorkspaceTaskMenuActions(
      toWorkspaceTask(task({ status: "in_progress", waitingAt: NOW.toISOString() }), { now: NOW }),
    );
    expect(actions.map((action) => action.label)).toEqual(["完成", "撤回", "加急", "步骤", "取消待回复", "搁置", "删除"]);
    // 未开始可以直接完成，进行中和已完成菜单也保留各自的主要状态动作。
    const pending = getWorkspaceTaskMenuActions(toWorkspaceTask(task({ status: "pending" }), { now: NOW }));
    expect(pending.map((action) => action.label)).toEqual(["开始", "完成", "加急", "步骤", "搁置", "删除"]);
    expect(html).toContain("拖动等客户回信");
  });

  it("活动任务尚无有效步骤时，加急之后提供首次添加步骤入口", () => {
    for (const status of ["pending", "in_progress"] as const) {
      for (const steps of [undefined, [], [{ id: "blank", text: "  ", completed: false }]]) {
        const actions = getWorkspaceTaskMenuActions(toWorkspaceTask(task({ status, steps }), { now: NOW }));
        expect(actions.map(action => action.id)).toEqual(status === "pending"
          ? ["start", "complete", "urgent", "steps", "stop", "delete"]
          : ["complete", "reopen", "urgent", "steps", "stop", "delete"]);
        expect(actions.find(action => action.id === "steps")?.label).toBe("步骤");
      }
    }
  });

  it("已有有效步骤仍从圆环打开，菜单不重复步骤入口", () => {
    const actions = getWorkspaceTaskMenuActions(toWorkspaceTask(task({ steps: [{ id: "one", text: "确定内容", completed: false }] }), { now: NOW }));
    expect(actions.map(action => action.id)).toEqual(["start", "complete", "urgent", "stop", "delete"]);
  });

  it("完成及搁置任务也不重复提供菜单步骤入口", () => {
    for (const overrides of [{status:"completed" as const},{archivedAt:NOW.toISOString()}]) {
      for (const steps of [[], [{id:"blank",text:" ",completed:false}]]) {
        const model=toWorkspaceTask(task({...overrides,steps}),{now:NOW,archived:Boolean(overrides.archivedAt)});
        expect(getWorkspaceTaskMenuActions(model).map(action=>action.id)).toEqual(model.status==="stopped"?["delete"]:["reopen","delete"]);
      }
      const model=toWorkspaceTask(task({...overrides,steps:[{id:"one",text:"核对内容",completed:true}]}),{now:NOW,archived:Boolean(overrides.archivedAt)});
      expect(getWorkspaceTaskMenuActions(model).map(action=>action.id)).toEqual(model.status==="stopped"?["delete"]:["reopen","delete"]);
    }
  });

  it("进行中菜单保留完成、撤回及其他动作顺序，不重复步骤入口", () => {
    const model=toWorkspaceTask(task({status:"in_progress",steps:[{id:"one",text:"核对内容",completed:false}]}),{now:NOW});
    expect(getWorkspaceTaskMenuActions(model).map(action=>action.id)).toEqual(["complete","reopen","urgent","stop","delete"]);
  });

  it("总览卡片用顶部动作轨道分开加急与拖动，并把日期缩短但保留完整提示", () => {
    const html = renderBoard([
      task({
        id: "dense",
        dueAt: NOW.toISOString(),
        urgentAt: NOW.toISOString(),
        reminderAt: new Date(2026, 8, 23, 18, 0).toISOString(),
      }),
    ]);

    expect(html).toContain("task-top-actions");
    expect((html.match(/task-urgent-badge/g) ?? [])).toHaveLength(1);
    expect(html).toContain('aria-label="取消加急"');
    expect(html).toContain('aria-label="修改交付日期：今天交付"');
    expect(html).toContain('class="overview-signal-text">今天</span>');
    expect(html).not.toContain("overview-move-control");
  });

  it("显示列触发器关联轻量勾选组，不再声明操作菜单", () => {
    const html = renderToStaticMarkup(
      <OverviewColumnMenu
        columns={["pending", "completed"]}
        labels={labels}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="显示列"');
    expect(html).toContain('aria-controls=');
    expect(html).not.toContain('aria-haspopup="menu"');
  });

  it("工具栏列设置可仅显示图标，保留可访问名称", () => {
    const html = renderToStaticMarkup(<OverviewColumnMenu iconOnly columns={["pending","completed"]} labels={labels} onChange={()=>undefined}/>);
    expect(html).toContain('aria-label="显示列"');
    expect(html).not.toContain('<span>显示列</span>');
    expect(html).toContain('is-icon-only');
  });

  it("拖动落点规则禁止已完成直接进入待回复或搁置，搁置任务可恢复到活动列", () => {
    const completed = toWorkspaceTask(task({ status: "completed", completedAt: NOW.toISOString() }), { now: NOW });
    const pending = toWorkspaceTask(task({ status: "pending" }), { now: NOW });

    expect(isOverviewDropAllowed(completed, "completed", "waiting")).toBe(false);
    expect(isOverviewDropAllowed(completed, "completed", "stopped")).toBe(false);
    const held = toWorkspaceTask(task({ archivedAt: NOW.toISOString() }), { now: NOW, archived: true });
    expect(isOverviewDropAllowed(held, "stopped", "pending")).toBe(true);
    expect(overviewDropHint(pending, "stopped")).toBe("搁置任务");
    expect(isOverviewDropAllowed(completed, "completed", "pending")).toBe(true);
    expect(isOverviewDropAllowed(pending, "pending", "pending")).toBe(false);
  });

});
