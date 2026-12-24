import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceEditor, type WorkspaceDraft } from "./WorkspaceEditor";

function renderEditor(draft: WorkspaceDraft, smartArrangeAvailable = false, editing = true, variant: "quick" | "full" = "full", onOpenSteps?: () => void) {
  return renderToStaticMarkup(
    <WorkspaceEditor
      variant={variant}
      editing={editing}
      draft={draft}
      originalDraft={draft}
      titleError={false}
      saving={false}
      addingAttachment={false}
      smartStage="idle"
      smartArrangeAvailable={smartArrangeAvailable}
      smartLabel="粘贴内容，自动整理成待办"
      thumbnails={{}}
      sources={[]}
      categories={[]}
      onChange={() => undefined}
      onSave={() => undefined}
      onCancel={() => undefined}
      onOpenFullEditor={() => undefined}
      onStartSmartArrange={() => undefined}
      onRetrySmartArrange={() => undefined}
      onPasteScreenshot={() => undefined}
      onAddAttachments={() => undefined}
      onRemoveAttachment={() => undefined}
      onOpenSteps={onOpenSteps}
    />,
  );
}

function draft(overrides: Partial<WorkspaceDraft> = {}): WorkspaceDraft {
  return {
    customerName: "",
    category: "",
    title: "测试任务",
    note: "",
    receivedAt: "2026-09-16",
    startDate: "",
    startTime: "",
    dueDate: "",
    dueTime: "",
    reminderAt: "",
    attachmentPaths: [],
    ...overrides,
  };
}

describe("工作台编辑器的日期字段回显", () => {
  it("仅有开始日期时重新打开仍回到开始时间视图", () => {
    const html = renderEditor(draft({ startDate: "2026-09-16" }));
    expect(html).toContain("当前记录开始时间");
  });

  it("同时有开始和交付日期时默认交付视图，开始日期仍由切换按钮可达", () => {
    const html = renderEditor(draft({ startDate: "2026-09-16", dueDate: "2026-09-20" }));
    expect(html).toContain("当前记录交付时间");
    expect(html).toContain("点击切换到开始时间");
  });
});

describe("剪贴板整理入口文案", () => {
  it("可用智能整理时说明整理内容来自剪贴板", () => {
    expect(renderEditor(draft(), true, false)).toContain("从剪贴板智能整理");
  });
});

describe("步骤入口可发现性", () => {
  it("两模式新增与编辑均在任务标题行显示轻图标入口", () => {
    for (const variant of ["quick", "full"] as const) for (const editing of [false,true]) {
      const html=renderEditor(draft(),false,editing,variant,()=>undefined);
      expect(html).toContain('aria-label="步骤"');
      expect(html).not.toContain("更多任务选项");
      expect(html).toMatch(/class="form-label-row editor-task-heading"[^]*?class="editor-steps-trigger"[^]*?class="task-steps-icon"/);
    }
  });
  it("有步骤时图标加有效步数，保留浅蓝状态，不误显示完成比例", () => {
    const steps=Array.from({length:4},(_,index)=>({id:String(index),text:`内容${index+1}`,completed:index===0}));
    steps.push({id:"blank",text:"  ",completed:false});
    for(const variant of ["quick","full"] as const) {
      const html=renderEditor(draft({steps}),false,true,variant,()=>undefined);
      expect(html).toContain('aria-label="4步"');
      expect(html).toMatch(/class="editor-steps-trigger has-steps"[^]*?<span>4步<\/span><\/button>/);
      expect(html).not.toContain("1/4");
    }
  });
  it("删除全部有效步骤后恢复普通入口，不留下数字0", () => {
    for(const steps of [[],[{id:"blank",text:"  ",completed:false}]]) {
      const html=renderEditor(draft({steps}),false,true,"quick",()=>undefined);
      expect(html).toContain('aria-label="步骤"');
      expect(html).toContain('class="editor-steps-trigger"');
      expect(html).not.toContain("has-steps");
    }
  });
});

describe("日期与提醒的轻量摘要",()=>{
  it("设日期后摘要原位替换快捷组，提醒简写且独立可清除",()=>{
    const html=renderEditor(draft({dueDate:"2026-10-31",dueTime:"16:30",reminderAt:"2026-10-30T09:00",repeat:{unit:"month",interval:1,anchor:"2026-10-31",weekdays:[5],monthDay:31,until:null,mode:"fixed"}}));
    expect(html).toContain("10月31日");expect(html).toContain("16:30");expect(html).toContain("每月31日");
    expect(html).not.toContain('aria-label="快速设置日期"');expect(html).toContain('aria-label="取消交付日期"');expect(html).toContain('aria-label="清除提醒"');
    expect(html).toContain('class="editor-reminder-compact">09:00</span>');
    expect(html).toContain('title="提醒：2026-10-30 09:00，点击修改"');
  });
});
