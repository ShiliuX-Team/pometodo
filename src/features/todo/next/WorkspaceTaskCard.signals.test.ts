import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reminderDateOnly } from "./WorkspaceTaskCard";

const extraCss = readFileSync(new URL("./workspace-extra.css", import.meta.url), "utf8");
const baseCss = readFileSync(new URL("./workspace.css", import.meta.url), "utf8");

describe("卡片角标：三色规则与放不下才压缩（2026-10-06）", () => {
  it("提醒压缩后只留日期，改期的保留「改到」", () => {
    expect(reminderDateOnly("10月29日 09:00 提醒")).toBe("10/29");
    expect(reminderDateOnly("改到 10月29日 09:00 提醒")).toBe("改到 10/29");
  });

  it("压缩档位：1 级提醒只留日期，2 级待回复只留图标", () => {
    expect(extraCss).toMatch(/\.task-card\[data-signal-compact\] \.reminder-label-date \{\s*display: inline !important;/);
    expect(extraCss).toMatch(/\.task-card\[data-signal-compact="2"\] \.due-pill\.is-waiting \.overview-signal-text \{\s*display: none !important;/);
  });

  it("角标里的图标不参与挤压，否则放不下的判断会被骗过", () => {
    expect(extraCss).toMatch(/\.main-panel \.due-pill svg \{[^}]*flex-shrink: 0;/);
  });

  it("不再按窗口宽度直接隐藏附件角标", () => {
    expect(baseCss).not.toMatch(/\.due-pill\.is-attachment,\s*\.pometodo-portal \.due-pill\.is-attachment \{\s*display: none;/);
  });

  it("中性角标只有一处定义，待回复与已完成日期不再单独上色", () => {
    expect(baseCss).toContain("--pill-neutral-bg:");
    expect(baseCss).toMatch(/\.due-pill\.success \{\s*background:var\(--pill-neutral-bg\);/);
    expect(extraCss).toMatch(/\.due-pill\.is-waiting \{\s*background: var\(--pill-neutral-bg\);/);
    expect(extraCss).not.toContain("#7fa8c9");
  });

  it("卡片外层折叠容器允许收缩，角标再多也撑不出列表", () => {
    expect(baseCss).toMatch(/\.collapse-inner \{\s*min-height:0;\s*min-width:0;/);
  });
});
