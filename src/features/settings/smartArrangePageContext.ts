import { createContext } from "react";

/**
 * 智能整理页把「开关开没开、是不是在用自带 Key」交给官方扩展里的额度区（大数字那块）：
 * 额度区由宿主作为 ReactNode 传进来，拿不到页面的 props，只能经由这里读。
 * 判定本身仍只在宿主算一次（serving），这里只是往下传。
 */
export interface SmartArrangePageState {
  enabled: boolean;
  byokServing: boolean;
  /** 「自有 Key」表单展开中：同屏只留一个实心蓝按钮，购买卡按钮退为次要样式。 */
  keyFormOpen?: boolean;
  /** 官方服务块回报「已确认没绑微信」：没存过 Key 的人只看绑定卡，开关组等绑定后再出现。 */
  onUnboundChange?(unbound: boolean): void;
  /** 主卡里「智能整理」与「快捷键」之间的一格：快用完／待付那一行由官方块渲染进这里。 */
  purchaseSlot?: HTMLElement | null;
}

export const SmartArrangePageContext = createContext<SmartArrangePageState>({ enabled: true, byokServing: false });