import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { AppSettings, SettingsServices, SettingsSnapshot, SyncOutcomeInfo, SyncStatusInfo } from "../../../contracts/settings";
import SyncSection, { FIRST_SYNC_FAILURE_HINT, syncHint, turnOffCloudSync, turnOnCloudSync } from "./SyncSection";
import { createSettingsControllerCore } from "../useSettingsController";

const servicesStub = {
  syncStatus: () => Promise.resolve({ enabled: true, pendingPush: 3, lastPushAt: "2026-09-19T02:00:00.000Z" }),
  syncNow: () => Promise.resolve({ pushed: 3, conflicts: 0, pulled: 0, appliedRemote: 0, skipped: 0 }),
} as unknown as SettingsServices;

const snapshot = { settings: {} } as SettingsSnapshot;
const emptyOutcome: SyncOutcomeInfo = { pushed: 0, pulled: 0, appliedRemote: 0, conflicts: 0, skipped: 0 };

function statusInfo(overrides: Partial<SyncStatusInfo> = {}): SyncStatusInfo {
  return { enabled: true, pendingPush: 0, lastPushAt: "2026-09-22T02:00:00.000Z", ...overrides };
}

/** 静态渲染用例只需要一个不会真正落盘的受控入口。 */
const updateStub = async () => ({ ok: true as const, value: snapshot });

describe("SyncSection 云同步分组", () => {
  it("开着也只给开关：记完就自动上传，那颗「立即同步」与自动走的是同一个函数，删了不减少能力", () => {
    const html = renderToStaticMarkup(
      <SyncSection services={servicesStub} enabled update={updateStub} />,
    );
    // 标题按用户目标写（同步到手机），开关本身仍叫云同步。
    expect(html).toContain("自动同步到微信小程序");
    expect(html).toContain("aria-label=\"云同步\"");
    expect(html).not.toContain("立即同步");
    expect(html).toContain("aria-checked=\"true\"");
    // 状态摘要依赖挂载后的异步查询，静态渲染不执行副作用，故不在此断言。
  });

  it("关闭时只显示开关与说明，不显示同步操作", () => {
    const html = renderToStaticMarkup(
      <SyncSection services={servicesStub} enabled={false} update={updateStub} />,
    );
    expect(html).toContain("自动同步到微信小程序");
    expect(html).not.toContain("立即同步");
    expect(html).toContain("不开启就只存在这台电脑上");
    expect(html).toContain("aria-checked=\"false\"");
  });
});

describe("开启云同步的开关流程", () => {
  it("先经控制器落盘，再立刻同步一轮，最后展示结果", async () => {
    const order: string[] = [];
    const update = vi.fn(async () => { order.push("update"); return { ok: true as const, value: snapshot }; });
    const syncNow = vi.fn(async () => { order.push("syncNow"); return { ...emptyOutcome, pushed: 26, pulled: 3 }; });
    const messages: string[] = [];
    await turnOnCloudSync({ update, syncNow, setMessage: (text) => messages.push(text) });
    expect(order).toEqual(["update", "syncNow"]);
    expect(update).toHaveBeenCalledWith({ syncEnabled: true });
    expect(messages.at(-1)).toBe("已开启自动同步：上传 26 条，接收 3 条");
  });

  it("开启后什么都没得同步，就直说数据无变化，不报「上传 0 条，接收 0 条」", async () => {
    const messages: string[] = [];
    await turnOnCloudSync({ update: async () => ({ ok: true as const, value: snapshot }), syncNow: async () => emptyOutcome, setMessage: (text) => messages.push(text) });
    expect(messages.at(-1)).toBe("已开启自动同步，数据无变化");
  });

  it("首次同步失败时保持开启，只说明稍后会自动重试", async () => {
    const update = vi.fn(async () => ({ ok: true as const, value: snapshot }));
    const messages: string[] = [];
    await turnOnCloudSync({ update, syncNow: async () => { throw new Error("网络已断开"); }, setMessage: (text) => messages.push(text) });
    // 只写过一次开关，且写的是开启：失败不能偷偷把用户的开关关掉。
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ syncEnabled: true });
    expect(messages.at(-1)).toBe(FIRST_SYNC_FAILURE_HINT);
    expect(FIRST_SYNC_FAILURE_HINT).toContain("稍后会自动重试");
    // 「立即同步」那颗按钮已经删了，失败的话里不许再指一个不存在的地方。
    expect(FIRST_SYNC_FAILURE_HINT).not.toContain("立即同步");
  });

  it("开关本身保存失败时不发起同步", async () => {
    const syncNow = vi.fn(async () => emptyOutcome);
    const messages: string[] = [];
    await turnOnCloudSync({ update: async () => ({ ok: false as const, message: "磁盘空间不足" }), syncNow, setMessage: (text) => messages.push(text) });
    expect(syncNow).not.toHaveBeenCalled();
    expect(messages).toEqual(["磁盘空间不足"]);
  });
});

