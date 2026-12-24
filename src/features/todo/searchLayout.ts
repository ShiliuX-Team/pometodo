export const TODO_SEARCH_COMPACT_BREAKPOINT = 720;
export const TODO_SEARCH_COMPACT_MEDIA_QUERY = `(max-width: ${TODO_SEARCH_COMPACT_BREAKPOINT}px)`;

export function shouldCollapseTodoSearch(isCompact: boolean, query: string, isEditing = false): boolean {
  return isCompact && !isEditing && query.trim().length === 0;
}
