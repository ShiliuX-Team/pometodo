/** Read the rendered shortcut group, so CSS container rules stay the source of visibility. */
export function readEditorDateOverflow(row: HTMLElement | null, count: number, summaryShown: boolean): number[] {
  const indices = Array.from({ length: count }, (_, index) => index);
  // The summary replaces the whole group; none of its shortcuts remain on the main row.
  if (summaryShown) return indices;
  if (!row?.getClientRects().length) return [];
  const group = row.querySelector<HTMLElement>(".quick-date-shortcuts");
  if (!group?.getClientRects().length) return [];
  const bounds = group.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) return [];
  const visible = new Set<number>();
  for (const button of group.querySelectorAll<HTMLElement>("[data-quick-date-index]")) {
    const index = Number(button.dataset.quickDateIndex);
    if (!Number.isInteger(index) || index < 0 || index >= count || !button.getClientRects().length) continue;
    const visibility = button.ownerDocument.defaultView?.getComputedStyle(button).visibility;
    if (visibility === "hidden" || visibility === "collapse") continue;
    const rect = button.getBoundingClientRect();
    // The group clips overflow. Partially clipped buttons also need a usable calendar entry.
    if (rect.width > 0 && rect.height > 0 && rect.left >= bounds.left - .5 && rect.right <= bounds.right + .5
      && rect.top >= bounds.top - .5 && rect.bottom <= bounds.bottom + .5) visible.add(index);
  }
  return indices.filter(index => !visible.has(index));
}