describe("云同步一行的说明", () => {
  it("关闭时讲清数据存在哪，开启后只报同步情况", () => {
    expect(syncHint(false, null)).toContain("不开启就只存在这台电脑上");
    expect(syncHint(true, statusInfo())).toContain("已自动同步");
  });

  it("还有没传上去的内容时如实报条数，没同步过不假称已同步", () => {
    expect(syncHint(true, statusInfo({ pendingPush: 4 }))).toContain("4 条待上传");
    expect(syncHint(true, statusInfo({ lastPushAt: null }))).toBe("已开启自动同步，等待第一次同步");
    expect(syncHint(true, null)).toBe("任务会自动同步到官方服务");
  });
});

describe("云同步开关与设置页状态源闭环（返修 R1）", () => {
  /** 用设置页真正的控制器作为唯一落盘入口：成功返回的 snapshot 就是页面状态源。 */
  async function openPage(initial: boolean, options: { failSave?: boolean } = {}) {
    let stored = { settings: { syncEnabled: initial } } as SettingsSnapshot;
    const services = {
      load: async () => stored,
      update: async (patch: Partial<AppSettings>) => {
        if (options.failSave) throw new Error("磁盘空间不足");
        stored = { ...stored, settings: { ...stored.settings, ...patch } } as SettingsSnapshot;
        return stored;
      },
    } as unknown as SettingsServices;
    const core = createSettingsControllerCore(services);
    await core.load();
    const update = (patch: Partial<AppSettings>) => core.update(patch);
    const enabledOf = () => Boolean(core.getState().snapshot?.settings.syncEnabled);
    const syncOk = async () => ({ ...emptyOutcome, pushed: 26, pulled: 3 }) as SyncOutcomeInfo;
    const rendered = () => renderToStaticMarkup(<SyncSection services={services} enabled={enabledOf()} update={update} />);
    return { update, enabledOf, syncOk, rendered };
  }

  it("开启成功后同一页快照立刻变 true，开关跟着 checked=true", async () => {
    const { update, enabledOf, syncOk, rendered } = await openPage(false);
    expect(enabledOf()).toBe(false);
    await turnOnCloudSync({ update, syncNow: syncOk, setMessage: () => undefined });
    expect(enabledOf()).toBe(true);
    expect(rendered()).toContain('aria-checked="true"');
  });

  it("关闭成功后同一页立刻变 false，开关跟着 checked=false", async () => {
    const { update, enabledOf, rendered } = await openPage(true);
    await turnOffCloudSync({ update, setMessage: () => undefined });
    expect(enabledOf()).toBe(false);
    const html = rendered();
    expect(html).toContain('aria-checked="false"');
    expect(html).not.toContain("立即同步");
  });

  it("同一页可以连续开→关→开，不用返回或重启", async () => {
    const { update, enabledOf, syncOk } = await openPage(false);
    await turnOnCloudSync({ update, syncNow: syncOk, setMessage: () => undefined });
    await turnOffCloudSync({ update, setMessage: () => undefined });
    await turnOnCloudSync({ update, syncNow: syncOk, setMessage: () => undefined });
    expect(enabledOf()).toBe(true);
  });

  it("保存失败不假切换：快照保持原值，开关仍按真实状态渲染", async () => {
    const { update, enabledOf, rendered } = await openPage(false, { failSave: true });
    const messages: string[] = [];
    await turnOnCloudSync({ update, syncNow: () => Promise.reject(new Error("不该被调用")), setMessage: (text) => messages.push(text) });
    expect(enabledOf()).toBe(false);
    expect(rendered()).toContain('aria-checked="false"');
    expect(messages).toEqual(["磁盘空间不足"]);
  });

  it("首次同步失败不回收开关：已落盘的开启状态保持住", async () => {
    const { update, enabledOf } = await openPage(false);
    const messages: string[] = [];
    await turnOnCloudSync({ update, syncNow: () => Promise.reject(new Error("网络已断开")), setMessage: (text) => messages.push(text) });
    expect(enabledOf()).toBe(true);
    expect(messages.at(-1)).toBe(FIRST_SYNC_FAILURE_HINT);
  });

  it("开关只有一个落盘入口：组件不直连 services.update，设置页交出来的是 core.update", () => {
    const component = readFileSync(new URL("./SyncSection.tsx", import.meta.url), "utf8");
    expect(component).not.toContain("services.update(");
    const settingsPage = readFileSync(new URL("../SettingsPage.tsx", import.meta.url), "utf8");
    expect(settingsPage).toMatch(/<SyncSection[\s\S]{0,200}?update=\{\(patch\) => core\.update\(patch\)\}/);
  });
});
