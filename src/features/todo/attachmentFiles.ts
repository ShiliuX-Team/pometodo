const MAX_BYTES = 32 * 1024 * 1024;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "bmp", "gif", "webp"];

/**
 * 这个文件按图片处理吗？
 * 图片要转成 PNG（生成缩略图、送 AI 识别）；其它格式原样保存——PDF、表格、压缩包都收。
 */
export function isImageAttachment(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return IMAGE_EXTENSIONS.includes(ext);
}

/** 非图片附件：原样读成 base64 交给原生落盘，不转码，扩展名保留。 */
export async function attachmentFileToBase64(file: File): Promise<string> {
  if (!file.size) throw new Error("附件是空文件，请重新选择");
  if (file.size > MAX_FILE_BYTES) throw new Error("附件超过 64 MB，请压缩后添加");
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("附件读取失败，请重试"));
    reader.readAsDataURL(file);
  });
}

/** 附件大小的人类可读形式。 */
export function formatAttachmentSize(bytes: number): string {
  const size = Number(bytes) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

/** 附件标识是否指向一张图片（历史上的附件都是 .png）。 */
export function isImageAttachmentPath(path: string): boolean {
  return path.toLowerCase().endsWith(".png");
}

/** 卡片附件角标点下去该做什么：只有一个附件时没有别的选择，直接开；两个以上必须让用户自己挑。 */
export type AttachmentBadgeAction = { kind: "open"; path: string } | { kind: "list" };

export function attachmentBadgeAction(paths: readonly string[]): AttachmentBadgeAction {
  return paths.length === 1 ? { kind: "open", path: paths[0] } : { kind: "list" };
}

/** 附件浮层的顺序：图片在前、文件在后，两类内部保持添加顺序（每次点开都得是同一个样子）。 */
export function orderAttachmentPaths(paths: readonly string[]): string[] {
  const images = paths.filter(isImageAttachmentPath);
  return [...images, ...paths.filter((path) => !isImageAttachmentPath(path))];
}

/** 拆出主体与扩展名：长名裁断时保住扩展名，用户仍然认得出这是个 .pdf 还是 .txt。 */
export function splitAttachmentName(name: string): { base: string; extension: string } {
  const dot = name.lastIndexOf(".");
  // 没有点、或以点开头（.gitignore）时整串都是主体，避免出现空的一段。
  if (dot <= 0) return { base: name, extension: "" };
  return { base: name.slice(0, dot), extension: name.slice(dot) };
}

/**
 * 把用户选的图片解码成本地 PNG（缩略图与 AI 识别都用它）。
 * 类型判断统一交给 isImageAttachment —— 这里不再单独查扩展名白名单，
 * 否则会出现"MIME 说是图片、扩展名不在白名单"的文件被两个口径来回拒掉。
 */
export async function attachmentFileToPng(file: File): Promise<string> {
  if (file.size > MAX_BYTES) throw new Error("图片超过 32 MB，请缩小后添加");
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("图片无法读取，请重新选择"); });
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 32_000_000) throw new Error("截图尺寸过大，请截取需要记录的部分");
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("图片转换失败，请重试");
    context.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("图片转换失败")), "image/png"));
    if (blob.size > MAX_BYTES) throw new Error("转换后的图片超过 32 MB，请缩小后添加");
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject(new Error("图片读取失败"));
      reader.readAsDataURL(blob);
    });
  } finally { bitmap.close(); }
}
