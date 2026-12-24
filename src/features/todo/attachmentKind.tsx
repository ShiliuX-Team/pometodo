/**
 * 附件按扩展名归类：决定用哪个文件类型图标、什么颜色。
 * 规则与原型一致（Word／Excel／PPT／PDF／压缩包／Markdown／文本／代码／设计稿／音视频），
 * 认不出的类型退回通用文件图标。
 */
import type { ReactElement } from "react";
import { File, FileCode, FileDoc, FileImage, FileMd, FilePdf, FilePpt, FileTxt, FileXls, FileZip } from "./next/fileKindIcons";

export type AttachmentFileKind =
  | "word" | "excel" | "slide" | "pdf" | "archive"
  | "md" | "text" | "code" | "design" | "media" | "plain";

const KIND_BY_EXTENSION: Record<string, AttachmentFileKind> = {
  doc: "word", docx: "word", rtf: "word", pages: "word",
  xls: "excel", xlsx: "excel", csv: "excel", numbers: "excel",
  ppt: "slide", pptx: "slide", key: "slide",
  pdf: "pdf",
  zip: "archive", rar: "archive", "7z": "archive", tar: "archive", gz: "archive",
  md: "md", markdown: "md",
  txt: "text", log: "text",
  json: "code", js: "code", ts: "code", jsx: "code", tsx: "code",
  py: "code", html: "code", css: "code",
  psd: "design", ai: "design", sketch: "design", cdr: "design", eps: "design",
  mp4: "media", mov: "media", mp3: "media", wav: "media", avi: "media",
};

/** 从附件标识（`<uuid>.<ext>`）或原始文件名里取出扩展名。 */
export function extensionOf(nameOrPath: string): string {
  const base = nameOrPath.split(/[\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function attachmentFileKind(nameOrPath: string): AttachmentFileKind {
  return KIND_BY_EXTENSION[extensionOf(nameOrPath)] ?? "plain";
}

/** 按类型给出图标；认不出的类型用文件名首字母方块，和原型一致。 */
export function AttachmentKindIcon({ name, size = 18 }: { name: string; size?: number }): ReactElement {
  const kind = attachmentFileKind(name);
  const icons: Record<AttachmentFileKind, ReactElement> = {
    word: <FileDoc size={size} />,
    excel: <FileXls size={size} />,
    slide: <FilePpt size={size} />,
    pdf: <FilePdf size={size} />,
    archive: <FileZip size={size} />,
    md: <FileMd size={size} />,
    text: <FileTxt size={size} />,
    code: <FileCode size={size} />,
    design: <FileImage size={size} />,
    media: <FileImage size={size} />,
    plain: <File size={size} />,
  };
  return icons[kind];
}
