import { getCurrentWindow } from "@tauri-apps/api/window";
import { emit } from "@tauri-apps/api/event";

/** Hide preserves the mounted page and ignores the user's close-to-exit preference. */
export async function hideMainPanel(): Promise<void> {
  await getCurrentWindow().hide();
  await emit("pometodo-main-visibility", false);
}
