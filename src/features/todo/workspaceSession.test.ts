import { describe, expect, it } from "vitest";
import {
  beginTemporaryWorkbench,
  createWorkspaceSession,
  recordWorkspaceIntent,
  resolveWorkspaceEditorExit,
} from "./workspaceSession";

const context = { status: "pending", search: "海报", scrollTop: 360 } as const;

describe("正式版临时完整编辑会话", () => {
  it("成功退出后返回快捷面板和原列表上下文", () => {
    const result = resolveWorkspaceEditorExit(beginTemporaryWorkbench(context), { exited: true });
    expect(result.targetMode).toBe("quick");
    expect(result.returnContext).toEqual(context);
    expect(result.session).toEqual(createWorkspaceSession());
  });

  it("保存失败时保留会话，不导航", () => {
    const session = beginTemporaryWorkbench(context);
    expect(resolveWorkspaceEditorExit(session, { exited: false })).toEqual({
      session,
      targetMode: null,
      returnContext: null,
    });
  });

  it("用户主动留在工作台会覆盖临时返回意图", () => {
    const session = recordWorkspaceIntent(beginTemporaryWorkbench(context), {
      source: "manual",
      nextMode: "workbench",
    });
    const result = resolveWorkspaceEditorExit(session, { exited: true });
    expect(result.targetMode).toBeNull();
    expect(result.returnContext).toBeNull();
  });
});
