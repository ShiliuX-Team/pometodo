import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./contextMenu.css";
import { listenMediaQuery } from "./mediaQuery";
import { applyPanelPalette } from "./appearancePalette";
import { IDLE as IDLE_POMODORO, menuLabel, readStored as readPomodoro } from "./pomodoro";

interface MenuSnapshot { id: number; floating: boolean; mainVisible: boolean; floatingEnabled: boolean; theme: string; panelPalette?: string; pinnedToDesktop: boolean }
export function ContextMenu() {
  const [menu, setMenu] = useState<MenuSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    const receive = (value: MenuSnapshot | null) => { if (active) { setMenu(current => value && current && value.id < current.id ? current : value); setError(null); } };
    const subscription = listen<MenuSnapshot>("pometodo-menu-open", event => receive(event.payload));
    void subscription.then(() => invoke<MenuSnapshot | null>("pometodo_menu_snapshot")).then(receive).catch(() => setError("菜单暂不可用"));
    return () => { active = false; void subscription.then(fn => fn()); };
  }, []);
  useLayoutEffect(() => {
    if (!menu) return;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = menu.theme === "system" ? (media.matches ? "dark" : "light") : menu.theme;
      applyPanelPalette(document.documentElement, menu.panelPalette);
    };
    apply();
    const stopMediaQuery = listenMediaQuery(media, apply);
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
      void invoke("pometodo_menu_present", { id: menu.id }).then(() => panel.current?.focus()).catch(() => setError("菜单未能显示"));
    }); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); stopMediaQuery(); };
  }, [menu]);
  async function act(action: string) {
    if (!menu) return;
    try { await invoke("pometodo_menu_action", { id: menu.id, action }); }
    catch { setError("操作未完成，请重试"); }
  }
  if (!menu) return null;
  // 所有浮球皮肤共用同一份本机计时记录，菜单可以直接算出当前操作。
  const pomodoro = menu.floating ? (readPomodoro(Date.now()) ?? IDLE_POMODORO) : null;
  return <div className="pome-context-host" onMouseDown={event => { if (event.target === event.currentTarget) void act("dismiss"); }}
    onContextMenu={event => event.preventDefault()} onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); void act("dismiss"); }
      const items = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      if (["ArrowDown", "ArrowUp", "Home", "End", "Tab"].includes(event.key)) {
        event.preventDefault();
        const index = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
          : current < 0 ? (event.key === "ArrowUp" ? items.length - 1 : 0)
          : (current + ((event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey)) ? -1 : 1) + items.length) % items.length;
        items[index]?.focus();
      }
    }}>
    <div ref={panel} tabIndex={-1} className="pome-context-panel" role="menu" aria-label={menu.floating ? "浮球菜单" : "托盘菜单"}>
      {menu.floating
        // 浮球菜单的顺序（作者 09-26 定）：**先"让它干什么"（专注那两项），再"这颗球怎么摆"（贴在桌面）**，
        // 分隔线之后才是收起和开面板。番茄钟是每天按的那颗，贴在桌面是装完就基本不碰的，
        // 让常用的排在上面。
        // 设置不在浮球菜单里——面板顶上那颗齿轮是唯一的入口，菜单里再放一颗就是第二个口。
        // 也不放"退出"：从浮球永远不该退出程序。
        ? <>
          {/* 这一项的字（开始／暂停／跳过／继续）不用问球——菜单和球读的是
              同一份本机记录，自己算得出来；按下去只递一票给球，判定全在状态机那一处。 */}
          <button role="menuitem" onClick={() => void act("pomodoro")}>
            {menuLabel(pomodoro ?? IDLE_POMODORO, Date.now())}
          </button>
          {/* 计时中不能改档（防误改），那就必须给一条出路：结束这一轮，回到能改档的空闲态。 */}
          {pomodoro && pomodoro.phase !== "idle" && (
            <button role="menuitem" onClick={() => void act("pomodoro-stop")}>退出专注</button>
          )}
          <button role="menuitem" onClick={() => void act("pin")}>{menu.pinnedToDesktop ? "退出贴在桌面" : "贴在桌面"}</button>
          <div role="separator" />
          <button role="menuitem" onClick={() => void act("floating")}>{menu.floating || menu.floatingEnabled ? "隐藏浮球" : "显示浮球"}</button>
          <button role="menuitem" onClick={() => void act("main")}>{menu.mainVisible ? "隐藏面板" : "打开面板"}</button>
        </>
        // 托盘菜单：两处共用的那一句「打开面板／隐藏面板」保持同字，顺序按托盘自己的用法。
        : <>
          <button role="menuitem" onClick={() => void act("main")}>{menu.mainVisible ? "隐藏面板" : "打开面板"}</button>
          <button role="menuitem" onClick={() => void act("floating")}>{menu.floating || menu.floatingEnabled ? "隐藏浮球" : "显示浮球"}</button>
          <button role="menuitem" onClick={() => void act("pin")}>{menu.pinnedToDesktop ? "退出贴在桌面" : "贴在桌面"}</button>
          <div role="separator" />
          <button role="menuitem" onClick={() => void act("settings")}>设置...</button>
          <div role="separator" /><button role="menuitem" onClick={() => void act("quit")}>退出应用</button>
        </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </div>;
}
