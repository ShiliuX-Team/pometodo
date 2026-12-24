/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { createRef } from "react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceTaskList } from "./WorkspaceTaskList";
import { CategoryManager } from "./CategoryManager";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import { WorkspaceEditor, resizeTextareaToContent, type WorkspaceDraft } from "./WorkspaceEditor";
import { toWorkspaceTask } from "./formalTodoAdapter";
import { getWorkspaceGroups } from "./workspaceGroups";
import { dueWordsFor } from "../todoModel";
import type { TodoTask } from "../../../contracts/todo";

const words = dueWordsFor("交付");
const NOW = new Date(2026, 8, 16, 10, 0, 0);

function task(overrides: Partial<TodoTask> = {}): TodoTask {
  return {
    id: "task-1",
    customerName: "城南广告",
    title: "整理报价清单",
    note: "",
    status: "pending",
    receivedAt: new Date(2026, 8, 8, 9, 0, 0).toISOString(),
    dueAt: null,
    reminderAt: null,
    urgentAt: null,
    completedAt: null,
    attachmentPaths: [],
    archivedAt: null,
    ...overrides,
  };
}

const listProps = {
  limit: 50,
  selectedTaskId: null,
  highlightedTaskId: null,
  busyTaskIds: [] as string[],
  onSelect: () => {},
  onAction: () => {},
  onToggleUrgent: () => {},
  onToggleWaiting: () => {},
  onDelete: () => {},
  onOpenAttachment: () => {},
  onShowReminder: () => {},
  onLoadMore: () => {},
  listRef: createRef<HTMLDivElement>(),
  sentinelRef: createRef<HTMLDivElement>(),
  hasMore: false,
  hiddenCount: 0,
};

function renderList(tasks: TodoTask[], view: Parameters<typeof getWorkspaceGroups>[1] = "today", query?: string) {
  const mapped = tasks.map((item) => toWorkspaceTask(item, { now: NOW, words }));
  const groups = getWorkspaceGroups(mapped, view, false, NOW);
  return renderToStaticMarkup(<WorkspaceTaskList {...listProps} groups={groups} query={query} />);
}

