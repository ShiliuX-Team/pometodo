/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import TodoDialog, { smartArrangeToneClass, type TodoRecognitionView } from "./TodoDialog";
import { toTodoDateOffsetInputValue } from "../todoModel";
import type { TodoDraftFields } from "../todoModel";

const draft: TodoDraftFields = { customerName: "", title: "", note: "", receivedAt: toTodoDateOffsetInputValue(0), dueAt: toTodoDateOffsetInputValue(0), attachmentPaths: [] };
const idle: TodoRecognitionView = { kind: "idle" };
function dialogProps(overrides: Partial<Parameters<typeof TodoDialog>[0]> = {}) {
  return {
    editing: false, draft, customerError: false, titleError: false, recognitionView: idle,
    quickDueOptions: [], customerSuggestions: [], attachmentThumbs: {}, saving: false, addingAttachment: false,
    onCustomerInput: () => {}, onTitleInput: () => {}, onNoteInput: () => {}, onReceivedInput: () => {}, onDueInput: () => {}, onReminderInput: () => {},
    onClose: () => {}, onSave: () => {}, onDelete: () => {}, onArchive: () => {}, onRecognize: () => {},
    onImportAttachments: () => {}, onRemoveAttachment: () => {}, onOpenAttachment: () => {},
    ...overrides,
  };
}

describe("新增/编辑页智能整理按钮", () => {
  it("三档视觉权重映射到固定类名，缺省按中等强调", () => {
    expect(smartArrangeToneClass("primary")).toBe("tone-primary");
    expect(smartArrangeToneClass("medium")).toBe("tone-medium");
    expect(smartArrangeToneClass("secondary")).toBe("tone-secondary");
    expect(smartArrangeToneClass(undefined)).toBe("tone-medium");
  });
  it("可用时按钮显示粘贴并整理并带主按钮样式", () => {
    const html = renderToStaticMarkup(<TodoDialog {...dialogProps({ smartArrangeAvailable: true, smartArrangeLabel: "购买次数", smartArrangeTone: "primary" })} />);
    expect(html).toContain("粘贴并整理");
    expect(html).toContain("tone-primary");
    expect(html).not.toContain("购买次数");
  });
  it("未启用时透传服务端状态文案与对应档位", () => {
    const html = renderToStaticMarkup(<TodoDialog {...dialogProps({ smartArrangeLabel: "登录体验智能整理", smartArrangeTone: "medium" })} />);
    expect(html).toContain("登录体验智能整理");
    expect(html).toContain("tone-medium");
    const secondary = renderToStaticMarkup(<TodoDialog {...dialogProps({ smartArrangeLabel: "暂不可用", smartArrangeTone: "secondary" })} />);
    expect(secondary).toContain("暂不可用");
    expect(secondary).toContain("tone-secondary");
  });
  it("整理中保持按钮尺寸、禁用重复点击", () => {
    const html = renderToStaticMarkup(<TodoDialog {...dialogProps({ recognitionView: { kind: "loading" }, smartArrangeAvailable: true, smartArrangeTone: "primary" })} />);
    expect(html).toContain("整理中…");
    expect(html).toMatch(/todo-recognize-btn tone-primary[^>]*disabled/);
  });
  it("按钮覆盖浅深主题的 hover 与键盘焦点样式", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    for (const tone of ["primary", "medium", "secondary"]) {
      expect(css).toContain(`.pometodo-todo .todo-dialog-header .todo-recognize-btn.tone-${tone}`);
      expect(css).toContain(`.pometodo-todo .todo-dialog-header .todo-recognize-btn.tone-${tone}:hover:not(:disabled)`);
    }
    expect(css).toMatch(/\.todo-dialog-header \.todo-recognize-btn:focus-visible \{/);
    expect(css).not.toContain("color-mix(in srgb, var(--accent)");
  });

  it("所有状态共用无填充的低权重虚线样式，不因可用变蓝", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    for (const tone of ["primary", "medium", "secondary"]) {
      expect(css).toContain(`.pometodo-todo .todo-dialog-header .todo-recognize-btn.tone-${tone}`);
    }
   expect(css).not.toContain("color-mix(in srgb, var(--accent)");
    expect(css).toMatch(/\.todo-dialog-header \.todo-recognize-btn\.tone-primary,[\s\S]*?border: 1px dashed var\(--separator\); background: transparent; color: var\(--text-secondary\);/);
  });
});

