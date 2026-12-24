import type { ReactNode } from "react";
import XiaoMoFaceIcon from "./XiaoMoFaceIcon";

interface SettingsRowProps {
  /** 整行本身就是控件（如两张球的二选一）时不给标题，留一个空 <strong> 会多撑一行。 */
  title?: string;
  hint?: ReactNode;
  /** 行尾控件（开关、时间输入等）。 */
  control?: ReactNode;
  /** 竖排布局（无行尾控件时，标题与内容上下排列）。 */
  stacked?: boolean;
  /** 标题左边那张小沫脸：这一项是小沫独有的能力，选经典就没有。 */
  xiaomoBadge?: boolean;
  children?: ReactNode;
}

/** 设置行：与 4173 同构——左侧标题与说明，右侧控件。 */
export default function SettingsRow({ title, hint, control, stacked = false, xiaomoBadge = false, children }: SettingsRowProps): ReactNode {
  return (
    <div className={`settings-row${stacked ? " is-stacked" : ""}`}>
      <div>
        {title && (
          <strong>
            {xiaomoBadge && (
              <span className="settings-row-badge" role="img" aria-label="小沫独有" title="小沫独有">
                <XiaoMoFaceIcon size={18} />
              </span>
            )}
            {title}
          </strong>
        )}
        {hint && <span>{hint}</span>}
      </div>
      {control && <div className="settings-control">{control}</div>}
      {children}
    </div>
  );
}
