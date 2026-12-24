import { describe, expect, it, vi } from "vitest";
import type { SyncOutcomeInfo, SyncStatusInfo } from "../../../contracts/settings";
import { createAutoSyncController, createAutoSyncForMode } from "../autoSync";

const outcome: SyncOutcomeInfo = { pushed: 0, pulled: 0, appliedRemote: 0, conflicts: 0, skipped: 0 };

function statusInfo(overrides: Partial<SyncStatusInfo> = {}): SyncStatusInfo {
  return { enabled: true, pendingPush: 0, lastPushAt: "2026-09-22T01:00:00.000Z", ...overrides };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

/** 协调器要先读一次状态才会发起同步，让出事件循环等它就绪。 */
function tick() {
  return new Promise<void>((resolve) => { setTimeout(resolve, 0); });
}

type Deferred = { resolve: (value: SyncOutcomeInfo) => void; reject: (reason: unknown) => void };

/** 造一套可控依赖：每一轮 syncNow 都由测试手动放行或判失败。 */
function harness(nextStatus: SyncStatusInfo[] | (() => SyncStatusInfo) = [statusInfo()]) {
  const statusQueue = typeof nextStatus === "function" ? null : [...nextStatus];
  const syncs: Deferred[] = [];
  const deps = {
    status: vi.fn(async () => (statusQueue ? statusQueue.shift() ?? statusInfo() : (nextStatus as () => SyncStatusInfo)())),
    syncNow: vi.fn(() => {
      const gate = deferred<SyncOutcomeInfo>();
      syncs.push(gate);
      return gate.promise;
    }),
    onFailure: vi.fn(),
    onSuccess: vi.fn(),
  };
  return { deps, syncs, controller: createAutoSyncController(deps) };
}

describe("自动同步协调器", () => {
  it("resume 即使没有待上传任务也同步一轮，用来拉回手机上的改动", async () => {
    const { deps, syncs, controller } = harness();
    const pending = controller.request("resume");
    await tick();
    syncs[0].resolve(outcome);
    await pending;
    expect(deps.syncNow).toHaveBeenCalledTimes(1);
    expect(deps.onFailure).not.toHaveBeenCalled();
  });

  it("开关已关闭时 resume 什么都不做，也不报错", async () => {
    const { deps, controller } = harness([statusInfo({ enabled: false })]);
    await controller.request("resume");
    expect(deps.status).toHaveBeenCalledTimes(1);
    expect(deps.syncNow).not.toHaveBeenCalled();
    expect(deps.onFailure).not.toHaveBeenCalled();
  });

  it("interval 与 resume 一样强制检查远端", async () => {
    const { deps, syncs, controller } = harness();
    const pending = controller.request("interval");
    await tick();
    syncs[0].resolve(outcome);
    await pending;
    expect(deps.syncNow).toHaveBeenCalledTimes(1);
  });

  it("local-change 只在确有待上传任务时才推送", async () => {
    const idle = harness([statusInfo({ pendingPush: 0 })]);
    await idle.controller.request("local-change");
    expect(idle.deps.syncNow).not.toHaveBeenCalled();

    const dirty = harness([statusInfo({ pendingPush: 2 })]);
    const pending = dirty.controller.request("local-change");
    await tick();
    dirty.syncs[0].resolve(outcome);
    await pending;
    expect(dirty.deps.syncNow).toHaveBeenCalledTimes(1);
  });

  it("跑成的一轮要把结果报给宿主：坏了又缓过来这件事得有人说", async () => {
    const { deps, syncs, controller } = harness();
    const pending = controller.request("resume");
    await tick();
    syncs[0].resolve({ ...outcome, pushed: 2 });
    await pending;
    expect(deps.onSuccess).toHaveBeenCalledTimes(1);
    expect(deps.onSuccess).toHaveBeenCalledWith({ ...outcome, pushed: 2 });
    expect(deps.onFailure).not.toHaveBeenCalled();
  });

  it("被跳过的空轮不算成功也不算失败", async () => {
    const { deps, controller } = harness([statusInfo({ pendingPush: 0 })]);
    await controller.request("local-change");
    expect(deps.onSuccess).not.toHaveBeenCalled();
    expect(deps.onFailure).not.toHaveBeenCalled();
  });

  it("失败的那轮只报失败，不许同时报成功", async () => {
    const { deps, syncs, controller } = harness();
    const pending = controller.request("resume");
    await tick();
    syncs[0].reject(new Error("网络已断开"));
    await pending;
    expect(deps.onFailure).toHaveBeenCalledTimes(1);
    expect(deps.onSuccess).not.toHaveBeenCalled();
  });

  it("宿主那句提示自己抛错，不能反过来把已经跑完的同步说成失败", async () => {
    const { syncs, deps } = harness();
    deps.onSuccess = vi.fn(() => { throw new Error("提示条炸了"); });
    const controller = createAutoSyncController(deps);
    const pending = controller.request("resume");
    await tick();
    syncs[0].resolve(outcome);
    await pending;
    expect(deps.onFailure).not.toHaveBeenCalled();
  });

  it("多个触发同时到达只跑一轮，不打两次网关", async () => {
    const { deps, syncs, controller } = harness(() => statusInfo({ pendingPush: 3 }));
    const round = Promise.all([controller.request("resume"), controller.request("local-change"), controller.request("interval")]);
    expect(deps.status).toHaveBeenCalledTimes(1);
    await tick();
    expect(deps.syncNow).toHaveBeenCalledTimes(1);
    syncs[0].resolve(outcome);
    await round;
    expect(deps.syncNow).toHaveBeenCalledTimes(1);
  });

  it("在途期间再触发，结束后最多补一轮", async () => {
    const { deps, syncs, controller } = harness(() => statusInfo({ pendingPush: 1 }));
    const round = controller.request("local-change");
    await tick();
    const joined = Promise.all([controller.request("local-change"), controller.request("resume")]);
    syncs[0].resolve(outcome);
    await tick();
    expect(deps.syncNow).toHaveBeenCalledTimes(2);
    syncs[1].resolve(outcome);
    await Promise.all([round, joined]);
    expect(deps.status).toHaveBeenCalledTimes(2);
    expect(deps.syncNow).toHaveBeenCalledTimes(2);
  });

  it("同步写回触发的数据变更不会把同一批内容再推一遍", async () => {
    const { deps, syncs, controller } = harness([statusInfo({ pendingPush: 3 }), statusInfo({ pendingPush: 0 })]);
    const pending = controller.request("local-change");
    await tick();
    syncs[0].resolve(outcome);
    await pending;
    // 原生写回会广播 data-changed，宿主把它当成又一次本地变更回报给协调器。
    await controller.request("local-change");
    expect(deps.syncNow).toHaveBeenCalledTimes(1);
    expect(deps.status).toHaveBeenCalledTimes(2);
  });

  it("同步失败交给 onFailure，下一次触发仍可重试", async () => {
    const { deps, syncs, controller } = harness(() => statusInfo({ pendingPush: 1 }));
    const first = controller.request("local-change");
    await tick();
    syncs[0].reject("网络已断开");
    await expect(first).resolves.toBeUndefined();
    expect(deps.onFailure).toHaveBeenCalledWith("网络已断开");

    const second = controller.request("local-change");
    await tick();
    syncs[1].resolve(outcome);
    await second;
    expect(deps.syncNow).toHaveBeenCalledTimes(2);
    expect(deps.onFailure).toHaveBeenCalledTimes(1);
  });

  it("状态查询失败也不会抛成未处理的 Promise 拒绝", async () => {
    const syncNow = vi.fn(async () => outcome);
    const onFailure = vi.fn();
    const controller = createAutoSyncController({
      status: async () => { throw "数据目录被占用"; },
      syncNow,
      onFailure,
    });
    await controller.request("resume");
    expect(onFailure).toHaveBeenCalledWith("数据目录被占用");
    expect(syncNow).not.toHaveBeenCalled();
  });

  it("dispose 后迟到的同步结果既不补跑也不再报错", async () => {
    const { deps, syncs, controller } = harness(() => statusInfo({ pendingPush: 1 }));
    const pending = controller.request("local-change");
    await tick();
    controller.request("resume");
    controller.dispose();
    syncs[0].reject("网络已断开");
    await pending;
    expect(deps.syncNow).toHaveBeenCalledTimes(1);
    expect(deps.onFailure).not.toHaveBeenCalled();
  });

  it("dispose 后的新触发直接忽略，不再查询状态", async () => {
    const { deps, controller } = harness();
    controller.dispose();
    await controller.request("interval");
    expect(deps.status).not.toHaveBeenCalled();
    expect(deps.syncNow).not.toHaveBeenCalled();
  });

  it("自带 Key 构建拿不到协调器，也就碰不到同步命令", () => {
    const deps = { status: vi.fn(async () => statusInfo()), syncNow: vi.fn(async () => outcome) };
    expect(createAutoSyncForMode("byok", deps)).toBeNull();
    expect(createAutoSyncForMode("official", deps)).not.toBeNull();
    expect(deps.status).not.toHaveBeenCalled();
    expect(deps.syncNow).not.toHaveBeenCalled();
  });
});
