import { afterEach, describe, expect, it, vi } from "vitest";
import { createSafeExitGate, installSafeExitInputGuard, type SafeExitActivity, type SafeExitRequest } from "./safeExit";

afterEach(() => { vi.useRealTimers(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

async function fixture(initial: SafeExitRequest | null = null) {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  let receive!: (request: SafeExitRequest) => void;
  const activity: SafeExitActivity = { draftOpen: false, busy: false };
  const freeze = vi.fn();
  const notice = vi.fn();
  const unlisten = vi.fn();
  const reply = vi.fn(async (_requestId: string, _status: string) => {});
  const order: string[] = [];
  const gate = createSafeExitGate({
    listen: async handler => { order.push("listen"); receive = handler; return unlisten; },
    pending: async () => { order.push("pending"); return initial; },
    reply, activity: () => activity, freeze, notice,
  });
  await gate.start();
  const send = async (request: SafeExitRequest = { requestId: "a", deadlineMs: 6000 }) => {
    receive(request);
    await Promise.resolve(); await Promise.resolve();
  };
  return { gate, activity, freeze, notice, unlisten, reply, send, order };
}

describe("安装与卸载安全退出门", () => {
  it("有编辑内容时拒绝退出，保留草稿且不冻结操作", async () => {
    const f = await fixture();
    f.activity.draftOpen = true;
    await f.send();
    expect(f.reply).toHaveBeenCalledWith("a", "blocked");
    expect(f.freeze).not.toHaveBeenCalledWith(true);
    expect(f.notice).toHaveBeenCalledWith(expect.stringContaining("保存"));
    f.activity.draftOpen = false;
    f.gate.activityChanged();
    expect(f.reply).not.toHaveBeenCalledWith("a", "ready");
  });

  it("正在保存时等待，完成后先冻结再允许退出，安装中本身不算保存", async () => {
    const f = await fixture();
    f.activity.busy = true;
    await f.send();
    expect(f.reply).toHaveBeenCalledWith("a", "busy");
    expect(f.freeze).not.toHaveBeenCalledWith(true);
    f.activity.busy = false;
    f.gate.activityChanged();
    await Promise.resolve(); await Promise.resolve();
    expect(f.reply).toHaveBeenLastCalledWith("a", "ready");
    expect(f.freeze.mock.invocationCallOrder.at(-1)).toBeLessThan(f.reply.mock.invocationCallOrder.at(-1)!);
    await vi.advanceTimersByTimeAsync(10000);
    expect(f.freeze).not.toHaveBeenCalledWith(false);
  });

  it("ready被原生拒绝时解冻并解释，绝不把失败当成功", async () => {
    const f = await fixture();
    f.reply.mockRejectedValueOnce(new Error("expired"));
    await f.send();
    expect(f.freeze.mock.calls).toEqual([[true], [false]]);
    expect(f.notice).toHaveBeenCalledWith(expect.stringContaining("未退出"));
  });

  it("保存失败后编辑仍在，不因busy结束而退出", async () => {
    const f = await fixture();
    f.activity.busy = true;
    f.activity.draftOpen = true;
    await f.send();
    f.activity.busy = false;
    f.gate.activityChanged();
    await Promise.resolve(); await Promise.resolve();
    expect(f.reply.mock.calls).toEqual([["a", "busy"], ["a", "blocked"]]);
    expect(f.freeze).not.toHaveBeenCalledWith(true);
  });

  it("原生快捷键整理中直接读实时活动，结果尚未打开编辑页也不能退出", async () => {
    const f = await fixture();
    f.activity.busy = true;
    await f.send();
    f.activity.busy = false;
    f.activity.draftOpen = true; // 整理已完成，结果仍等待交给编辑页。
    f.gate.activityChanged();
    await Promise.resolve(); await Promise.resolve();
    expect(f.reply).toHaveBeenLastCalledWith("a", "blocked");
    expect(f.reply).not.toHaveBeenCalledWith("a", "ready");
  });

  it("等待ready回执不会按时限自行解冻，成功后仍保持冻结", async () => {
    const f = await fixture();
    const response = deferred<void>();
    f.reply.mockReturnValueOnce(response.promise);
    await f.send();
    await vi.advanceTimersByTimeAsync(10000);
    expect(f.freeze.mock.calls).toEqual([[true]]);
    response.resolve();
    await Promise.resolve();
    expect(f.freeze.mock.calls).toEqual([[true]]);
  });

  it("先监听后读取pending，防止启动间隙遗漏请求", async () => {
    const f = await fixture({ requestId: "pending", deadlineMs: 5000 });
    expect(f.order).toEqual(["listen", "pending"]);
    expect(f.reply).toHaveBeenCalledWith("pending", "ready");
  });

  it("pending查询迟到不能替换后来收到的新请求", async () => {
    const old = deferred<SafeExitRequest | null>();
    let receive!: (value: SafeExitRequest) => void;
    const reply = vi.fn(async () => {});
    const gate = createSafeExitGate({ listen: async handler => { receive = handler; return () => {}; }, pending: () => old.promise, reply, activity: () => ({ draftOpen: false, busy: true }), freeze: vi.fn(), notice: vi.fn() });
    const started = gate.start();
    await Promise.resolve();
    receive({ requestId: "new", deadlineMs: Date.now() + 5000 });
    old.resolve({ requestId: "old", deadlineMs: Date.now() + 5000 });
    await started;
    expect(reply).toHaveBeenCalledWith("new", "busy");
    expect(reply).not.toHaveBeenCalledWith("old", expect.anything());
    gate.dispose();
  });

  it("重复请求只回一次ready，过期旧请求不允许退出", async () => {
    const f = await fixture();
    await f.send({ requestId: "expired", deadlineMs: 999 });
    expect(f.reply).not.toHaveBeenCalled();
    await f.send(); await f.send();
    expect(f.reply).toHaveBeenCalledTimes(1);
  });

  it("保存期间请求过期后不再退出，并可接收下一次请求", async () => {
    const f = await fixture();
    f.activity.busy = true;
    await f.send();
    await vi.advanceTimersByTimeAsync(5001);
    f.activity.busy = false;
    f.gate.activityChanged();
    expect(f.reply).not.toHaveBeenCalledWith("a", "ready");
    await f.send({ requestId: "b", deadlineMs: 12000 });
    expect(f.reply).toHaveBeenLastCalledWith("b", "ready");
  });

  it("卸载监听后不再处理请求或迟到结果", async () => {
    const f = await fixture();
    f.gate.dispose();
    await f.send();
    expect(f.unlisten).toHaveBeenCalledTimes(1);
    expect(f.reply).not.toHaveBeenCalled();
  });

  it("卸载发生在监听注册完成之前时，迟到监听立即解绑", async () => {
    const registration = deferred<() => void>();
    const unlisten = vi.fn();
    const pending = vi.fn();
    const gate = createSafeExitGate({ listen: () => registration.promise, pending, reply: vi.fn(), activity: () => ({ draftOpen: false, busy: false }), freeze: vi.fn(), notice: vi.fn() });
    const started = gate.start();
    gate.dispose();
    registration.resolve(unlisten);
    await started;
    expect(unlisten).toHaveBeenCalledOnce();
    expect(pending).not.toHaveBeenCalled();
  });
});

it("退出提交期间阻止主窗口输入与快捷键，解除后恢复", () => {
  const target = new EventTarget();
  let frozen = true;
  const remove = installSafeExitInputGuard(target, () => frozen);
  const listener = vi.fn();
  target.addEventListener("keydown", listener);
  expect(target.dispatchEvent(new Event("keydown", { cancelable: true }))).toBe(false);
  expect(listener).not.toHaveBeenCalled();
  frozen = false;
  expect(target.dispatchEvent(new Event("keydown", { cancelable: true }))).toBe(true);
  expect(listener).toHaveBeenCalledOnce();
  remove();
});

it.each(["click", "pointerdown", "beforeinput", "paste", "drop"])("退出冻结覆盖%s，卸载后恢复输入", name => {
  const target = new EventTarget();
  const remove = installSafeExitInputGuard(target, () => true);
  expect(target.dispatchEvent(new Event(name, { cancelable: true }))).toBe(false);
  remove();
  expect(target.dispatchEvent(new Event(name, { cancelable: true }))).toBe(true);
});
