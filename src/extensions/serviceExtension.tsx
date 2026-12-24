import type { ServiceExtension, ServiceExtensionContext } from "./types";
import { summaryForSmartArrange } from "./settingsSummary";

export function useServiceExtension(context: ServiceExtensionContext): ServiceExtension {
  return {
    mode: "byok",
    entry: context.snapshot?.available
      ? { label: "粘贴并整理", tone: "primary" }
      : { label: "配置智能整理", tone: "secondary" },
    openEntry: () => context.openSettings("smartArrange"),
    settingsSummary: summaryForSmartArrange({
      mode: "byok",
      enabled: Boolean(context.snapshot?.preferences.enabled && context.snapshot.preferences.source === "byok"),
    }),
    busy: false,
    arrangeBusy: false,
    editorBusy: false,
  };
}
