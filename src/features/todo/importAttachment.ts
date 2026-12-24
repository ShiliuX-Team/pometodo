import {attachmentFileToBase64,attachmentFileToPng,isImageAttachment} from "./attachmentFiles";

/** 两个入口共用现有托管导入；图片只做本地转码，不触发识别。 */
export async function importAttachment(file:File, importer:{
  image(png:string,name:string):Promise<string>;
  file(name:string,data:string):Promise<string>;
}):Promise<string> {
  if(isImageAttachment(file)) {
    try {return await importer.image(await attachmentFileToPng(file),file.name);}
    catch { /* 设计文件等无法解码时，保留原文件。 */ }
  }
  return importer.file(file.name,await attachmentFileToBase64(file));
}
