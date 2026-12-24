/** 底栏右侧动态提示：按页面与智能整理状态给出单行文案。 */
export interface StatusBarHintInput {
  dialogOpen: boolean;
  showingLogin: boolean;
  recognizing: boolean;
  smartArrangeAvailable: boolean;
  smartArrangeHintRequested?: boolean;
  editingTabs?: boolean;
}

export function statusBarHint({ dialogOpen, showingLogin, recognizing, smartArrangeAvailable, smartArrangeHintRequested = false, editingTabs = false }: StatusBarHintInput): string {
  if (editingTabs) return "点击文字修改　对勾保存　叉号取消";
  if (dialogOpen) {
    if (showingLogin) return "请使用微信扫码确认";
    if (recognizing) return "正在整理…";
    if (!smartArrangeHintRequested) return "";
    return smartArrangeAvailable ? "按 Ctrl+V 整理剪贴板" : "请先在设置中开启智能整理，再用 Ctrl+V 整理剪贴板";
  }
  if (recognizing) return "正在整理…";
  return smartArrangeAvailable ? "按 Ctrl+N 新增，按 Ctrl+V 一键整理" : "按 Ctrl+N 新增";
}
