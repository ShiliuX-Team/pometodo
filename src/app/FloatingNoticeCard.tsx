import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, Bell, CalendarBlank, DotsThree, X } from "../features/todo/next/icons";
import { computeFloatingBox, type FloatingBox } from "../features/todo/next/floatingBox";
import { useTaskActionInput } from "../components/taskActionInput";
import { TaskMenuActionIcon } from "../features/todo/next/WorkspaceTaskCard";
import "./floating-notice-card.css";

export interface FloatingNoticeMenuItem {
  id: string;
  label: string;
  detail?: string;
  separateBefore?: boolean;
}

/** 提醒与日期建议共用一份紧凑卡片；低频动作仅在用户展开后出现。 */
export function FloatingNoticeCard({
  title, fact, tone = "normal", reminder = false,
  items, onOpen, onAction, onDismiss, primaryAction, primaryLabel, primaryKind, standalone = false,
}: {
  title: string;
  fact: string;
  customerName?: string;
  tone?: "normal" | "today" | "overdue";
  reminder?: boolean;
  items: FloatingNoticeMenuItem[];
  onOpen: () => void;
  onAction: (id: string) => void;
  onDismiss?: () => void;
  primaryAction?: "start" | "complete";
  primaryLabel?:string;
  primaryKind?: "start" | "next" | "complete";
  standalone?: boolean;
}) {
  useTaskActionInput();
  const [moreOpen, setMoreOpen] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuBox, setMenuBox] = useState<FloatingBox | null>(null);
  const showFact = Boolean(fact) && (!reminder || tone !== "normal");
  useLayoutEffect(() => {
    if (!moreOpen) { setMenuBox(null); return; }
    const update = () => {
      const menu = menuRef.current;
      // 只用内容自然高度决定翻转；maxHeight仅由可用空间限制。
      // 回灌受限／已缩放的rect.height会在ResizeObserver中不断缩小菜单。
      const naturalHeight = menu ? menu.scrollHeight + menu.offsetHeight - menu.clientHeight : 110;
      const next = computeFloatingBox(moreRef.current?.getBoundingClientRect(), {
        gap: 6, align: "end", floatingWidth: menu?.getBoundingClientRect().width,
        minHeight: naturalHeight, maxHeight: window.innerHeight,
      });
      setMenuBox(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    };
    update();
    const observer = new ResizeObserver(update);
    if (menuRef.current) observer.observe(menuRef.current);
    if (cardRef.current) observer.observe(cardRef.current);
    window.addEventListener("resize", update);
    return () => { observer.disconnect(); window.removeEventListener("resize", update); };
  }, [moreOpen]);
  useLayoutEffect(() => {
    if (moreOpen && menuBox) menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({preventScroll:true});
  }, [moreOpen, Boolean(menuBox)]);
  useEffect(() => {
    if (!moreOpen) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !moreRef.current?.contains(target)) setMoreOpen(false);
    };
    // 窗口外点穿到其他程序，不会收到页面pointerdown，失焦时主动收起菜单。
    const closeOnBlur = () => setMoreOpen(false);
    const closeOnScroll = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) setMoreOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setMoreOpen(false);
      moreRef.current?.focus({preventScroll:true});
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeEscape, true);
    window.addEventListener("blur", closeOnBlur);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeEscape, true);
      window.removeEventListener("blur", closeOnBlur);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [moreOpen]);
  return <article ref={cardRef} className={`pome-float-task pome-float-notice${reminder ? " is-reminder-notice" : ""}${standalone ? " is-standalone-notice" : ""}${moreOpen ? " is-menu-open" : ""}`}
    aria-label={`${reminder ? "到点提醒" : "日期提示"}：${title}`}>
    <div className="pome-float-task-heading">
      <button type="button" className="pome-float-task-open" onClick={onOpen}><strong>{title}</strong></button>
      {onDismiss && <div className="pome-float-task-actions"><button type="button" aria-label="收起提醒" title="收起提醒" onClick={onDismiss}><X size={13} /></button></div>}
    </div>
    <div className="pome-float-task-bottom">
      <div className="pome-float-task-signals">
        {(showFact || reminder) && <span className={`pome-float-notice-date ${showFact ? `pome-float-due ${tone}` : "pome-float-reminder-badge"}`} aria-label={showFact ? undefined : "到点提醒"}>
          {reminder ? <Bell size={10} className="pome-float-reminder-mark"/> : <CalendarBlank size={10}/>}
          {(showFact || reminder) && <span>{reminder ? "提醒已到" : fact}</span>}
        </span>}
      </div>
      <div className="pome-float-task-actions">
        {primaryAction ? <button type="button" className={(primaryKind ?? primaryAction) === "complete" ? "is-complete-action" : undefined}
          aria-label={primaryLabel?`${primaryLabel}任务`:primaryAction === "complete" ? "完成任务" : "开始任务"} title={primaryLabel??(primaryAction === "complete" ? "完成" : "开始")}
          onClick={() => onAction(primaryAction)}><TaskMenuActionIcon action={primaryAction} next={primaryKind === "next"}/></button>
          : <button type="button" aria-label="查看" title="查看" onClick={onOpen}><span aria-hidden="true" style={{display:"grid",transform:"rotate(-45deg)"}}><ArrowRight size={15}/></span></button>}
        <button ref={moreRef} type="button" aria-label="更多操作" title="更多操作" aria-haspopup="menu" aria-expanded={moreOpen}
          onClick={() => setMoreOpen(value => !value)}><DotsThree size={16}/></button>
      </div>
    </div>
    {/* 保留在浮球DOM内供原生可点范围测量，独立固定定位，不撑高卡片。 */}
    {moreOpen && <div ref={menuRef} className="pome-float-moremenu pome-float-task-menu" role="menu" aria-label="提醒操作"
      style={menuBox ? { top: menuBox.top, bottom: menuBox.bottom, left: menuBox.left, right: menuBox.right,
        maxWidth: menuBox.maxWidth, maxHeight:menuBox.maxHeight } : { visibility: "hidden" }}
      onKeyDown={event=>{
        const buttons=Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')??[]),index=buttons.indexOf(document.activeElement as HTMLButtonElement);
        if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)){event.preventDefault();event.stopPropagation();buttons[event.key==="Home"?0:event.key==="End"?buttons.length-1:(index+(event.key==="ArrowUp"?-1:1)+buttons.length)%buttons.length]?.focus();}
        if(event.key==="Tab")setMoreOpen(false);
      }}>
      {items.map(item => <button key={item.id} type="button" role="menuitem" className={item.separateBefore ? "is-separated" : undefined} onClick={() => {
        setMoreOpen(false);
        onAction(item.id);
      }}><span>{item.label}</span>{item.detail && <small>{item.detail}</small>}</button>)}
    </div>}
  </article>;
}
