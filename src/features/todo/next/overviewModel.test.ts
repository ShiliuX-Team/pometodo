import { describe, expect, it } from "vitest";
import type { TodoTask } from "../../../contracts/todo";
import { toWorkspaceTask } from "./formalTodoAdapter";
import {
  DEFAULT_OVERVIEW_COLUMNS,
  OVERVIEW_COLUMN_IDS,
  filterOverviewTasks,
  groupOverviewTasks,
  normalizeOverviewColumns,
  normalizeOverviewPreferences,
  readOverviewPreferences,
  writeOverviewPreferences,
  type OverviewColumnId,
} from "./overviewModel";

const NOW = new Date(2026, 8, 22, 10, 30, 0);

function task(overrides: Partial<TodoTask> = {}): TodoTask {
  return {
    id: "task-1",
    customerName: "城南广告",
    category: "工作",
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

function mapTask(item: TodoTask) {
  return toWorkspaceTask(item, { now: NOW });
}

describe("工作台总览分组", () => {
  it("按活动状态分列，并只把本地今天完成的任务放进今天完成", () => {
    const items = [
      mapTask(task({ id: "pending" })),
      mapTask(task({ id: "working", status: "in_progress" })),
      mapTask(task({ id: "done-today", status: "completed", completedAt: new Date(2026, 8, 22, 9, 0).toISOString() })),
      mapTask(task({ id: "done-yesterday", status: "completed", completedAt: new Date(2026, 8, 21, 23, 59).toISOString() })),
    ];

    const groups = groupOverviewTasks(items, DEFAULT_OVERVIEW_COLUMNS, NOW);

    expect(groups.pending.map((item) => item.id)).toEqual(["pending"]);
    expect(groups["in-progress"].map((item) => item.id)).toEqual(["working"]);
    expect(groups.completed.map((item) => item.id)).toEqual(["done-today"]);
    expect(groups.completed).not.toContainEqual(expect.objectContaining({ id: "done-yesterday" }));
  });

  it("待回复开启时独占卡片，关闭时回到真实状态列", () => {
    const waiting = mapTask(task({ id: "waiting", status: "in_progress", waitingAt: NOW.toISOString() }));

    expect(groupOverviewTasks([waiting], ["pending", "waiting"], NOW)).toMatchObject({
      pending: [],
      waiting: [waiting],
    });
    expect(groupOverviewTasks([waiting], ["pending"], NOW)).toMatchObject({
      pending: [],
    });
    expect(groupOverviewTasks([waiting], ["in-progress"], NOW)["in-progress"]).toEqual([waiting]);
  });

  it("完成列按完成时间倒序，并忽略异常完成时间", () => {
    const later = mapTask(task({ id: "later", status: "completed", completedAt: new Date(2026, 8, 22, 9, 30).toISOString() }));
    const earlier = mapTask(task({ id: "earlier", status: "completed", completedAt: new Date(2026, 8, 22, 8, 30).toISOString() }));
    const invalid = mapTask(task({ id: "invalid", status: "completed", completedAt: "not-a-date" }));

    expect(groupOverviewTasks([earlier, invalid, later], ["completed"], NOW).completed.map((item) => item.id)).toEqual([
      "later",
      "earlier",
    ]);
  });
});

describe("工作台总览偏好与筛选", () => {
  it("列归一化保留合法顺序，旧偏好保持原显隐并补充默认完整顺序", () => {
    expect(normalizeOverviewColumns(["completed", "waiting", "pending", "in-progress"]))
      .toEqual(["completed", "waiting", "pending", "in-progress"]);
    expect(normalizeOverviewColumns(["completed", "pending"]))
      .toEqual(["completed", "pending"]);
    expect(normalizeOverviewPreferences({ columns: ["completed", "waiting"], lastEntry: "overview" }))
      .toEqual({ columns: ["waiting", "completed"], order: [...OVERVIEW_COLUMN_IDS], lastEntry: "overview" });
  });

  it("完整列顺序持久化，隐藏再显示及重新读取不会改变用户位置", () => {
    let raw: string | null = null;
    const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; } };
    const order: OverviewColumnId[] = ["in-progress", "stopped", "pending", "waiting", "completed"];
    writeOverviewPreferences(storage, { columns: ["pending", "in-progress", "stopped"], order, lastEntry: "overview" });
    expect(readOverviewPreferences(storage).columns).toEqual(["in-progress", "stopped", "pending"]);
    writeOverviewPreferences(storage, { columns: ["pending", "stopped"] });
    expect(readOverviewPreferences(storage).order).toEqual(order);
    writeOverviewPreferences(storage, { columns: ["pending", "stopped", "in-progress"] });
    expect(readOverviewPreferences(storage)).toEqual({ columns: ["in-progress", "stopped", "pending"], order, lastEntry: "overview" });
  });

  it("旧完整顺序补入新增搁置列，新增列默认不勾选", () => {
    const preferences = normalizeOverviewPreferences({ columns: ["in-progress", "pending"], order: ["in-progress", "pending", "waiting", "completed"] });
    expect(preferences.order).toEqual(["in-progress", "pending", "waiting", "completed", "stopped"]);
    expect(preferences.columns).toEqual(["in-progress", "pending"]);
  });

  it("搜索和分类取交集，并保留稳定的活动任务顺序", () => {
    const items = [
      task({ id: "match", category: "工作", title: "跟进报价" }),
      task({ id: "wrong-category", category: "生活", title: "跟进报价" }),
      task({ id: "wrong-query", category: "工作", title: "整理发票" }),
    ];

    expect(filterOverviewTasks(items, "报价", "工作").map((item) => item.id)).toEqual(["match"]);
  });

  it("未知、重复或全部隐藏的列偏好回退到默认三列", () => {
    expect(normalizeOverviewColumns(["pending", "pending", "unknown"])).toEqual(DEFAULT_OVERVIEW_COLUMNS);
    expect(normalizeOverviewColumns([])).toEqual(DEFAULT_OVERVIEW_COLUMNS);
    expect(normalizeOverviewColumns(["unknown"] as unknown as OverviewColumnId[])).toEqual(DEFAULT_OVERVIEW_COLUMNS);
    expect(normalizeOverviewPreferences({ columns: ["waiting", "completed"], lastEntry: "overview" })).toEqual({
      columns: ["waiting", "completed"],
      order: [...OVERVIEW_COLUMN_IDS],
      lastEntry: "overview",
    });
    expect(normalizeOverviewPreferences({ columns: ["bad"], lastEntry: "bad" })).toEqual({
      columns: DEFAULT_OVERVIEW_COLUMNS,
      order: [...OVERVIEW_COLUMN_IDS],
      lastEntry: "list",
    });
  });

  it("归档任务不进总览，存储异常时读写仍回到安全默认值", () => {
    const archived = toWorkspaceTask(task({ id: "archived", archivedAt: NOW.toISOString() }), { now: NOW, archived: true });
    expect(groupOverviewTasks([archived], DEFAULT_OVERVIEW_COLUMNS, NOW)).toMatchObject({
      pending: [],
      "in-progress": [],
      completed: [],
    });

    let raw = "{bad";
    const storage = {
      getItem: () => raw,
      setItem: (_key: string, value: string) => { raw = value; },
    };
    expect(readOverviewPreferences(storage)).toEqual({ columns: DEFAULT_OVERVIEW_COLUMNS, order: [...OVERVIEW_COLUMN_IDS], lastEntry: "list" });
    expect(writeOverviewPreferences(storage, { columns: ["waiting", "completed"], lastEntry: "overview" })).toEqual({
      columns: ["waiting", "completed"],
      order: [...OVERVIEW_COLUMN_IDS],
      lastEntry: "overview",
    });
    expect(readOverviewPreferences(storage)).toEqual({ columns: ["waiting", "completed"], order: [...OVERVIEW_COLUMN_IDS], lastEntry: "overview" });
  });

  it("已搁置独占一列，不受搁置日期限制，也不进入活动及今天完成列", () => {
    const held = toWorkspaceTask(task({ id: "held", status: "in_progress", archivedAt: new Date(2026, 7, 1).toISOString(), waitingAt: NOW.toISOString() }), { now: NOW, archived: true });
    const groups = groupOverviewTasks([held], ["pending", "in-progress", "waiting", "completed", "stopped"], NOW);
    expect(groups.stopped).toEqual([held]);
    expect(groups.pending).toEqual([]);
    expect(groups["in-progress"]).toEqual([]);
    expect(groups.waiting).toEqual([]);
    expect(groups.completed).toEqual([]);
    expect(groupOverviewTasks([held], DEFAULT_OVERVIEW_COLUMNS, NOW).stopped).toEqual([held]);
  });
});
