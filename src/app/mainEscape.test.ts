import { describe, expect, it, vi } from "vitest";
import { installMainEscape } from "./mainEscape";

function key(patch: Record<string, unknown> = {}) {
  return Object.assign(new Event("keydown", { cancelable: true }), {
    key: "Escape", repeat: false, isComposing: false, keyCode: 27,
    altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...patch,
  });
}

describe("main window Escape fallback", () => {
  it("minimizes once, consumes the event, and removes both listeners on disposal", () => {
    const target = new EventTarget(), minimize = vi.fn();
    const dispose = installMainEscape(target, () => false, minimize);
    const event = key(); target.dispatchEvent(event);
    expect(minimize).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
    dispose(); target.dispatchEvent(key());
    expect(minimize).toHaveBeenCalledTimes(1);
  });
  it("lets an inner layer consume the first Escape before minimizing on a new press", () => {
    const target = new EventTarget(), minimize = vi.fn();
    const inner = (event: Event) => event.preventDefault();
    target.addEventListener("keydown", inner);
    installMainEscape(target, () => false, minimize);
    target.dispatchEvent(key()); expect(minimize).not.toHaveBeenCalled();
    target.removeEventListener("keydown", inner);
    target.dispatchEvent(key()); expect(minimize).toHaveBeenCalledTimes(1);
  });
  it.each([{ isComposing: true }, { keyCode: 229 }, { repeat: true },
    { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { metaKey: true }, { key: "Enter" }])(
    "ignores composition, held or modified keys: %j", patch => {
      const target = new EventTarget(), minimize = vi.fn();
      installMainEscape(target, () => false, minimize);
      target.dispatchEvent(key(patch)); expect(minimize).not.toHaveBeenCalled();
    },
  );
  it("reads current busy/draft/frozen state when the event arrives", () => {
    const target = new EventTarget(), minimize = vi.fn(); let blocked = true;
    installMainEscape(target, () => blocked, minimize);
    target.dispatchEvent(key()); expect(minimize).not.toHaveBeenCalled();
    blocked = false; target.dispatchEvent(key()); expect(minimize).toHaveBeenCalledTimes(1);
  });
  it("runs the hold/IME guard before later window capture layers, without cancelling IME defaults", () => {
    const target = new EventTarget(), minimize = vi.fn(), layer = vi.fn((event: Event) => {
      event.preventDefault(); event.stopImmediatePropagation();
    });
    installMainEscape(target, () => false, minimize);
    target.addEventListener("keydown", layer, true);
    for (const patch of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }]) {
      const event = key(patch); target.dispatchEvent(event);
      expect(layer).not.toHaveBeenCalled();
      if (!patch.repeat) expect(event.defaultPrevented).toBe(false);
    }
    target.dispatchEvent(key()); expect(layer).toHaveBeenCalledTimes(1);
  });
});
