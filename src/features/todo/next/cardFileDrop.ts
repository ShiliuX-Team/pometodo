import { useEffect, useRef, useState } from "react";

export interface CardFileDropEvent {
  dataTransfer: DataTransfer | null;
  preventDefault(): void;
  stopPropagation(): void;
}

interface CardFileDropOptions {
  getOnDropFiles(): ((files: File[]) => Promise<void>) | undefined;
  isBusy(): boolean;
  onActiveChange(active: boolean): void;
  onPendingChange(pending: boolean): void;
}

/** 外部 HTML5 Files 拖放独立于总览的 Pointer 拖序。 */
export function createCardFileDropHandlers(options: CardFileDropOptions) {
  let entered = 0;
  let active = false;
  let pending = false;
  const locked = () => pending || options.isBusy();
  function setActive(value: boolean) {
    if (active === value) return;
    active = value;
    options.onActiveChange(value);
  }
  function reset() {
    entered = 0;
    setActive(false);
  }
  function accept(event: CardFileDropEvent): boolean {
    if (!options.getOnDropFiles() || !Array.from(event.dataTransfer?.types ?? []).includes("Files")) return false;
    // 忙时仍接管 Files，避免落到浏览器默认的打开／导航行为。
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  return {
    onDragEnter(event: CardFileDropEvent) {
      if (!accept(event)) return;
      entered += 1;
      setActive(!locked());
    },
    onDragOver(event: CardFileDropEvent) {
      if (!accept(event)) return;
      if (event.dataTransfer) event.dataTransfer.dropEffect = locked() ? "none" : "copy";
      if (locked()) setActive(false);
    },
    onDragLeave(event: CardFileDropEvent) {
      if (!accept(event)) return;
      entered = Math.max(0, entered - 1);
      if (entered === 0) setActive(false);
    },
    async onDrop(event: CardFileDropEvent) {
      if (!accept(event)) return;
      reset();
      const onDropFiles = options.getOnDropFiles();
      if (locked() || !onDropFiles) return;
      // DataTransfer 仅在事件期间可读，必须在任何 await 前捕获。
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (!files.length) return;
      pending = true;
      options.onPendingChange(true);
      try {
        await onDropFiles(files);
      } finally {
        pending = false;
        options.onPendingChange(false);
      }
    },
    reset,
  };
}

export function useCardFileDrop(options: {
  taskId: string;
  busy: boolean;
  onDropAttachments?(taskId: string, files: File[]): Promise<void>;
}) {
  const [active, setActive] = useState(false);
  const [pending, setPending] = useState(false);
  const latest = useRef(options);
  latest.current = options;
  const handlersRef = useRef<ReturnType<typeof createCardFileDropHandlers> | null>(null);
  if (!handlersRef.current) handlersRef.current = createCardFileDropHandlers({
    getOnDropFiles: () => {
      const { taskId, onDropAttachments } = latest.current;
      return onDropAttachments ? files => onDropAttachments(taskId, files) : undefined;
    },
    isBusy: () => latest.current.busy,
    onActiveChange: setActive,
    onPendingChange: setPending,
  });
  const handlers = handlersRef.current;
  const enabled = Boolean(options.onDropAttachments);
  useEffect(() => {
    if (options.busy || !enabled) handlers.reset();
  }, [options.busy, enabled, handlers]);
  useEffect(() => {
    if (!enabled || !active) return;
    window.addEventListener("blur", handlers.reset);
    document.addEventListener("dragend", handlers.reset);
    document.addEventListener("drop", handlers.reset, true);
    return () => {
      window.removeEventListener("blur", handlers.reset);
      document.removeEventListener("dragend", handlers.reset);
      document.removeEventListener("drop", handlers.reset, true);
    };
  }, [handlers, enabled, active]);
  return {
    active: enabled && !options.busy && active,
    pending: enabled && pending,
    handlers: {
      onDragEnter: handlers.onDragEnter,
      onDragOver: handlers.onDragOver,
      onDragLeave: handlers.onDragLeave,
      onDrop: (event: CardFileDropEvent) => {
        // 页面负责展示导入／写入失败；事件回调不留下未处理的 Promise。
        void handlers.onDrop(event).catch(() => undefined);
      },
    },
  };
}
