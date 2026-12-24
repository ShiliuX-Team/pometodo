/** 用户主动选择的截图与文字一起发送；技术诊断由原生白名单生成。 */
export interface FeedbackImageInput { dataBase64: string }
export interface FeedbackAttachment { id: string; width: number; height: number; byteLength: number }
export interface FeedbackAttachmentData { mimeType: "image/png"; dataBase64: string }
export interface FeedbackMessage {
  id: string;
  senderType: "user" | "admin";
  body: string;
  appVersion?: string | null;
  createdAt: string;
  attachments?: FeedbackAttachment[];
}
export interface FeedbackTicketSummary {
  id: string;
  ticketNo: string;
  status: "waiting_admin" | "waiting_user" | "resolved" | "closed";
  lastMessageAt: string;
  unreadCount?: number;
  preview?: string;
}
export interface FeedbackTicket extends FeedbackTicketSummary { messages: FeedbackMessage[] }
export interface FeedbackDraft {
  requestId: string;
  message: string;
  ticketId?: string;
  includeDiagnostics: boolean;
  attachments?: FeedbackImageInput[];
}
export interface FeedbackReceipt { ok: boolean; ticketId: string; ticketNo: string }
export interface FeedbackUnreadSnapshot { unreadCount: number; latestUnreadMessageId: string | null; latestReplyAt: string | null }
export interface FeedbackServices {
  list(): Promise<FeedbackTicketSummary[]>;
  get(ticketId: string): Promise<FeedbackTicket>;
  markRead(ticketId: string, messageId: string): Promise<void>;
  send(input: FeedbackDraft): Promise<FeedbackReceipt>;
  getAttachment(ticketId: string, attachmentId: string): Promise<FeedbackAttachmentData>;
}
