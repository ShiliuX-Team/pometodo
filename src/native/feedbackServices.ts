import type { FeedbackServices, FeedbackUnreadSnapshot } from "../contracts/feedback";
import { recordClientDiagnostics } from "../app/clientDiagnostics";
import { nativeError, type InvokeCommand } from "./todoServices";

/** 只传用户文字和诊断同意；诊断报告及凭据始终留在原生边界。 */
export function createFeedbackServices(invoke: InvokeCommand, accountId = ""): FeedbackServices & { unread(): Promise<FeedbackUnreadSnapshot> } {
  async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    try { return await invoke<T>(command, { accountId, ...args }); }
    catch (error) { throw nativeError(error); }
  }
  return {
    unread: () => call("pometodo_feedback_unread"),
    list: () => call("pometodo_feedback_list"),
    get: ticketId => call("pometodo_feedback_get", { ticketId }),
    getAttachment: (ticketId, attachmentId) => call("pometodo_feedback_attachment", { ticketId, attachmentId }),
    markRead: (ticketId, messageId) => call("pometodo_feedback_read", { ticketId, messageId }),
    send: async input => {
      if (input.includeDiagnostics) {
        try { await recordClientDiagnostics(invoke, "manual-export"); }
        catch (error) { throw nativeError(error); }
      }
      return call("pometodo_feedback_send", { input });
    },
  };
}
