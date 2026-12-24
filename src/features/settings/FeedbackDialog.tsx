import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { FeedbackAttachment, FeedbackDraft, FeedbackReceipt, FeedbackServices, FeedbackTicket } from "../../contracts/feedback";
import { feedbackImageDataUrl, feedbackImageError, MAX_FEEDBACK_IMAGES, prepareFeedbackImage, type PreparedFeedbackImage } from "./feedbackImages";
import "./feedback.css";
import { feedbackExitActivity, type SettingsExitActivity } from "./settingsExitActivity";

export interface FeedbackDialogProps {
  open: boolean;
  displayMode?: "quick" | "workbench";
  services: FeedbackServices;
  accountKey: string;
  onClose(): void;
  onLogin?(): void;
  onExportDiagnostics?(): Promise<void>;
  onRead?(ticketId: string, messageId: string): void;
  onExitActivityChange?(activity: SettingsExitActivity): void;
}

export interface FeedbackChatState {
  accountKey: string;
  tickets: FeedbackTicket[];
  draft: string;
  includeDiagnostics: boolean;
  loading: boolean;
  sending: boolean;
  loadError: string | null;
  sendError: string | null;
  receipt: string | null;
  images: PreparedFeedbackImage[];
  preparingImages: boolean;
  imageError: string | null;
}

function initialState(): FeedbackChatState {
  return { accountKey: "", tickets: [], draft: "", includeDiagnostics: true, loading: false, sending: false, loadError: null, sendError: null, receipt: null, images: [], preparingImages: false, imageError: null };
}

// 与平台的纯文本约束一致；React 始终按文本渲染聊天内容。
const unsupportedText = /(?:[a-z][a-z0-9+.-]{1,31}:\/\/|www\.|<!--[\s\S]*?-->|<\s*(?:(?:\/\s*)?[a-z][a-z0-9:-]*|![a-z][a-z0-9:-]*|\?[a-z][a-z0-9:-]*)(?:\s[^>]*)?\/?\>|\]\()/i;

function draftError(draft: string, includeDiagnostics: boolean, imageCount: number): string | null {
  if (draft.length > 500) return "反馈最多 500 字，请精简后发送。";
  if (unsupportedText.test(draft)) return "请发送纯文字，暂不支持网址、HTML 或 Markdown 链接。";
  if (!draft.trim() && !includeDiagnostics && imageCount === 0) return "请填写反馈或勾选附带诊断。";
  return null;
}

type PendingSend = { input: FeedbackDraft; promise: Promise<FeedbackReceipt> };

const safeNativeErrors = new Set([
  "请先登录 PomeTodo", "登录已失效，请重新登录", "登录账号已改变，请重新打开反馈中心",
  "操作过于频繁，请稍后重试", "无法连接官方服务，请检查网络", "官方服务响应超时，请稍后重试",
  "官方服务暂不可用，请稍后再试", "请求未被接受，请核对后重试", "截图空间已满，请先发送文字反馈",
]);

function friendlyError(error: unknown, fallback: string): string {
  return error instanceof Error && safeNativeErrors.has(error.message) ? error.message : fallback;
}

