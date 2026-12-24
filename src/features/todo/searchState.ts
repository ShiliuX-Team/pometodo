/** 搜索入口只处理页面级快捷键，不触碰 controller 的查询与任务语义。 */
export function isTodoSearchShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "defaultPrevented" | "isComposing">): boolean {
  return !event.defaultPrevented
    && !event.isComposing
    && !event.altKey
    && !event.shiftKey
    && (event.ctrlKey || event.metaKey)
    && event.key.toLowerCase() === "f";
}

export function isTodoSearchDismissKey(event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "isComposing">): boolean {
  return !event.defaultPrevented && !event.isComposing && event.key === "Escape";
}