describe("新版工作区真实渲染", () => {
  it("交付日期角标提供可聚焦的直接修改按钮", () => {
    const mapped = toWorkspaceTask(task({ dueAt: new Date(2026, 8, 16, 16).toISOString() }), { now: NOW, words });
    const groups = getWorkspaceGroups([mapped], "today", false, NOW);
    const markup = renderToStaticMarkup(<WorkspaceTaskList {...listProps} groups={groups} onShowDue={() => {}} />);
    expect(markup).toMatch(/<button[^>]*aria-label="修改交付日期：/);
    expect(markup).toContain('title="点击修改交付日期');
  });

  it("搜索展开前后图标保持21且清除按钮不抢输入焦点", () => {
    const toolbar = readFileSync(new URL("./WorkspaceToolbar.tsx", import.meta.url), "utf8");
    expect(toolbar.match(/<MagnifyingGlass size=\{21\} \/>/g)?.length).toBe(2);
    expect(toolbar).toContain('onMouseDown={(event) => event.preventDefault()}');
  });
  it("来源菜单分离名称与计数，卡片恢复原字重和闪电标识并保留悬停阴影", () => {
    const editor = readFileSync(new URL("./SourceField.tsx", import.meta.url), "utf8");
    expect(editor).toContain('className="source-option-count"');
    expect(editor).toContain('sourceOptionLabel(item.label)');
    const css = readFileSync(new URL("./workspace-extra.css", import.meta.url), "utf8");
    expect(renderList([task({urgentAt:NOW.toISOString()})])).toContain('class="task-urgent-icon"');
    const cardOverrideStart = css.indexOf("/* 卡片可打开任务详情");
    const cardOverrides = css.slice(cardOverrideStart);
    expect(cardOverrides).toContain("0 2px 12px rgba(var(--card-hover-shadow),.14), 0 1px 2px rgba(var(--card-hover-shadow),.08)");
    expect(cardOverrides).toContain("background: var(--card-surface);");
    expect(cardOverrides).toContain("cursor: pointer;");
    expect(cardOverrides).not.toContain("right: 40px;");
    expect(cardOverrides).not.toContain("margin-bottom: 2px;");
    const collapseShadowBuffer = css.match(/\.pometodo-app \.main-panel \.task-list \.collapse-inner,\s*\.pometodo-portal \.main-panel \.task-list \.collapse-inner\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(collapseShadowBuffer).toContain("padding-top: 8px;");
    expect(collapseShadowBuffer).toContain("margin-top: -8px;");
    expect(css).toContain('--editor-focus-ring:');
  });
  it("新增和编辑没有历史来源时不提供空下拉，有来源时保留选择入口", () => {
    const draft: WorkspaceDraft = {
      title: "", customerName: "", category: "", note: "", receivedAt: "",
      startDate: "", startTime: "", dueDate: "", dueTime: "", reminderAt: "", attachmentPaths: [],
    };
    const props = {
      draft, originalDraft: draft, titleError: false, saving: false, addingAttachment: false,
      smartStage: "idle" as const, smartArrangeAvailable: true, smartLabel: "", thumbnails: {}, categories: [],
      onChange() {}, onSave() {}, onCancel() {}, onOpenFullEditor() {}, onStartSmartArrange() {},
      onRetrySmartArrange() {}, onPasteScreenshot() {}, onAddAttachments() {}, onRemoveAttachment() {},
    };
    for (const variant of ["quick", "full"] as const) {
      for (const editing of [false, true]) {
        const empty = renderToStaticMarkup(<WorkspaceEditor {...props} variant={variant} editing={editing} sources={[]} />);
        expect(empty).toContain('id="task-source"');
        expect(empty).not.toContain('aria-label="选择最近来源"');
        expect(empty).not.toContain('aria-label="选择来源"');
        const populated = renderToStaticMarkup(<WorkspaceEditor {...props} variant={variant} editing={editing} sources={[{ id: "测试项目", label: "测试项目", color: "#888" }]} />);
        expect(populated).toContain('aria-label="选择最近来源"');
      }
    }
  });

  it("备注输入框按内容高度自适应，长备注不再留在固定高度的滚动框里", () => {
    let measuredAt = "";
    const style = { height: "46px" };
    const textarea = {
      style,
      offsetHeight: 50,
      clientHeight: 48,
      get scrollHeight() {
        measuredAt = style.height;
        return 214;
      },
    } as unknown as HTMLTextAreaElement;

    resizeTextareaToContent(textarea);

    expect(measuredAt).toBe("auto");
    expect(textarea.style.height).toBe("216px");
  });

  it("编辑器重挂载后仍比较会话原稿，保留未保存改动的保存入口", () => {
    const originalDraft: WorkspaceDraft = {
      title: "原来的标题", customerName: "", category: "", note: "", receivedAt: "2026-09-23",
      startDate: "", startTime: "", dueDate: "", dueTime: "", reminderAt: "", attachmentPaths: [],
    };
    const props = {
      editing: true, originalDraft, draft: { ...originalDraft, title: "未保存的标题" },
      titleError: false, saving: false, addingAttachment: false, smartStage: "idle" as const,
      smartArrangeAvailable: false, smartLabel: "", thumbnails: {}, sources: [], categories: [],
      onChange() {}, onSave() {}, onCancel() {}, onOpenFullEditor() {}, onStartSmartArrange() {},
      onRetrySmartArrange() {}, onPasteScreenshot() {}, onAddAttachments() {}, onRemoveAttachment() {},
    };
    for (const variant of ["quick", "full"] as const) {
      expect(renderToStaticMarkup(<WorkspaceEditor {...props} variant={variant} />)).toMatch(/<button class="quick-toolbar-action is-ready"/);
      // 未改动时保存仍在原位，只是不可用。
      const unchanged = renderToStaticMarkup(<WorkspaceEditor {...props} variant={variant} draft={originalDraft} />);
      expect(unchanged).toMatch(/<button class="quick-toolbar-action is-placeholder"[^>]*aria-disabled="true"/);
      expect(unchanged).not.toContain("quick-toolbar-action is-ready");
    }
  });

  it("新增页内容为空时保存常驻但不可用，输入后原地变为可用", () => {
    const blankDraft: WorkspaceDraft = {
      title: "", customerName: "", category: "", note: "", receivedAt: "",
      startDate: "", startTime: "", dueDate: "", dueTime: "", reminderAt: "", attachmentPaths: [],
    };
    const props = {
      editing: false, originalDraft: null, draft: blankDraft,
      titleError: false, saving: false, addingAttachment: false, smartStage: "idle" as const,
      smartArrangeAvailable: false, smartLabel: "", thumbnails: {}, sources: [], categories: [],
      onChange() {}, onSave() {}, onCancel() {}, onOpenFullEditor() {}, onStartSmartArrange() {},
      onRetrySmartArrange() {}, onPasteScreenshot() {}, onAddAttachments() {}, onRemoveAttachment() {},
    };
    for (const variant of ["quick", "full"] as const) {
      const blankMarkup = renderToStaticMarkup(<WorkspaceEditor {...props} variant={variant} />);
      expect(blankMarkup).toMatch(/<button class="quick-toolbar-action is-placeholder"[^>]*aria-disabled="true"/);
      expect(blankMarkup).toContain('aria-label="保存"');

      const readyMarkup = renderToStaticMarkup(
        <WorkspaceEditor {...props} draft={{ ...blankDraft, title: "完成本周整理" }} variant={variant} />,
      );
      expect(readyMarkup).toMatch(/<button class="quick-toolbar-action is-ready"/);
      expect(readyMarkup).toContain('aria-label="保存"');
      expect(readyMarkup).toContain(">保存</span>");
    }
  });

  it("智能整理以横条显示在任务内容之前，编辑页保留附件粘贴提示", () => {
    const draft: WorkspaceDraft = {
      title: "盖章", customerName: "采购 周工", category: "", note: "", receivedAt: "",
      startDate: "", startTime: "", dueDate: "", dueTime: "", reminderAt: "", attachmentPaths: [],
    };
    const props = {
      draft, originalDraft: draft, titleError: false, saving: false, addingAttachment: false,
      smartStage: "idle" as const, smartArrangeAvailable: true, smartLabel: "", thumbnails: {},
      sources: [], categories: [],
      onChange() {}, onSave() {}, onCancel() {}, onOpenFullEditor() {}, onStartSmartArrange() {},
      onRetrySmartArrange() {}, onPasteScreenshot() {}, onAddAttachments() {}, onRemoveAttachment() {},
    };
    const editingMarkup = renderToStaticMarkup(<WorkspaceEditor {...props} editing variant="full" />);
    expect(editingMarkup).toContain('class="smart-row is-hint"');
    expect(editingMarkup).toContain("粘贴内容将补充添加到附件");
    expect(editingMarkup.indexOf('class="smart-row is-hint"')).toBeLessThan(editingMarkup.indexOf('for="task-title"'));
    // 编辑页提示粘贴会补充为附件，不显示可操作的整理入口。
    expect(editingMarkup).not.toMatch(/aria-keyshortcuts="Control\+V"/);
    expect(editingMarkup).not.toContain("smart-row-keys");

    const createMarkup = renderToStaticMarkup(<WorkspaceEditor {...props} editing={false} variant="full" />);
    expect(createMarkup).toMatch(/aria-keyshortcuts="Control\+V"/);
    expect(createMarkup).toMatch(/class="smart-row(?:\s|")/);
    expect(createMarkup.indexOf('class="smart-row')).toBeLessThan(createMarkup.indexOf('for="task-title"'));
    expect(createMarkup).toContain('class="smart-row-keys"');
    expect(createMarkup).toContain(">Ctrl</kbd>");
    expect(createMarkup).not.toContain("is-hint");
  });

  it("新增和编辑操作栏位于滚动表单顶部", () => {
    const draft: WorkspaceDraft = {
      title: "盖章", customerName: "采购 周工", category: "", note: "", receivedAt: "",
      startDate: "", startTime: "", dueDate: "", dueTime: "", reminderAt: "", attachmentPaths: [],
    };
    const props = {
      draft, originalDraft: draft, titleError: false, saving: false, addingAttachment: false,
      smartStage: "idle" as const, smartArrangeAvailable: true, smartLabel: "", thumbnails: {},
      sources: [], categories: [], accountPanel: <div>账户面板内容</div>,
      onChange() {}, onSave() {}, onCancel() {}, onOpenFullEditor() {}, onStartSmartArrange() {},
      onRetrySmartArrange() {}, onPasteScreenshot() {}, onAddAttachments() {}, onRemoveAttachment() {},
    };
    for (const variant of ["quick", "full"] as const) {
      const markup = renderToStaticMarkup(<WorkspaceEditor {...props} editing variant={variant} />);
      const toolbarIndex = markup.indexOf('aria-label="编辑任务工具栏"');
      const scrollIndex = markup.indexOf('class="editor-scroll"');
      expect(toolbarIndex).toBeGreaterThan(-1);
      expect(toolbarIndex).toBeLessThan(scrollIndex);
      expect(markup).toMatch(/<section class="task-toolbar quick-task-toolbar" aria-label="编辑任务工具栏"/);
      expect(markup).not.toContain("is-bottom-actions");
    }
  });

  it("新增与编辑页的字段顺序、间距和轻量控件样式保持一致", () => {
    const draft: WorkspaceDraft = {
      title: "盖章", customerName: "采购 周工", category: "", note: "备注内容", receivedAt: "",
      startDate: "", startTime: "", dueDate: "", dueTime: "", reminderAt: "", attachmentPaths: [],
    };
    const props = {
      draft, originalDraft: draft, titleError: false, saving: false, addingAttachment: false,
      smartStage: "idle" as const, smartArrangeAvailable: true, smartLabel: "", thumbnails: {},
      sources: [], categories: [],
      onChange() {}, onSave() {}, onCancel() {}, onOpenFullEditor() {}, onStartSmartArrange() {},
      onRetrySmartArrange() {}, onPasteScreenshot() {}, onAddAttachments() {}, onRemoveAttachment() {},
    };
    const editor = readFileSync(new URL("./WorkspaceEditor.tsx", import.meta.url), "utf8");
    const css = readFileSync(new URL("./workspace-extra.css", import.meta.url), "utf8");
    const editorStyles = css.slice(css.indexOf("/* 编辑表单按字段组统一留白"));
    const workspaceCss = readFileSync(new URL("./workspace.css", import.meta.url), "utf8");

    for (const variant of ["quick", "full"] as const) {
      const markup = renderToStaticMarkup(<WorkspaceEditor {...props} editing={false} variant={variant} />);
      const title = markup.indexOf('id="task-title"');
      const source = markup.indexOf('id="task-source"');
      const due = markup.indexOf('aria-label="快速设置日期"');
      const note = markup.indexOf('id="task-note"');
      const attachment = markup.indexOf('class="attachment-entry-row"');
      expect(title).toBeLessThan(source);
      expect(source).toBeLessThan(due);
      expect(due).toBeLessThan(note);
      expect(note).toBeLessThan(attachment);
      expect(markup).toContain('class="task-form editor-form-layout"');
    }

    expect(editor).toMatch(/useLayoutEffect\(\(\) => \{[\s\S]*?titleRef\.current[\s\S]*?resizeTextareaToContent\(textarea\)[\s\S]*?\}, \[draft\.title\]\)/);
    expect(editorStyles).toMatch(/\.editor-form-layout\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*gap:\s*12px;/);
    expect(editorStyles).toMatch(/\.editor-form-layout\s*>\s*\.smart-row[\s\S]*?\{[^}]*margin:\s*0\s*!important;/);
    expect(editor).not.toMatch(/id="task-note"[\s\S]{0,300}placeholder=/);
    expect(editor).toContain("拖入或点击上传");
    expect(editor).not.toContain("拖拽文件到此处，或点击选择");
    expect(editorStyles).toMatch(/\.quick-task-input-wrap \.quick-category-trigger\s*>\s*svg:last-child\s*\{[^}]*opacity:\s*\.65;/);
    expect(editorStyles).toContain(".quick-category-trigger:hover > svg:last-child,");
    expect(editorStyles).toMatch(/\[aria-expanded="true"\] > svg:last-child\s*\{[^}]*opacity:\s*1;/);
    expect(editorStyles).toMatch(/\.pometodo-app \.add-page \.attachment-entry:not\(\.has-attachment\),[\s\S]*?\{[^}]*height:\s*40px;[^}]*border-style:\s*dashed;/);
    expect(workspaceCss).toMatch(/\.attachment-entry\.has-attachment,[\s\S]*?\{[^}]*border-style:\s*solid;/);
    expect(editorStyles).toMatch(/\.pometodo-app \.add-page \.task-textarea-wrap #task-title,[\s\S]*?\{[^}]*min-height:\s*66px\s*!important;/);
    expect(editorStyles).toMatch(/\.pometodo-app \.add-page \.task-textarea-wrap #task-title,[\s\S]*?\{[^}]*padding-bottom:\s*34px\s*!important;/);
  });

  it("只保存附件时任务内容旁显示附件状态，不误报整理成功", () => {
    const draft: WorkspaceDraft = {
      title: "", customerName: "", category: "", note: "", receivedAt: "",
      startDate: "", startTime: "", dueDate: "", dueTime: "", reminderAt: "", attachmentPaths: ["id-card.png"],
    };
    const props = {
      draft, originalDraft: null, titleError: false, saving: false, addingAttachment: false,
      smartStage: "complete" as const, smartArrangeAvailable: true, smartLabel: "粘贴并整理",
      smartRecognitionResult: "attachment" as const, thumbnails: {}, sources: [], categories: [],
      onChange() {}, onSave() {}, onCancel() {}, onOpenFullEditor() {}, onStartSmartArrange() {},
      onRetrySmartArrange() {}, onPasteScreenshot() {}, onAddAttachments() {}, onRemoveAttachment() {},
    };
    const markup = renderToStaticMarkup(<WorkspaceEditor {...props} variant="quick" editing={false} />);
    expect(markup).toContain("已添加 · 1附件");
    expect(markup).toContain('class="smart-row is-status"');
    expect(markup).not.toContain("暂未识别出可整理的待办内容");
    expect(markup).not.toContain("粘贴并整理 · 1 个附件");
    expect(markup).not.toContain('aria-keyshortcuts="Control+V"');
    expect(markup).toContain("重试整理");
    expect(markup).toContain('<button class="smart-row is-status"');
  });

  it("整理服务失败时保留附件入口并显示未完成，不误报没有内容", () => {
    const markup = renderToStaticMarkup(<WorkspaceEditor
      variant="quick" editing={false}
      draft={{ title: "", customerName: "", category: "", note: "", receivedAt: "", startDate: "", startTime: "", dueDate: "", dueTime: "", reminderAt: "", attachmentPaths: ["synthetic-image"] }}
      originalDraft={null} titleError={false} saving={false} addingAttachment={false}
      smartStage="error" smartArrangeAvailable smartLabel="粘贴并整理"
      smartRecognitionResult="failure" smartRecognitionAttachmentCount={0}
      thumbnails={{}} sources={[]} categories={[]}
      onChange={() => {}} onSave={() => {}} onCancel={() => {}} onOpenFullEditor={() => {}}
      onStartSmartArrange={() => {}} onRetrySmartArrange={() => {}} onPasteScreenshot={() => {}}
      onAddAttachments={() => {}} onRemoveAttachment={() => {}}
    />);
    expect(markup).toContain("整理未完成，稍后可重试");
    expect(markup).toContain('class="smart-row is-error"');
    expect(markup).toContain("打开这个附件");
    expect(markup).not.toContain("未读取到可整理的内容");
    expect(markup).not.toContain("已完成整理");
  });

  // 打开「新增」时把光标塞进任务内容框，Ctrl+V 就永远是往框里粘字，整理轮不到。
  it("打开新增不抢焦点", () => {
    const source = readFileSync(new URL("./WorkspaceEditor.tsx", import.meta.url), "utf8");
    expect(source).not.toMatch(/titleRef\.current\?\.focus\(\)/);
  });

  it("快捷面板和状态列表的保存定位使用同一蓝框，不禁用卡片", () => {
    const groups = getWorkspaceGroups([toWorkspaceTask(task(), { now: NOW, words })], "pending", false, NOW);
    const markup = renderToStaticMarkup(<WorkspaceTaskList {...listProps} groups={groups} highlightedTaskId="task-1" />);
    expect(markup).toMatch(/<article[^>]+class="[^"]*is-location-highlighted/);
    expect(markup).not.toContain("is-busy");
    expect(markup).not.toContain("disabled=\"\"");
  });

  it("任务卡渲染正式字段：来源、标题、备注与逾期胶囊", () => {
    const markup = renderList([task({ dueAt: new Date(2026, 8, 13).toISOString(), note: "需要和其它项目一起排期" })]);
    expect(markup).toContain('class="task-card');
    expect(markup).toContain("城南广告");
    expect(markup).toContain("整理报价清单");
    expect(markup).toContain("需要和其它项目一起排期");
    expect(markup).toContain("逾期 3 天");
    expect(markup).toContain("due-pill danger");
  });

  it("任务卡 hover 的开始按钮用专属播放图标，不替换共享工作台状态图标", () => {
    const card = readFileSync(new URL("./WorkspaceTaskCard.tsx", import.meta.url), "utf8");
    const sharedIcons = readFileSync(new URL("./workspaceIcons.tsx", import.meta.url), "utf8");
    expect(card).toContain('viewBox="0 0 720 877"');
    expect(card).toContain("width={12} height={12}");
    expect(card).toContain("icon: <TaskStartIcon />");
    expect(card).not.toContain("InProgressMark");
    expect(sharedIcons).toContain("InProgressMark");
  });

  // 2026-10-06 作者：备注悬停弹全文属于噪点，卡片只保留日期、提醒等角标的说明提示；看全文进编辑页。
  it("卡片备注不挂悬停全文提示", () => {
    const markup = renderList([task({ note: "第一行之外的完整备注不再通过悬停弹出" })]);
    expect(markup).toContain('<p class="task-note">');
    expect(markup).not.toContain('title="第一行之外的完整备注不再通过悬停弹出"');
  });

  it("搜索时把卡片上命中的词高亮出来，命中的是备注也能标出", () => {
    const markup = renderList([task({ title: "今天晚上洗澡！", note: "顺便买沐浴露" })], "today", "洗澡");
    expect(markup).toContain('<mark class="search-hit">洗澡</mark>');
    // 备注里的命中同样要标出来（搜索本来就匹配标题、备注和来源）。
    const noteMarkup = renderList([task({ title: "整理报价清单", note: "顺便买沐浴露" })], "today", "沐浴露");
    expect(noteMarkup).toContain('<mark class="search-hit">沐浴露</mark>');
    // 没有搜索词时不应该出现高亮标记。
    expect(renderList([task({ title: "今天晚上洗澡！" })], "today")).not.toContain("search-hit");
  });

  it("加急任务带加急标记，未加急不带", () => {
    expect(renderList([task({ urgentAt: new Date(2026, 8, 15).toISOString() })])).toContain("task-urgent-badge");
    expect(renderList([task()])).not.toContain("task-urgent-badge");
  });

  it("有附件时显示附件数量胶囊，窄窗也保留提醒时间", () => {
    // 附件不再限定图片，文案用中性的「个附件」，PDF 和压缩包不会被叫成图片。
    const markup = renderList([task({ attachmentPaths: ["a.png", "b.pdf"] })]);
    expect(markup).toContain("2 个附件");
    // 提醒标签曾在窄容器下退化成孤零零的「1」，用户看不出是什么；现在两种宽度都显示时间。
    const reminder = renderList([task({ reminderAt: new Date(2026, 8, 18, 9, 0).toISOString() })]);
    expect(reminder).toContain("9月18日 09:00 提醒");
    expect(reminder).not.toContain("pill-text-short");
    // 用户点过「10分钟后再提醒」的要标出「改到」，否则用户以为系统偷偷改了自己设的时间。
    const deferred = renderList([task({
      reminderAt: new Date(2026, 8, 17, 22, 4).toISOString(),
      reminderNextAt: new Date(2026, 8, 18, 7, 0).toISOString(),
    })]);
    expect(deferred).toContain("改到 9月18日 07:00 提醒");
    expect(deferred).toContain("原定 9月17日 22:04");
    // 样式挂在 is-reminder 上（浅蓝底 + 品牌蓝字），改名会让角标悄悄退回灰色。
    expect(deferred).toContain("due-pill is-reminder as-button");
  });

  it("窄屏提醒角标用短日期显示，同时保留完整读屏时间与稍后提醒状态", () => {
    const reminder = renderList([task({ reminderAt: new Date(2026, 8, 18, 9, 0).toISOString() })]);
    expect(reminder).toContain('class="overview-signal-text reminder-label-full">9月18日 09:00 提醒</span>');
    expect(reminder).toContain('class="overview-signal-text reminder-label-compact">9/18 09:00</span>');
    expect(reminder).toContain('aria-label="提醒：9月18日 09:00 提醒"');

    const deferred = renderList([task({
      reminderAt: new Date(2026, 8, 17, 22, 4).toISOString(),
      reminderNextAt: new Date(2026, 8, 18, 7, 0).toISOString(),
    })]);
    expect(deferred).toContain('class="overview-signal-text reminder-label-compact">改到 9/18 07:00</span>');
  });

  it("窄卡片的图标操作仍保留悬停与读屏名称", () => {
    const card = readFileSync(new URL("./WorkspaceTaskCard.tsx", import.meta.url), "utf8");
    expect(card).toContain("aria-label={primary.label}");
    expect(card).toContain("task.workflowInfo?.advanceTitle");
    expect(card).toContain("task.workflowInfo?.undoTitle");
  });

  it("进行中卡片的完成按钮沿用老版浅绿底绿字", () => {
    const markup = renderList([task({ status: "in_progress" })]);
    expect(markup).toContain('class="secondary-action is-complete-action"');

    const css = readFileSync(new URL("./workspace-extra.css", import.meta.url), "utf8");
    const base = css.match(/\.pometodo-app \.secondary-action\.is-complete-action,\s*\.pometodo-portal \.secondary-action\.is-complete-action\s*\{([^}]*)\}/)?.[1] ?? "";
    const hover = css.match(/\.pometodo-app \.secondary-action\.is-complete-action:not\(:disabled\):hover,\s*\.pometodo-portal \.secondary-action\.is-complete-action:not\(:disabled\):hover\s*\{([^}]*)\}/)?.[1] ?? "";
    // 浅深色已交给 theme.css 共用业务令牌；真实配色由 r5 浏览器对照覆盖。
    expect(base).toContain("background: var(--task-complete-bg);");
    expect(base).toContain("border-color: var(--task-complete-border);");
    expect(base).toContain("color: var(--task-complete-text);");
    expect(hover).toContain("background: var(--task-complete-hover-bg);");
    expect(hover).toContain("border-color: var(--task-complete-hover-border);");
    expect(hover).toContain("color: var(--task-complete-hover-text);");
  });

  it("提醒时间已过的卡片只剩一个铃铛，时间文字让位给逾期", () => {
    // 业界没有「已提醒」这种状态牌：提醒是一次性的，逾期才是逾期任务唯一要说的话。
    const markup = renderList([task({
      dueAt: new Date(2026, 8, 13).toISOString(),
      reminderAt: new Date(2026, 8, 15, 21, 37).toISOString(),
    })]);
    expect(markup).toContain("is-reminder-past");
    // 到点这只铃铛不再套方盒子（is-quiet 会给它浅灰底），只剩图标本身。
    expect(markup).toContain("due-pill is-reminder-past as-button");
    expect(markup).not.toContain("21:37 提醒");
    expect(markup).toContain("逾期 3 天");
  });

  it("今日视图渲染逾期与真实进度分组，未开始任务不会冒充进行中", () => {
    const markup = renderList([
      task({ id: "a", urgentAt: new Date(2026, 8, 15).toISOString() }),
      task({ id: "b", dueAt: new Date(2026, 8, 12).toISOString() }),
      task({ id: "c", status: "in_progress", dueAt: new Date(2026, 8, 20).toISOString() }),
      task({ id: "d", startAt: NOW.toISOString() }),
    ]);
    expect(markup).toContain("已逾期");
    expect(markup).toContain("进行中");
    expect(markup).toContain("未开始");
    // 加急组不显示标题，卡片自身的加急标记已足够。
    expect(markup).toContain("group-count");
  });

  it("已完成视图按日期分组并默认展开今天", () => {
    const markup = renderList([task({ id: "t", status: "completed", completedAt: new Date(2026, 8, 16, 8).toISOString() })], "completed");
    expect(markup).toContain("今天");
    expect(markup).toContain("collapse-wrap is-open");
  });

  it("打了「待回复」的任务在卡片上带出标记，没打的不带", () => {
    const waiting = task({ id: "w", status: "in_progress", waitingAt: new Date(2026, 8, 10, 9).toISOString() });
    expect(renderList([waiting])).toContain("待回复");
    expect(renderList([task({ id: "n", status: "in_progress" })])).not.toContain("待回复");
  });

  it("任务完成后「待回复」不再显示——都结束了，谈不上还在等谁", () => {
    // 和「加急」同一套口径：口径写在展示层，数据库里那个时间戳留着不管。
    const done = task({ id: "d", status: "completed", waitingAt: new Date(2026, 8, 10, 9).toISOString() });
    expect(renderList([done], "completed")).not.toContain("待回复");
  });

  it("侧栏渲染五个状态入口与真实计数", () => {
    const markup = renderToStaticMarkup(
      <WorkspaceSidebar
        focusTabs={[
          { id: "today", label: "今日", count: 8 },
          { id: "waiting", label: "待回复", count: 3 },
        ]}
        tabs={[
          { id: "today", label: "今日", count: 8 },
          { id: "pending", label: "未开始", count: 30 },
          { id: "in-progress", label: "进行中", count: 10 },
          { id: "stopped", label: "已搁置", count: 6 },
          { id: "completed", label: "已完成", count: 59 },
        ]}
        activeView="today"
        onSelectView={() => {}}
        sources={[{ id: "城南广告", label: "城南广告", color: "#7fa8c9" }]}
        activeSource="all"
        sourceCounts={{ 城南广告: 2 }}
        visibleCount={8}
        onSelectSource={() => {}}
        onNewTask={() => {}}
        theme="light"
        sidebarCollapsed={false}
      />,
    );
    expect(markup).toContain("新增待办");
    expect(markup).toContain("status-nav is-vertical");
    for (const label of ["今日", "未开始", "进行中", "已完成", "已搁置"]) expect(markup).toContain(label);
    expect(markup).toContain("59");
    expect(markup).toContain("城南广告");
  });
});

