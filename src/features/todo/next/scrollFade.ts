/**
 * 顶部渐隐：按真实滚动距离写 --scroll-fade-top（0～44px）。
 * 普通任务列表由独立边缘层读取变量，其他滚动区沿用 mask。
 *
 * 为什么不用 CSS 滚动驱动动画（animation-timeline: scroll()）：容器一旦不再可滚动
 * （例如从长列表切到只有两条的标签页），时间线失效，Chromium 会把渐隐停在最后的值上，
 * 第一张卡片被一直盖住（2026-10-06 作者实测复现：scrollTop=0 时渐隐仍是 44px）。
 * 这里直接以滚动位置为准：滚动位置是 0，渐隐就是 0；内容变短被浏览器拉回顶部时也会触发 scroll。
 *
 * 全局只装一次、捕获阶段监听所有滚动，不需要每个列表各写一份。
 */
const FADE_MAX_PX = 44;
let installed = false;

export function updateScrollFadeTop(element: HTMLElement): void {
  const value = `${Math.min(Math.max(element.scrollTop, 0), FADE_MAX_PX)}px`;
  if (element.style.getPropertyValue("--scroll-fade-top") !== value) {
    element.style.setProperty("--scroll-fade-top", value);
  }
  const frame = element.parentElement;
  if (frame?.classList.contains("task-list-frame") && frame.style.getPropertyValue("--scroll-fade-top") !== value) {
    frame.style.setProperty("--scroll-fade-top", value);
  }
}

export function installScrollFadeTop(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("scroll", (event) => {
    if (event.target instanceof HTMLElement) updateScrollFadeTop(event.target);
  }, { capture: true, passive: true });
}

installScrollFadeTop();
