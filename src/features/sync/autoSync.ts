/**
 * 自动同步协调器：把「什么时候该同步」与「怎么同步」分开。
 * 纯逻辑，不碰 DOM 也不碰定时器，宿主（AppShell）负责触发时机与清理。
 */
import type { SyncOutcomeInfo, SyncStatusInfo } from "../../contracts/settings";

export type AutoSyncReason = "resume" | "interval" | "local-change";

export interface AutoSyncDeps {
  status(): Promise<SyncStatusInfo>;
  syncNow(): Promise<SyncOutcomeInfo>;
  onFailure?(message: string): void;
  /** 这一轮真的跑成了（被跳过的空轮不算）：宿主靠它把"坏过又缓过来"说给人听。 */
  onSuccess?(outcome: SyncOutcomeInfo): void;
}

export interface AutoSyncController {
  request(reason: AutoSyncReason): Promise<void>;
  dispose(): void;
}

/** 本地变更只有确有待上传内容才值得走网络；其余触发要真的检查一次远端。 */
function checksRemote(reason: AutoSyncReason): boolean {
  return reason !== "local-change";
}

/** 自动同步只对官方登录构建开放：自带 Key 版本没有云端账号，一条同步命令都不该发出去。 */
export function createAutoSyncForMode(serviceMode: "byok" | "official", deps: AutoSyncDeps): AutoSyncController | null {
  return serviceMode === "official" ? createAutoSyncController(deps) : null;
}

export function createAutoSyncController(deps: AutoSyncDeps): AutoSyncController {
  let inFlight: Promise<void> | null = null;
  /** 在途期间又来触发：本轮结束后最多补一轮，不逐次排队。 */
  let trailing = false;
  let trailingChecksRemote = false;
  /** 本轮是否已读过状态：读过之后原生同步才会取快照。 */
  let snapshotTaken = false;
  let disposed = false;

  function report(error: unknown) {
    if (disposed) return;
    const message = error instanceof Error ? error.message : String(error);
    try { deps.onFailure?.(message); }
    catch { /* 提示本身失败不该变成未处理的 Promise 拒绝 */ }
  }

  async function runRound(needRemoteCheck: boolean): Promise<void> {
    let status: SyncStatusInfo;
    snapshotTaken = false;
    try {
      status = await deps.status();
    } catch (error) {
      report(error);
      return;
    }
    snapshotTaken = true;
    if (disposed || !status.enabled) return;
    if (!needRemoteCheck && status.pendingPush <= 0) return;
    try {
      const outcome = await deps.syncNow();
      // 提示本身出问题不能算"这一轮同步失败"：数据已经走完了。
      try { deps.onSuccess?.(outcome); } catch { /* 宿主自己兜 */ }
    }
    catch (error) { report(error); }
  }

  async function runLoop(needRemoteCheck: boolean): Promise<void> {
    try {
      let check = needRemoteCheck;
      do {
        trailing = false;
        trailingChecksRemote = false;
        await runRound(check);
        check = trailingChecksRemote;
      } while (!disposed && trailing);
    } finally {
      inFlight = null;
      trailing = false;
      trailingChecksRemote = false;
      snapshotTaken = false;
    }
  }

  return {
    request(reason) {
      if (disposed) return Promise.resolve();
      if (inFlight) {
        // 本轮还没读状态：原生同步随后自己取快照，这次变更一定会被带走，不用补跑。
        if (snapshotTaken) {
          trailing = true;
          if (checksRemote(reason)) trailingChecksRemote = true;
        }
        return inFlight;
      }
      let finish!: () => void;
      const round = new Promise<void>((resolve) => { finish = resolve; });
      // 先占住在途标记再启动，避免同一批触发里后面的请求看到空档又起一轮。
      inFlight = round;
      void runLoop(checksRemote(reason)).then(finish, (error: unknown) => { report(error); finish(); });
      return round;
    },
    dispose() {
      disposed = true;
      trailing = false;
      trailingChecksRemote = false;
      snapshotTaken = false;
      inFlight = null;
    },
  };
}
