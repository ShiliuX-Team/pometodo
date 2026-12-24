const TODO_WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

/** 标题栏日期只保留当前日历定位所需信息，完整日期放在 title 中。 */
export function formatTodoHeaderDate(date: Date): string {
  return `${date.getMonth() + 1}月${date.getDate()}日 ${TODO_WEEKDAYS[date.getDay()]}`;
}
