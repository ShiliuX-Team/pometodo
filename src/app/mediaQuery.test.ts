import { describe, expect, it, vi } from "vitest";
import { listenMediaQuery } from "./mediaQuery";

describe("旧 WebKit 媒体查询监听兼容", () => {
  it("优先使用现代事件 API，并能解除监听", () => {
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    const media = { addEventListener, removeEventListener } as unknown as MediaQueryList;
    const listener = vi.fn();

    const stop = listenMediaQuery(media, listener);
    stop();

    expect(addEventListener).toHaveBeenCalledWith("change", listener);
    expect(removeEventListener).toHaveBeenCalledWith("change", listener);
  });

  it("Safari 11 使用 addListener/removeListener 回退", () => {
    const addListener = vi.fn();
    const removeListener = vi.fn();
    const media = { addListener, removeListener } as unknown as MediaQueryList;
    const listener = vi.fn();

    const stop = listenMediaQuery(media, listener);
    stop();

    expect(addListener).toHaveBeenCalledWith(listener);
    expect(removeListener).toHaveBeenCalledWith(listener);
  });
});
