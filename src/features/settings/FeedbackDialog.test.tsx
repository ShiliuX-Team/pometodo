import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FeedbackServices, FeedbackTicket } from "../../contracts/feedback";
import { FeedbackDialog, createFeedbackController, createFeedbackImageLoader } from "./FeedbackDialog";
import type { PreparedFeedbackImage } from "./feedbackImages";

const ticket = (body = "之前的反馈", id = "ticket-1"): FeedbackTicket => ({
  id, ticketNo: "TD-0001", status: "waiting_admin", lastMessageAt: "2026-10-08T10:00:00Z", unreadCount: 0,
  messages: [{ id: `${id}-message-1`, senderType: "user", body, createdAt: "2026-10-08T10:00:00Z" }],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function services(overrides: Partial<FeedbackServices> = {}): FeedbackServices {
  return {
    list: vi.fn(async () => []),
    get: vi.fn(async () => ticket()),
    markRead: vi.fn(async () => undefined),
    send: vi.fn(async () => ({ ok: true, ticketId: "ticket-1", ticketNo: "TD-0001" })),
    getAttachment: vi.fn(async () => ({ mimeType: "image/png" as const, dataBase64: "iVBORw0KGgo=" })),
    ...overrides,
  };
}

describe("PomeTodo 反馈聊天控制器", () => {
  it("加载历史不提前标记；显示后标记成功才通知已读，不发送诊断", async () => {
    const reply = { ...ticket(), unreadCount: 1, messages: [
      ...ticket().messages,
      { id: "reply-1", senderType: "admin" as const, body: "收到，我会检查。", createdAt: "2026-10-08T10:01:00Z" },
    ] };
    const api = services({ list: vi.fn(async () => [reply]), get: vi.fn(async () => reply) });
    const core = createFeedbackController(api, () => "request-001");
    await core.open("account-a");
    expect(core.getState().tickets[0]?.messages[1]?.body).toBe("收到，我会检查。");
    expect(api.markRead).not.toHaveBeenCalled();
    const onRead = vi.fn();
    await core.markDisplayed("ticket-1", "ticket-1-message-1", onRead);
    expect(api.markRead).not.toHaveBeenCalled();
    await core.markDisplayed("ticket-1", "reply-1", onRead);
    expect(api.markRead).toHaveBeenCalledWith("ticket-1", "reply-1");
    expect(onRead).toHaveBeenCalledWith("ticket-1", "reply-1");
    await core.markDisplayed("ticket-1", "reply-1", onRead);
    expect(api.markRead).toHaveBeenCalledTimes(1);
    expect(api.send).not.toHaveBeenCalled();
  });

  it("标记失败不通知已读，关闭或换账号后的晚到成功也不清提醒", async () => {
    const read = deferred<void>();
    const unread = { ...ticket(), unreadCount: 1 };
    const api = services({ list: async () => [unread], get: async () => unread,
      markRead: vi.fn().mockRejectedValueOnce(new Error("offline")).mockImplementation(() => read.promise) });
    const core = createFeedbackController(api);
    const onRead = vi.fn();
    await core.open("account-a");
    await core.markDisplayed(unread.id, unread.messages[0]!.id, onRead);
    expect(onRead).not.toHaveBeenCalled();
    const pending = core.markDisplayed(unread.id, unread.messages[0]!.id, onRead);
    core.close();
    await core.open("account-b");
    read.resolve();
    await pending;
    expect(onRead).not.toHaveBeenCalled();
  });

  it("发送失败保留草稿，同一内容重试沿用 requestId", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("secret-server-body")).mockResolvedValue({ ok: true, ticketId: "ticket-1", ticketNo: "TD-0001" });
    const core = createFeedbackController(services({ send }), () => "request-001");
    await core.open("account-a");
    core.updateDraft("字体显示有点糊");
    await core.send();
    expect(core.getState().draft).toBe("字体显示有点糊");
    expect(core.getState().sendError).toBe("暂时无法发送，请稍后重试。");
    await core.send();
    expect(send.mock.calls[0]?.[0].requestId).toBe(send.mock.calls[1]?.[0].requestId);
    expect(core.getState().draft).toBe("");
  });

  it("首条已保存但回执丢失，刷新读到新工单后仍按原新建请求重试", async () => {
    const saved = ticket("回执丢失的反馈");
    const list = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([saved]);
    const send = vi.fn().mockRejectedValueOnce(new Error("receipt-lost")).mockResolvedValue({ ok: true, ticketId: saved.id, ticketNo: saved.ticketNo });
    const core = createFeedbackController(services({ list, send, get: async () => saved }), () => "request-001");
    await core.open("account-a");
    core.updateDraft("回执丢失的反馈");
    await core.send();
    expect(send.mock.calls[0]?.[0].ticketId).toBeUndefined();
    await core.refresh();
    expect(core.getState().tickets[0]?.id).toBe(saved.id);
    await core.send();
    expect(send.mock.calls[1]?.[0]).toEqual(send.mock.calls[0]?.[0]);
  });

  it("发送中同步阻止重复点击，也不接受草稿修改", async () => {
    const request = deferred<{ ok: boolean; ticketId: string; ticketNo: string }>();
    const api = services({ send: vi.fn(() => request.promise) });
    const core = createFeedbackController(api, () => "request-001");
    await core.open("account-a");
    core.updateDraft("浮球拖不动");
    const pending = core.send();
    void core.send();
    core.updateDraft("不能覆盖在途草稿");
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(core.getState().sending).toBe(true);
    expect(core.getState().draft).toBe("浮球拖不动");
    request.resolve({ ok: true, ticketId: "ticket-1", ticketNo: "TD-0001" });
    await pending;
    expect(core.getState().sending).toBe(false);
  });

  it("成功确认后清草稿并显示用户消息与回复", async () => {
    const saved = { ...ticket("浮球拖不动"), messages: [
      ...ticket("浮球拖不动").messages,
      { id: "reply", senderType: "admin" as const, body: "已记录，我们正在检查。", createdAt: "2026-10-08T10:01:00Z" },
    ] };
    const core = createFeedbackController(services({ get: vi.fn(async () => saved) }), () => "request-001");
    await core.open("account-a");
    core.updateDraft("浮球拖不动");
    await core.send();
    expect(core.getState().draft).toBe("");
    expect(core.getState().receipt).toBe("已发送");
    expect(core.getState().tickets[0]?.messages.map(message => message.body)).toEqual(["浮球拖不动", "已记录，我们正在检查。"]);
  });

  it("已确认发送后的聊天读取失败保留确认和本条消息，不提示发送失败", async () => {
    const core = createFeedbackController(services({ get: vi.fn(async () => { throw new Error("offline"); }) }), () => "request-001");
    await core.open("account-a");
    core.updateDraft("我想反馈一个问题");
    await core.send();
    expect(core.getState().draft).toBe("");
    expect(core.getState().sendError).toBeNull();
    expect(core.getState().loadError).toBe("已发送，暂未刷新");
    expect(core.getState().tickets[0]?.messages[0]?.body).toBe("我想反馈一个问题");
  });

  it("刷新失败仍保留已有记录", async () => {
    const old = ticket();
    const list = vi.fn().mockResolvedValueOnce([old]).mockRejectedValueOnce(new Error("offline"));
    const core = createFeedbackController(services({ list }), () => "request-001");
    await core.open("account-a");
    await core.refresh();
    expect(core.getState().tickets[0]?.messages[0]?.body).toBe("之前的反馈");
    expect(core.getState().loadError).toBe("暂时无法读取反馈");
  });

  it.each([
    "请先登录 PomeTodo", "登录已失效，请重新登录", "登录账号已改变，请重新打开反馈中心",
    "操作过于频繁，请稍后重试", "无法连接官方服务，请检查网络", "官方服务响应超时，请稍后重试",
    "官方服务暂不可用，请稍后再试", "请求未被接受，请核对后重试", "截图空间已满，请先发送文字反馈",
  ])("仅展示原生固定友好错误：%s", async message => {
    const core = createFeedbackController(services({ send: async () => { throw new Error(message); } }), () => "request-001");
    await core.open("account-a");
    core.updateDraft("反馈一个现象");
    await core.send();
    expect(core.getState().sendError).toBe(message);
    expect(core.getState().draft).toBe("反馈一个现象");
  });

  it("关闭后晚到的读取不写入状态", async () => {
    const list = deferred<FeedbackTicket[]>();
    const core = createFeedbackController(services({ list: () => list.promise }), () => "request-001");
    const load = core.open("account-a");
    core.close();
    list.resolve([ticket()]);
    await load;
    expect(core.getState().tickets).toEqual([]);
  });

  it("切账号时旧读取不能覆盖新账号记录", async () => {
    const first = deferred<FeedbackTicket[]>();
    const fresh = ticket("新账号的反馈", "ticket-2");
    const api = services({ list: vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue([fresh]), get: vi.fn(async (id: string) => id === fresh.id ? fresh : ticket()) });
    const core = createFeedbackController(api, () => "request-001");
    const oldLoad = core.open("account-a");
    await core.open("account-b");
    first.resolve([ticket()]);
    await oldLoad;
    expect(core.getState().tickets[0]?.messages[0]?.body).toBe("新账号的反馈");
  });

  it("同账号关闭重开仍保护在途请求，确认后正常清草稿", async () => {
    const request = deferred<{ ok: boolean; ticketId: string; ticketNo: string }>();
    const api = services({ send: vi.fn(() => request.promise) });
    const core = createFeedbackController(api, () => "request-001");
    await core.open("account-a");
    core.updateDraft("正在发送的反馈");
    const oldSend = core.send();
    core.close();
    await core.open("account-a");
    expect(core.getState().sending).toBe(true);
    void core.send();
    expect(api.send).toHaveBeenCalledTimes(1);
    request.resolve({ ok: true, ticketId: "ticket-1", ticketNo: "TD-0001" });
    await oldSend;
    await Promise.resolve();
    expect(core.getState().draft).toBe("");
  });

  it("切账号时旧发送的结果不会清掉新账号草稿或写入记录", async () => {
    const request = deferred<{ ok: boolean; ticketId: string; ticketNo: string }>();
    const api = services({ send: vi.fn(() => request.promise) });
    const core = createFeedbackController(api, () => "request-001");
    await core.open("account-a");
    core.updateDraft("旧账号的反馈");
    const oldSend = core.send();
    await core.open("account-b");
    core.updateDraft("新账号的草稿");
    request.resolve({ ok: true, ticketId: "ticket-1", ticketNo: "TD-0001" });
    await oldSend;
    expect(core.getState().draft).toBe("新账号的草稿");
    expect(core.getState().tickets).toEqual([]);
    expect(core.getState().sending).toBe(false);
  });

  it("诊断默认勾选，打开不发送；主动发送后下一条仍保持勾选", async () => {
    const api = services();
    const core = createFeedbackController(api, () => "request-001");
    await core.open("account-a");
    expect(core.getState().includeDiagnostics).toBe(true);
    expect(api.send).not.toHaveBeenCalled();
    await core.send();
    expect(api.send).toHaveBeenCalledWith({ requestId: "request-001", message: "", includeDiagnostics: true });
    expect(core.getState().includeDiagnostics).toBe(true);
  });

  it("取消诊断后成功发送和同账号重开都保留选择，换账号使用新默认", async () => {
    const api = services();
    const core = createFeedbackController(api, () => "request-001");
    await core.open("account-a");
    core.setIncludeDiagnostics(false);
    core.updateDraft("只发反馈文字");
    await core.send();
    expect(vi.mocked(api.send).mock.calls[0]?.[0].includeDiagnostics).toBe(false);
    expect(core.getState().includeDiagnostics).toBe(false);
    core.close(); await core.open("account-a");
    expect(core.getState().includeDiagnostics).toBe(false);
    await core.send();
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(core.getState().sendError).toBe("请填写反馈或勾选附带诊断。");
    await core.open("account-b");
    expect(core.getState().includeDiagnostics).toBe(true);
  });

  it("诊断菜单对应的选项真实影响提交，失败保留同意与图文重试快照", async () => {
    const api = services({ send: vi.fn().mockRejectedValue(new Error("unavailable")) });
    const image: PreparedFeedbackImage = { id: "image-1", dataBase64: "png-fixture", width: 100, height: 80, byteLength: 100 };
    const core = createFeedbackController(api, () => "request-001", async () => image);
    await core.open("account-a");
    core.updateDraft("反馈一个问题");
    await core.addImages([new Blob(["fixture"])]);
    await core.send();
    expect(vi.mocked(api.send).mock.calls[0]?.[0].includeDiagnostics).toBe(true);
    core.setIncludeDiagnostics(false);
    await core.send();
    expect(vi.mocked(api.send).mock.calls[1]?.[0].includeDiagnostics).toBe(false);
    expect(core.getState().includeDiagnostics).toBe(false);
    await core.send();
    expect(vi.mocked(api.send).mock.calls[2]?.[0]).toEqual(vi.mocked(api.send).mock.calls[1]?.[0]);
    expect(core.getState().draft).toBe("反馈一个问题");
    expect(core.getState().images).toEqual([image]);
    expect(vi.mocked(api.send).mock.calls[2]?.[0].attachments).toEqual([{ dataBase64: "png-fixture" }]);
  });

  it.each(["网址 https://example.invalid", "<b>内容</b>", "[链接](example.invalid)", "a".repeat(501)])("拒绝不受支持的文本且不泄露服务端内容：%s", async message => {
    const api = services();
    const core = createFeedbackController(api, () => "request-001");
    await core.open("account-a");
    core.updateDraft(message);
    await core.send();
    expect(api.send).not.toHaveBeenCalled();
    expect(core.getState().sendError).toBeTruthy();
    expect(core.getState().draft).toBe(message);
  });

  it("未登录只显示登录说明，不读取记录或发送", async () => {
    const api = services();
    const core = createFeedbackController(api, () => "request-001");
    await core.open("");
    await core.send();
    expect(api.list).not.toHaveBeenCalled();
    expect(api.send).not.toHaveBeenCalled();
  });
});

