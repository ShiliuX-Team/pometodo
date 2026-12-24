export interface SafeExitRequest { requestId: string; deadlineMs: number }
export interface SafeExitActivity { draftOpen: boolean; busy: boolean }
export type SafeExitStatus = "ready" | "busy" | "blocked";

interface SafeExitOptions {
  listen(handler: (request: SafeExitRequest) => void): Promise<() => void>;
  pending(): Promise<SafeExitRequest | null>;
  reply(requestId: string, status: SafeExitStatus): Promise<unknown>;
  activity(): SafeExitActivity;
  freeze(value: boolean): void;
  notice(message: string): void;
}

/** 安装器只能请求退出；草稿归原界面保管，只有空闲界面能提交退出。 */
export function createSafeExitGate(options: SafeExitOptions) {
  let alive = true;
  let revision = 0;
  let unlisten: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: { request: SafeExitRequest; sentBusy: boolean; replying: boolean; committing: boolean } | null = null;
  const completed = new Set<string>();

  const clearTimer = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
  function finish() {
    if (current) completed.add(current.request.requestId);
    clearTimer();
    current = null;
  }
  function expire() {
    if (!alive || !current || current.committing) return;
    finish();
    options.notice("本次安装或卸载等待已结束，程序未退出。请稍后重试。");
  }
  async function respond(status: SafeExitStatus) {
    if (!current || current.replying) return;
    const active = current;
    active.replying = true;
    if (status === "ready") {
      active.committing = true;
      clearTimer();
      // 同步封住输入，不能等 React 下一帧才挡住新的编辑或快捷键。
      options.freeze(true);
    }
    try {
      await options.reply(active.request.requestId, status);
      if (!alive || current !== active) return;
      active.replying = false;
      if (status === "ready") return; // 原生已正式提交退出，不能定时解冻再接收草稿。
      if (status === "blocked") { finish(); return; }
      evaluate();
    } catch {
      if (!alive || current !== active) return;
      if (active.committing) options.freeze(false);
      finish();
      options.notice("程序未退出，内容已保留。请重新开始安装或卸载。");
    }
  }
  function evaluate() {
    if (!alive || !current || current.replying || current.committing) return;
    if (current.request.deadlineMs <= Date.now()) { expire(); return; }
    const activity = options.activity();
    if (activity.busy) {
      if (!current.sentBusy) { current.sentBusy = true; void respond("busy"); }
      return;
    }
    if (activity.draftOpen) {
      options.notice("还有正在编辑的内容，请先保存或取消编辑，再重新开始安装或卸载。内容会保留。");
      void respond("blocked");
      return;
    }
    void respond("ready");
  }
  function receive(request: SafeExitRequest) {
    if (!alive || !request || typeof request.requestId !== "string" || !request.requestId || !Number.isFinite(request.deadlineMs)) return;
    revision++;
    if (completed.has(request.requestId) || current?.request.requestId === request.requestId || current?.committing) return;
    if (request.deadlineMs <= Date.now()) { completed.add(request.requestId); return; }
    clearTimer();
    current = { request, sentBusy: false, replying: false, committing: false };
    timer = setTimeout(expire, Math.min(request.deadlineMs - Date.now(), 2_147_483_647));
    evaluate();
  }
  return {
    async start() {
      try {
        const remove = await options.listen(receive);
        if (!alive) { remove(); return; }
        unlisten = remove;
        const beforeRead = revision;
        const pending = await options.pending();
        if (alive && beforeRead === revision && pending) receive(pending);
      } catch { /* 旧宿主没有退出协议时不影响正常使用，也绝不推定可以退出。 */ }
    },
    activityChanged: evaluate,
    dispose() { alive = false; clearTimer(); unlisten?.(); current = null; },
  };
}

/** 覆盖 Portal 和页面快捷键；原生跨窗口入口另由原生退出状态门拦截。 */
export function installSafeExitInputGuard(target: EventTarget, frozen: () => boolean) {
  const events = ["keydown", "keyup", "pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "beforeinput", "input", "paste", "cut", "dragenter", "dragover", "drop", "wheel"];
  const block = (event: Event) => {
    if (!frozen()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const options = { capture: true, passive: false };
  for (const name of events) target.addEventListener(name, block, options);
  return () => { for (const name of events) target.removeEventListener(name, block, options); };
}
