import { describe, expect, it } from "vitest";
import { createFloatingFeedbackState, type FloatingFeedbackContext, type FloatingFeedbackEvent } from "./floatingFeedback";

const idle: FloatingFeedbackContext = { enabled: true, skin: "xiaomo", docked: "left", hidden: true, busy: false };
const event = (id = "reply-1", accountKey = "account-a", notify = true): FloatingFeedbackEvent => ({
  accountKey, notify, snapshot: { unreadCount: 1, latestUnreadMessageId: id, latestReplyAt: "2026-10-08T12:00:00Z" },
});

describe("小沫反馈新回复提醒", () => {
  it.each(["left", "right"] as const)("%s 贴边隐藏时可提醒，同一回复只一次", docked => {
    const state = createFloatingFeedbackState();
    const first = state.receive(event(), { ...idle, docked });
    expect(first.show?.accountKey).toBe("account-a");
    expect(state.accountForClick(first.show!.key)).toBe("account-a");
    expect(state.receive(event(), { ...idle, docked }).show).toBeNull();
    state.release(first.show!.key);
    expect(state.accountForClick(first.show!.key)).toBeNull();
    expect(state.receive(event(), idle).show).toBeNull();
  });

  it.each([
    { docked: null, hidden: false },
    { docked: "left" as const, hidden: false },
    { docked: "right" as const, hidden: false },
  ])("空闲小沫已在桌面或探出时也显示新回复：%j", position => {
    const state = createFloatingFeedbackState();
    const first = state.receive(event(), { ...idle, ...position });
    expect(first.show?.accountKey).toBe("account-a");
    expect(state.accountForClick(first.show!.key)).toBe("account-a");
    expect(state.receive(event(), { ...idle, ...position }).show).toBeNull();
  });

  it.each([
    { skin: "classic" as const }, { enabled: false }, { busy: true },
  ])("经典、关闭话语或忙碌不显示，也不补队列：%j", change => {
    const state = createFloatingFeedbackState();
    expect(state.receive(event(), { ...idle, ...change }).show).toBeNull();
    expect(state.receive(event(), idle).show).toBeNull();
  });

  it("初始同步无notify不开口；清零或换账号使旧气泡失效", () => {
    const state = createFloatingFeedbackState();
    expect(state.receive(event("reply-1", "account-a", false), idle).show).toBeNull();
    const first = state.receive(event(), idle).show!;
    const read = state.receive({ accountKey: "account-a", notify: false, snapshot: { unreadCount: 0, latestUnreadMessageId: null, latestReplyAt: null } }, idle);
    expect(read.dismiss?.key).toBe(first.key);
    expect(state.accountForClick(first.key)).toBeNull();
    const next = state.receive(event("reply-2"), idle).show!;
    const logout = state.receive({ accountKey: "", notify: false, snapshot: { unreadCount: 0, latestUnreadMessageId: null, latestReplyAt: null } }, idle);
    expect(logout.dismiss?.key).toBe(next.key);
    expect(state.accountForClick(next.key)).toBeNull();
    const other = state.receive(event("reply-1", "account-b"), idle).show!;
    expect(state.accountForClick(other.key)).toBe("account-b");
  });

  it("旧回复重放不能撤掉新提示；清理其他owner不影响当前反馈", () => {
    const state = createFloatingFeedbackState();
    state.receive(event(), idle);
    const newer = event("reply-2"); newer.snapshot.latestReplyAt = "2026-10-08T12:01:00Z";
    const second = state.receive(newer, idle).show!;
    expect(state.receive(event(), idle)).toEqual({ show: null, dismiss: null });
    state.release("other-speech");
    expect(state.accountForClick(second.key)).toBe("account-a");
  });

  it("新回复读掉后，只剩较早未读的权威同步也必须撤回新提示", () => {
    const state = createFloatingFeedbackState();
    state.receive(event(), idle);
    const newer = event("reply-2"); newer.snapshot.latestReplyAt = "2026-10-08T12:01:00Z";
    const second = state.receive(newer, idle).show!;
    const remaining = event("reply-1", "account-a", false);
    expect(state.receive(remaining, idle).dismiss?.key).toBe(second.key);
    expect(state.accountForClick(second.key)).toBeNull();
    expect(state.receive(newer, idle).show).toBeNull();
  });

  it("相同时间戳 A→B→A 重播只保留 B，处理过的 A 不补播", () => {
    const state = createFloatingFeedbackState();
    state.receive(event("a"), idle);
    const second = state.receive(event("b"), idle).show!;
    expect(state.receive(event("a"), idle)).toEqual({ show: null, dismiss: null });
    expect(state.accountForClick(second.key)).toBe("account-a");
  });
});
