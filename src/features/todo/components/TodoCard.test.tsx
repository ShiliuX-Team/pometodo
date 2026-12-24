import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import TodoCard from "./TodoCard";
import type { TodoTask } from "../../../contracts/todo";

function task(overrides: Partial<TodoTask> = {}): TodoTask {
  return {
    id: "task-1",
    customerName: "示例客户",
    title: "确认展板尺寸",
    note: "",
    status: "pending",
    receivedAt: "2026-09-05T09:00:00.000Z",
    dueAt: null,
    urgentAt: null,
    completedAt: null,
    attachmentPaths: [],
    archivedAt: null,
    ...overrides,
  };
}

function cardProps(overrides: Partial<Parameters<typeof TodoCard>[0]> = {}) {
  return {
    task: task(),
    enterIndex: 0,
    dueInfo: null,
    highlighted: false,
    busy: false,
    onOpenEdit: () => {},
    onSetUrgent: () => {},
    onOpenDeferPicker: () => {},
    onWorkflowAction: () => {},
    onOpenAttachment: () => {},
    ...overrides,
  };
}

describe("任务卡片截图入口", () => {
  it("只显示图片图标与数量，不再显示查看文字", () => {
    const one = renderToStaticMarkup(<TodoCard {...cardProps({ task: task({ attachmentPaths: ["a.png"] }) })} />);
    expect(one).toContain("todo-card-attachment-badge");
    expect(one).toContain(">1<");
    expect(one).not.toMatch(/todo-control-label">查看/);
    const two = renderToStaticMarkup(<TodoCard {...cardProps({ task: task({ attachmentPaths: ["a.png", "b.png"] }) })} />);
    expect(two).toContain(">2<");
    expect(two).not.toContain("张截图</span>");
  });
  it("悬停与无障碍标签保留完整说明", () => {
    const html = renderToStaticMarkup(<TodoCard {...cardProps({ task: task({ attachmentPaths: ["a.png", "b.png"] }) })} />);
    expect(html).toContain("title=\"查看 2 张截图\"");
    expect(html).toContain("aria-label=\"查看 2 张截图\"");
  });
  it("无附件时不渲染截图入口", () => {
    const html = renderToStaticMarkup(<TodoCard {...cardProps()} />);
    expect(html).not.toContain("todo-card-attachment-badge");
  });
  it("附件入口只保留轻量图标与数量，不显示容器胶囊", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.pometodo-todo \.todo-card-attachment-badge\s*\{[^}]*border: 0;[^}]*background: transparent;/s);
    expect(css).toMatch(/\.pometodo-todo \.todo-card-attachment-badge svg\s*\{[^}]*width: 14px;[^}]*height: 14px;/s);
  });
});
describe("已搁置列表卡片", () => {
  it("带 restorable 样式且只提供恢复操作，文案为恢复", () => {
    const html = renderToStaticMarkup(
      <TodoCard {...cardProps({ restorable: true, task: task({ status: "in_progress" }) })} />,
    );
    expect(html).toContain("restorable");
    expect(html).toContain("aria-label=\"恢复\"");
    expect(html).not.toContain("todo-urgent-action");
    expect(html).not.toContain("加急");
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.pometodo-todo \.todo-card\.restorable \.notibar\s*\{\s*background: var\(--text-secondary\);/);
    expect(css).toMatch(/\.pometodo-todo \.todo-card \.notibar\s*\{[^}]*width: 1px;/s);
    expect(css).toContain("border: 1px solid transparent;");
  });
  it("已搁置卡片不伪装成交付完成，显示搁置日期", () => {
    const urgentArchived = renderToStaticMarkup(
      <TodoCard {...cardProps({ restorable: true, dueInfo: { tone: "overdue", label: "逾期 1 天" }, task: task({ status: "in_progress", urgentAt: "2026-09-09T02:00:00.000Z", dueAt: "2026-09-01T00:00:00.000Z", archivedAt: "2026-09-03T12:00:00.000Z" }) })} />,
    );
    expect(urgentArchived).not.toContain("todo-card-urgent-badge");
    expect(urgentArchived).not.toContain("今日交付");
    expect(urgentArchived).not.toContain("逾期 1 天");
    expect(urgentArchived).toContain("todo-card-status-pill archived");
    expect(urgentArchived).toContain("于9月3日止");
    expect(urgentArchived).not.toContain(">于9月3日</span>");
    expect(urgentArchived).not.toContain("终止于");
    expect(urgentArchived).not.toContain(">已搁置<");
    expect(urgentArchived).not.toContain("todo-card-due-badge");
    const noDue = renderToStaticMarkup(
      <TodoCard {...cardProps({ restorable: true, task: task({ dueAt: null, archivedAt: "2026-09-09T02:00:00.000Z" }) })} />,
    );
    expect(noDue).not.toContain("todo-card-due-badge");
  });
  it("已搁置列表标题圆点使用深灰色", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.pometodo-todo \.todo-group-title\.todo-archived-summary b \{ background: var\(--group-dot\); \}/);
  });

  it("左侧色条只表达交付语义，完成任务统一使用克制绿色", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).not.toContain(".todo-card.status-in_progress { --color: var(--blue); }");
    expect(css).toContain(".todo-card.status-completed { --color: var(--green-muted); }");
    expect(css).toContain(".todo-card.tone-upcoming .todo-card-due-badge");
    expect(css).toContain("background: color-mix(in srgb, var(--text-secondary) 6%, var(--panel-bg));");
  });
});

