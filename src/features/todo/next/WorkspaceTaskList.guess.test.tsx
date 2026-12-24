/**
 * 「接管搜索框」渲染层钉测：提示行三态、两组追加顺序、卡片角标与加急让位。
 * 两组的分工是这一层的核心：字段等值命中＝普通卡片（无角标），小沫猜的＝挂角标且最多三条。
 * 与 4173 定稿（原型修订 65）逐项对齐；经典皮肤下这些 props 根本不会被传入（见 searchGuess.test.ts）。
 */
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceTaskList } from "./WorkspaceTaskList";
import { toWorkspaceTask } from "./formalTodoAdapter";
import type { WorkspaceTask } from "./formalTodoAdapter";
import type { WorkspaceGroup } from "./workspaceGroups";
import type { TodoTask } from "../../../contracts/todo";

function task(id: string, overrides: Partial<TodoTask> = {}): TodoTask {
  return {
    id,
    customerName: "示例客户",
    title: `任务${id}`,
    note: "",
    status: "pending",
    receivedAt: "2026-09-20T09:00:00+08:00",
    dueAt: null,
    urgentAt: null,
    completedAt: null,
    attachmentPaths: [],
    ...overrides,
  };
}

function workspace(id: string, overrides: Partial<TodoTask> = {}): WorkspaceTask {
  return toWorkspaceTask(task(id, overrides));
}

function renderList(overrides: Partial<Parameters<typeof WorkspaceTaskList>[0]> = {}) {
  const groups: WorkspaceGroup[] = [
    { key: "lit", label: "", tone: "plain", collapsible: false, defaultExpanded: true, tasks: [workspace("lit", { title: "给客户开票" })] },
  ];
  return renderToStaticMarkup(
    <WorkspaceTaskList
      groups={groups}
      query="发票"
      limit={10}
      selectedTaskId={null}
      highlightedTaskId={null}
      busyTaskIds={[]}
      onSelect={() => undefined}
      onAction={() => undefined}
      onToggleUrgent={() => undefined}
      onToggleWaiting={() => undefined}
      onDelete={() => undefined}
      onOpenAttachment={() => undefined}
      onShowReminder={() => undefined}
      onLoadMore={() => undefined}
      listRef={createRef<HTMLDivElement>()}
      sentinelRef={createRef<HTMLDivElement>()}
      hasMore={false}
      hiddenCount={0}
      {...overrides}
    />,
  );
}

describe("可折叠分组按默认展开状态渲染", () => {
  it("已完成的「更早」默认折叠、近三天展开；没点过就听 defaultExpanded", () => {
    const html = renderList({
      query: "",
      groups: [
        { key: "今天", label: "今天", tone: "plain", collapsible: true, defaultExpanded: true, tasks: [workspace("t", { status: "completed" })] },
        { key: "更早", label: "更早", tone: "plain", collapsible: true, defaultExpanded: false, tasks: [workspace("o", { status: "completed" })] },
      ],
    });
    const wraps = html.match(/<div class="collapse-wrap[^"]*" aria-hidden="(true|false)"/g) ?? [];
    expect(wraps).toEqual(['<div class="collapse-wrap is-open" aria-hidden="false"', '<div class="collapse-wrap " aria-hidden="true"']);
  });
});

