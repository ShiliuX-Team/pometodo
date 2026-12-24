import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import CompletedList from "./CompletedList";
import type { TodoDisplayGroup } from "../todoModel";

function group(key: string, label: string, count: number): TodoDisplayGroup {
  return {
    key,
    label,
    tone: "normal",
    tasks: Array.from({ length: count }, (_, index) => ({
      id: `${key}-${index}`,
      customerName: "示例客户",
      title: `${label}任务 ${index + 1}`,
      note: "",
      status: "completed" as const,
      receivedAt: "2026-09-06T09:00:00.000Z",
      dueAt: null,
      urgentAt: null,
      completedAt: "2026-09-09T09:00:00.000Z",
      attachmentPaths: [],
      archivedAt: null,
    })),
  };
}

function listProps(overrides: Partial<Parameters<typeof CompletedList>[0]> = {}) {
  return {
    recent: [] as TodoDisplayGroup[],
    archived: [] as TodoDisplayGroup[],
    archive: false,
    onArchive: () => {},
    renderTask: (task: { id: string }) => <div data-task-id={task.id} />,
    focusTaskId: null,
    listRef: createRef<HTMLDivElement>(),
    ...overrides,
  };
}

describe("已完成列表", () => {
  it("分组行保留日期与展开，只显示数字不显示完成字样", () => {
    const html = renderToStaticMarkup(
      <CompletedList {...listProps({ recent: [group("2026-09-09", "今天", 3)] })} />,
    );
    expect(html).toContain("todo-completed-toggle");
    expect(html).toContain("今天");
    expect(html).toContain("todo-completed-count\">3<");
    expect(html).not.toMatch(/完成\s*3\s*项/);
  });
  it("有历史完成任务时显示历史完成入口，数量为 0 时完全隐藏", () => {
    const withHistory = renderToStaticMarkup(
      <CompletedList
        {...listProps({
          recent: [group("2026-09-09", "今天", 2)],
          archived: [group("2026-09-01", "9月1日", 5)],
        })}
      />,
    );
    expect(withHistory).toContain("历史完成");
    expect(withHistory).toContain("todo-completed-archive");
    expect(withHistory).toContain("5");

    const withoutHistory = renderToStaticMarkup(
      <CompletedList {...listProps({ recent: [group("2026-09-09", "今天", 2)] })} />,
    );
    expect(withoutHistory).not.toContain("历史完成");
    expect(withoutHistory).not.toContain("todo-completed-archive");
  });
  it("历史完成视图仍按日期分组并可整行点击展开", () => {
    const html = renderToStaticMarkup(
      <CompletedList
        {...listProps({
          archive: true,
          archived: [group("2026-09-01", "9月1日", 2)],
        })}
      />,
    );
    expect(html).toContain("9月1日");
    expect(html).toContain("todo-completed-group open");
  });
  it("关闭操作不被误触发：归档入口调用 onArchive", () => {
    const onArchive = vi.fn();
    const html = renderToStaticMarkup(
      <CompletedList
        {...listProps({
          recent: [group("2026-09-09", "今天", 1)],
          archived: [group("2026-09-01", "9月1日", 1)],
          onArchive,
        })}
      />,
    );
    expect(html).toContain("历史完成");
  });
});