describe("今日卡片的信息层级", () => {
  it("不重复显示与底部到期徽章相同的逾期或今日到期状态", () => {
    const overdue = renderToStaticMarkup(
      <TodoCard {...cardProps({
        todayContext: true,
        dueInfo: { tone: "overdue", label: "逾期 1 天" },
        task: task({ dueAt: "2026-09-01T00:00:00.000Z" }),
      })} />,
    );
    expect(overdue).not.toContain("todo-card-status-pill overdue");
    expect(overdue).toContain("逾期 1 天");

    const inProgress = renderToStaticMarkup(
      <TodoCard {...cardProps({
        todayContext: true,
        dueInfo: { tone: "today", label: "今天" },
        task: task({ status: "in_progress", dueAt: "2026-09-10T00:00:00.000Z" }),
      })} />,
    );
    expect(inProgress).toContain("todo-card-status-pill upcoming");
    expect(inProgress).toContain("进行中");
  });
});

describe("已完成卡片的交付标签", () => {
  it("按时交付不再显示可重新选择日期的日历图标", () => {
    const html = renderToStaticMarkup(<TodoCard {...cardProps({
      task: task({ status: "completed", dueAt: "2026-09-10T00:00:00.000Z", completedAt: "2026-09-10T08:00:00.000Z" }),
      dueInfo: { tone: "completed", label: "按时交付" },
    })} />);
    expect(html).toContain("按时交付");
    expect(html).not.toMatch(/todo-card-due-badge[^>]*>\s*<svg/);
  });
});

describe("卡片信息与标签层级", () => {
  it("客户名称比备注更清晰，但日期仍保持低权重且不显示收字或圆点", () => {
    const html = renderToStaticMarkup(<TodoCard {...cardProps({
      task: task({ customerName: "河西客户", receivedAt: "2026-09-09T00:00:00.000Z", note: "备注" }),
    })} />);
    expect(html).toContain("河西客户");
    expect(html).toContain("9月9日");
    expect(html).not.toContain("收 9月9日");
    expect(html).not.toContain("·");
  });

  it("交付与加急标签缩小并使用更淡的无边框底色", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.pometodo-todo \.todo-card-status-pill, \.pometodo-todo \.todo-card-urgent-badge\s*\{[^}]*height: 17px;[^}]*padding: 0 7px;[^}]*border: 0;[^}]*font: 400 10px\/15px/s);
    expect(css).toMatch(/\.pometodo-todo \.todo-card-due-badge, \.pometodo-todo \.todo-card-attachment-badge\s*\{[^}]*min-height: 19px;[^}]*padding: 1px 7px;[^}]*border: 0;/s);
    expect(css).toContain("color-mix(in srgb, var(--red) 8%, var(--panel-bg))");
    expect(css).toContain("color-mix(in srgb, var(--amber) 9%, var(--panel-bg))");
  });

  it("客户名称颜色高于备注颜色", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.pometodo-todo \.todo-card-person\s*\{[^}]*color: var\(--text-secondary\);/s);
    expect(css).toMatch(/\.pometodo-todo \.todo-card-note\s*\{[^}]*color: var\(--text-muted\);/s);
  });
});
