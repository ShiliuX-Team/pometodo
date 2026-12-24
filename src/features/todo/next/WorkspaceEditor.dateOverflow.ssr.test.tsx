import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceEditor, type WorkspaceDraft, type WorkspaceEditorProps } from "./WorkspaceEditor";

function render(variant: "quick" | "full", dueDate = "") {
  const draft: WorkspaceDraft = { customerName: "", category: "", title: "示例", note: "", receivedAt: "2026-10-17",
    startDate: "", startTime: "", dueDate, dueTime: "", reminderAt: "", attachmentPaths: [] };
  const props: WorkspaceEditorProps = { variant, editing: false, draft, originalDraft: null, titleError: false,
    saving: false, addingAttachment: false, smartStage: "idle", smartArrangeAvailable: false, smartLabel: "示例",
    thumbnails: {}, sources: [], categories: [], onChange: () => undefined, onSave: () => undefined,
    onCancel: () => undefined, onOpenFullEditor: () => undefined, onStartSmartArrange: () => undefined,
    onRetrySmartArrange: () => undefined, onPasteScreenshot: () => undefined, onAddAttachments: () => undefined,
    onRemoveAttachment: () => undefined };
  return renderToStaticMarkup(<WorkspaceEditor {...props} />);
}

describe("没有浏览器布局的编辑器渲染", () => {
  it("两种形态均保留全部主行按钮及稳定位置编号，不猜测响应式隐藏", () => {
    for (const variant of ["quick", "full"] as const) {
      const html = render(variant);
      expect([...html.matchAll(/data-quick-date-index="(\d+)"/g)].map(match => match[1])).toEqual(["0", "1", "2", "3", "4"]);
      expect(html).not.toContain("更多快捷日期");
    }
  });
  it("已选日期的服务端结构明确以摘要替代快捷组", () => {
    for (const variant of ["quick", "full"] as const) {
      const html = render(variant, "2026-10-19");
      expect(html).toContain('aria-label="修改交付日期"');
      expect(html).not.toContain("data-quick-date-index");
    }
  });
});
