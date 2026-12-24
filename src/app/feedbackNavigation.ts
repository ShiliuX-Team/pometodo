/** 有新回复时一步进入反馈；没有新回复仍打开普通设置。 */
export function feedbackSettingsTarget(hasUnread: boolean): "feedback" | null {
  return hasUnread ? "feedback" : null;
}
