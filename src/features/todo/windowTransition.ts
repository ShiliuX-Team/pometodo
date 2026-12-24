export interface WindowRestoreHandle {
  isMaximized(): Promise<boolean>;
  unmaximize(): Promise<void>;
}

/**
 * Tauri 的 unmaximize 调用完成和 Windows 实际切换 show state 之间可能隔着几帧。
 * 形态切换在 setSize 前必须确认窗口已还原，否则 setSize 会被最大化状态吞掉。
 */
export async function waitForWindowRestore(
  windowRef: WindowRestoreHandle,
  options: { attempts?: number; delayMs?: number } = {},
): Promise<boolean> {
  if (!(await windowRef.isMaximized())) return true;
  await windowRef.unmaximize();
  const attempts = Math.max(1, options.attempts ?? 12);
  const delayMs = Math.max(0, options.delayMs ?? 16);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (!(await windowRef.isMaximized())) return true;
    if (delayMs > 0) await new Promise<void>((resolve) => globalThis.setTimeout(resolve, delayMs));
  }
  return false;
}