describe("新版组件真的进入产品渲染链路", () => {
  const todoPagePath = fileURLToPath(new URL("../TodoPage.tsx", import.meta.url));
  const source = readFileSync(todoPagePath, "utf8");

  it("TodoPage 直接渲染新版外框、侧栏、工具栏、列表与编辑页", () => {
    for (const component of ["ResponsiveWorkspace", "WorkspaceChrome", "WorkspaceSidebar", "WorkspaceToolbar", "WorkspaceTaskList", "WorkspaceEditor"]) {
      expect(source).toContain(`<${component}`);
    }
  });

  it("产品入口不再导入原型演示数据或浏览器任务存储", () => {
    expect(source).not.toMatch(/demoData|prototypeData|taskStorage|readTaskState|writeTaskState/);
  });

  it("旧的三栏组件不再是新版界面的渲染主体", () => {
    expect(source).not.toContain("<TodoCard");
    expect(source).not.toContain("<TodoDialog");
    expect(source).not.toContain("<TodoTabCustomizer");
  });
});

describe("分类管理的删除入口", () => {
  function renderCategories() {
    return renderToStaticMarkup(
      <CategoryManager
        categories={[
          { originalName: "工作", displayName: "工作", hidden: false, builtIn: true, color: "", activeCount: 2 },
          { originalName: "临时分类", displayName: "临时分类", hidden: false, builtIn: false, color: "", activeCount: 1 },
        ]}
        saving={false}
        onRename={() => undefined}
        onToggleHidden={() => undefined}
        onReorder={() => undefined}
        onAdd={() => undefined}
        onDelete={() => undefined}
      />,
    );
  }

  it("只有用户自建的分类给删除，内置分类不出现删除按钮", () => {
    const html = renderCategories();

    expect(html).toContain('aria-label="删除分类临时分类"');
    expect(html).not.toContain('aria-label="删除分类工作"');
  });

  it("删除按钮只负责发起，二次确认由设置页弹出", () => {
    const html = renderCategories();

    // 组件内不内联确认文案，避免和设置页的确认弹层各说一遍。
    expect(html).not.toContain("归到未分类");
  });
});