describe("新增待办表单的减法与几何对齐", () => {
  it("不重复渲染表单内标题，任务内容排在来源之前", () => {
    const html = renderToStaticMarkup(<TodoDialog {...dialogProps()} />);
    expect(html).not.toContain('class="dialog-title"');
    expect(html.indexOf(">任务内容</span>")).toBeLessThan(html.indexOf('class="todo-dialog-label">来源'));
  });

  it("空任务内容初始不显示错误，也允许点击添加触发校验", () => {
    const html = renderToStaticMarkup(<TodoDialog {...dialogProps()} />);
    expect(html).not.toContain("todo-dialog-input error");
    expect(html).not.toMatch(/class="dialog-btn save"[^>]*disabled/);
  });

  it("附件区默认使用备注同款实线，拖入时才显示更细的灰色虚线", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.todo-dialog-attachment-section\s*\{[^}]*border: 1px solid var\(--card-border\);/s);
    expect(css).toMatch(/\.todo-dialog-attachment-section\.drag-over\s*\{[^}]*border: 1px dashed var\(--text-secondary\);/s);
    expect(css).not.toContain("border: 2px dashed var(--separator)");
  });

  it("小型控件统一使用 flex 中线，修正文字略低的问题", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.todo-dialog-date-chip\s*\{[^}]*display: inline-flex;[^}]*align-items: center;[^}]*justify-content: center;/s);
    expect(css).toMatch(/\.search-input-clear\s*\{[^}]*display: inline-flex;[^}]*align-items: center;[^}]*justify-content: center;/s);
    expect(css).toMatch(/\.todo-customer-toggle\s*\{[^}]*display: inline-flex;[^}]*align-items: center;[^}]*justify-content: center;/s);
    expect(css).toMatch(/\.todo-lite-button\s*\{[^}]*display: inline-flex;[^}]*align-items: center;[^}]*justify-content: center;/s);
  });

  it("保存按钮使用新增页同款中性主按钮，取消按钮视觉更轻", () => {
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.todo-dialog-bottom \.dialog-btn\.save\s*\{[^}]*background: var\(--page-action-bg\);[^}]*color: var\(--page-action-text\);/s);
    expect(css).toMatch(/\.todo-task-editor \.dialog-btn\.secondary\s*\{[^}]*background: transparent;[^}]*color: var\(--text-muted\);/s);
    expect(css).not.toContain("background: var(--accent-border); border-color: var(--accent-border)");
  });
});

describe("编辑窗口归档按钮", () => {
  it("新建任务不显示归档按钮", () => {
    const html = renderToStaticMarkup(<TodoDialog {...dialogProps()} />);
    expect(html).not.toContain("todo-dialog-archive-icon-btn");
  });
  it("编辑未完成任务只显示图标不显示文字", () => {
    const html = renderToStaticMarkup(<TodoDialog {...dialogProps({ editing: true, canArchive: true })} />);
    expect(html).toContain("todo-dialog-archive-icon-btn");
    expect(html).toContain("aria-label=\"搁置\"");
    expect(html).not.toContain("todo-control-label\">终止");
  });
  it("编辑已完成任务不显示归档按钮", () => {
    const html = renderToStaticMarkup(<TodoDialog {...dialogProps({ editing: true, canArchive: false })} />);
    expect(html).not.toContain("todo-dialog-archive-icon-btn");
  });
  it("归档图标紧跟删除按钮，二者同尺寸同视觉层级", () => {
    const html = renderToStaticMarkup(<TodoDialog {...dialogProps({ editing: true, canArchive: true })} />);
    expect(html).toContain("todo-dialog-bottom-left");
    expect(html.indexOf("card-delete-btn")).toBeLessThan(html.indexOf("todo-dialog-archive-icon-btn"));
    const css = readFileSync(fileURLToPath(new URL("../todo.css", import.meta.url)), "utf8");
    expect(css).toMatch(/\.pometodo-todo \.todo-dialog-archive-icon-btn\.card-archive-btn \{[^}]*width: 28px; height: 28px/);
    expect(css).toMatch(/\.pometodo-todo \.todo-dialog-archive-icon-btn\.card-archive-btn \{[^}]*opacity: 0\.5/);
    expect(css).toMatch(/\.pometodo-todo \.todo-dialog-archive-icon-btn\.card-archive-btn:hover svg \{ color: var\(--text-primary\); \}/);
    expect(css).toMatch(/\.pometodo-todo \.todo-dialog-archive-icon-btn\.card-archive-btn svg \{ width: 18px; height: 18px; \}/);
  });
});
