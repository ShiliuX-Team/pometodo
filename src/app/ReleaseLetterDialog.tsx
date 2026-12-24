import { useEffect, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { settingsIcons } from "../features/settings/components/SettingsIcons";

interface ReleaseLetterDialogProps {
  version: string;
  /** 第一行作为标题，空行分段，段内换行保留。 */
  text: string;
  image?: { src: string; alt: string; caption?: string; /** 展示本次微信分享卡中的二维码主体，保留原图像素。 */ cropToQr?: boolean };
  onClose(): void;
}

/** 每版一封信的容器（0.2.1 的感谢名单同样用它）。标题取自正文第一行，不另起系统式的标题栏；
    X 和标题排在同一行，不浮在正文上——浮着就会和那条 4px 滚动条叠在一起。
    挂在 body 的 .pometodo-portal 层：留在 .pometodo-app 里会被那层的 container 包含块限制，遮罩只盖住半屏。 */
export default function ReleaseLetterDialog({ version, text, image, onClose }: ReleaseLetterDialogProps): ReactElement {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 捕获阶段先吃掉：这层盖在所有页面之上，Esc 只该关掉这封信，不该顺手把底下的设置页也退掉。
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  const [heading, ...lines] = text.split("\n");
  const paragraphs = lines.join("\n").trim().split(/\n\s*\n/).filter(Boolean);
  const layer = (
    <div className="release-letter-mask" role="presentation"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="release-letter" role="dialog" aria-modal="true" aria-label={`${heading}（v${version}）`}>
        <div className="release-letter-heading">
          <h3 className="release-letter-title">{heading}</h3>
          <button className="settings-dialog-close" type="button" aria-label="关闭" onClick={onClose}>
            {settingsIcons.close}
          </button>
        </div>
        <div className="release-letter-body">
          <div className="release-letter-copy">
            {paragraphs.map((paragraph, index) => {
              const [sectionTitle, ...rows] = paragraph.split("\n");
              return rows.length > 0 && rows.every((row) => row.startsWith("· "))
                ? <section className="release-letter-section" key={index}>
                    <h4 className="release-letter-section-title">{sectionTitle}</h4>
                    <ul className="release-letter-list">
                      {rows.map((row, itemIndex) => {
                        const content = row.slice(2);
                        // 仅支持条目首句的粗体标记，仍由React转义文字，不解析HTML。
                        const lead = content.match(/^\*\*([^*]+)\*\*(.*)$/);
                        return <li key={itemIndex}>{lead ? <><strong>{lead[1]}</strong>{lead[2]}</> : content}</li>;
                      })}
                    </ul>
                  </section>
                : <p key={index}>{paragraph}</p>;
            })}
          </div>
          {image && <figure className={`release-letter-image${image.cropToQr ? " has-qr-crop" : ""}`}>
            {image.cropToQr ? <div className="release-letter-qr-crop"><img src={image.src} alt={image.alt} /></div> : <img src={image.src} alt={image.alt} />}
            {image.caption && <figcaption>{image.caption}</figcaption>}
          </figure>}
        </div>
      </div>
    </div>
  );
  if (typeof document === "undefined") return layer;
  return createPortal(<div className="pometodo-portal">{layer}</div>, document.body);
}
