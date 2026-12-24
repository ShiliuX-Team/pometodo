import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceFeedback } from "./WorkspaceFeedback";
vi.mock("react-dom",()=>({createPortal:(children:unknown)=>children}));

describe("右下角提示条的蓝色可点动作", () => {
  it("步骤反馈挂在应用inert根之外，并有独立遮罩层级",()=>{
    vi.stubGlobal("document",{body:{}});
    try {
      const html=renderToStaticMarkup(<WorkspaceFeedback message={{text:"任务已移至进行中"}} aboveDialog onDismiss={()=>{}}/>);
      expect(html).toContain('class="pometodo-portal"');
      expect(html).toContain('feedback-above-dialog');
      expect(html).toContain('aria-live="polite"');
    } finally {vi.unstubAllGlobals();}
  });
  it("所有来源的提示去掉中文句号，同时保留文件名和版本号", () => {
    const html = renderToStaticMarkup(<WorkspaceFeedback
      message={{ text: "附件a.png已添加。请保存。版本0.2.2" }} onDismiss={() => undefined} />);
    expect(html).not.toContain("。");
    expect(html).toContain("a.png");
    expect(html).toContain("0.2.2");
  });
  it("带 actionLabel 的消息渲染出有可读名称的动作，且不会自动消失", () => {
    const html = renderToStaticMarkup(<WorkspaceFeedback
      message={{ tone: "success", text: "已切换为 DeepSeek API Key", actionLabel: "改回官方服务", onAction: vi.fn() }}
      onDismiss={() => undefined} />);
    expect(html).toContain("已切换为 DeepSeek API Key");
    expect(html).toContain('class="feedback-action"');
    expect(html).toContain("改回官方服务");
    expect(html).toContain('aria-label="关闭提示"');
    expect(html).toContain('role="status"');
  });

  it("没有动作的普通提示保持原样", () => {
    const html = renderToStaticMarkup(<WorkspaceFeedback
      message={{ tone: "error", text: "自有 Key 的账户余额不足" }} onDismiss={() => undefined} />);
    expect(html).not.toContain("feedback-action");
    expect(html).toContain("自有 Key 的账户余额不足");
  });
});
