/**
 * 时间下拉：小时与分钟各一段，轻量自绘弹层。
 * 编辑页「设置提醒/交付时间」与设置页「夜间不弹通知/每日汇总时间」共用这一份，
 * 外观和手感一致；不让用户手打时间，也就不会出现格式错误。
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { CaretDown, Check } from "./icons";

const pad = (value: number) => String(value).padStart(2, "0");
export const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => pad(hour));
export const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, minute) => pad(minute));
const MENU_MAX_HEIGHT = 220;
const MENU_GAP = 4;

export function TimePart({ value, options, onChange, ariaLabel, disabled = false, compact = false, width }: {
  value: string;
  options: string[];
  onChange(next: string): void;
  ariaLabel: string;
  disabled?: boolean;
  /** 设置页的短数量选项与现有紧凑按钮共用尺寸、字重。默认时间控件保持原样。 */
  compact?: boolean;
  /** 触发按钮与菜单共用一个宽度；未指定时保持内容自适应。 */
  width?: number;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (wrapRef.current?.contains(target)) return;
      // 菜单是 portal 挂到 body 上的，不在 wrapRef 里。这里必须放行，
      // 否则点选项时会被当成"点了外部"先关掉菜单，click 永远到不了选项上（表现为"选不中"）。
      if ((target as HTMLElement | null)?.closest?.('[data-editor-overlay="select"]')) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  // 下方放不下就向上展开（设置页最底下那一行打开时，菜单不能跑出窗口）。
  useLayoutEffect(() => {
    if (!open) { setMenuStyle(null); return; }
    const anchor = wrapRef.current?.getBoundingClientRect();
    if (!anchor) return;
    const below = window.innerHeight - anchor.bottom - MENU_GAP;
    const above = anchor.top - MENU_GAP;
    const openUp = below < Math.min(MENU_MAX_HEIGHT, 160) && above > below;
    const maxHeight = Math.max(120, Math.min(MENU_MAX_HEIGHT, (openUp ? above : below) - 8));
    const menuWidth = Math.min(anchor.width, window.innerWidth - 16);
    setMenuStyle({
      position: "fixed",
      left: Math.max(8, Math.min(anchor.right - menuWidth, window.innerWidth - menuWidth - 8)),
      width: menuWidth,
      maxHeight,
      overflowY: "auto",
      ...(openUp ? { bottom: Math.round(window.innerHeight - anchor.top + MENU_GAP) } : { top: Math.round(anchor.bottom + MENU_GAP) }),
    });
  }, [open, width]);

  // 打开时把当前选中项滚到可见处，不用从 00 一路翻。
  useEffect(() => {
    if (!open || !menuStyle) return;
    menuRef.current?.querySelector<HTMLElement>(".is-selected")?.scrollIntoView({ block: "center" });
  }, [open, menuStyle]);

  return (
    <div className="mini-select" ref={wrapRef} style={width === undefined ? undefined : { width }}>
      <button className={`mini-select-trigger${compact ? " secondary-button compact" : ""}`} type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} disabled={disabled} onClick={() => setOpen((current) => !current)}>
        <span>{value || "--"}</span>
        <CaretDown size={14} />
      </button>
      {open && menuStyle && createPortal(
        <div className="pometodo-portal">
          <div ref={menuRef} className={`mini-select-menu${compact ? " is-compact" : ""}`} role="listbox" aria-label={ariaLabel} data-editor-overlay="select" style={menuStyle}>
            {options.map((option) => (
              <button
                className={`mini-select-item ${option === value ? "is-selected" : ""}`}
                type="button"
                role="option"
                aria-selected={option === value}
                key={option || "empty"}
                onClick={() => {
                  onChange(option);
                  setOpen(false);
                }}
              >
                {option || "--"}
                {option === value && <Check size={15} />}
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** 「HH:MM」一整个时间：小时 : 分钟 两段下拉。值总是合法的，没有空档。 */
export function TimeSelect({ value, onChange, ariaLabel, disabled = false }: {
  value: string;
  onChange(next: string): void;
  ariaLabel: string;
  disabled?: boolean;
}): ReactElement {
  const [hour = "00", minute = "00"] = value.split(":");
  return (
    <div className="time-select" role="group" aria-label={ariaLabel}>
      <TimePart value={hour} options={HOUR_OPTIONS} ariaLabel={`${ariaLabel}（小时）`} disabled={disabled} onChange={(next) => onChange(`${next}:${minute}`)} />
      <span className="time-select-colon" aria-hidden="true">:</span>
      <TimePart value={minute} options={MINUTE_OPTIONS} ariaLabel={`${ariaLabel}（分钟）`} disabled={disabled} onChange={(next) => onChange(`${hour}:${next}`)} />
    </div>
  );
}