/** 只保留当前窗口的草稿与历史；世代号隔离晚到请求，在途发送可跨关闭/重开接续。 */
export function createFeedbackController(services: FeedbackServices, requestId: () => string = () => crypto.randomUUID(), prepareImage: (file: Blob) => Promise<PreparedFeedbackImage> = prepareFeedbackImage) {
  let state = initialState();
  let accountKey = "";
  let opened = false;
  let session = 0;
  let readRequest = 0;
  let retryDraft: FeedbackDraft | null = null;
  const pendingByAccount = new Map<string, PendingSend>();
  const displayedReads = new Set<string>();
  const pendingReads = new Set<string>();
  const listeners = new Set<() => void>();

  function update(patch: Partial<FeedbackChatState>) {
    state = { ...state, ...patch };
    listeners.forEach(listener => listener());
  }

  function isCurrent(generation: number, account: string) {
    return opened && generation === session && account === accountKey;
  }

  async function markDisplayed(ticketId: string, messageId: string, onRead?: FeedbackDialogProps["onRead"]) {
    const ticket = state.tickets.find(item => item.id === ticketId);
    if (!opened || !ticket?.unreadCount || ticket.messages.at(-1)?.id !== messageId) return;
    const key = `${ticketId}:${messageId}`;
    if (displayedReads.has(key) || pendingReads.has(key)) return;
    const generation = session;
    const account = accountKey;
    pendingReads.add(key);
    try {
      await services.markRead(ticketId, messageId);
      if (!isCurrent(generation, account)) return;
      displayedReads.add(key);
      onRead?.(ticketId, messageId);
    } catch { /* 已读失败保留提醒，不影响聊天内容。 */ }
    finally { if (isCurrent(generation, account)) pendingReads.delete(key); }
  }

  async function refresh() {
    if (!opened || !accountKey) return;
    const generation = session;
    const account = accountKey;
    const request = ++readRequest;
    const current = () => isCurrent(generation, account) && request === readRequest;
    update({ loading: true, loadError: null });
    try {
      const summaries = await services.list();
      if (!current()) return;
      const tickets = await Promise.all(summaries.map(ticket => services.get(ticket.id)));
      if (!current()) return;
      tickets.sort((left, right) => Date.parse(left.lastMessageAt) - Date.parse(right.lastMessageAt));
      update({ tickets });
    } catch (error) {
      if (current()) update({ loadError: friendlyError(error, "暂时无法读取反馈") });
    } finally {
      if (current()) update({ loading: false });
    }
  }

  async function resumeSend(pending: PendingSend, generation: number, account: string) {
    try {
      const receipt = await pending.promise;
      if (!isCurrent(generation, account)) return;
      if (!receipt.ok) throw new Error("feedback_not_acknowledged");
      pendingByAccount.delete(account);
      retryDraft = null;
      // 收到回执就是发送成功。后续读聊天失败不能让用户重新发送同一条。
      readRequest += 1;
      const existing = state.tickets.find(ticket => ticket.id === receipt.ticketId);
      const sentAt = new Date().toISOString();
      const confirmed: FeedbackTicket = {
        ...(existing ?? { status: "waiting_admin", unreadCount: 0 }),
        id: receipt.ticketId, ticketNo: receipt.ticketNo, lastMessageAt: sentAt,
        messages: [...(existing?.messages ?? []), {
          id: `confirmed-${pending.input.requestId}`, senderType: "user",
          body: pending.input.message.trim() || (pending.input.attachments?.length ? "截图反馈" : "用户提交了一份诊断"), createdAt: sentAt,
        }],
      };
      update({ draft: "", images: [], imageError: null, sendError: null, receipt: "已发送", loading: false,
        tickets: [...state.tickets.filter(ticket => ticket.id !== receipt.ticketId), confirmed] });
      try {
        const ticket = await services.get(receipt.ticketId);
        if (!isCurrent(generation, account)) return;
        update({ tickets: [...state.tickets.filter(item => item.id !== ticket.id), ticket], loadError: null });
      } catch {
        if (isCurrent(generation, account)) update({ loadError: "已发送，暂未刷新" });
      }
    } catch (error) {
      if (!isCurrent(generation, account)) return;
      pendingByAccount.delete(account);
      retryDraft = pending.input;
      update({ sendError: friendlyError(error, "暂时无法发送，请稍后重试。"), receipt: null });
    } finally {
      if (isCurrent(generation, account)) update({ sending: false });
    }
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async open(nextAccountKey: string) {
      session += 1;
      opened = true;
      displayedReads.clear(); pendingReads.clear();
      if (accountKey !== nextAccountKey) { state = initialState(); retryDraft = null; }
      accountKey = nextAccountKey;
      const pending = pendingByAccount.get(accountKey);
      update({ accountKey, sending: Boolean(pending), loading: false, preparingImages: false });
      if (pending) void resumeSend(pending, session, accountKey);
      await refresh();
    },
    close() { opened = false; session += 1; readRequest += 1; displayedReads.clear(); pendingReads.clear(); },
    refresh,
    markDisplayed,
    async addImages(files: readonly Blob[]) {
      if (!opened || !accountKey || state.sending || state.preparingImages || files.length === 0) return;
      if (state.images.length + files.length > MAX_FEEDBACK_IMAGES) { update({ imageError: "最多添加 3 张截图" }); return; }
      const generation = session;
      const account = accountKey;
      update({ preparingImages: true, imageError: null, sendError: null });
      try {
        const next: PreparedFeedbackImage[] = [];
        for (const file of files) {
          const image = await prepareImage(file);
          if (!isCurrent(generation, account)) return;
          next.push(image);
        }
        if (!isCurrent(generation, account)) return;
        retryDraft = null;
        update({ images: [...state.images, ...next], receipt: null });
      } catch (error) {
        if (isCurrent(generation, account)) update({ imageError: feedbackImageError(error) });
      } finally { if (isCurrent(generation, account)) update({ preparingImages: false }); }
    },
    removeImage(id: string) {
      if (state.sending || state.preparingImages) return;
      retryDraft = null;
      update({ images: state.images.filter(image => image.id !== id), imageError: null, sendError: null, receipt: null });
    },
    updateDraft(value: string) {
      if (state.sending) return;
      retryDraft = null;
      update({ draft: value, sendError: null, receipt: null });
    },
    setIncludeDiagnostics(value: boolean) {
      if (state.sending) return;
      retryDraft = null;
      update({ includeDiagnostics: value, sendError: null, receipt: null });
    },
    async send() {
      if (!opened || !accountKey || state.sending || state.loading || state.preparingImages || pendingByAccount.has(accountKey)) return;
      const error = draftError(state.draft, state.includeDiagnostics, state.images.length);
      if (error) { update({ sendError: error, receipt: null }); return; }
      const activeTicket = state.tickets[state.tickets.length - 1];
      const input: FeedbackDraft = retryDraft ?? {
        requestId: requestId(), message: state.draft.trim(), includeDiagnostics: state.includeDiagnostics,
        ...(activeTicket ? { ticketId: activeTicket.id } : {}),
        ...(state.images.length ? { attachments: state.images.map(image => ({ dataBase64: image.dataBase64 })) } : {}),
      };
      retryDraft = input;
      update({ sending: true, sendError: null, receipt: null });
      let promise: Promise<FeedbackReceipt>;
      try { promise = services.send(input); } catch (error) { promise = Promise.reject(error); }
      const pending = { input, promise };
      pendingByAccount.set(accountKey, pending);
      await resumeSend(pending, session, accountKey);
    },
  };
}

