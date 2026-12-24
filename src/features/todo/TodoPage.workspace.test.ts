import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getReminderSnoozeNote } from "./next/WorkspaceEditor";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const page = readFileSync(join(root, "src/features/todo/TodoPage.tsx"), "utf8");
const appShell = readFileSync(join(root, "src/app/AppShell.tsx"), "utf8");
const workspaceCss = readFileSync(join(root, "src/features/todo/next/workspace.css"), "utf8");
const overviewCss = readFileSync(join(root, "src/features/todo/next/workspace-overview.css"), "utf8");
const workspaceExtraCss = readFileSync(join(root, "src/features/todo/next/workspace-extra.css"), "utf8");
const overview = readFileSync(join(root, "src/features/todo/next/WorkspaceOverview.tsx"), "utf8");
const workspace = readFileSync(join(root, "src/features/todo/next/ResponsiveWorkspace.tsx"), "utf8");
const editor = readFileSync(join(root, "src/features/todo/next/WorkspaceEditor.tsx"), "utf8");

describe("正式待办页接入新版两种形态", () => {
  it("总览各列复用状态列表的底部渐隐，末尾留白保证最后一张卡片完整显示", () => {
    expect(workspaceExtraCss).toMatch(/\.task-list-frame,[\s\S]*?\.overview-column-list,[^{]*\{\s*--scroll-fade: 44px/);
    expect(overviewCss).toContain("calc(var(--scroll-fade, 44px) + 8px)");
  });

  it("保存定位计时独立于数据刷新，总览没有普通列表 ref 也会按时消退", () => {
    expect(page).not.toContain("if (!highlightedTaskId || !listRef.current) return");
    expect(page).toContain("TASK_LOCATION_HIGHLIGHT_MS");
    expect(page).toContain("[taskHighlight]");
  });

  it("总览定位只滚动看板和目标列，不在卡片尚未挂载时丢弃请求", () => {
    expect(overview.includes("pendingRevealRef.current = deferred")).toBe(true);
    expect(overview).toMatch(/if \(!card \|\| !list \|\| !card.getClientRects\(\).length\) \{\s*deferred.push\(id\)/);
    expect(overview).toContain("[recentlyMovedTaskIds, highlightedTaskId, selectedTaskId, layoutMetrics.width, groups]");
    expect(overview).toContain("viewport.scrollLeft");
  });

  it("工作台外点取消只作用于无改动已有任务，忽略编辑器自身弹层", () => {
    expect(editor).toContain('if (quick || !editing || dirty || !originalDraft');
    expect(editor).toContain('target.closest("[data-editor-overlay], .date-dialog-mask")');
    expect(editor).toContain('document.addEventListener("pointerdown", dismissUnchanged)');
  });

  it("来源候选菜单属于外点关闭监听范围，点击选项不会先被当成点外面", () => {
    const source = readFileSync(join(root, "src/features/todo/next/SourceField.tsx"), "utf8");
    expect(source).toContain('!field.current?.contains(target)&&!menu.current?.contains(target)');
    expect(source).toContain('data-editor-overlay="source"');
    expect(editor).toContain('open={sourceOpen}');
  });

  it("编辑基准由页面会话持有，切换布局不将未保存草稿当成原稿", () => {
    expect(page).toContain("originalDraft={editorOriginalDraft}");
    expect(page).toContain("setEditorOriginalDraft(taskDraft)");
    expect(editor).not.toContain("baselineRef");
    expect(page).toContain('document.querySelectorAll<HTMLElement>(".task-card[data-task-id]")');
  });

  it("工具栏从完整分类目录解析当前分类，不依赖可能为空的筛选菜单", () => {
    expect(page).toContain("sources={availableCategories}");
    expect(page).toContain("sourceCatalog={categories}");
  });

  it("总览筛选与正式导航计数分离，隐藏列不会裁掉原有入口", () => {
    expect(page).toContain('filterOverviewTasks([...state.tasks, ...state.archivedTasks], state.search, "all", renderNow)');
    expect(page).toContain("const overviewBaseScopeTasks");
    expect(page).toContain("countScope = scopedTasks");
    expect(page).toContain("showOverview ? overviewBaseScopeTasks : baseTasks");
    expect(page).toContain("visibleCount={showOverview ? overviewBaseScopeTasks.length : baseTasks.length}");
    expect(page).toContain("rememberEntry?: boolean");
    expect(page).toContain('selectView(next, { rememberEntry: false })');
  });


  it("接入同一工作区模式与临时编辑会话", () => {
    expect(page).toContain("readDisplayMode");
    expect(page).toContain("beginTemporaryWorkbench");
    expect(page).toContain("resolveWorkspaceEditorExit");
    expect(page).toContain("data-display-mode={displayMode}");
    expect(page).toContain("autoResizePauseUntilRef");
    expect(page).toContain("toggleWorkbenchSidebar");
    expect(page).toContain("overviewAutoCollapse");
    expect(page).toContain("workspace-editor-overlay");
    expect(page).not.toContain("freezeLayout=");
    expect(overviewCss).toContain("repeat(var(--overview-column-count),minmax(0,1fr))");
    expect(overviewCss).toContain("overflow:visible");
    expect(overviewCss).not.toContain("overview-narrow-tabs");
  });

  it("形态切换只由统一入口调整一次原生窗口", () => {
    expect(page).toContain("if (!appliedInitialSizeRef.current) {");
    expect(page).toContain("setSize 路径同时操作原生窗口");
  });

  it("所有工作台编辑复用覆盖容器，不挤压列表或冻结首次测量的窄宽度", () => {
    expect(page).toContain('className="task-detail-panel inline-editor workspace-editor-overlay-panel"');
    expect(page).toContain("{inlineEditing && (");
    expect(page).not.toContain("detailOpen={inlineEditing");
    expect(page).not.toContain("overviewDetailMode");
    expect(overview).not.toContain("freezeLayout");
    expect(overviewCss).not.toContain("padding:22px 20px 40px");
    expect(overviewCss).not.toContain(".workspace-editor-overlay-panel .task-form");
    expect(workspaceCss.includes(":is(.main-surface, .workspace-editor-overlay) > .task-detail-panel")).toBe(true);
    expect(workspaceExtraCss.includes(".inline-editor:not(:where(.workspace-editor-overlay-panel))")).toBe(true);
    expect(overviewCss.includes("background:var(--surface) !important")).toBe(true);
  });

  it("总览显隐菜单不再接入调序、历史与重置，复选框不继承普通输入宽度", () => {
    expect(page).not.toContain('onViewEarlier={() => selectView("completed")}');
    expect(page).not.toContain("onReset={() => updateOverviewPreferences");
    expect(overviewCss).toMatch(/\.overview-column-option input\[type="checkbox"\][\s\S]*?width:16px/);
    expect(overviewCss).not.toContain(".overview-column-order-actions");
    expect(overview.includes('<label className="overview-column-option"')).toBe(true);
  });

  it("窄总览的附件随卡片宽度隐藏两档文字，不能只隐藏短数字", () => {
    expect(overviewCss.includes('.task-card .is-attachment :is(.pill-text-full, .pill-text-short)')).toBe(true);
    expect(overviewCss.includes('.task-card .is-attachment svg')).toBe(true);
  });

  it("总览列滚动条默认透明，只在悬停或键盘焦点内显现且不改变占位", () => {
    expect(overviewCss.includes('.overview-column-list::-webkit-scrollbar-thumb')).toBe(true);
    expect(overviewCss.includes('.overview-column:is(:hover, :has(:focus-visible))')).toBe(true);
    expect(overviewCss.includes("scrollbar-gutter:stable")).toBe(true);
    expect(overviewCss.includes("scrollbar-width:none")).toBe(false);
  });

  it("落点外光晕的模糊范围不超过滚动槽留白，强度由内晕补足", () => {
    const gutter = Number(overviewCss.match(/--overview-list-gutter:\s*(\d+)px/)?.[1] ?? 0);
    const blur = Number(overviewCss.match(/--overview-glow-blur:\s*(\d+)px/)?.[1] ?? 0);
    expect(blur).toBeGreaterThan(0);
    expect(gutter).toBeGreaterThanOrEqual(blur * 1.5);
    expect(overviewCss.includes('0 0 var(--overview-glow-blur, 4px) rgb(59 130 246 / 38%)')).toBe(true);
    expect(overviewCss.includes('inset 0 0 12px 2px rgb(59 130 246 / 18%)')).toBe(true);
  });

  it("卡片间距位于光晕外侧，提示框不包住下方空隙", () => {
    expect(/\.overview-card-shell \{[^}]*margin-bottom:5px/s.test(overviewCss)).toBe(true);
    expect(/\.overview-card-shell \.task-card \{[^}]*margin-bottom:0/s.test(overviewCss)).toBe(true);
  });

  it("两种形态共用同一份任务与草稿，只是编辑位置不同", () => {
    // 工作台与快捷完成历史覆盖编辑，其他快捷入口仍整页编辑。
    expect(page).toContain("const inlineEditing = editorOpen && (sidebarVisibleForLayout||quickCompleted)");
    expect(page).toContain("const fullPageEditing = editorOpen && !inlineEditing");
    expect(page).toContain('className="task-detail-panel inline-editor workspace-editor-overlay-panel"');
    expect(workspace).toContain("has-detail");
    expect(workspace).toContain("main-surface");
    expect(workspace).toContain("wide-sidebar");
  });

  it("工作区样式来自 4173 移植，并限定在工作区作用域内", () => {
    expect(workspaceCss).toContain("container-name:app-shell");
    expect(workspaceCss).toContain(".pometodo-app");
    expect(workspaceCss).toContain(".pometodo-portal");
    // 变量不允许落到全局 :root，避免影响设置页与浮球。
    expect(workspaceCss).not.toMatch(/^:root\s*\{/m);
    expect(workspaceCss).toContain("--canvas: #fbfaf9");
  });

  it("搜索词在任意宽度都保持可见", () => {
    expect(page).toContain("shouldCollapseTodoSearch");
    expect(page).toContain("setSearchOpen(true)");
    expect(page).toContain("queryOpen={searchOpen}");
  });

  it("快捷面板窄屏展开搜索时隐藏加号并让新增文字保持单行", () => {
    expect(workspaceExtraCss).toContain(".pometodo-app.is-quick .main-panel .toolbar-actions.is-search-open .add-button > svg:first-child");
    expect(workspaceExtraCss).toContain("white-space: nowrap !important;");
  });

  it("窄快捷面板卡片底栏始终单行，空间不足时操作收为图标", () => {
    expect(workspaceExtraCss).toContain(".pometodo-app.is-quick .main-panel .task-bottom-row");
    expect(workspaceExtraCss).toContain(".pometodo-app.is-quick .main-panel .task-signals");
    expect(workspaceExtraCss).toContain(".pometodo-app.is-quick .main-panel .task-actions");
    expect(workspaceExtraCss).toContain(".pometodo-app.is-quick .main-panel .task-signals .due-pill.is-attachment");
    expect(workspaceExtraCss).toContain("@container app-shell (max-width: 480px)");
    expect(workspaceExtraCss).toContain("display: inline-flex !important;");
    const narrowCardStyles = workspaceExtraCss.slice(workspaceExtraCss.indexOf("@container app-shell (max-width: 480px)"));
    expect(narrowCardStyles).toMatch(/\.task-bottom-row\s*\{[^}]*flex-wrap:\s*nowrap\s*!important/s);
    expect(narrowCardStyles).toMatch(/\.task-signals\s*\{[^}]*flex-wrap:\s*nowrap\s*!important/s);
    expect(narrowCardStyles).toMatch(/\.task-actions\s*\{[^}]*flex-wrap:\s*nowrap\s*!important/s);
    expect(narrowCardStyles).toContain(".task-actions .secondary-action .action-label");
    expect(narrowCardStyles).toContain(".task-actions .task-more-trigger");
    expect(narrowCardStyles).toContain("width: 30px !important;");
    expect(narrowCardStyles).toContain("height: 30px !important;");
    expect(narrowCardStyles).toContain("padding: 0 !important;");
    expect(narrowCardStyles).toContain("display: none !important;");
    expect(narrowCardStyles).toMatch(/\.task-note\s*\{[^}]*display:\s*-webkit-box(?:\s*!important)?;[^}]*-webkit-box-orient:\s*vertical(?:\s*!important)?;[^}]*-webkit-line-clamp:\s*1(?:\s*!important)?;[^}]*overflow:\s*hidden(?:\s*!important)?/s);
  });

  it("极窄快捷面板的所有整理行内容居中，快捷键提示仍靠右", () => {
    const narrowSmartStatus = workspaceExtraCss.slice(workspaceExtraCss.indexOf("/* 极窄模式：普通入口、编辑提示和各类整理状态统一居中，快捷键提示仍固定在右侧。 */"));
    expect(narrowSmartStatus).toContain("@container app-shell (max-width: 480px)");
    expect(narrowSmartStatus).toContain(".quick-editor .smart-row {");
    expect(narrowSmartStatus).toContain("justify-content: center !important;");
    expect(narrowSmartStatus).toContain("padding-inline: 12px !important;");
    expect(narrowSmartStatus).toContain(".quick-editor .smart-row .smart-row-text");
    expect(narrowSmartStatus).toContain("flex: 0 1 auto !important;");
    expect(narrowSmartStatus).toContain("text-align: center !important;");
  });

  it("保存后统一显示成功提示，不额外弹出列表定位提示", () => {
    expect(page).toContain('showNotice({ tone: "success", text: "任务已保存。" })');
    expect(page).not.toContain("savedLocation");
    expect(page).not.toContain("定位这条任务");
    expect(page).toContain("message={feedback}");
  });

  it("编辑态删除确认不会先丢失编辑会话，删除成功后再正常退出", () => {
    expect(page).toContain("setDeleteTaskId(editingId)");
    expect(page).toContain("if (editingId === deleteTaskTarget.id) closeEditor()");
  });

  it("浮球定位另一条任务时先保护当前编辑内容", () => {
    expect(page).toContain("queuedFocusTaskRequest");
    expect(page).toContain("保存或取消后，自动跳到这条任务");
    expect(page).toContain("if (editorOpen)");
  });

  it("连续粘贴仅附件时不清空已经整理出的待办字段", () => {
    expect(page).toContain('result === "attachment" ? "append-attachments" : "replace"');
  });

  it("新建草稿只要已有内容，Ctrl+V 就走追加附件；异步结果也再次保护当前现场", () => {
    expect(page).toContain("hasTodoDraftContent");
    expect(page).toContain("draftHasContent: draftHasContentRef.current");
    expect(page).toContain("draftHasContentRef.current = hasTodoDraftContent(draft, draftState.failureBaseline)");
    expect(page).toContain("mode === \"append-attachments\" || hasTodoDraftContent(current, currentState.failureBaseline)");
  });

  it("再次粘贴附件后顶部只报告本次新增数量，不沿用上一次整理结果", () => {
    expect(page).toContain('setRecognitionResult("attachment")');
    expect(page).toContain("setRecognitionAttachmentCount");
    expect(page).toContain("smartRecognitionAttachmentCount={recognitionAttachmentCount}");
  });

  it("日期和提醒角标打开独立快改，不进入完整编辑页，并保护退出现场", () => {
    expect(page).toContain('onShowReminder={(task, anchor) => openQuickDate(task, "reminder", anchor)}');
    expect(page).toContain('onShowDue={(task, anchor) => openQuickDate(task, "due", anchor)}');
    expect(page).toContain("<TaskDateQuickDialog");
    expect(page).toContain("core.updateTask(latest.id, applyTaskDateQuickPatch(latest, patch), latest.updatedAt)");
    expect(page).toContain("editorOpen || Boolean(stepsSession) || Boolean(quickDateSession)");
  });

  it("提醒只由用户直接选，不按交付时间倒推", () => {
    // 提醒是一个绝对时刻（"后天 16:00 交，但明天 20:30 提醒我"），跟交付时间没有关系。
    // 原来那排"提前 5 分钟／30 分钟"会按交付时间倒推，把用户刚选好的日期和时间改掉。
    expect(editor).not.toContain("REMINDER_CHOICES");
    expect(editor).not.toContain("reminderChoiceAt");
    expect(editor).not.toContain('draft.dueTime || "09:00"');
  });

  it("两个形态共用同一套日期字段，标题右侧一个切换图标", () => {
    // 作者要求：快捷面板与工作台界面保持一致、同一套代码，
    // 以后真有差异化功能再单独加样式。所以不再为形态做特判。
    expect(editor).toContain('const [dateIntent, setDateIntent] = useState<"start" | "due">(() =>');
    expect(editor).toContain('draft.startDate && !draft.dueDate ? "start" : "due"');
    expect(editor).toContain('{dateIntent === "start" ? "开始时间" : "交付时间"}');
    expect(editor).toContain('className="form-label-switch"');
    // 切换的不只是标题：下面整行都换了字段，所以给一句底部提示说清"现在填的是哪个"。
    expect(editor).toContain('const next = dateIntent === "start" ? "due" : "start";');
    expect(editor).toContain('onNotice?.(next === "start" ? "现在记录的是开始时间" : "现在记录的是交付时间");');
    expect(page).toContain('onNotice={(text) => showNotice({ tone: "info", text })}');
    expect(editor).not.toContain("activeIntent");
    expect(editor).not.toContain('quick ? "due" : dateIntent');
  });

  it("日期弹窗跟随「交付／开始」切换，不写死字段", () => {
    // 弹窗原来把字段写死成 dueDate／dueTime，切到"开始时间"后标签和内容对不上，
    // 改的其实还是交付日期。
    expect(editor).not.toContain('onChange("dueDate"');
    expect(editor).not.toContain('onChange("dueTime"');
    expect(editor).toContain('const dateValue = dateIntent === "start" ? draft.startDate : draft.dueDate;');
  });

  it("交付与开始时间都能定到具体几点几分", () => {
    // 以前只有提醒能设具体时间，"下午 4 点交"只能写进备注；
    // 而且「提前 30 分钟」缺了交付时刻就没有能站得住的基准。
    expect(editor).toContain('const dateTimeField = dateIntent === "start" ? "startTime" : "dueTime";');
    expect(editor).toContain("onChange(dateTimeField,");
    // 不选时刻就只存日期，不替用户编一个看不到的时间。
    expect(page).toContain("if (!draft.dueTime) return toTodoIsoDate(draft.dueDate);");
  });
});

describe("提醒设置弹窗：生效时间、按钮措辞与到点翻转", () => {
  it("点过「稍后再提醒」时，弹窗里说明这次真正会响的是几点", () => {
    // 弹窗回填的是用户设的那条规则（业界一致：稍后不覆写规则），
    // 所以生效时间与规则不一致时必须单独讲出来，不能让用户拿规则当答案。
    const before = Date.parse("2026-09-20T13:55:00+08:00");
    expect(getReminderSnoozeNote("2026-09-20T13:50", "2026-09-20T14:00:00.000+08:00", before)).toBe(
      "这次会响：9月20日 14:00（你点了「稍后再提醒」）",
    );
    expect(getReminderSnoozeNote("2026-09-20T13:50", "2026-09-20T13:50:00.000+08:00", before)).toBe("");
    // 那个点已经过去了就不说：响没响不该替系统担保。
    expect(getReminderSnoozeNote("2026-09-20T13:50", "2026-09-20T14:00:00.000+08:00", Date.parse("2026-09-20T14:05:00+08:00"))).toBe("");
    expect(getReminderSnoozeNote("", null, before)).toBe("");
    expect(getReminderSnoozeNote("2026-09-20T13:50", "不是时间", before)).toBe("");
  });

  it("提醒角标按分钟粒度重算，到点才会自己翻成铃铛", () => {
    expect(page).toContain("const renderMinute = renderNow.toISOString().slice(0, 16);");
    expect(page).toMatch(/searching, renderMinute, dueWords,\s*workflow\]/);
    // 编辑中的这条提醒要把生效时间传给弹窗，否则那行说明无从算起。
    expect(page).toContain("reminderNextAt={editingReminderNextAt}");
  });

  it("浮球拖进来的那一张只追加、不覆盖，且一定回一句 ack", () => {
    // 附件只能追加去重：整体替换会把用户自己挂上去的东西冲掉。
    expect(page).toContain("current.attachmentPaths.includes(path)");
    expect(page).not.toContain("attachmentPaths: handoff.attachmentPaths");
    // 编辑器已经开着（甚至输入到一半）时绝不再走 openCreateEditor——它连带重置草稿与筛选。
    expect(page).toMatch(/if \(!editorOpen\) \{\s*if \(busy\) return false;\s*openCreateEditor\(\);/);
    // 正编辑某一条时只往那一条上挂，不 openEditTask（那会用存库的旧值盖掉他改的字段）。
    const dropSection = page.slice(page.indexOf("const applyFloatingDrop"), page.indexOf("const lastFloatingDropRequest"));
    expect(dropSection).toContain("setRecognitionDone(true)");
    expect(dropSection).toContain('setRecognitionResult(handoff.draft ? smartRecognitionResultOf(handoff.draft) : "attachment")');
    expect(dropSection).toContain("setRecognitionAttachmentCount(new Set(");
    expect(dropSection).not.toContain("openEditTask");
    expect(dropSection).toContain("handoff.taskId !== editingId");
    // 挂没挂上都要回音：球靠这句决定要不要补"没接住"，不许静默。
    expect(page).toContain("const ack: FloatingDropAck = { requestId: handoff.requestId, ok };");
    // 正在落盘／识别／加附件时不抢这一张。
    expect(page).toContain("const busy = state.saving || state.recognizing || state.addingAttachment;");
  });

  it("把正在编辑哪一条报给浮球：保存中不改报，关编辑器要报 null", () => {
    const report = page.slice(page.indexOf("const lastEditorReport"), page.indexOf("const openEditTask"));
    expect(report).toContain('emitTo("floating", "pometodo-editor-task", { taskId: reported })');
    expect(report).toContain("const reported = editorOpen ? editingId : null;");
    expect(report).toContain("if (state.saving || state.recognizing || state.addingAttachment) return;");
  });

  it("快捷整理完成时若用户已开始处理别的内容，保留结果并在忙碌结束后送达", () => {
    const deliveryStart = page.indexOf("const delivery = selectionShortcutResult;");
    const deliveryEnd = page.indexOf("if (!loginPanel || editorOpen) return;", deliveryStart);
    const delivery = page.slice(deliveryStart, deliveryEnd);
    const deferIndex = delivery.indexOf("if (editorOpen || quickDateSession || busy || deleteTaskId)");
    const consumedAfterDefer = delivery.indexOf("lastSelectionShortcutRequestRef.current = delivery.requestId;", deferIndex);
    expect(deferIndex).toBeGreaterThanOrEqual(0);
    expect(consumedAfterDefer).toBeGreaterThan(deferIndex);
    expect(delivery).toContain("[active, selectionShortcutResult, editorOpen, quickDateSession, busy, deleteTaskId");

    const requestStart = appShell.indexOf("const handleShortcutRequest =");
    const requestEnd = appShell.indexOf("const subscription = listen<SelectionShortcutRequest>", requestStart);
    const request = appShell.slice(requestStart, requestEnd);
    const resultHandler = request.slice(request.indexOf(".then(async result =>"), request.indexOf(".catch(error =>"));
    expect(resultHandler).toContain("setSelectionShortcutResult");
    expect(resultHandler).not.toContain("这次没有打开新草稿");
  });

  it("快捷整理后的右下角提示与普通智能整理共用同一套默认文案", () => {
    expect(page).toContain("smartRecognitionNotice(result, attachments.size, outcome.message)");
  });

  it("实时忙碌状态阻止开新草稿时，不消费已整理结果", () => {
    const openStart = page.indexOf("const openCreateEditor = useCallback");
    const openEnd = page.indexOf("const delivery = selectionShortcutResult;", openStart);
    const openEditor = page.slice(openStart, openEnd);
    expect(openEditor).toMatch(/const current = core\.getState\(\);[\s\S]*?if \(quickDateSession \|\| current\.saving \|\| current\.recognizing \|\| current\.addingAttachment \|\| importingRef\.current\) return false;/);
    expect(openEditor).toMatch(/setEditorOpen\(true\);[\s\S]*?return true;/);

    const deliveryStart = openEnd;
    const deliveryEnd = page.indexOf("if (!loginPanel || editorOpen) return;", deliveryStart);
    const delivery = page.slice(deliveryStart, deliveryEnd);
    expect(delivery).toMatch(/if \(!openCreateEditor\(\)\) return;[\s\S]*?lastSelectionShortcutRequestRef\.current = delivery\.requestId;[\s\S]*?applyRecognition\(outcome\.draft, "replace", result === "failure"\);/);
  });

  it("小沫只在新增草稿实际打开后播报整理完成", () => {
    const requestStart = appShell.indexOf("const handleShortcutRequest =");
    const requestEnd = appShell.indexOf("const subscription = listen<SelectionShortcutRequest>", requestStart);
    const request = appShell.slice(requestStart, requestEnd);
    const resultHandler = request.slice(request.indexOf(".then(async result =>"), request.indexOf(".catch(error =>"));
    expect(resultHandler).not.toContain('phase: "complete"');
    expect(appShell).toContain("onSelectionShortcutOpened");
    expect(page).toContain("onSelectionShortcutOpened?.(");
    expect(page).toContain("openedSelectionShortcutRequestId");
  });
});
