import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { TodoTask } from "../../../contracts/todo";
import { toWorkspaceTask } from "./formalTodoAdapter";
import { WorkspaceTaskCard, type WorkspaceTaskCardProps } from "./WorkspaceTaskCard";

const task: TodoTask = {
  id: "file-target", customerName: "示例来源", title: "核对示例附件", note: "",
  status: "pending", receivedAt: "2026-10-17T09:00:00+08:00", dueAt: null,
  reminderAt: null, completedAt: null, attachmentPaths: [],
};

function renderCard(extra: Partial<WorkspaceTaskCardProps> = {}) {
  return renderToStaticMarkup(<WorkspaceTaskCard
    task={toWorkspaceTask(task)} categoryLabel="未分类" categoryColor="#888"
    selected={false} busy={false} onSelect={() => undefined} onAction={() => undefined}
    onToggleUrgent={() => undefined} onToggleWaiting={() => undefined} onDelete={() => undefined}
    onOpenAttachment={() => undefined} onShowReminder={() => undefined} {...extra}
  />);
}

describe("卡片外部文件拖入反馈", () => {
  it("导入中显示局部状态，并纳入卡片忙碌保护", () => {
    const html = renderCard({ attachmentDropBusy: true, onDropAttachments: async () => undefined });
    expect(html).toContain("正在添加附件…");
    expect(html).toContain("task-file-drop-feedback");
    expect(html).toContain('role="status"');
    expect(html).toContain("is-busy");
    expect(html).toContain('disabled=""');
  });

  it("没有接收接口的卡片保持原样", () => {
    expect(renderCard({ attachmentDropBusy: true })).not.toContain("task-file-drop-feedback");
    expect(renderCard()).not.toContain("添加附件到该任务");
  });
});