function resizeInput(input: HTMLTextAreaElement) {
  input.style.height = "auto";
  input.style.height = `${Math.min(Math.max(input.scrollHeight, 34), 88)}px`;
  input.style.overflowY = input.scrollHeight > 88 ? "auto" : "hidden";
}

function messageTime(timestamp: string) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

type PreviewItem = FeedbackAttachment & { dataBase64?: string; ticketId?: string };
type ImagePreview = { accountKey: string; items: PreviewItem[]; index: number };

/** 可视区域触发读取；并发 2，最多缓存 6 张。关闭/切账号后旧请求只释放槽位。 */
export function createFeedbackImageLoader(services: FeedbackServices) {
  type Consumer = { resolve(source: string): void; reject(error: Error): void; cleanup(): void };
  type Job = { key: string; ticketId: string; imageId: string; generation: number; consumers: Set<Consumer>; started: boolean };
  const cache = new Map<string, string>();
  const jobs = new Map<string, Job>();
  let queue: Job[] = [];
  let active = 0;
  let generation = 0;
  const cancelled = () => new Error("image_read_cancelled");

  function settle(job: Job, source?: string, error?: Error) {
    for (const consumer of job.consumers) {
      consumer.cleanup();
      if (source) consumer.resolve(source); else consumer.reject(error ?? cancelled());
    }
    job.consumers.clear();
  }
  function pump() {
    while (active < 2 && queue.length) {
      const job = queue.shift()!;
      if (!job.consumers.size || job.generation !== generation) continue;
      job.started = true; active += 1;
      void (async () => {
        try {
          const data = await services.getAttachment(job.ticketId, job.imageId);
          if (job.generation !== generation || !job.consumers.size) return;
          if (data.mimeType !== "image/png") throw new Error("invalid_image_type");
          const source = feedbackImageDataUrl(data.dataBase64);
          cache.set(job.key, source);
          if (cache.size > 6) cache.delete(cache.keys().next().value!);
          settle(job, source);
        } catch { settle(job, undefined, new Error("image_read_failed")); }
        finally {
          if (jobs.get(job.key) === job) jobs.delete(job.key);
          active -= 1; pump();
        }
      })();
    }
  }
  function reset() {
    generation += 1; cache.clear(); queue = [];
    for (const job of jobs.values()) settle(job);
    jobs.clear();
  }
  return {
    load(ticketId: string, imageId: string, signal?: AbortSignal): Promise<string> {
      if (signal?.aborted) return Promise.reject(cancelled());
      const key = `${ticketId}:${imageId}`;
      const cached = cache.get(key);
      if (cached) { cache.delete(key); cache.set(key, cached); return Promise.resolve(cached); }
      let job = jobs.get(key);
      if (!job) {
        job = { key, ticketId, imageId, generation, consumers: new Set(), started: false };
        jobs.set(key, job); queue.push(job);
      }
      const currentJob = job;
      const result = new Promise<string>((resolve, reject) => {
        const abort = () => {
          currentJob.consumers.delete(consumer); consumer.cleanup(); reject(cancelled());
          if (!currentJob.started && !currentJob.consumers.size) {
            queue = queue.filter(item => item !== currentJob);
            if (jobs.get(key) === currentJob) jobs.delete(key);
          }
        };
        const consumer: Consumer = { resolve, reject, cleanup: () => signal?.removeEventListener("abort", abort) };
        currentJob.consumers.add(consumer);
        signal?.addEventListener("abort", abort, { once: true });
      });
      pump();
      return result;
    },
    reset,
    invalidate(ticketId: string, imageId: string) { cache.delete(`${ticketId}:${imageId}`); },
  };
}

