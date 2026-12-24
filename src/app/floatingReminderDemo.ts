import type { TodoTask } from "../contracts/todo";
import { EMPTY_PROACTIVE_STATE, pickProactiveTip, type ProactiveTip } from "./xiaomoProactive";
import type { TodoReminderView } from "./FloatingBall";

export type FloatingReminderDemoScene = "due" | "today" | "overdue" | "tomorrow" | "list" | "off";
export interface FloatingReminderDemo {
  scene: Exclude<FloatingReminderDemoScene, "off">;
  sequence?: number;
  tasks: TodoTask[];
  reminder: TodoReminderView | null;
  tip: ProactiveTip | null;
}
export function isFloatingReminderDemoScene(value: unknown): value is FloatingReminderDemoScene {
  return typeof value === "string" && ["due", "today", "overdue", "tomorrow", "list", "off"].includes(value);
}
export function createFloatingReminderDemo(scene: Exclude<FloatingReminderDemoScene, "off">, now = new Date()): FloatingReminderDemo {
  const date = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 18).toISOString();
  const task = (id: string, title: string, offset: number): TodoTask => ({
    id: `__floating_demo__${id}`, title, customerName: "示例客户", note: "",
    status: "pending", receivedAt: date(-20), updatedAt: date(-20), dueAt: date(offset),
    reminderAt: null, completedAt: null, attachmentPaths: [],
  });
  const rows = scene === "list" ? [task("late7", "核对报价单成本并发送最新版本模板至项目负责人邮箱", -7), task("late5", "提交季度报销单", -5), task("today", "发送项目方案", 0)]
    : [task(scene, scene === "due" ? "提交项目资料并确认客户收到最新版本的完整项目方案" : "发送项目方案", scene === "overdue" ? -7 : scene === "tomorrow" ? 1 : 0)];
  const reminder: TodoReminderView | null = scene === "due" ? {
    instanceId: "__floating_demo__reminder", taskId: rows[0].id, revision: 1,
    title: rows[0].title, customerName: rows[0].customerName, originalAt: now.toISOString(),
    nextTriggerAt: now.toISOString(), status: "delivered", deliveredAt: now.toISOString(), handledAt: null, action: null,
  } : null;
  const tip = scene !== "list" && scene !== "due" ? pickProactiveTip(rows, now, EMPTY_PROACTIVE_STATE, undefined, "交付") : null;
  return { scene, tasks: rows, reminder, tip };
}
