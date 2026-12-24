import type { FloatingBallSkin } from "../contracts/settings";

export interface FloatingFeedbackEvent {
  accountKey: string;
  snapshot: { unreadCount: number; latestUnreadMessageId: string | null; latestReplyAt: string | null };
  notify: boolean;
}
export interface FloatingFeedbackContext {
  enabled: boolean;
  skin: FloatingBallSkin;
  docked: "left" | "right" | "top" | null;
  hidden: boolean;
  busy: boolean;
}
export interface FloatingFeedbackNotice { key: string; accountKey: string; messageId: string }
interface FeedbackDecision { show: FloatingFeedbackNotice | null; dismiss: FloatingFeedbackNotice | null }

export function createFloatingFeedbackState() {
  let current: FloatingFeedbackEvent | null = null;
  let active: FloatingFeedbackNotice | null = null;
  const handled = new Set<string>();
  return {
    receive(event: FloatingFeedbackEvent, context: FloatingFeedbackContext): FeedbackDecision {
      const decision: FeedbackDecision = { show: null, dismiss: null };
      const messageId = event.snapshot.latestUnreadMessageId;
      const key = JSON.stringify([event.accountKey, messageId]);
      if (event.notify && current?.accountKey === event.accountKey && messageId && event.snapshot.unreadCount > 0) {
        const before = current.snapshot.latestReplyAt;
        const after = event.snapshot.latestReplyAt;
        if ((before && after && Date.parse(after) < Date.parse(before))
          || (handled.has(key) && messageId !== current.snapshot.latestUnreadMessageId)) return decision;
      }
      current = event;
      if (active && (active.accountKey !== event.accountKey || active.messageId !== messageId || event.snapshot.unreadCount <= 0)) {
        decision.dismiss = active;
        active = null;
      }
      if (!event.notify || !event.accountKey || !messageId || event.snapshot.unreadCount <= 0 || handled.has(key)) return decision;
      // Busy/disabled notices are consumed, rather than queued to interrupt later.
      handled.add(key);
      // Position only decides whether the speech presentation needs to peek out.
      if (!context.enabled || context.skin !== "xiaomo" || context.busy) return decision;
      active = { key, accountKey: event.accountKey, messageId };
      decision.show = active;
      return decision;
    },
    release(key: string) { if (active?.key === key) active = null; },
    accountForClick(key: string): string | null {
      return active?.key === key && current?.accountKey === active.accountKey
        && current.snapshot.unreadCount > 0 && current.snapshot.latestUnreadMessageId === active.messageId
        ? active.accountKey : null;
    },
  };
}
