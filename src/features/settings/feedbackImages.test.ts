import { describe, expect, it } from "vitest";
import { feedbackImageDimensions, feedbackImageFormat, feedbackImageDataUrl, validateFeedbackImageBytes } from "./feedbackImages";

describe("反馈截图输入边界", () => {
  it("保持小图尺寸，大图最长边缩到1600并保留比例", () => {
    expect(feedbackImageDimensions(800, 600)).toEqual({ width: 800, height: 600 });
    expect(feedbackImageDimensions(4000, 2000)).toEqual({ width: 1600, height: 800 });
    expect(feedbackImageDimensions(1080, 3840)).toEqual({ width: 450, height: 1600 });
    expect(() => feedbackImageDimensions(0, 100)).toThrow();
    expect(() => feedbackImageDimensions(Infinity, 100)).toThrow();
  });
  it("只接受PNG/JPEG/WebP真实签名，伪装的SVG/GIF拒绝", () => {
    expect(feedbackImageFormat(new Uint8Array([137,80,78,71,13,10,26,10]))).toBe("image/png");
    expect(feedbackImageFormat(new Uint8Array([255,216,255,224]))).toBe("image/jpeg");
    expect(feedbackImageFormat(new TextEncoder().encode("RIFF1234WEBP"))).toBe("image/webp");
    expect(feedbackImageFormat(new TextEncoder().encode("<svg></svg>"))).toBeNull();
    expect(feedbackImageFormat(new TextEncoder().encode("GIF89a"))).toBeNull();
  });
  it("编码后图片最多2MiB，不拼接未验证的data URL", () => {
    expect(() => validateFeedbackImageBytes(2 * 1024 * 1024)).not.toThrow();
    expect(() => validateFeedbackImageBytes(2 * 1024 * 1024 + 1)).toThrow("截图超过 2 MB，请换一张");
    expect(feedbackImageDataUrl("iVBORw0KGgo=")).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(() => feedbackImageDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toThrow();
  });
});
