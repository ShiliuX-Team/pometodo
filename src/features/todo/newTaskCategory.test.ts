import { describe, expect, it } from "vitest";
import { NEW_TASK_CATEGORY_KEY, newTaskCategory, rememberNewTaskCategory } from "./newTaskCategory";

function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
}

describe("新增分类偏好", () => {
  it("没有记录时未分类，保存后跨读取恢复原始标识", () => {
    const prefs = storage();
    expect(newTaskCategory(prefs, "all", ["工作"])).toBe("");
    rememberNewTaskCategory(prefs, "工作");
    expect(newTaskCategory(prefs, "all", ["工作"])).toBe("工作");
    expect(prefs.getItem(NEW_TASK_CATEGORY_KEY)).toBe("工作");
  });
  it("明确分类列表优先，包括未分类列表", () => {
    const prefs = storage(); rememberNewTaskCategory(prefs, "工作");
    expect(newTaskCategory(prefs, "生活", ["工作", "生活"])).toBe("生活");
    expect(newTaskCategory(prefs, "", ["工作", "生活"])).toBe("");
  });
  it("删除或隐藏的分类退回未分类，恢复可用后按标识匹配", () => {
    const prefs = storage(); rememberNewTaskCategory(prefs, "Project A");
    expect(newTaskCategory(prefs, "all", ["工作"])).toBe("");
    expect(newTaskCategory(prefs, "all", ["project a"])).toBe("project a");
  });
  it("主动选择未分类覆盖之前记忆", () => {
    const prefs = storage(); rememberNewTaskCategory(prefs, "工作");rememberNewTaskCategory(prefs, "");
    expect(newTaskCategory(prefs, "all", ["工作"])).toBe("");
  });
  it("偏好不可用或空间满时不阻止任务流程", () => {
    const denied = { getItem: () => { throw Error("denied"); }, setItem: () => { throw Error("full"); } };
    expect(newTaskCategory(denied, "all", ["工作"])).toBe("");
    expect(newTaskCategory(denied, "工作", ["工作"])).toBe("工作");
    expect(() => rememberNewTaskCategory(denied, "工作")).not.toThrow();
    expect(newTaskCategory(null, "all", ["工作"])).toBe("");
  });
});
