import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AboutSettings, type SettingsUpdatePanel } from "./SettingsPage";

function render(overrides: Partial<SettingsUpdatePanel> = {}): string {
  const update: SettingsUpdatePanel = {
    available: true,
    release: { version: "0.2.1", releaseNotes: "这轮改了浮球。", publishedAt: "2026-09-24T17:40:00+08:00" },
    download: "idle",
    progress: null,
    installing: false,
    canInstall: true,
    onDownload: () => undefined,
    onInstall: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(<AboutSettings version="0.2.0" updateChecking={false} onCheckUpdate={() => undefined} update={update} />);
}

describe("关于页的更新行", () => {
  it("有诊断能力时显示自愿导出按钮和本地隐私说明，忙时禁止再次打开保存对话框", () => {
    const html = renderToStaticMarkup(<AboutSettings version="0.2.7" updateChecking={false} onExportDiagnostics={() => undefined} diagnosticsBusy />);
    expect(html).toContain("导出诊断");
    expect(html).toContain("不含待办内容");
    expect(html).toContain("不自动发送");
    expect(html).toMatch(/disabled=""[^>]*>导出诊断/);
    expect(renderToStaticMarkup(<AboutSettings version="0.2.7" updateChecking={false} />)).not.toContain("导出诊断");
  });
  it("没有新版本时仍是那颗「检查更新」", () => {
    const html = renderToStaticMarkup(<AboutSettings version="0.2.0" updateChecking={false} onCheckUpdate={() => undefined} />);
    expect(html).toContain("检查更新");
    expect(html).toContain("secondary-button");
    expect(html).toContain("<strong>软件更新</strong>");
    expect(html).not.toContain("<strong>检查更新</strong>");
    expect(html).not.toContain("发现新版本");
  });

  it("新版本只提示版本号，不把远端长篇更新说明塞进设置行", () => {
    const notes = "这轮改了浮球。\n".repeat(30);
    const html = render({ release: { version: "0.2.1", releaseNotes: notes, publishedAt: "2026-09-24T17:40:00+08:00" } });
    expect(html).toContain("<strong>软件更新</strong>");
    expect(html).toContain("发现新版本 v0.2.1");
    expect(html).toContain('class="primary-button"');
    expect(html).toContain("立即更新");
    expect(html).not.toContain("这轮改了浮球。");
    expect(html).not.toContain("从官方渠道获取新版本");
    expect(html).not.toContain("更新说明");
  });

  it("下载完成后按钮换成「立即安装」；还有操作没结束时禁用并说明原因", () => {
    expect(render({ download: "ready" })).toContain("立即安装");
    const blocked = render({ download: "ready", canInstall: false });
    expect(blocked).toContain("disabled");
    expect(blocked).toContain("请先保存或关闭待办");
  });

  it("下载失败时按钮变成「重试下载」", () => {
    expect(render({ download: "failed" })).toContain("重试下载");
  });

  it("Mac 下载与打开安装包分别提示，不承诺自动替换或重开", () => {
    expect(render({ installationMode: "manual" })).toContain("下载新版");
    const ready = render({ installationMode: "manual", download: "ready" });
    expect(ready).toContain("打开安装包");
    expect(ready).toContain("退出 PomeTodo");
    expect(ready).toContain("拖到原安装位置");
    expect(ready).not.toContain("自动退出并重新打开");
    expect(render({ installationMode: "manual", download: "ready", installing: true })).toContain("正在打开…");
    expect(render({ installationMode: "manual", download: "ready", canInstall: false })).toContain("请先保存或关闭待办");
  });

  it("Mac 打开失败在更新行显示原因，保留打开按钮以便重试", () => {
    const html = render({ installationMode: "manual", download: "ready", actionError: "系统未能打开更新安装包，请重试", onRedownload() {} });
    expect(html).toContain("系统未能打开更新安装包，请重试");
    expect(html).toContain("打开安装包");
    expect(html).toContain("重新下载");
    expect(html).not.toContain("自动退出并重新打开");
  });
});
