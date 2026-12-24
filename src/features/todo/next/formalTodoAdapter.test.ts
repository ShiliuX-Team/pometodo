import { describe, expect, it } from "vitest";
import { toWorkspaceTask } from "./formalTodoAdapter";
import { getWorkspaceGroups } from "./workspaceGroups";
import { dueWordsFor } from "../todoModel";
import type { TodoTask } from "../../../contracts/todo";

const words = dueWordsFor("交付");
const NOW = new Date(2026, 8, 16, 10, 0, 0);

function task(overrides: Partial<TodoTask> = {}): TodoTask {
  return {
    id: "task-1",
    customerName: "城南广告",
    title: "整理报价清单",
    note: "备注",
    status: "pending",
    receivedAt: new Date(2026, 8, 8, 9, 0, 0).toISOString(),
    dueAt: null,
    reminderAt: null,
    urgentAt: null,
    completedAt: null,
    attachmentPaths: [],
    archivedAt: null,
    ...overrides,
  };
}

function convert(overrides: Partial<TodoTask> = {}, options: Parameters<typeof toWorkspaceTask>[1] = {}) {
  return toWorkspaceTask(task(overrides), { now: NOW, words, ...options });
}

describe("正式任务到展示模型的映射", () => {
  it("完成任务保留的提醒配置不冒充仍会响的调度", () => {
    const reminderAt = new Date(2026, 8, 17, 12).toISOString();
    const completed = convert({ status: "completed", reminderAt, reminderNextAt: null });
    expect(completed.reminderLabel).toBe("");
    expect(completed.reminderSet).toBe(false);
    expect(convert({ reminderAt }, { archived: true }).reminderLabel).toBe("");
    expect(convert({ status: "pending", reminderAt, reminderNextAt: reminderAt }).reminderSet).toBe(true);
  });
  it("来源、接收日期与附件数量取自真实字段", () => {
    const mapped = convert({ attachmentPaths: ["a.png", "b.png"] });
    expect(mapped.source).toBe("城南广告");
    expect(mapped.receivedLabel).toBe("9月8日");
    expect(mapped.attachmentCount).toBe(2);
    expect(mapped.status).toBe("pending");
  });

  it("逾期任务按天给出红色提醒", () => {
    const mapped = convert({ dueAt: new Date(2026, 8, 13).toISOString() });
    expect(mapped.dueLabel).toBe("逾期 3 天");
    expect(mapped.dueTone).toBe("danger");
  });

  it("今天到期的任务给出当日提醒，未来日期不加急也不告警", () => {
    const today = convert({ dueAt: new Date(2026, 8, 16).toISOString() });
    expect(today.dueTone).toBe("warning");
    expect(today.dueLabel).toBe("今天交付");
    const tomorrow = convert({ dueAt: new Date(2026, 8, 17).toISOString() });
    // 明天和今天分色：今天黄，明天中性灰底
    expect(tomorrow.dueTone).toBe("soon");
    const later = convert({ dueAt: new Date(2026, 8, 28).toISOString() });
    expect(later.dueLabel).toBe("9月28日");
    expect(later.dueTone).toBe("muted");
  });

  it("开始日期独立显示，不冒充或覆盖交付日期", () => {
    const startOnly = convert({ startAt: new Date(2026, 8, 16).toISOString() });
    expect(startOnly.startLabel).toBe("今天开始");
    expect(startOnly.startTone).toBe("warning");
    expect(startOnly.dueLabel).toBe("");
    const tomorrowStart = convert({ startAt: new Date(2026, 8, 17).toISOString() });
    expect(tomorrowStart.startTone).toBe("soon");

    const both = convert({
      startAt: new Date(2026, 8, 16).toISOString(),
      dueAt: new Date(2026, 8, 16).toISOString(),
    });
    expect(both.startLabel).toBe("今天开始");
    expect(both.startTone).toBe(both.dueTone);
    expect(both.dueLabel).toBe("今天交付");
  });

  it("加急只对未完成任务生效", () => {
    expect(convert({ urgentAt: new Date(2026, 8, 15).toISOString() }).urgent).toBe(true);
    expect(convert({ urgentAt: new Date(2026, 8, 15).toISOString(), status: "completed" }).urgent).toBe(false);
  });

  it("已搁置任务展示为 stopped 且不带交付胶囊", () => {
    const mapped = convert({ dueAt: new Date(2026, 8, 13).toISOString() }, { archived: true });
    expect(mapped.status).toBe("stopped");
    expect(mapped.dueLabel).toBe("");
    expect(mapped.urgent).toBe(false);
  });

  it("未到点的提醒给出可读时间，没设提醒时两个字段都空", () => {
    const mapped = convert({ reminderAt: new Date(2026, 8, 16, 15, 30, 0).toISOString() });
    expect(mapped.reminderLabel).toBe("9月16日 15:30 提醒");
    expect(mapped.reminderSet).toBe(true);
    expect(convert({ reminderAt: null }).reminderLabel).toBe("");
    expect(convert({ reminderAt: null }).reminderSet).toBe(false);
  });

  it("提醒到点后不再显示时间文字，只留铃铛入口", () => {
    const past = convert({ reminderAt: new Date(2026, 8, 16, 9, 30, 0).toISOString() });
    expect(past.reminderLabel).toBe("");
    expect(past.reminderSet).toBe(true);
  });

  it("点过「10分钟后再提醒」的提醒标出「改到」，不拿改后的时间冒充用户设的", () => {
    const deferred = convert({
      reminderAt: new Date(2026, 8, 16, 9, 30, 0).toISOString(),
      reminderNextAt: new Date(2026, 8, 16, 15, 0, 0).toISOString(),
    });
    expect(deferred.reminderLabel).toBe("改到 9月16日 15:00 提醒");
    expect(deferred.reminderSnoozedFrom).toBe("9月16日 09:30");
    // 没改过的提醒不带这个前缀，也不占提示语。
    const plain = convert({ reminderAt: new Date(2026, 8, 16, 15, 30, 0).toISOString() });
    expect(plain.reminderLabel).toBe("9月16日 15:30 提醒");
    expect(plain.reminderSnoozedFrom).toBe("");
  });

  it("进行中状态映射为展示用的 in-progress", () => {
    expect(convert({ status: "in_progress" }).status).toBe("in-progress");
  });
});