describe("反馈窗口结构", () => {
  it("工作台明确采用大窗模式，快捷面板维持紧凑模式", () => {
    const props = { services: services(), accountKey: "account-a", onClose() {}, open: true };
    expect(renderToStaticMarkup(<FeedbackDialog {...props} displayMode="workbench" />)).toContain('class="pometodo-feedback-dialog is-workbench"');
    expect(renderToStaticMarkup(<FeedbackDialog {...props} displayMode="quick" />)).not.toContain('is-workbench');
  });
  it("闭合时不渲染；打开复用精简聊天布局，诊断入口收进更多菜单", () => {
    const props = { services: services(), accountKey: "account-a", onClose() {} };
    expect(renderToStaticMarkup(<FeedbackDialog {...props} open={false} />)).toBe("");
    const html = renderToStaticMarkup(<FeedbackDialog {...props} open />);
    expect(html).toContain("反馈中心");
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain("暂无反馈记录");
    expect(html).toContain('aria-label="反馈消息"');
    expect(html).toContain('aria-label="发送反馈"');
    expect(html).toContain('title="发送反馈"');
    expect(html).toContain('aria-label="更多操作"');
    expect(html).not.toContain('class="pometodo-feedback-consent"');
    expect(html).not.toContain('class="pometodo-feedback-privacy"');
    expect(html).toContain('placeholder="反馈或建议…"');
    expect(html).toContain('aria-label="添加截图"');
    expect(html).not.toContain("可不填");
    expect(html).not.toContain('class="pometodo-feedback-hint"');
    expect(html).not.toContain('class="pometodo-feedback-count"');
    expect(html).not.toContain("PomeType");
  });
});

