/** 工作区自绘小图标：与 4173 的镂空线性风格一致，尺寸随传入值变化。 */
import type { ReactElement, ReactNode } from "react";

export function SidebarPanelIcon({ size = 19, variant = "plain", className }: { size?: number; variant?: "plain" | "collapse" | "expand"; className?: string }): ReactElement {
  /* 接近正方形的圆角方 + 右侧竖线；hover 时换上方向箭头。
     collapse＝当前展开（点击收起），箭头指向左；expand＝当前收起（点击展开），箭头指向右。
     用正方形（而非早前那个略扁的矩形）是为了和旁边的齿轮、月亮在视觉重量上更接近；
     画布 24、描边 1.8 与状态标识同一套口径。 */
  const arrow = variant === "collapse"
    ? "M11.3 8.3 7.6 12l3.7 3.7"
    : variant === "expand"
      ? "M8.7 8.3 12.4 12l-3.7 3.7"
      : null;
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="7" stroke="currentColor" strokeWidth="1.8" />
      <path d="M15.4 2.2v19.6" stroke="currentColor" strokeWidth="1.8" />
      {arrow && <path className="panel-arrow" d={arrow} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

/**
 * 状态标识：四个状态共用**同一个圆环**，只换圈里的图案。
 * 这样它们在侧栏里一眼就是一套；圆环尺寸和线宽只有这一处定义，
 * 以后调整也不会出现"其中一个偏粗/偏大"。
 */
function StatusRing(): ReactElement {
  return <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />;
}

function StatusGlyph({ size, children }: { size: number; children: ReactNode }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <StatusRing />
      {children}
    </svg>
  );
}

/** 未开始：圈 + 一条横杠（就是「已搁置」的斜杠转 45°）。 */
export function PendingMark({ size = 16 }: { size?: number }): ReactElement {
  return (
    <StatusGlyph size={size}>
      <path d="M7.7 12h8.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </StatusGlyph>
  );
}

/** 进行中：圈 + 三个点（按作者给的图标比例放缩到统一圆环里）。 */
export function InProgressMark({ size = 16 }: { size?: number }): ReactElement {
  return (
    <StatusGlyph size={size}>
      <circle cx="8.1" cy="12" r="1.3" fill="currentColor" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" />
      <circle cx="15.9" cy="12" r="1.3" fill="currentColor" />
    </StatusGlyph>
  );
}

/** 已搁置：圈 + 斜杠。 */
export function StoppedMark({ size = 16 }: { size?: number }): ReactElement {
  return (
    <StatusGlyph size={size}>
      <path d="M8.7 8.7 15.3 15.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </StatusGlyph>
  );
}

/**
 * 今日：日历 + 今日标记（向下的箭头 + 点），**不套圆环**。
 * 圆环是"任务状态"的标记（未开始／进行中／已搁置／已完成四个是一套），
 * 而"今日"是时间维度，不属于那一组——所以它用日历的形状，不套圈。
 *
 * 按作者给的图标重画，而不是直接嵌入原文件：原图线宽换算过来约 2.2，
 * 比其它图标的 1.8 粗一档；用同一套画布（24）与线宽（1.8）重画，
 * 一组图标看上去才是一个重量。
 */
export function TodayMark({ size = 16 }: { size?: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <rect x="3.4" y="5.4" width="17.2" height="15.2" rx="2.6" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8.2 3.6v3.2M15.8 3.6v3.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M10.4 9.8 12 11.4l1.6-1.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="14.6" r="1.1" fill="currentColor" />
    </svg>
  );
}

/** 新增：圈 + 加号（与状态标识共用同一个圆环，看着是一套）。 */
export function PlusMark({ size = 16 }: { size?: number }): ReactElement {
  return (
    <StatusGlyph size={size}>
      <path d="M12 8.4v7.2M8.4 12h7.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </StatusGlyph>
  );
}

/** 已完成：圈 + 勾。 */
export function DoneMark({ size = 16 }: { size?: number }): ReactElement {
  return (
    <StatusGlyph size={size}>
      <path d="M8.4 12.3 11 14.9 15.8 9.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </StatusGlyph>
  );
}
