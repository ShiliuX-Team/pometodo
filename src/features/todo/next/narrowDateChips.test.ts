/// <reference types="node" />
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NARROW_DATE_CHIPS_MAX_WIDTH, NARROW_INLINE_CHIPS } from "./WorkspaceEditor";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const editor = read("./WorkspaceEditor.tsx");
const dateDialog = read("./EditorDateDialog.tsx");
const css = read("./workspace-extra.css");
const editorDateCss = read("./editor-date.css");
const block = (from: string) => css.slice(css.indexOf(from));

describe("极窄快捷面板的快捷日期", () => {
  it("行内只留前三个，其余标记为可搬走，不压缩文字", () => {
    expect(NARROW_INLINE_CHIPS).toBe(3);
    expect(editor).toMatch(/index\s*>=\s*NARROW_INLINE_CHIPS\s*\?\s*" is-narrow-overflow"\s*:\s*""/);
    const narrow = block(`@container app-shell (max-width: ${NARROW_DATE_CHIPS_MAX_WIDTH}px)`);
    expect(narrow).toMatch(/\.date-chip\.is-narrow-overflow \{\s*display: none !important;/);
    expect(narrow).toMatch(/\.quick-date-shortcuts \.date-chip \{\s*flex: none !important;\s*white-space: nowrap;/);
  });
  it("两种编辑形态均能从日历访问被搬走的快捷日期，不依赖窗口宽度", () => {
    expect(dateDialog).toContain('<div className="date-dialog-chips quick-date-dialog-overflow" role="group" aria-label="更多快捷日期">');
    expect(editor).toContain("overflowDates={overflowDates}");
    expect(editor).toContain("readEditorDateOverflow(row,dateChips.length,Boolean(dateValue))");
    expect(editor).not.toContain("overflowDates={dateChips.slice(NARROW_INLINE_CHIPS)}");
    expect(editorDateCss).toContain('.date-dialog.editor-date-dialog .quick-date-dialog-overflow {display:flex;');
    expect(editorDateCss).toContain('@container editor-date-controls (max-width:400px)');
  });
  it("选中日期后统一原位显示摘要，不再依赖图标选中态提示隐藏日期", () => {
    expect(editor).toContain('dateValue?<div className="editor-date-summary-row">');
    expect(editor).toContain("repeatDateLabel(dateValue)");
  });
});