describe("反馈截图草稿", () => {
  const picture = (id: string): PreparedFeedbackImage => ({ id, dataBase64: `png-${id}`, width: 100, height: 80, byteLength: 100 });
  const prepare = vi.fn(async (_blob: Blob) => picture("image-1"));

  it("仅截图可发送，发送失败保留图文和不可变的完整请求用于重试", async () => {
    const saved = ticket("截图反馈");
    const send = vi.fn().mockRejectedValueOnce(new Error("receipt-lost")).mockResolvedValue({ ok: true, ticketId: saved.id, ticketNo: saved.ticketNo });
    const core = createFeedbackController(services({ send, list: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([saved]) }), () => "request-001", prepare);
    await core.open("account-a");
    core.setIncludeDiagnostics(false);
    await core.addImages([new Blob(["fixture"])]);
    await core.send();
    expect(core.getState().images).toEqual([picture("image-1")]);
    expect(send.mock.calls[0]?.[0].attachments).toEqual([{ dataBase64: "png-image-1" }]);
    core.close();
    await core.open("account-a");
    await core.send();
    expect(send.mock.calls[1]?.[0]).toEqual(send.mock.calls[0]?.[0]);
    expect(core.getState().images).toEqual([]);
  });

  it("最多三张，超量短提示且已有截图不丢失；删除后可继续添加", async () => {
    let number = 0;
    const core = createFeedbackController(services(), () => "request-001", async () => picture(`image-${++number}`));
    await core.open("account-a");
    await core.addImages([new Blob(), new Blob(), new Blob()]);
    await core.addImages([new Blob()]);
    expect(core.getState().images).toHaveLength(3);
    expect(core.getState().imageError).toBe("最多添加 3 张截图");
    core.removeImage("image-2");
    await core.addImages([new Blob()]);
    expect(core.getState().images.map(image => image.id)).toEqual(["image-1", "image-3", "image-4"]);
  });

  it("图片处理与发送中禁止增删、重复处理和提交", async () => {
    const image = deferred<PreparedFeedbackImage>();
    const request = deferred<{ ok: boolean; ticketId: string; ticketNo: string }>();
    const api = services({ send: vi.fn(() => request.promise) });
    const encode = vi.fn(() => image.promise);
    const core = createFeedbackController(api, () => "request-001", encode);
    await core.open("account-a");
    const adding = core.addImages([new Blob()]);
    void core.addImages([new Blob()]);
    await core.send();
    expect(api.send).not.toHaveBeenCalled();
    expect(encode).toHaveBeenCalledTimes(1);
    image.resolve(picture("image-1"));
    await adding;
    const sending = core.send();
    core.removeImage("image-1");
    await core.addImages([new Blob()]);
    expect(core.getState().images).toHaveLength(1);
    expect(encode).toHaveBeenCalledTimes(1);
    request.resolve({ ok: true, ticketId: "ticket-1", ticketNo: "TD-0001" });
    await sending;
  });

  it("关闭/切账号后晚到的图片处理不写入新草稿", async () => {
    const image = deferred<PreparedFeedbackImage>();
    const core = createFeedbackController(services(), () => "request-001", () => image.promise);
    await core.open("account-a");
    const adding = core.addImages([new Blob()]);
    core.close();
    await core.open("account-b");
    image.resolve(picture("old-image"));
    await adding;
    expect(core.getState().images).toEqual([]);
    expect(core.getState().preparingImages).toBe(false);
  });
});

