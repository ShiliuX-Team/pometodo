import { useState, type ReactElement, type ReactNode, type Ref } from "react";

interface SettingsGroupProps {
  title: string;
  collapsible?: boolean;
  /** 仅折叠组使用；默认折叠。 */
  defaultOpen?: boolean;
  /** 受控展开（与 onOpenChange 搭配；提供后忽略内部状态）。 */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** 标题栏右侧控件（如场景胶囊、主题切换）。 */
  headerControl?: ReactNode;
  /** 短暂聚焦提示：边框变为强调色。 */
  highlight?: boolean;
  /** 供外部滚动定位到本分组。 */
  groupRef?: Ref<HTMLElement>;
  children?: ReactNode;
  /** 宽窗分栏时非当前项不渲染。 */
  hidden?: boolean;
  /** 宽窗分栏模式：标题由页面标题承担，这里只渲染内容。 */
  pane?: boolean;
}

function Chevron({ open }: { open: boolean }): ReactElement {
  return (
    <svg className="settings-group-chevron" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={open ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"} />
    </svg>
  );
}

/** 设置分组卡片：结构与 4173 一致——折叠头 + 折叠体。非折叠组只换静态头。 */
export default function SettingsGroup({ title, collapsible = false, defaultOpen = false, open: openProp, onOpenChange, headerControl, highlight = false, groupRef, hidden = false, pane = false, children }: SettingsGroupProps) {
  if (hidden) return null;
  if (pane) {
    return (
      <section className="settings-pane is-current">
        {headerControl}
        {children}
      </section>
    );
  }
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp ?? openState;
  const bodyVisible = !collapsible || open;

  const toggleOpen = () => {
    const next = !open;
    if (openProp === undefined) setOpenState(next);
    onOpenChange?.(next);
  };

  return (
    <section ref={groupRef} className={`settings-group${bodyVisible ? " is-open" : ""}${highlight ? " settings-focus-flash" : ""}`}>
      {collapsible ? (
        <button className="settings-group-header" type="button" aria-expanded={open} onClick={toggleOpen}>
          <strong>{title}</strong>
          <span className="settings-group-tail">{headerControl}<Chevron open={open} /></span>
        </button>
      ) : (
        <div className="settings-group-header is-static">
          <strong>{title}</strong>
          {headerControl && <span className="settings-group-tail">{headerControl}</span>}
        </div>
      )}
      {children !== undefined && (
        <div className={`settings-group-body collapse-wrap${bodyVisible ? " is-open" : ""}`} aria-hidden={!bodyVisible} inert={!bodyVisible || undefined}>
          <div className="collapse-inner">{children}</div>
        </div>
      )}
    </section>
  );
}
