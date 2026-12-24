import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ReleaseLetterDialog from "./ReleaseLetterDialog";

const sourcePath = fileURLToPath(new URL("./ReleaseLetterDialog.tsx", import.meta.url));
const settingsStylesPath = fileURLToPath(new URL("../features/settings/settings-next.css", import.meta.url));

describe("每版一封信的弹窗", () => {
  it("只将条目开头标注的重点转为粗体，正文与HTML仍作为文字显示", () => {
    const markup = renderToStaticMarkup(<ReleaseLetterDialog version="0.2.12"
      text={'0.2.12 更新说明\n\n新增与改进：\n· **卡片右键直接操作。** 无需点三个点。\n· **<script>危险内容</script>** 普通文字。\n· 旧条目原样显示。'} onClose={() => {}} />);
    expect(markup).toContain('<strong>卡片右键直接操作。</strong> 无需点三个点。');
    expect(markup).toContain('<strong>&lt;script&gt;危险内容&lt;/script&gt;</strong> 普通文字。');
    expect(markup).not.toContain('<script>');
    expect(markup).toContain('<li>旧条目原样显示。</li>');
  });
  it("按电脑客户端和小程序分组展示简短更新条目", () => {
    const markup = renderToStaticMarkup(
      <ReleaseLetterDialog
        version="0.2.11"
        text={"PomeTodo 0.2.11 更新说明\n\n电脑客户端：\n· 搜索更新：跨列表查找。\n· 修复浮球定位。\n\n小程序（1.2.8 已上线）：\n· 新增微信登录。"}
        onClose={() => undefined}
      />,
    );
    expect(markup).toContain('<h4 class="release-letter-section-title">电脑客户端：</h4>');
    expect(markup).toContain('<h4 class="release-letter-section-title">小程序（1.2.8 已上线）：</h4>');
    expect(markup).toContain('<li>搜索更新：跨列表查找。</li>');
    expect(markup).toContain('<li>新增微信登录。</li>');
  });

  it("可在信末展示图片，文字换行与无图旧信保持兼容", () => {
    const withImage = renderToStaticMarkup(<ReleaseLetterDialog version="0.2.3" text={"标题\n第一行\n第二行"} image={{src:"/group.png",alt:"反馈交流群二维码",caption:"该二维码10月13日前有效"}} onClose={() => undefined} />);
    expect(withImage).toContain('alt="反馈交流群二维码"');
    expect(withImage).toContain('class="release-letter-image"');
    expect(withImage).toContain('<figcaption>该二维码10月13日前有效</figcaption>');
    expect(withImage).toContain("第一行\n第二行");
    expect(html).not.toContain('<img');
  });

  it("信末二维码比上一版稍小", () => {
    const styles = readFileSync(settingsStylesPath, "utf8");
    expect(styles).toContain("width: min(100%, 210px);");
  });

  it("新版群二维码展示主体并将有效期放在同一行，仍位于可滚动正文末尾", () => {
    const markup = renderToStaticMarkup(<ReleaseLetterDialog version="0.2.12" text={"0.2.12 更新说明\n\n已确认正文。"}
      image={{src:"/new-qr.jpg",alt:"微信交流群二维码",caption:"微信交流群 10月24日前有效",cropToQr:true}} onClose={() => {}} />);
    expect(markup).toContain('class="release-letter-qr-crop"');
    expect(markup).toContain('<figcaption>微信交流群 10月24日前有效</figcaption>');
    expect(markup.indexOf('release-letter-image')).toBeGreaterThan(markup.indexOf('已确认正文。'));
  });

  it("标题和正文左对齐，只有二维码区域居中，标题不保留居中占位列", () => {
    const styles = readFileSync(settingsStylesPath, "utf8");
    const blocks = (selector: string) => [...styles.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(match => match[1].trim() === selector).map(match => match[2]).join("\n");
    expect(blocks(".pometodo-portal .release-letter-title")).toContain("text-align: left;");
    expect(blocks(".pometodo-portal .release-letter-title")).not.toContain("text-align: center;");
    expect(blocks(".pometodo-portal .release-letter-body")).toContain("text-align: left;");
    expect(blocks(".pometodo-portal .release-letter-body")).not.toContain("text-align: center;");
    expect(blocks(".pometodo-portal .release-letter-heading")).not.toContain("grid-template-columns: 26px");
    expect(blocks(".pometodo-portal .release-letter-image")).toContain("text-align: center;");
  });
  const html = renderToStaticMarkup(
    <ReleaseLetterDialog version="0.2.0" text={"写在 0.2.0 这次更新之后\n\n第一段。\n第二段。"} onClose={() => undefined} />,
  );

  it("第一行抬成标题，空行分段而段内换行保留", () => {
    expect(html).toContain("写在 0.2.0 这次更新之后");
    expect(html).toContain("第一段。\n第二段。");
    const separated = renderToStaticMarkup(<ReleaseLetterDialog version="0.2.8" text={"标题\n\n第一段。\n段内换行。\n\n\n第二段。"} onClose={() => undefined} />);
    expect(separated).toContain("<p>第一段。\n段内换行。</p><p>第二段。</p>");
  });

  it("标题与 X 排在同一行，X 用其他对话框那一只；没有别的按钮——信不需要「我知道了」", () => {
    expect(html).toContain("release-letter-title");
    expect(html).toContain("settings-dialog-close");
    expect(html).not.toContain("primary-button");
  });

  it("挂到 body 的 .pometodo-portal，并自己吃掉 Escape", () => {
    const source = readFileSync(sourcePath, "utf8");
    expect(source).toContain('createPortal(<div className="pometodo-portal">');
    expect(source).toContain('window.addEventListener("keydown", handleKeyDown, true)');
    expect(source).toContain("event.stopImmediatePropagation()");
  });
});