function FeedbackHistoryImage({ attachment, ticketId, index, loader, root, onOpen }: {
  attachment: FeedbackAttachment; ticketId: string; index: number; loader: ReturnType<typeof createFeedbackImageLoader>;
  root: RefObject<HTMLDivElement | null>; onOpen(trigger: HTMLElement): void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const retry = useRef<() => void>(() => undefined);
  const failed = useRef(false);
  const [image, setImage] = useState<{ source: string | null; failed: boolean }>({ source: null, failed: false });
  useEffect(() => {
    let alive = true;
    let visible = false;
    failed.current = false;
    let request: AbortController | null = null;
    setImage({ source: null, failed: false });
    const load = () => {
      request?.abort(); request = new AbortController(); failed.current = false;
      setImage({ source: null, failed: false });
      const signal = request.signal;
      void loader.load(ticketId, attachment.id, signal).then(source => {
        if (alive && visible && !signal.aborted) setImage({ source, failed: false });
      }).catch(() => {
        if (alive && visible && !signal.aborted) { failed.current = true; setImage({ source: null, failed: true }); }
      });
    };
    retry.current = load;
    const observer = new IntersectionObserver(entries => {
      visible = entries[0]?.isIntersecting ?? false;
      if (visible) { if (!failed.current) load(); }
      else { request?.abort(); setImage(current => current.source ? { ...current, source: null } : current); }
    }, { root: root.current, threshold: 0.01 });
    if (button.current) observer.observe(button.current);
    return () => { alive = false; request?.abort(); observer.disconnect(); };
  }, [loader, ticketId, attachment.id, root]);
  return <button ref={button} type="button" className="pometodo-feedback-history-thumbnail" data-feedback-image-key={`${ticketId}:${attachment.id}`} aria-label={`${image.failed ? "重新加载截图" : "查看截图"} ${index + 1}`} title={image.failed ? "点击重试" : "点击放大"} onClick={event => image.failed ? retry.current() : onOpen(event.currentTarget)}>
    {image.source ? <img src={image.source} alt={`反馈截图缩略图 ${index + 1}`} onError={() => { failed.current = true; loader.invalidate(ticketId, attachment.id); setImage({ source: null, failed: true }); }} /> : <FeedbackSvg icon={image.failed ? "refresh" : "image"} />}
  </button>;
}

function FeedbackSvg({ icon }: { icon: "refresh" | "more" | "close" | "image" | "send" | "left" | "right" | "check" }) {
  const paths = {
    refresh: "M13.3 6a5.5 5.5 0 1 0 .2 3M13.3 2.7V6H10",
    more: "M3 8h.01M8 8h.01M13 8h.01",
    close: "m4 4 8 8M12 4l-8 8",
    image: "M3 2.5h10a.5.5 0 0 1 .5.5v10a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5ZM2.5 11l3.7-4 3.2 3.2 1.7-1.6 2.4 2.4M10.3 5.2h.01",
    send: "M8 12V4M8 4 4.75 7.25M8 4l3.25 3.25",
    left: "m10 3-5 5 5 5",
    right: "m6 3 5 5-5 5",
    check: "m3 8 3.2 3.2L13 4.5",
  };
  return <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d={paths[icon]} /></svg>;
}

/** 交互结构源自 PomeType FeedbackDialog；主题、账号和原生服务保持 PomeTodo 独立。 */
export function FeedbackDialog({ open, displayMode = "quick", services, accountKey, onClose, onLogin, onExportDiagnostics, onRead, onExitActivityChange }: FeedbackDialogProps) {
  const core = useMemo(() => createFeedbackController(services), [services]);
  const imageLoader = useMemo(() => createFeedbackImageLoader(services), [services]);
  const onReadRef = useRef(onRead);
  const currentView = useRef({ open, accountKey, preview: false });
  onReadRef.current = onRead;
  const storedState = useSyncExternalStore(core.subscribe, core.getState, core.getState);
  const state = storedState.accountKey === accountKey ? storedState : initialState();
  const exitActivity = feedbackExitActivity(state);
  useLayoutEffect(() => { onExitActivityChange?.(exitActivity); }, [exitActivity.busy, exitActivity.draftOpen, onExitActivityChange]);
  useEffect(() => () => onExitActivityChange?.({ draftOpen: false, busy: false }), [onExitActivityChange]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImagePreview | null>(null);
  const [previewReload, setPreviewReload] = useState(0);
  const [previewResult, setPreviewResult] = useState<{ key: string; source: string | null; error: boolean }>({ key: "", source: null, error: false });
  const dialog = useRef<HTMLElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const previewFocus = useRef<HTMLElement | null>(null);
  const previewFocusKey = useRef<string | null>(null);
  const titleId = useId();
  const hintId = useId();
  const activePreview = preview?.accountKey === accountKey ? preview : null;
  currentView.current = { open, accountKey, preview: Boolean(activePreview) };
  const selectedImage = activePreview?.items[activePreview.index];
  const selectedKey = selectedImage ? `${accountKey}:${selectedImage.ticketId ?? "local"}:${selectedImage.id}` : "";
  const busy = state.sending || state.preparingImages;

  function closeLayer() {
    if (activePreview) { setPreview(null); return; }
    if (menuOpen) { setMenuOpen(false); moreButton.current?.focus(); return; }
    onClose();
  }

  useEffect(() => {
    if (!open) return;
    void core.open(accountKey);
    return () => core.close();
  }, [core, open, accountKey]);

  useEffect(() => {
    setMenuOpen(false); setPreview(null); imageLoader.reset();
    return () => imageLoader.reset();
  }, [open, accountKey, imageLoader]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = window.requestAnimationFrame(() => (textarea.current && !textarea.current.disabled ? textarea.current : dialog.current)?.focus());
    return () => {
      window.cancelAnimationFrame(frame);
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      event.stopPropagation();
      closeLayer();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [open, onClose, activePreview, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    menu.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && !moreButton.current?.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menuOpen]);

  useEffect(() => {
    if (!activePreview) return;
    closeButton.current?.focus();
    return () => {
      if (!currentView.current.open || currentView.current.accountKey !== accountKey) return;
      if (previewFocus.current?.isConnected) previewFocus.current.focus({ preventScroll: true });
      else [...(dialog.current?.querySelectorAll<HTMLButtonElement>("button[data-feedback-image-key]") ?? [])]
        .find(button => button.dataset.feedbackImageKey === previewFocusKey.current)?.focus({ preventScroll: true });
    };
  }, [Boolean(activePreview)]);

  useEffect(() => {
    if (!open || !selectedImage) return;
    const request = new AbortController();
    const key = selectedKey;
    setPreviewResult({ key, source: null, error: false });
    async function load() {
      try {
        const source = selectedImage?.dataBase64 ? feedbackImageDataUrl(selectedImage.dataBase64)
          : await imageLoader.load(selectedImage!.ticketId!, selectedImage!.id, request.signal);
        if (!request.signal.aborted) setPreviewResult({ key, source, error: false });
      } catch { if (!request.signal.aborted) setPreviewResult({ key, source: null, error: true }); }
    }
    void load();
    return () => request.abort();
  }, [open, selectedKey, selectedImage, imageLoader, previewReload]);

  useEffect(() => { if (textarea.current) resizeInput(textarea.current); }, [open, state.draft]);
  useEffect(() => {
    if (!open || state.loading || state.accountKey !== accountKey || !messages.current) return;
    messages.current.scrollTop = messages.current.scrollHeight;
  }, [open, state.loading, state.tickets, state.accountKey, accountKey]);

  useEffect(() => {
    if (!open || activePreview || state.loading || state.accountKey !== accountKey || !messages.current) return;
    let alive = true;
    let visibilityVersion = 0;
    const native = "__TAURI_INTERNALS__" in window;
    const current = () => alive && currentView.current.open && currentView.current.accountKey === accountKey
      && !currentView.current.preview && document.visibilityState === "visible";
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!current() || !entry.isIntersecting || !(entry.target instanceof HTMLElement)) continue;
        const { ticketId, messageId } = entry.target.dataset;
        if (!ticketId || !messageId) continue;
        const version = visibilityVersion;
        void (async () => {
          try {
            if (native && !await invoke<boolean>("pometodo_main_visible")) return;
            if (!current() || version !== visibilityVersion) return;
            await core.markDisplayed(ticketId, messageId, (id, message) => {
              if (alive && currentView.current.open && currentView.current.accountKey === accountKey) onReadRef.current?.(id, message);
            });
          } catch { /* 无法确认主窗可见时保留未读，恢复显示再检查。 */ }
        })();
      }
    }, { root: messages.current, threshold: 0.01 });
    const observe = () => {
      visibilityVersion += 1; observer.disconnect();
      if (!current() || !messages.current) return;
      for (const element of messages.current.querySelectorAll("[data-unread-last]")) observer.observe(element);
    };
    observe();
    document.addEventListener("visibilitychange", observe);
    window.addEventListener("focus", observe);
    const subscription = native ? listen<boolean>("pometodo-main-visibility", ({ payload }) => {
      if (!alive) return;
      if (payload) observe(); else { visibilityVersion += 1; observer.disconnect(); }
    }) : null;
    void subscription?.catch(() => undefined);
    return () => {
      alive = false; visibilityVersion += 1; observer.disconnect();
      document.removeEventListener("visibilitychange", observe);
      window.removeEventListener("focus", observe);
      void subscription?.then(unlisten => unlisten()).catch(() => undefined);
    };
  }, [open, activePreview, core, state.loading, state.tickets, state.accountKey, accountKey]);

  function trapTab(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Tab") return;
    const elements = [...(dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled), textarea:not(:disabled), input:not(:disabled), [tabindex='0']") ?? [])].filter(element => element.getClientRects().length > 0);
    const first = elements[0];
    const last = elements[elements.length - 1];
    if (!first || !last) { event.preventDefault(); dialog.current?.focus(); return; }
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) {
      event.preventDefault(); first.focus();
    }
  }

  function navigateMenu(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    if (!items.length) return;
    event.preventDefault();
    const current = items.findIndex(item => item === document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  if (!open) return null;
  const history = (state.accountKey === accountKey ? state.tickets : []).flatMap(ticket => ticket.messages.map(message => ({ ...message, ticketId: ticket.id, unreadLast: Boolean(ticket.unreadCount && message.id === ticket.messages.at(-1)?.id) })))
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  const openImages = (items: PreviewItem[], index: number, trigger: HTMLElement) => {
    previewFocus.current = trigger;
    previewFocusKey.current = trigger.dataset.feedbackImageKey ?? null;
    setPreview({ accountKey, items, index });
    setMenuOpen(false);
  };
  const loadFailed = Boolean(state.loadError && !state.loading && !state.sendError);
  const displayedPreview = previewResult.key === selectedKey ? previewResult : null;
  const diagnosticExplanation = "勾选后，仅在点击发送时附带版本、系统、字体和浮球等技术环境。不含待办内容、附件或密钥，不会自动发送。你主动添加的截图会随本条反馈发送。";
  const submitError = state.imageError || state.sendError || exportError;
  const submitStatus = submitError === "暂时无法发送，请稍后重试。" ? "发送未成功" : submitError;
  const layer = <div className="pometodo-feedback-overlay" data-display-mode={displayMode} role="presentation" onPointerDown={event => { if (event.target === event.currentTarget) closeLayer(); }}>
    <section className={`pometodo-feedback-dialog${displayMode === "workbench" ? " is-workbench" : ""}`} ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={trapTab}
      onPaste={event => { if (event.clipboardData.files.length && !activePreview) { event.preventDefault(); void core.addImages([...event.clipboardData.files]); } }}
      onDragOver={event => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDrop={event => { event.preventDefault(); if (!activePreview) void core.addImages([...event.dataTransfer.files]); }}>
      <header className="pometodo-feedback-header">
        <h2 id={titleId}>{activePreview ? "截图预览" : "反馈中心"}</h2>
        <div className="pometodo-feedback-header-actions">
          {!activePreview && accountKey ? <button type="button" className="pometodo-feedback-tool pometodo-feedback-refresh" title="刷新反馈" aria-label="刷新反馈" disabled={state.loading || busy} onClick={() => void core.refresh()}><FeedbackSvg icon="refresh" /></button> : null}
          {!activePreview && (accountKey || onExportDiagnostics) ? <div className="pometodo-feedback-menu-host">
            <button ref={moreButton} type="button" className="pometodo-feedback-tool" title="更多" aria-label="更多操作" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(current => !current)}><FeedbackSvg icon="more" /></button>
            {menuOpen ? <div ref={menu} role="menu" className="pometodo-feedback-menu" onKeyDown={navigateMenu}>
              {accountKey ? <button role="menuitemcheckbox" aria-checked={state.includeDiagnostics} aria-description={diagnosticExplanation} type="button" disabled={state.sending} onClick={() => core.setIncludeDiagnostics(!state.includeDiagnostics)}><span className="pometodo-feedback-menu-check" aria-hidden="true">{state.includeDiagnostics ? <FeedbackSvg icon="check" /> : null}</span><span>附带技术诊断</span></button> : null}
              {onExportDiagnostics ? <button role="menuitem" type="button" disabled={exporting} onClick={async () => {
              if (exporting) return;
              setExporting(true); setExportError(null); setMenuOpen(false);
              try { await onExportDiagnostics(); } catch { setExportError("暂时无法导出诊断"); } finally { setExporting(false); }
            }}><span className="pometodo-feedback-menu-check" aria-hidden="true" /><span>{exporting ? "正在导出…" : "导出诊断"}</span></button> : null}
            </div> : null}
          </div> : null}
          <button ref={closeButton} type="button" className="pometodo-feedback-tool pometodo-feedback-close" aria-label={activePreview ? "返回聊天" : "关闭反馈中心"} onClick={closeLayer}>
            <FeedbackSvg icon={activePreview ? "left" : "close"} />
          </button>
        </div>
      </header>
      {activePreview ? <div className="pometodo-feedback-image-viewer">
        <div className="pometodo-feedback-image-stage">
          {displayedPreview?.error ? <div className="pometodo-feedback-empty"><p>暂时无法读取截图</p><button type="button" onClick={() => setPreviewReload(value => value + 1)}>重试</button></div>
            : displayedPreview?.source ? <img src={displayedPreview.source} alt={`反馈截图 ${activePreview.index + 1}`} onError={() => setPreviewResult({ key: selectedKey, source: null, error: true })} />
              : <p className="pometodo-feedback-preview-loading" role="status">正在读取截图…</p>}
        </div>
        {activePreview.items.length > 1 ? <div className="pometodo-feedback-image-navigation">
          <button type="button" className="pometodo-feedback-tool" aria-label="上一张截图" disabled={activePreview.index === 0} onClick={() => setPreview({ ...activePreview, index: activePreview.index - 1 })}><FeedbackSvg icon="left" /></button>
          <span>{activePreview.index + 1} / {activePreview.items.length}</span>
          <button type="button" className="pometodo-feedback-tool" aria-label="下一张截图" disabled={activePreview.index === activePreview.items.length - 1} onClick={() => setPreview({ ...activePreview, index: activePreview.index + 1 })}><FeedbackSvg icon="right" /></button>
        </div> : null}
      </div> : null}
      <div className="pometodo-feedback-chat" hidden={Boolean(activePreview)}>
      {loadFailed && history.length > 0 ? <div className="pometodo-feedback-notice" role="status"><span>{state.loadError}</span><button type="button" disabled={state.loading || busy} onClick={() => void core.refresh()}>重试</button></div> : null}
      <div className="pometodo-feedback-messages" ref={messages} role="log" aria-label="反馈记录" aria-live="polite" aria-busy={state.loading}>
        {!accountKey ? <div className="pometodo-feedback-empty"><p>登录后发送反馈、查看回复</p>{onLogin ? <button className="pometodo-feedback-login" type="button" onClick={onLogin}>登录</button> : null}</div> : null}
        {accountKey && history.length === 0 && (!state.sendError || state.loading) ? <div className="pometodo-feedback-empty"><p>{state.loading ? "正在读取…" : loadFailed ? "暂时无法读取反馈" : "暂无反馈记录"}</p>{loadFailed ? <button type="button" disabled={state.loading} onClick={() => void core.refresh()}>重试</button> : null}</div> : null}
        {history.map(message => <article key={`${message.ticketId}:${message.id}`} className={`pometodo-feedback-message is-${message.senderType}`} data-ticket-id={message.ticketId} data-message-id={message.id} data-unread-last={message.unreadLast ? "true" : undefined}>
          <div className="pometodo-feedback-message-meta"><span>{message.senderType === "admin" ? "开发者回复" : "我"}</span><time dateTime={message.createdAt}>{messageTime(message.createdAt)}</time></div>
          <div className="pometodo-feedback-bubble"><p>{message.body}</p>{message.attachments?.length ? <div className="pometodo-feedback-history-images">{message.attachments.map((attachment, index) => <FeedbackHistoryImage key={attachment.id} attachment={attachment} ticketId={message.ticketId} index={index} loader={imageLoader} root={messages} onOpen={trigger => openImages(message.attachments!.map(item => ({ ...item, ticketId: message.ticketId })), index, trigger)} />)}</div> : null}</div>
        </article>)}
      </div>
      <form className="pometodo-feedback-composer" onSubmit={event => { event.preventDefault(); void core.send(); }}>
        {state.images.length ? <div className="pometodo-feedback-draft-images" aria-label="待发送截图">{state.images.map((image, index) => <div className="pometodo-feedback-draft-image" key={image.id}>
          <button type="button" className="pometodo-feedback-thumbnail" data-feedback-image-key={`draft:${image.id}`} aria-label={`预览截图 ${index + 1}`} onClick={event => openImages(state.images, index, event.currentTarget)}><img src={feedbackImageDataUrl(image.dataBase64)} alt={`待发送截图 ${index + 1}`} /></button>
          <button className="pometodo-feedback-remove-image" type="button" aria-label={`删除截图 ${index + 1}`} disabled={busy} onClick={() => core.removeImage(image.id)}><FeedbackSvg icon="close" /></button>
        </div>)}</div> : null}
        <div className="pometodo-feedback-input-shell">
          <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden tabIndex={-1} disabled={busy || !accountKey} onChange={event => { const files = [...(event.target.files ?? [])]; event.target.value = ""; void core.addImages(files); }} />
          <button className="pometodo-feedback-tool pometodo-feedback-add-image" type="button" aria-label="添加截图" title="添加截图，也可粘贴或拖入（最多 3 张）" disabled={busy || !accountKey || state.images.length >= 3} onClick={() => fileInput.current?.click()}><FeedbackSvg icon="image" /></button>
          <textarea ref={textarea} aria-label="反馈消息" aria-describedby={hintId} value={state.draft} rows={1} maxLength={500} placeholder="反馈或建议…" disabled={state.sending || !accountKey} onChange={event => core.updateDraft(event.target.value)} />
          <button className="pometodo-feedback-send" type="submit" aria-label={state.sending ? "正在发送反馈" : "发送反馈"} title="发送反馈" aria-busy={busy} disabled={!accountKey || busy || state.loading || (!state.draft.trim() && !state.includeDiagnostics && state.images.length === 0)}>
            {busy ? <span className="pometodo-feedback-spinner" aria-hidden="true" /> : <FeedbackSvg icon="send" />}
          </button>
        </div>
        {submitStatus || state.draft.length >= 450 ? <div className="pometodo-feedback-composer-status">
          {submitStatus ? <div className="pometodo-feedback-submit-status" role="status" title={submitError ?? undefined}><span>{submitStatus}</span>{state.sendError && !state.imageError ? <button type="button" aria-label="重试发送" disabled={busy || state.loading} onClick={() => void core.send()}>重试</button> : null}</div> : null}
          {state.draft.length >= 450 ? <span className="pometodo-feedback-count">{state.draft.length}/500</span> : null}
        </div> : null}
        <p className="pometodo-feedback-sr-only" id={hintId}>反馈限 500 字纯文字，暂不支持链接。默认附带技术诊断，可在更多菜单取消。</p>
        {state.receipt ? <p className="pometodo-feedback-sr-only" role="status">已发送</p> : null}
      </form>
      </div>
    </section>
  </div>;
  return typeof document === "undefined" ? layer : createPortal(layer, document.body);
}

export default FeedbackDialog;
