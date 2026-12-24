import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFeedbackServices } from "./feedbackServices";
import type { InvokeCommand } from "./todoServices";

describe("反馈原生边界", () => {
  it("未读检查只使用当前账号与专用命令", async () => {
    const result = { unreadCount: 1, latestUnreadMessageId: "reply-1", latestReplyAt: "2026-10-08T10:00:00Z" };
    const invoke = vi.fn(async () => result) as unknown as InvokeCommand;
    expect(await createFeedbackServices(invoke, "fixture-account").unread()).toEqual(result);
    expect(invoke).toHaveBeenCalledWith("pometodo_feedback_unread", { accountId: "fixture-account" });
  });
  beforeEach(() => {
    const root = { parentElement: null };
    vi.stubGlobal("document", { documentElement: root, querySelector: () => null });
    vi.stubGlobal("window", { devicePixelRatio: 1, innerWidth: 400, innerHeight: 700 });
    vi.stubGlobal("getComputedStyle", () => ({ fontFamily: "system-ui", fontSize: "15px", fontWeight: "500", lineHeight: "21px", opacity: "1", getPropertyValue: () => "1" }));
  });
  afterEach(() => vi.unstubAllGlobals());
  it("按所属工单读取截图，不把凭据放进图片地址", async () => {
    const invoke = vi.fn(async () => ({ mimeType: "image/png", dataBase64: "fixture" })) as unknown as InvokeCommand;
    const service = createFeedbackServices(invoke, "fixture-account");
    expect(await service.getAttachment("ticket-1", "image-1")).toEqual({ mimeType: "image/png", dataBase64: "fixture" });
    expect(invoke).toHaveBeenCalledWith("pometodo_feedback_attachment", { accountId: "fixture-account", ticketId: "ticket-1", attachmentId: "image-1" });
  });
  it("浏览和纯文字反馈不采集诊断，不接受任意 JSON", async () => {
    const invoke = vi.fn(async () => undefined) as unknown as InvokeCommand;
    const service = createFeedbackServices(invoke, "fixture-account");
    await service.list();
    await service.get("ticket-1");
    await service.markRead("ticket-1", "message-1");
    await service.send({ requestId: "feedback-test-001", message: "字体有点糊", includeDiagnostics: false });
    expect(invoke).toHaveBeenCalledTimes(4);
    expect(invoke).toHaveBeenLastCalledWith("pometodo_feedback_send", { accountId: "fixture-account", input: { requestId: "feedback-test-001", message: "字体有点糊", includeDiagnostics: false } });
  });
  it("同意后先记录本次技术样本，再发送原生白名单快照", async () => {
    const calls: string[] = [];
    const invoke: InvokeCommand = async <T>(command: string) => { calls.push(command); return undefined as T; };
    await createFeedbackServices(invoke).send({ requestId: "feedback-test-002", message: "", includeDiagnostics: true });
    expect(calls).toEqual(["pometodo_diagnostics_record_client", "pometodo_feedback_send"]);
  });
  it("采样失败不冒充已附带诊断，字符串异常转成可读 Error", async () => {
    const invoke = vi.fn(async () => { throw "诊断暂不可用"; }) as unknown as InvokeCommand;
    await expect(createFeedbackServices(invoke).send({ requestId: "feedback-test-003", message: "", includeDiagnostics: true })).rejects.toThrow("诊断暂不可用");
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
