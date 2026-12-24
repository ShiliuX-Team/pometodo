import { useCallback, useEffect, useState } from "react";
import type {
  AppSettings,
  SettingsServices,
  SettingsSnapshot,
  SyncOutcomeInfo,
  SyncStatusInfo,
} from "../../../contracts/settings";
import type { SettingsCallResult } from "../useSettingsController";
import { syncOutcomeText } from "../../sync/syncOutcome";
import { formatBackupTime } from "../settingsModel";
import SettingsRow from "./SettingsRow";
import ToggleSwitch from "./ToggleSwitch";

interface SyncSectionProps {
  services: SettingsServices;
  /** 开关的真实状态：来自设置页控制器的 snapshot，保存成功即回写，本组件不自存一份。 */
  enabled: boolean;
  /** 设置页唯一的落盘入口（core.update）：成功会同时更新控制器快照并通知宿主。 */
  update(patch: Partial<AppSettings>): Promise<SettingsCallResult<SettingsSnapshot>>;
}

/** 和备份时间同一套写法：今天/昨天带时分，更早只带日期，别在行里塞一长串。 */
function formatTime(iso: string): string {
  return formatBackupTime(iso) ?? iso;
}

/** 首次同步失败不回滚开关：宿主稍后会自己重试，这里只把话说清楚。 */
export const FIRST_SYNC_FAILURE_HINT = "已开启自动同步，首次同步暂时失败；稍后会自动重试";

interface ToggleFlow {
  update(patch: Partial<AppSettings>): Promise<SettingsCallResult<SettingsSnapshot>>;
  setMessage(message: string): void;
}

/** 关到开：先经控制器落盘（快照立刻变真），再补一轮完整同步，最后把结果说给用户。 */
export async function turnOnCloudSync({ update, syncNow, setMessage }: ToggleFlow & { syncNow(): Promise<SyncOutcomeInfo> }): Promise<void> {
  const saved = await update({ syncEnabled: true });
  if (!saved.ok) {
    setMessage(saved.message);
    return;
  }
  try {
    setMessage(syncOutcomeText("已开启自动同步", await syncNow()));
  } catch {
    setMessage(FIRST_SYNC_FAILURE_HINT);
  }
}

/** 开到关：只落盘，云端数据与进度都保留；失败就维持原状态并说明原因。 */
export async function turnOffCloudSync({ update, setMessage }: ToggleFlow): Promise<void> {
  const saved = await update({ syncEnabled: false });
  setMessage(saved.ok ? "已关闭自动同步，云端与进度都保留" : saved.message);
}

/** 常态说明只答一句「现在同步得怎么样」；有待上传内容时才补条数。 */
export function syncHint(enabled: boolean, status: SyncStatusInfo | null): string {
  if (!enabled) return "开启后手机上和电脑共用这一份；不开启就只存在这台电脑上";
  if (!status) return "任务会自动同步到官方服务";
  if (!status.lastPushAt) return "已开启自动同步，等待第一次同步";
  const pending = status.pendingPush > 0 ? ` · ${status.pendingPush} 条待上传` : "";
  return `已自动同步 · 上次 ${formatTime(status.lastPushAt)}${pending}`;
}

/** 云同步分组：一个开关 + 一句「现在同步得怎么样」。仅官方登录构建显示（BYOK 没有云端账号）。 */
export default function SyncSection({ services, enabled, update }: SyncSectionProps) {
  const [status, setStatus] = useState<SyncStatusInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await services.syncStatus());
    } catch {
      setStatus(null);
    }
  }, [services]);

  useEffect(() => {
    void refresh();
  }, [refresh, enabled]);

  async function toggle(next: boolean) {
    setBusy(true);
    setMessage(null);
    try {
      if (next) await turnOnCloudSync({ update, syncNow: () => services.syncNow(), setMessage });
      else await turnOffCloudSync({ update, setMessage });
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  // 只剩开关与一句状态：记完一条就自动上传、窗口开着每 30 秒拉一次，
  // 那颗「立即同步」走的是同一个函数，删掉它不减少任何能力（作者 09-24 拍）。
  return (
    <div className="settings-stack">
      <SettingsRow
        title="自动同步到微信小程序"
        hint={message ?? syncHint(enabled, status)}
        control={<ToggleSwitch label="云同步" checked={enabled} disabled={busy} onToggle={(next) => void toggle(next)} />}
      />
    </div>
  );
}
