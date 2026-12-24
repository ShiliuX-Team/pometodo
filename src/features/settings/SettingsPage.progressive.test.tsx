import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AboutSettings, ReminderSettings, SettingsSectionCard, StartupSettings, isSettingsInteractionAllowed, isSmartArrangeInteractionBusy } from "./SettingsPage";
import BackupSection from "./components/BackupSection";
import DirectorySection from "./components/DirectorySection";

afterEach(() => vi.useRealTimers());

function renderReminder(dailyEnabled: boolean, floatingBallEnabled = true, quiet = { enabled: false, start: "23:00", end: "07:00" }) {
  return renderToStaticMarkup(
    <ReminderSettings
      snoozeMinutes={10}
      quiet={quiet}
      onSnoozeMinutesChange={() => undefined}
      onQuietChange={() => undefined}
      floatingBallEnabled={floatingBallEnabled}
      dailyEnabled={dailyEnabled}
      dailyTime="09:00"
      busy={false}
      dueWord="交付"
      onOpenFloatingBall={() => undefined}
      onDailyEnabledChange={() => undefined}
      onDailyTimeChange={() => undefined}
    />,
  );
}

describe("SettingsPage 渐进展示与忙状态", () => {
  // 2026-10-06 作者确认：去掉「任务到点提醒」总开关——任务上设了提醒就会提醒。
  it("提醒页只保留用户真正需要决定的事，没有总开关", () => {
    const html = renderReminder(false);

    expect(html).not.toContain("任务到点提醒");
    expect(html).toContain("稍后再提醒");
    expect(html).toContain("夜间不弹通知");
    expect(html).toContain("每日任务汇总");
    expect(html).not.toContain("提醒方式");
    expect(html).not.toContain("随提醒发送");
    expect(html).not.toContain("单条任务提醒");
  });

  it("浮球关闭时如实提示，并提供进入浮球设置的入口", () => {
    const html = renderReminder(false, false);

    expect(html).toContain("当前仅使用 Windows 系统通知");
    expect(html).toContain("设置浮球");
  });

  it("每日提醒关闭时不渲染提醒时间", () => {
    const html = renderReminder(false);

    expect(html).toContain("每日任务汇总");
    expect(html).not.toContain("提醒时间");
  });

  // 2026-10-06 作者：时间用下拉选，不手打（手打会出现格式错误红字）。
  it("每日提醒开启时才渲染提醒时间，用小时/分钟下拉而不是输入框", () => {
    const html = renderReminder(true);

    expect(html).toContain("提醒时间");
    expect(html).toContain('aria-label="提醒时间（小时）"');
    expect(html).toContain('aria-label="提醒时间（分钟）"');
    expect(html).toMatch(/提醒时间（小时）"[^>]*>[\s\S]*?<span>09<\/span>/);
    expect(html).not.toContain("settings-input-time");
  });

  it("设置保存或智能整理来源切换任一进行中都禁止 Key 操作", () => {
    expect(isSmartArrangeInteractionBusy(false, false)).toBe(false);
    expect(isSmartArrangeInteractionBusy(true, false)).toBe(true);
    expect(isSmartArrangeInteractionBusy(false, true)).toBe(true);
  });

  it("智能整理来源切换未完成时拒绝普通设置写入", () => {
    let updateCalls = 0;
    const sourceSwitchPending = true;

    if (isSettingsInteractionAllowed(false, sourceSwitchPending)) updateCalls += 1;

    expect(updateCalls).toBe(0);
    expect(isSettingsInteractionAllowed(false, false)).toBe(true);
    expect(isSettingsInteractionAllowed(true, false)).toBe(false);
  });

  it("未开启开机启动时不显示「启动时最小化到托盘」", () => {
    const html = renderToStaticMarkup(
      <StartupSettings
        startWithWindows={false}
        startMinimized
        busy={false}
        onStartWithWindowsChange={() => undefined}
        onStartMinimizedChange={() => undefined}
      />,
    );

    expect(html).toContain("开机自动启动");
    expect(html).not.toContain("启动时最小化到托盘");
    // 不再摆一条灰掉的行加一句"先开启…"让人猜为什么点不动。
    expect(html).not.toContain("先开启“开机自动启动”");
  });

  it("开启开机启动后才出现「启动时最小化到托盘」，且可以点", () => {
    const html = renderToStaticMarkup(
      <StartupSettings
        startWithWindows
        startMinimized={false}
        busy={false}
        onStartWithWindowsChange={() => undefined}
        onStartMinimizedChange={() => undefined}
      />,
    );

    expect(html).toContain("启动时最小化到托盘");
    expect(html).toContain("启动时不显示主窗口");
  });

  it("保存位置只提供一个统一目录入口，不再要求用户分别设置两个路径", () => {
    const html = renderToStaticMarkup(
      <DirectorySection
        dataDirectory="C:\\PomeTodo\\data"
        screenshotDirectory="C:\\PomeTodo\\attachments"
        dataDirectoryIsDefault={false}
        screenshotDirectoryIsDefault={false}
        storageRoot={String.raw`D:\PomeTodo`}
        busy={false}
        preview={null}
        onPreviewChange={() => undefined}
        onBrowse={() => undefined}
        onConfirmApply={() => undefined}
        onReveal={() => undefined}
      />,
    );

    expect(html).toContain("保存位置");
    expect(html).toContain("D:\\PomeTodo");
    expect(html).not.toContain("数据目录");
    expect(html).not.toContain("附件目录");
    expect(html.match(/>更改位置</g)).toHaveLength(1);
    expect(html.match(/>打开文件夹</g)).toHaveLength(1);
    expect(html).toContain("更改位置");
    expect(html).not.toContain("截图目录");
    expect(html).not.toContain(">浏览<");
    expect(html).not.toContain('readonly=""');
    expect(html).toContain('class="settings-directory-path" dir="rtl" title=');
  });

  it("默认目录显示实际位置和打开入口，不误报为分开保存", () => {
    const defaultHtml = renderToStaticMarkup(
      <DirectorySection
        dataDirectory={String.raw`C:\Users\Tester\AppData\Local\com.pome.todo\data`}
        screenshotDirectory={String.raw`C:\Users\Tester\AppData\Local\com.pome.todo\data\attachments`}
        dataDirectoryIsDefault
        screenshotDirectoryIsDefault
        busy={false}
        preview={null}
        onPreviewChange={() => undefined}
        onBrowse={() => undefined}
        onConfirmApply={() => undefined}
        onReveal={() => undefined}
      />,
    );

    expect(defaultHtml).not.toContain("%LOCALAPPDATA%");
    expect(defaultHtml).toContain(String.raw`title="C:\Users\Tester\AppData\Local\com.pome.todo\data"`);
    expect(defaultHtml).toContain(String.raw`C:\…\com.pome.todo\data`);
    expect(defaultHtml).not.toContain("当前分开保存");
    expect(defaultHtml.match(/>打开文件夹</g)).toHaveLength(1);
    expect(defaultHtml).not.toContain("<details");
    expect(defaultHtml).toContain("更改位置");

    const customPath = String.raw`D:\Shared\Very\Long\Customer\Workspace\Archive\custom-data-folder`;
    const customHtml = renderToStaticMarkup(
      <DirectorySection
        dataDirectory={customPath}
        screenshotDirectory={String.raw`E:\Team\custom-attachments`}
        dataDirectoryIsDefault={false}
        screenshotDirectoryIsDefault={false}
        storageRoot={customPath}
        busy={false}
        preview={null}
        onPreviewChange={() => undefined}
        onBrowse={() => undefined}
        onConfirmApply={() => undefined}
        onReveal={() => undefined}
      />,
    );

    expect(customHtml).toContain(`title="${customPath}"`);
    expect(customHtml).toContain('class="settings-directory-path"');
    expect(customHtml).toContain('dir="rtl"');
    expect(customHtml).toContain("custom-data-folder");
  });

  it("确实分开保存时提供默认收起的具体位置，两类文件各有打开入口", () => {
    const html=renderToStaticMarkup(<DirectorySection
      dataDirectory={String.raw`D:\任务资料`} screenshotDirectory={String.raw`E:\附件资料`}
      dataDirectoryIsDefault={false} screenshotDirectoryIsDefault={false}
      busy={false} preview={null} onPreviewChange={() => undefined} onBrowse={() => undefined}
      onConfirmApply={() => undefined} onReveal={() => undefined}
    />);
    expect(html).toContain('<details class="settings-directory-details">');
    expect(html).not.toContain('<details open');
    expect(html).toContain("查看具体位置");
    expect(html).toContain('aria-label="打开数据文件夹"');
    expect(html).toContain('aria-label="打开附件文件夹"');
    expect(html).toContain(String.raw`title="D:\任务资料"`);
    expect(html).toContain(String.raw`title="E:\附件资料"`);
    expect(html.match(/>更改位置</g)).toHaveLength(1);
  });

  it("用户选择备份文件前就能看到导入后果", () => {
    // “今天”依赖本地日历；固定测试时钟，避免跨午夜后把夹具中的日期判为昨天。
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 22, 10));
    const lastBackupAt = new Date(2026, 8, 22, 8, 30).toISOString();
    const html = renderToStaticMarkup(
      <BackupSection
        busy={false}
        lastAutoBackupAt={lastBackupAt}
        autoBackupEnabled
        onAutoBackupChange={() => undefined}
        onAutoBackupKeepChange={() => undefined}
        onAutoBackupFrequencyChange={() => undefined}
        onBackupNow={() => undefined}
        onRevealFolder={() => undefined}
        importPreview={null}
        onImportPreviewChange={() => undefined}
        onExport={() => undefined}
        onChooseImport={() => undefined}
        onConfirmImport={() => undefined}
      />,
    );

    // 这一页只剩三件事：自动备份 → 换机与找回 → （下面另测）保存位置。
    expect(html).toContain("上次 今天 08:30");
    expect(html.indexOf("自动备份")).toBeLessThan(html.indexOf("手动备份与恢复"));
    expect(html).toContain("立即备份");
    expect(html).toContain("导出备份");
    expect(html).toContain("恢复备份");
    expect(html).toContain("任务和本机附件");
    expect(html).not.toContain("导出 Markdown");
    // 位置只在一处出现，这里不再重复一遍「保存位置」。
    expect(html).not.toContain("保存位置");
    // 右侧动作只有一种安静样式，不再蓝链接和描边按钮混用。
    expect(html).not.toContain("secondary-button");
    expect(html.match(/settings-line-action/g)).toHaveLength(3);
    // 说明书式长句不再出现在这一页；细节靠短标题和短小字。
    expect(html).not.toContain("不上传任何东西");
    expect(html).not.toContain("每天第一次运行时在本机存一份整包");
  });
  // 2026-10-06 作者要求：不再给预设档位，用户自己选起止时间。
  it("夜间不弹通知：开关关着时不显示时间，说清它只压系统通知", () => {
    const html = renderReminder(true);
    expect(html).toContain("夜间不弹通知");
    expect(html).toContain("只在浮球上提醒，不弹系统通知");
    expect(html).not.toContain("开始时间（小时）");
    expect(html).not.toContain("22:00–08:00");
    expect(html).not.toContain(">全天<");
  });

  it("夜间不弹通知打开后，开始/结束各用小时、分钟下拉选择", () => {
    const html = renderReminder(false, true, { enabled: true, start: "22:30", end: "06:45" });
    expect(html).toMatch(/开始时间（小时）"[^>]*>[\s\S]*?<span>22<\/span>/);
    expect(html).toMatch(/开始时间（分钟）"[^>]*>[\s\S]*?<span>30<\/span>/);
    expect(html).toMatch(/结束时间（小时）"[^>]*>[\s\S]*?<span>06<\/span>/);
    expect(html).toMatch(/结束时间（分钟）"[^>]*>[\s\S]*?<span>45<\/span>/);
    expect(html).not.toContain("settings-input-time");
  });

  it("分类和状态管理不常驻教学句，保持原来的简约列表", () => {
    const source = readFileSync(new URL("./SettingsPage.tsx", import.meta.url), "utf8");

    expect(source).not.toContain("<ManagementIntro");
    expect(source).not.toContain("可直接改名；");
    expect(source).not.toContain("有拖动图标的状态");
  });

  it("日期与来源使用有标题的独立内容卡，而不是两个被拉开的裸区块", () => {
    const html = renderToStaticMarkup(
      <div className="settings-pane settings-pane-composite">
        <SettingsSectionCard title="日期标签"><span>今天</span></SettingsSectionCard>
        <SettingsSectionCard title="常用来源"><span>示例来源</span></SettingsSectionCard>
      </div>,
    );

    expect(html).toContain("settings-pane-composite");
    expect(html.match(/settings-subsection/g)).toHaveLength(4);
    expect(html).toContain("日期标签");
    expect(html).toContain("常用来源");
  });

  it("关于页只交代确有其事的内容：版本、数据去向（含小程序同步）、开源许可", () => {
    const openRepo = () => undefined;
    const html = renderToStaticMarkup(
      <AboutSettings version="1.2.3" updateChecking={false} onCheckUpdate={openRepo} onOpenRepo={openRepo} />,
    );

    // 版本那一行只写号，不重复产品名（整页都在说 PomeTodo）。
    expect(html).toContain(">1.2.3<");
    expect(html).not.toContain("PomeTodo 1.2.3");
    expect(html).toContain("官方整理仅发送本次文字或图片至 ShiliuX");
    // 精简后仍明确本地默认、两种上传场景和具体数据去向。
    expect(html).toContain("资料默认存本地");
    expect(html).toContain("微信同步");
    expect(html).toContain("任务保存至云端");
    // 这一句被作者两次点名：不写"加密存储"（服务端是明文列，只有传输加密），也不写"官方服务"这种含糊说法。
    expect(html).not.toMatch(/加密|我们的服务器|官方服务处理/);
    expect(html).toContain("GPL-3.0-only");
    expect(html).toContain("经典版源码");
    expect(html).toContain("当前新版包含私有组件");
    expect(html).toContain("与公开仓库不完全对应");
    expect(html).not.toContain("客户端源码采用 GPL-3.0-only 开源");
    // 仓库地址不再印在页面上：点右下角那枚图标直接走浏览器，地址只有原生侧那一份。
    expect(html).not.toContain("github.com/ShiliuX-Team/pometodo");
    expect(html).toContain("settings-repo-link");
    expect(html).not.toContain("复制地址");
    // 站内反馈通道还没做，就先不放一行点了没反应的话（作者 2026-09-23 定）。
    expect(html).not.toContain("问题反馈");
  });

  it("自带 Key 表单与透明度滑块的样式作用于真实设置根节点", () => {
    const css = readFileSync(new URL("./settings-next.css", import.meta.url), "utf8");

    expect(css).toContain(".pometodo-app.settings-root .settings-key-form .settings-input-row");
    expect(css).toContain(".pometodo-app.settings-root .appearance-opacity-slider");
    expect(css).not.toContain(".pometodo-settings .settings-key-form");
    // 这一页不再套卡片，底板只有设置页自己那一层。
    expect(css).not.toContain("is-card-pane");
  });

  it("详情页分组底板沿用高保真的浅灰圆角卡，不被覆盖成透明", () => {
    const css = readFileSync(new URL("./settings-next.css", import.meta.url), "utf8");
    const workspaceCss = readFileSync(new URL("../todo/next/workspace.css", import.meta.url), "utf8");

    expect(css).not.toMatch(/\.settings-pane:not\(\.settings-pane-composite\)[^}]*background:\s*transparent/);
    expect(workspaceCss).toMatch(/\.settings-scroll\.is-paged \.settings-pane[^}]*background:var\(--group-surface\)/);
    // 分类/日期标签列表套在分组底板里，自身不再叠第二层底色；必须匹配任意层级，
    // 否则被分区容器包住的日期标签会露出一块灰底（快捷面板下尤其明显）。
    expect(css).toMatch(/\.settings-scroll \.settings-pane \.category-manager[^}]*background: transparent/);
  });

  it("快捷面板形态的设置页内容是描边白卡，宽屏才是灰底板", () => {
    const css = readFileSync(new URL("./settings-next.css", import.meta.url), "utf8");

    expect(css).toMatch(/\.settings-page\.is-narrow \.settings-scroll \.settings-pane\s*\{[^}]*background: var\(--panel-surface\)/);
    expect(css).toMatch(/\.settings-page\.is-narrow \.settings-scroll \.settings-pane\s*\{[^}]*border: 1px solid var\(--border\)/);
  });

  it("极窄设置页的数据与备份内容在卡片内收缩，操作按钮靠右并可换行", () => {
    const css = readFileSync(new URL("./settings-next.css", import.meta.url), "utf8");

    expect(css).toMatch(/@media\s*\(max-width:\s*560px\)[\s\S]*?\.settings-page\.is-narrow \.settings-backup-block \.settings-row\s*\{[^}]*min-width:\s*0[^}]*width:\s*100%/);
    expect(css).toMatch(/\.settings-page\.is-narrow \.settings-backup-block \.settings-control\s*\{[^}]*align-self:\s*stretch[^}]*justify-content:\s*flex-end[^}]*width:\s*100%/);
    expect(css).toMatch(/\.settings-page\.is-narrow \.settings-backup-block \.settings-button-row\s*\{[^}]*max-width:\s*100%[^}]*flex-wrap:\s*wrap[^}]*justify-content:\s*flex-end/);
    expect(css).toMatch(/\.settings-directory-path\s*\{[^}]*display:\s*block[^}]*min-width:\s*0[^}]*max-width:\s*100%[^}]*direction:\s*rtl[^}]*text-overflow:\s*ellipsis/);
  });
});
