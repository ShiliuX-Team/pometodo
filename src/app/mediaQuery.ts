type LegacyMediaQueryList = MediaQueryList & {
  addListener?: (listener: () => void) => void;
  removeListener?: (listener: () => void) => void;
};

/** Safari 11 仍使用 MediaQueryList.addListener，现代浏览器使用 addEventListener。 */
export function listenMediaQuery(media: MediaQueryList, listener: () => void): () => void {
  const target = media as LegacyMediaQueryList;
  if (typeof target.addEventListener === "function") {
    target.addEventListener("change", listener);
    return () => target.removeEventListener?.("change", listener);
  }
  target.addListener?.(listener);
  return () => target.removeListener?.(listener);
}