describe("工作区列表分组", () => {
  it("今日优先分出加急和已逾期，其余按真实进度分组且不重复", () => {
    const tasks = [
      convert({ id: "a", urgentAt: new Date(2026, 8, 15).toISOString() }),
      convert({ id: "b", dueAt: new Date(2026, 8, 12).toISOString() }),
      convert({ id: "c", status: "in_progress", dueAt: new Date(2026, 8, 20).toISOString() }),
      convert({ id: "d", dueAt: NOW.toISOString() }),
    ];
    const groups = getWorkspaceGroups(tasks, "today", false, NOW);
    expect(groups.map((group) => group.label)).toEqual(["加急", "已逾期", "进行中", "未开始"]);
    expect(groups[0].tasks.map((item) => item.id)).toEqual(["a"]);
    expect(groups[1].tasks.map((item) => item.id)).toEqual(["b"]);
    expect(groups[2].tasks.map((item) => item.id)).toEqual(["c"]);
    expect(groups[3].tasks.map((item) => item.id)).toEqual(["d"]);
  });

  it("今天开始和今天交付不会把未开始任务展示成进行中", () => {
    const tasks = [
      convert({ id: "due", dueAt: NOW.toISOString() }),
      convert({ id: "start", startAt: NOW.toISOString() }),
      convert({ id: "started", status: "in_progress", startAt: NOW.toISOString() }),
    ];
    const groups = getWorkspaceGroups(tasks, "today", false, NOW);
    expect(groups.map(group => [group.label, group.tasks.map(item => item.id)]))
      .toEqual([["进行中", ["started"]], ["未开始", ["due", "start"]]]);
    expect(tasks.map(item => item.task.status)).toEqual(["pending", "pending", "in_progress"]);
  });

  it("已完成：今天、昨天、前天各一组并展开，更早的合成一组默认折叠", () => {
    const tasks = [
      convert({ id: "t", status: "completed", completedAt: new Date(2026, 8, 16, 8).toISOString() }),
      convert({ id: "y", status: "completed", completedAt: new Date(2026, 8, 15, 8).toISOString() }),
      convert({ id: "b", status: "completed", completedAt: new Date(2026, 8, 14, 8).toISOString() }),
      convert({ id: "o", status: "completed", completedAt: new Date(2026, 8, 10, 8).toISOString() }),
      convert({ id: "o2", status: "completed", completedAt: new Date(2026, 7, 1, 8).toISOString() }),
    ];
    const groups = getWorkspaceGroups(tasks, "completed", false, NOW);
    expect(groups.map((group) => [group.label, group.tasks.map((task) => task.id)]))
      .toEqual([["今天", ["t"]], ["昨天", ["y"]], ["前天", ["b"]], ["更早", ["o", "o2"]]]);
    expect(groups.map((group) => group.defaultExpanded)).toEqual([true, true, true, false]);
  });

  it("搜索时按状态归组，避免已完成混进进行中", () => {
    const tasks = [
      convert({ id: "p" }),
      convert({ id: "d", status: "completed", completedAt: NOW.toISOString() }),
    ];
    const groups = getWorkspaceGroups(tasks, "today", true, NOW);
    expect(groups.map((group) => group.label)).toEqual(["未开始", "已完成"]);
  });

  it("未开始等普通视图不分组", () => {
    const groups = getWorkspaceGroups([convert(), convert({ id: "b" })], "pending", false, NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe("");
    expect(groups[0].tasks).toHaveLength(2);
  });
});
