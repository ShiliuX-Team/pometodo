import {describe,it,expect,vi} from "vitest";
vi.mock("./attachmentFiles",()=>({
  isImageAttachment:(file:File)=>file.type.startsWith("image/"),
  attachmentFileToPng:async(file:File)=>{if(file.name.endsWith(".psd"))throw new Error("无法解码");return "png-data";},
  attachmentFileToBase64:async()=>"original-data",
}));
import {importAttachment} from "./importAttachment";

describe("共用附件导入",()=>{
  it("图片转PNG并保留原名，不调用AI",async()=>{
    const image=vi.fn(async()=>"image.png"),file=vi.fn(async()=>"file.pdf");
    expect(await importAttachment({name:"照片.jpg",type:"image/jpeg"} as File,{image,file})).toBe("image.png");
    expect(image).toHaveBeenCalledWith("png-data","照片.jpg");expect(file).not.toHaveBeenCalled();
  });
  it("设计文件无法解码时原样保存，普通文件直接原样保存",async()=>{
    const image=vi.fn(async()=>"image.png"),file=vi.fn(async()=>"original.psd");
    await importAttachment({name:"设计.psd",type:"image/psd"} as File,{image,file});
    expect(file).toHaveBeenCalledWith("设计.psd","original-data");
    await importAttachment({name:"资料.pdf",type:"application/pdf"} as File,{image,file});
    expect(file).toHaveBeenLastCalledWith("资料.pdf","original-data");expect(image).not.toHaveBeenCalled();
  });
  it("原样导入失败继续向上传递，不能宣称已经添加",async()=>{
    await expect(importAttachment({name:"资料.pdf",type:"application/pdf"} as File,{image:async()=>"",file:async()=>{throw new Error("磁盘已满");}})).rejects.toThrow("磁盘已满");
  });
});
