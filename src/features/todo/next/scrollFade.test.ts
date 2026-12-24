import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { updateScrollFadeTop } from "./scrollFade";

function fakeScroller(scrollTop: number) {
  const props = new Map<string, string>();
  return {
    scrollTop,
    style: {
      getPropertyValue: (name: string) => props.get(name) ?? "",
      setProperty: (name: string, value: string) => { props.set(name, value); },
    },
    props,
  };
}

describe("顶部渐隐按真实滚动位置写入（2026-10-06）", () => {
  it("滚动位置 0 时渐隐为 0，滚得越远越满，最多 44px", () => {
    for (const [scrollTop, expected] of [[0, "0px"], [20, "20px"], [44, "44px"], [300, "44px"]] as const) {
      const element = fakeScroller(scrollTop);
      updateScrollFadeTop(element as unknown as HTMLElement);
      expect(element.props.get("--scroll-fade-top")).toBe(expected);
    }
  });

  it("独立边缘层随真实列表滚动更新，内容缩短回顶时清掉顶部渐隐", () => {
    const frame = fakeScroller(0);
    const element = Object.assign(fakeScroller(30), {
      parentElement: Object.assign(frame, { classList: { contains: (name: string) => name === "task-list-frame" } }),
    });
    updateScrollFadeTop(element as unknown as HTMLElement);
    expect(frame.props.get("--scroll-fade-top")).toBe("30px");
    element.scrollTop = 0;
    updateScrollFadeTop(element as unknown as HTMLElement);
    expect(frame.props.get("--scroll-fade-top")).toBe("0px");
  });

  it("不再用 CSS 滚动驱动动画：容器变得不可滚动时它会卡在 44px 盖住首条卡片", () => {
    const css = readFileSync(new URL("./workspace-extra.css", import.meta.url), "utf8");
    expect(css).not.toMatch(/animation-timeline\s*:/);
    expect(css).toContain("var(--scroll-fade-top, 0px)");
  });
});
