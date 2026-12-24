import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceChrome, type WorkspaceWindowActions } from "./WorkspaceChrome";

function renderChrome(window: Partial<WorkspaceWindowActions> = {}): string {
  const base: WorkspaceWindowActions = {
    theme: "light",
    pinned: false,
    onToggleTheme: () => undefined,
    onTogglePin: () => undefined,
    onOpenSettings: () => undefined,
    onMinimize: () => undefined,
    onMaximize: () => undefined,
    onClose: () => undefined,
    ...window,
  };
  return renderToStaticMarkup(
    <WorkspaceChrome displayMode="workbench" onToggleDisplayMode={() => undefined} window={base} />,
  );
}

describe("顶栏的更新入口", () => {
  it("新反馈回复使用回复图标；读后恢复普通齿轮", () => {
    const html = renderChrome({ feedbackUnread: true });
    expect(html).toContain('title="反馈有新回复"');
    expect(html).toContain('aria-label="反馈有新回复"');
    expect(html).toContain('feedback-settings-entry has-feedback-reply');
    expect(html).toContain('class="feedback-reply-icon"');
    expect(html).toContain('class="feedback-reply-icon" width="18" height="18"');
    expect(html).toContain('viewBox="0 0 1024 1024"');
    expect(html).toContain('stroke="none"');
    expect(renderChrome()).not.toContain('class="feedback-reply-icon"');
    expect(renderChrome()).toContain('viewBox="0 0 256 256"');
    expect(html).not.toContain('class="feedback-unread-dot"');
    expect(renderChrome()).not.toContain('has-feedback-reply');
    expect(renderChrome()).not.toContain('class="feedback-unread-dot"');
    expect(renderChrome()).toContain('title="设置"');
    expect(html).toContain('置顶窗口');
    expect(renderChrome({ pinned: true })).toContain('取消置顶');
  });
  it.each([
    [false, false, false, false],
    [true, false, false, false],
    [true, true, false, true],
    [false, false, true, true],
  ])("置顶%s，贴桌面%s，保存%s时顶栏开关禁用%s", (pinned, desktopPinned, busy, disabled) => {
    const html = renderChrome({ pinned, desktopPinned, busy });
    const button = html.match(/<button[^>]*aria-label="(?:置顶窗口|取消置顶|贴在桌面时保持置顶)"[^>]*>/)?.[0];
    expect(button).toBeDefined();
    expect(button).toContain(`aria-pressed="${pinned}"`);
    expect(button?.includes('disabled=""')).toBe(disabled);
  });
  it("有可用新版本时出现「发现新版本」，排在设置与窗口按钮之前", () => {
    const html = renderChrome({ updateAvailable: true, onOpenUpdate: () => undefined });
    expect(html).toContain('aria-label="发现新版本"');
    const update = html.indexOf('aria-label="发现新版本"');
    expect(update).toBeLessThan(html.indexOf('aria-label="打开设置"'));
    expect(update).toBeLessThan(html.indexOf('aria-label="最小化窗口"'));
  });

  it("没有可用新版本时这枚入口不存在，不占顶栏位置", () => {
    expect(renderChrome()).not.toContain("发现新版本");
    expect(renderChrome({ updateAvailable: true })).not.toContain("发现新版本");
  });
});
