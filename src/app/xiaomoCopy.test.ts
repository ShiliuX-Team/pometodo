import { describe, expect, it } from "vitest";
import { XIAOMO_PERSONA_ID, dragFace, dragLine, selectionShortcutLine, taskLine } from "./xiaomoCopy";

describe("小沫职场冷幽默话术池", () => {
  it("固定第一人格，不退回老式桌宠口吻", () => {
    expect(XIAOMO_PERSONA_ID).toBe("office-dry-wit-v1");
    expect(taskLine("start")).toBe("开整");
    expect(taskLine("create")).toBe("记下了");
    expect(taskLine("append")).toBe("补上了");
    expect(taskLine("complete")).toBe("成了");
    expect(taskLine("reopen")).toBe("看来还有下集");
    expect(taskLine("hold")).toBe("先放放");
    expect(taskLine("waiting")).toBe("等个准话");
    expect(taskLine("waiting-cancel")).toBe("接着办");
  });

  it("拖动四个阶段各有短句和表情，不在每个 mousemove 上重复播报", () => {
    expect(dragLine("start")).toBe("又换地儿啊！");
    expect(dragLine("edge")).toBe("战术性贴边");
    expect(dragLine("edge", 1)).toBe("战术性贴边");
    expect(dragLine("middle")).toBe("就这儿吧");
    expect(dragLine("middle", 1)).toBe("就这儿吧");
    expect(dragFace("start")).toBe("25");
    expect(dragFace("edge")).toBe("10");
    expect(dragFace("middle")).toBe("04");
    expect(dragFace("docked")).toBe("16");
  });

  it("快速整理沿用小沫的职场搭子语气，并只在待办草稿打开后报完成", () => {
    expect(selectionShortcutLine("start")).toBe("整理中 ..");
    expect(selectionShortcutLine("complete")).toBe("好了！");
    for (const action of ["start", "complete", "reopen", "hold", "waiting", "waiting-cancel"] as const) {
      expect(taskLine(action)).not.toContain("。");
      expect(taskLine(action, 1)).not.toContain("。");
    }
    for (const stage of ["start", "edge", "middle", "docked"] as const) {
      expect(dragLine(stage)).not.toContain("。");
      expect(dragLine(stage, 1)).not.toContain("。");
    }
  });

  it("所有候选都保持短句，池子可以继续扩充但不强行随机", () => {
    for (const action of ["start", "complete", "reopen", "hold", "waiting", "waiting-cancel"] as const) {
      expect(taskLine(action).length).toBeLessThanOrEqual(16);
      expect(taskLine(action, 1).length).toBeLessThanOrEqual(16);
    }
    for (const stage of ["start", "edge", "middle", "docked"] as const) {
      expect(dragLine(stage).length).toBeLessThanOrEqual(12);
      expect(dragLine(stage, 1).length).toBeLessThanOrEqual(12);
    }
  });
});
