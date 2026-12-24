/** 通知的显示规则：去掉句号，句间用逗号衔接；保留文件名、网址、小数及指定的省略号。 */
export function feedbackText(text: string): string {
  return text.replace(/[。．]+/gu, "，").replace(/，(?=[！？!?])/gu, "").replace(/，+$/u, "");
}
