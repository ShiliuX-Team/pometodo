/** 图片仅在用户选择/粘贴/拖入后处理。重新编码 PNG，不发送原文件或其元数据。 */
export interface PreparedFeedbackImage {
  id: string;
  dataBase64: string;
  width: number;
  height: number;
  byteLength: number;
}
export const MAX_FEEDBACK_IMAGES = 3;
export const MAX_FEEDBACK_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;

export function feedbackImageDimensions(width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new Error("无法读取这张图片");
  const scale = Math.min(1, 1600 / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function feedbackImageFormat(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  if ([137,80,78,71,13,10,26,10].every((byte, index) => bytes[index] === byte)) return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

export function validateFeedbackImageBytes(byteLength: number) {
  if (byteLength <= 0 || byteLength > MAX_FEEDBACK_IMAGE_BYTES) throw new Error("截图超过 2 MB，请换一张");
}

export function feedbackImageDataUrl(dataBase64: string) {
  if (dataBase64.length > Math.ceil(MAX_FEEDBACK_IMAGE_BYTES / 3) * 4 || !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(dataBase64)) throw new Error("无法读取这张图片");
  return `data:image/png;base64,${dataBase64}`;
}

export async function prepareFeedbackImage(file: Blob): Promise<PreparedFeedbackImage> {
  if (file.size === 0 || file.size > MAX_SOURCE_BYTES) throw new Error("图片太大，请先缩小后添加");
  const format = feedbackImageFormat(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (!format) throw new Error("请添加 PNG、JPEG 或 WebP 图片");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("无法读取这张图片"));
      image.src = url;
    });
    const { width, height } = feedbackImageDimensions(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法处理这张图片");
    context.drawImage(image, 0, 0, width, height);
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("无法处理这张图片")), "image/png"));
    validateFeedbackImageBytes(png.size);
    const bytes = new Uint8Array(await png.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    return { id: crypto.randomUUID(), dataBase64: btoa(binary), width, height, byteLength: png.size };
  } finally { URL.revokeObjectURL(url); }
}

const safeImageErrors = new Set(["图片太大，请先缩小后添加", "请添加 PNG、JPEG 或 WebP 图片", "无法读取这张图片", "无法处理这张图片", "截图超过 2 MB，请换一张"]);
export function feedbackImageError(error: unknown): string {
  return error instanceof Error && safeImageErrors.has(error.message) ? error.message : "无法处理这张图片";
}
