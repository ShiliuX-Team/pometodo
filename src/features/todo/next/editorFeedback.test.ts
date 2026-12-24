import {describe,expect,it} from "vitest";
import {reminderEditorHint,reminderDetailForSpace} from "./editorFeedback";

describe("提醒编辑反馈",()=>{
  it("展开时间输入后说明紧凑输入格式，收起后恢复提醒状态说明",()=>{
    expect(reminderEditorHint("2026-10-23","",true)).toBe("输入1430，即14:30（下午2:30）");
    expect(reminderEditorHint("2026-10-23","",false)).toBe("选择具体时间后生效");
    expect(reminderEditorHint("2026-10-23","14:30",false)).toBe("");
    expect(reminderEditorHint("2026-10-23","14:30",false,"这次会响：稍后时刻")).toBe("这次会响：稍后时刻");
  });
  it("同宽窗口按左侧内容实际需要决定提醒详细程度，空间恢复后能还原完整摘要",()=>{
    const widths={full:130,compact:95,icon:55};
    expect(reminderDetailForSpace(300,100,widths,8)).toBe("full");
    expect(reminderDetailForSpace(300,180,widths,8)).toBe("compact");
    expect(reminderDetailForSpace(300,230,widths,8)).toBe("icon");
    expect(reminderDetailForSpace(300,100,widths,8)).toBe("full");
    expect(reminderDetailForSpace(238,100,widths,8)).toBe("full");
  });
});