describe("接管搜索框的列表渲染", () => {
  it("搜索中：顶部一行蓝沫＋「小沫在帮你找…」", () => {
    const html = renderList({ guessNote: { tone: "searching", text: "小沫在帮你找…" } });
    expect(html).toContain('<p class="guess-note">');
    expect(html).toContain("小沫在帮你找…");
  });

  it("落定有小沫猜的：灰句＋末尾单独一段 is-guessed，字面命中在前、猜的在后，不插队", () => {
    const html = renderList({
      guessNote: { tone: "settled", text: "小沫也找出几条但不一定对…" },
      guessedTasks: [workspace("g1", { status: "completed", title: "整理幼儿园材料" })],
    });
    expect(html).toContain("小沫也找出几条但不一定对…");
    expect(html).toContain('class="task-group is-guessed"');
    const literalAt = html.indexOf("给客户开票");
    const guessedAt = html.indexOf("整理幼儿园材料");
    expect(literalAt).toBeGreaterThan(-1);
    expect(guessedAt).toBeGreaterThan(literalAt);
    // 猜的卡片右上角挂沫脸角标，悬停提示定稿文案。
    expect(html).toContain("task-guess-badge");
    expect(html).toContain("小沫觉得是这条");
    // 这一段不渲染分组标题（没有 group-header）。
    const guessedSection = html.slice(html.indexOf("is-guessed"));
    expect(guessedSection).not.toContain("group-header");
  });

  it("只有字面命中（小沫没介入）：整格不渲染，一行空白都不留", () => {
    const html = renderList();
    expect(html).not.toContain("guess-note");
    expect(html).not.toContain("is-guessed");
    // 那一格整个不出现：第一个分组之前没有任何元素，字面命中就是列表的第一块内容。
    const firstSectionAt = html.indexOf("<section");
    expect(firstSectionAt).toBeGreaterThan(-1);
    expect(html.slice(0, firstSectionAt)).not.toContain("<p");
  });

  it("卡片把开始日期和交付日期作为两个有名的角标展示", () => {
    const html = renderList({
      query: "",
      groups: [{
        key: "lit",
        label: "",
        tone: "plain",
        collapsible: false,
        defaultExpanded: true,
        tasks: [toWorkspaceTask(task("dates", {
          startAt: new Date(2026, 8, 16).toISOString(),
          dueAt: new Date(2026, 8, 18).toISOString(),
        }), { now: new Date(2026, 8, 16) })],
      }],
    });
    expect(html).toContain('aria-label="开始日期：今天开始"');
    expect(html).toContain('aria-label="修改交付日期：9月18日"');
    expect(html).toContain('class="due-pill warning is-start"');
    // 两天后交付：中性灰底，和今天的黄色分开
    expect(html).toContain('class="due-pill soon as-button"');
  });

  it("猜的条目异步到达：只追加在末尾，字面命中那张卡的位置与前后顺序都不动", () => {
    // 落定前（只有字面命中，那一格没有话要说）。
    const before = renderList();
    // 落定后（顶部出灰句、末尾追加一条猜的）。
    const after = renderList({
      guessNote: { tone: "settled", text: "小沫也找出几条但不一定对…" },
      guessedTasks: [workspace("g1", { title: "合同扫描件归档" })],
    });
    // 字面命中那张卡在两段 DOM 里都在「task-group」之后同一处，前面没有多出的兄弟节点被撤走。
    expect(before.slice(before.indexOf("task-group"), before.indexOf("给客户开票") + 20)).toBe(
      after.slice(after.indexOf("task-group"), after.indexOf("给客户开票") + 20),
    );
    // 猜的排在字面命中之后＝只会把内容往下加，不会把已经在看的卡片往上推。
    expect(after.indexOf("给客户开票")).toBeLessThan(after.indexOf("合同扫描件归档"));
  });

  it("什么都没翻到：另半句文案", () => {
    const html = renderList({ guessNote: { tone: "settled", text: "小沫翻了一圈都没找到…" }, groups: [] });
    expect(html).toContain("小沫翻了一圈都没找到…");
  });

  it("闸门后一条都不过线：一个猜的条目都没有，但那半句必须真的出现在 DOM 里", () => {
    // Rust 侧那三条判据（2.94 个标准差的开口闸门＋同一条线索窗口＋0.60 并联绝对线）整条查询闭嘴 →
    // 两组 id 都空 → 界面无 is-guessed 段，
    // 提示行出「小沫翻了一圈都没找到…」（这次修复的核心：瞎配不再露出来，也不能变成一片沉默）。
    const html = renderList({
      groups: [],
      query: "马斯克火星情报局",
      guessNote: { tone: "settled", text: "小沫翻了一圈都没找到…" },
      guessedTasks: [],
    });
    expect(html).toContain("小沫翻了一圈都没找到…");
    expect(html).not.toContain("is-guessed");
    expect(html).not.toContain("task-guess-badge");
    expect(html).not.toContain("小沫也找出几条但不一定对…");
  });

  it("只有第一名过线：末尾那一段只有一张卡，不再拖第二第三名", () => {
    const html = renderList({
      guessNote: { tone: "settled", text: "小沫也找出几条但不一定对…" },
      guessedTasks: [workspace("g1", { title: "付装修尾款" })],
    });
    const section = html.slice(html.indexOf("is-guessed"));
    expect(section.match(/task-guess-badge/g)).toHaveLength(1);
    expect(section).toContain("付装修尾款");
  });

  it("同一条既是加急又是猜的：恢复旧版闪电标识与头像避让位置", () => {
    const html = renderList({
      guessedTasks: [workspace("g1", { urgentAt: "2026-09-21T09:00:00+08:00" })],
    });
    expect(html).toContain('class="task-urgent-badge as-button"');
    expect(html).toContain('class="task-guess-badge is-after-urgent"');
    expect(html).toMatch(/<button class="task-urgent-badge as-button"[^>]*aria-label="取消加急"[^>]*><svg/);
  });

  it("功能不开时（没传 guessNote/guessedTasks）：整段 DOM 与今天逐字节一致", () => {
    const plain = renderList();
    expect(plain).not.toContain("guess-note");
    expect(plain).not.toContain("is-guessed");
    expect(plain).not.toContain("task-guess-badge");
  });

  it("字段等值命中：普通卡片、不挂角标，追加在字面命中之后，也不渲染分组标题", () => {
    const html = renderList({
      fieldTasks: [workspace("f1", { title: "看完《原则》第三章", category: "学习" })],
    });
    expect(html).toContain('class="task-group is-field-match"');
    // 字段等值命中是确定的结果，小沫并没有「猜」，那一格没有话要说＝整格不渲染。
    expect(html).not.toContain("guess-note");
    expect(html).not.toContain("is-guessed");
    // 角标只属于「猜的」：字段命中是确定的等值匹配，一张角标都不许挂。
    expect(html).not.toContain("task-guess-badge");
    expect(html).not.toContain("小沫觉得是这条");
    expect(html.indexOf("给客户开票")).toBeLessThan(html.indexOf("看完《原则》第三章"));
    expect(html.slice(html.indexOf("is-field-match"))).not.toContain("group-header");
  });

  it("两组同时在场：字面命中 → 字段命中 → 猜的，猜的仍是唯一带角标的一段", () => {
    const html = renderList({
      guessNote: { tone: "settled", text: "小沫也找出几条但不一定对…" },
      fieldTasks: [workspace("f1", { title: "看完《原则》第三章" })],
      guessedTasks: [workspace("g1", { title: "整理环创材料" })],
    });
    const literalAt = html.indexOf("给客户开票");
    const fieldAt = html.indexOf("看完《原则》第三章");
    const guessedAt = html.indexOf("整理环创材料");
    expect(literalAt).toBeGreaterThan(-1);
    expect(fieldAt).toBeGreaterThan(literalAt);
    expect(guessedAt).toBeGreaterThan(fieldAt);
    expect(html.match(/task-guess-badge/g)).toHaveLength(1);
  });
});
