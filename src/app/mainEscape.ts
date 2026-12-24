/** Window bubble fallback: dialogs and React/document handlers get first refusal. */
export function installMainEscape(target: EventTarget, blocked: () => boolean, hide: () => void) {
  const heldEscape = (raw: Event) => {
    const event = raw as KeyboardEvent;
    // Let the IME perform its native cancellation without dismissing UI layers.
    if (event.key === "Escape" && (event.isComposing || event.keyCode === 229)) {
      event.stopImmediatePropagation();
      return;
    }
    // One physical press must not dismiss several layers as keydown repeats.
    if (event.key === "Escape" && event.repeat && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  const fallback = (raw: Event) => {
    const event = raw as KeyboardEvent;
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || blocked()) return;
    event.preventDefault();
    hide();
  };
  target.addEventListener("keydown", heldEscape, true);
  target.addEventListener("keydown", fallback);
  return () => {
    target.removeEventListener("keydown", heldEscape, true);
    target.removeEventListener("keydown", fallback);
  };
}