describe("历史截图有界读取", () => {
  it("最多两个并发，同图复用请求与缓存，缓存最多六张", async () => {
    const requests: ReturnType<typeof deferred<{ mimeType: "image/png"; dataBase64: string }>>[] = [];
    const api = services({ getAttachment: vi.fn(() => { const request = deferred<{ mimeType: "image/png"; dataBase64: string }>(); requests.push(request); return request.promise; }) });
    const loader = createFeedbackImageLoader(api);
    const loads = Array.from({ length: 7 }, (_, index) => loader.load("ticket-1", `image-${index}`));
    const duplicate = loader.load("ticket-1", "image-0");
    expect(api.getAttachment).toHaveBeenCalledTimes(2);
    for (let index = 0; index < 7; index++) {
      requests[index]!.resolve({ mimeType: "image/png", dataBase64: "iVBORw0KGgo=" });
      await loads[index];
    }
    expect(await duplicate).toBe("data:image/png;base64,iVBORw0KGgo=");
    await loader.load("ticket-1", "image-6");
    expect(api.getAttachment).toHaveBeenCalledTimes(7);
    const evicted = loader.load("ticket-1", "image-0");
    expect(api.getAttachment).toHaveBeenCalledTimes(8);
    requests[7]!.resolve({ mimeType: "image/png", dataBase64: "iVBORw0KGgo=" });
    await evicted;
  });

  it("离屏取消排队读取；关闭清缓存，晚到结果不能写入后续会话", async () => {
    const first = deferred<{ mimeType: "image/png"; dataBase64: string }>();
    const api = services({ getAttachment: vi.fn(() => first.promise) });
    const loader = createFeedbackImageLoader(api);
    const firstLoad = loader.load("ticket-1", "image-1");
    const secondLoad = loader.load("ticket-1", "image-2");
    const abort = new AbortController();
    const queued = loader.load("ticket-1", "image-3", abort.signal);
    const cancelled = expect(queued).rejects.toThrow();
    abort.abort();
    await cancelled;
    const stale = Promise.all([expect(firstLoad).rejects.toThrow(), expect(secondLoad).rejects.toThrow()]);
    loader.reset();
    first.resolve({ mimeType: "image/png", dataBase64: "iVBORw0KGgo=" });
    await stale;
    expect(api.getAttachment).toHaveBeenCalledTimes(2);
    await loader.load("ticket-1", "image-1");
    expect(api.getAttachment).toHaveBeenCalledTimes(3);
  });
});
