import { describe, expect, it } from "vitest";
import { createFloatingReminderDemo, isFloatingReminderDemoScene } from "./floatingReminderDemo";

describe("虚构浮球提醒验收", () => {
  it("仅接受固定场景，任意对象或未知场景不能启用", () => {
    expect(isFloatingReminderDemoScene("overdue")).toBe(true);
    expect(isFloatingReminderDemoScene("off")).toBe(true);
    expect(isFloatingReminderDemoScene("all")).toBe(false);
    expect(isFloatingReminderDemoScene({ scene: "due" })).toBe(false);
  });
  it("四种提醒和清单均使用保留ID与虚构资料，不预设提醒时间", () => {
    for (const scene of ["due", "today", "overdue", "tomorrow", "list"] as const) {
      const demo = createFloatingReminderDemo(scene, new Date(2026, 9, 5, 19));
      expect(demo.tasks.length).toBeGreaterThan(0);
      for (const task of demo.tasks) {
        expect(task.id.startsWith("__floating_demo__")).toBe(true);
        expect(task.attachmentPaths).toEqual([]);
        expect(task.reminderAt).toBeNull();
        expect(task.title).not.toContain("【验收】");
      }
      expect(demo.tip?.buttons.some(button => button.action.kind === "remind") ?? false).toBe(false);
    }
  });
  it("逾期与今日以本地日历生成，清单包含7天、5天及今日", () => {
    const now = new Date(2026, 9, 5, 19);
    expect(createFloatingReminderDemo("overdue", now).tip?.text).toBe("逾期7天");
    const rows = createFloatingReminderDemo("list", now).tasks;
    expect(rows).toHaveLength(3);
    expect(new Date(rows[0].dueAt!).getDate()).toBe(28);
    expect(new Date(rows[2].dueAt!).getDate()).toBe(5);
  });
});
