import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { SOURCE_COLORS, categoryColorOf } from "./WorkspaceTaskList";
import { CATEGORY_COLORS } from "./SidebarContextMenu";

const extraCss = readFileSync(new URL("./workspace-extra.css", import.meta.url), "utf8");
const polishStart = extraCss.indexOf("/* 2026-09-30 视觉权重微调：卡片信号、编辑输入与日期快捷项 */");
const polishCss = extraCss.slice(polishStart);

describe("工作台角标与编辑控件视觉权重", () => {
  it("分类色条和侧栏选色共用一套稍提亮但克制的颜色", () => {
    const colors = ["#72a2c8", "#d78178", "#d4aa62", "#77b594", "#9b82c0", "#c47e9c"];
    expect(SOURCE_COLORS).toEqual(colors);
    expect(CATEGORY_COLORS).toEqual(colors);
    expect(categoryColorOf("工作")).toBe(colors[0]);
    expect(categoryColorOf("生活")).toBe(colors[1]);
  });

  // 角标三色规则：只有逾期（红）、今天交付（黄）、提醒（固定业务蓝）带颜色；
  // 已完成日期与待回复改走中性灰（--pill-neutral-*），不在这一段单独上色。
  it("卡片角标只有红、黄、蓝三种语义色，小沫、加急和附件标记维持原样", () => {
    expect(polishCss).toMatch(/\.due-pill\.danger[\s\S]*?--task-date-bg:\s*var\(--task-due-overdue-bg\)/);
    expect(polishCss).toMatch(/\.due-pill\.warning[\s\S]*?--task-date-bg:\s*var\(--task-due-today-bg\)/);
    expect(polishCss).not.toMatch(/\.due-pill\.success \{[^}]*macaron-green/);
    expect(polishCss).toMatch(/\.due-pill\.is-reminder[\s\S]*?background:\s*color-mix\(in srgb, var\(--status-accent\) 12%, var\(--surface\)\)/);
    expect(polishCss).not.toContain("#7fa8c9");
    expect(polishCss).not.toContain("task-guess-badge");
    expect(polishCss).not.toContain("task-urgent-badge");
    expect(polishCss.replaceAll(":not(.is-attachment)", "")).not.toContain("is-attachment");
    expect(extraCss).toContain(".pometodo-app .task-urgent-badge");
    expect(extraCss).toContain("color: #d84a4a;");
  });

  it("任务内容和来源占位文字更淡，日期快捷控件更小且灰底更轻", () => {
    expect(polishCss).toContain("#task-title::placeholder");
    expect(polishCss).toContain("#task-source::placeholder");
    expect(polishCss).toMatch(/opacity:\s*\.72\s*!important/);
    expect(polishCss).toMatch(/\.quick-date-shortcuts \.date-chip[\s\S]*?height:\s*28px[\s\S]*?font-size:\s*12px/);
    expect(polishCss).toMatch(/\.quick-date-icon svg[\s\S]*?width:\s*16px[\s\S]*?height:\s*16px/);
    expect(polishCss).toMatch(/\.quick-date-control \.quick-date-icon,[\s\S]*?\{[^}]*width:\s*28px[^}]*height:\s*28px/);
    expect(polishCss).toMatch(/\.quick-date-icon:hover:not\(\.is-selected\)[\s\S]*?color-mix\(in srgb, var\(--text\) 5%, var\(--surface\)\)/);
    expect(polishCss).toMatch(/\.is-reminder > span[\s\S]*?font-size:\s*12px/);
    expect(polishCss).toContain("color-mix(in srgb, var(--text) 2%, var(--surface))");
  });
});
