import {describe,expect,it,vi} from "vitest";
import type {TodoServices,TodoTask} from "../contracts/todo";
import {performFloatingTaskAction} from "./floatingTaskActions";

const task:TodoTask={id:"fixture",title:"虚构任务",customerName:"",note:"",receivedAt:"",dueAt:null,completedAt:null,status:"in_progress",attachmentPaths:[],updatedAt:"original"};
describe("浮球快捷任务写入",()=>{
  it("完成使用正式状态接口并重读列表接回重复子任务变化，不返回浮球撤销状态",async()=>{
    const saved={...task,status:"completed" as const,updatedAt:"saved"};
    const services={setTaskStatus:vi.fn().mockResolvedValue(saved),listTasks:vi.fn().mockResolvedValueOnce([task]).mockResolvedValue([saved])} as unknown as TodoServices;
    const result=await performFloatingTaskAction(services,task,"complete");
    expect(services.setTaskStatus).toHaveBeenCalledWith(task.id,"completed","original");
    expect(result).toEqual({tasks:[saved],saved});
    expect(services.listTasks).toHaveBeenCalledTimes(2);
  });
  it("已不存在的任务不写入",async()=>{
    const services={listTasks:vi.fn().mockResolvedValue([]),setTaskStatus:vi.fn()} as unknown as TodoServices;
    await expect(performFloatingTaskAction(services,task,"complete")).rejects.toThrow("已不存在");
    expect(services.setTaskStatus).not.toHaveBeenCalled();
  });
  it("完成已经落盘后列表刷新失败，仍返回已保存任务",async()=>{
    const saved={...task,status:"completed" as const,updatedAt:"saved"};
    const services={setTaskStatus:vi.fn().mockResolvedValue(saved),listTasks:vi.fn().mockResolvedValueOnce([task]).mockRejectedValueOnce(new Error("读取失败"))} as unknown as TodoServices;
    const result=await performFloatingTaskAction(services,task,"complete");
    expect(result.saved).toEqual(saved);expect(result).not.toHaveProperty("completed");
    expect(result.refreshFailed).toBe(true);
  });
});
