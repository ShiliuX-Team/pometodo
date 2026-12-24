import { describe, expect, it } from "vitest";
import {
  DEFAULT_TODO_TAB_ORDER,
  getTodoTabLabel,
  getTodoTabDisplayLabel,
  moveTodoTab,
  normalizeTodoTabHidden,
  isTodoTabVisible,
  normalizeTodoTabLabels,
  normalizeTodoTabOrder,
  prepareTodoTabLabelsCommit,
  prepareTodoTabLabelCommit,
  todoTabWindowMinWidth,
  validateTodoTabLabel,
  VIEW_TO_TAB_KEY,
  customizedViews,
  sameTodoTabLabels,
  withTabLabel,
  withoutTabLabel,
} from "./statusTabs";
import type { TodoTabLabelKey } from "../../contracts/todoTabs";

describe("任务标签配置", () => {
  it("旧设置缺少顺序时使用默认顺序", () => {
    expect(normalizeTodoTabOrder()).toEqual(DEFAULT_TODO_TAB_ORDER);
    expect(normalizeTodoTabOrder("pending,unknown,pending")).toEqual([
      "pending",
      "today",
      "in_progress",
      "completed",
    ]);
  });

  it("顺序只保留已知标签，并把缺少的标签补到末尾", () => {
    expect(normalizeTodoTabOrder(["completed", "today", "completed"])).toEqual([
      "completed",
      "today",
      "pending",
      "in_progress",
    ]);
  });

  it("排序只改变展示顺序，不改变标签键", () => {
    expect(moveTodoTab(DEFAULT_TODO_TAB_ORDER, "completed", "pending")).toEqual([
      "today",
      "completed",
      "pending",
      "in_progress",
    ]);
    expect(moveTodoTab(DEFAULT_TODO_TAB_ORDER, "pending", "pending")).toEqual(
      DEFAULT_TODO_TAB_ORDER,
    );
  });

  it("标签覆盖只接受已知键和非空文字，不限制名称长度", () => {
    expect(normalizeTodoTabLabels({ pending: "待处理", unknown: "忽略", completed: " " })).toEqual({
      pending: "待处理",
    });
    expect(validateTodoTabLabel("  待处理  ")).toEqual({ ok: true, value: "待处理" });
    expect(validateTodoTabLabel(" ").ok).toBe(false);
    expect(validateTodoTabLabel("这是一个较长的自定义任务分类名称").ok).toBe(true);
    expect(validateTodoTabLabel("😀😀😀😀😀😀😀😀😀😀😀😀").ok).toBe(true);
    expect(validateTodoTabLabel("😀😀😀😀😀😀😀😀😀😀😀😀😀").ok).toBe(true);
  });

  it("没有自定义覆盖时使用当前场景的默认文字", () => {
    expect(getTodoTabLabel("today", {}, "今天")).toBe("今天");
    expect(getTodoTabLabel("pending", {}, "今天")).toBe("未开始");
    expect(getTodoTabLabel("pending", { pending: "待处理" }, "今天")).toBe("待处理");
  });

  it("编辑状态优先显示标签草稿，普通状态显示已保存文字", () => {
    expect(getTodoTabDisplayLabel("未完成", "待处理", true)).toBe("待处理");
    expect(getTodoTabDisplayLabel("未完成", "待处理", false)).toBe("未完成");
    expect(getTodoTabDisplayLabel("未完成", undefined, true)).toBe("未完成");
  });

  it("原位编辑只提交失焦后的单个标签，未改动时不产生保存", () => {
    expect(prepareTodoTabLabelCommit("未完成", "  待处理  ")).toEqual({
      ok: true,
      value: "待处理",
      changed: true,
    });
    expect(prepareTodoTabLabelCommit("未完成", " 未完成 ")).toEqual({
      ok: true,
      value: "未完成",
      changed: false,
    });
  });

  it("编辑多个标签后由一次保存合并提交，并保留未修改的覆盖", () => {
    expect(prepareTodoTabLabelsCommit(
      { today: "今天", pending: "未完成", in_progress: "进行中", completed: "已完成", archived: "已搁置" },
      { today: "今日", pending: "待处理", in_progress: "进行中", completed: "已完成", archived: "已搁置" },
      { completed: "已办" },
    )).toEqual({
      ok: true,
      value: { today: "今日", pending: "待处理", completed: "已办" },
      changed: true,
    });
  });

  it("没有已搁置标签时也能保存普通标签，并保留隐藏的已搁置覆盖", () => {
    const current = {
      today: "今天",
      pending: "未完成",
      in_progress: "进行中",
      completed: "已完成",
    } as unknown as Record<TodoTabLabelKey, string>;
    const draft = { ...current, pending: "待处理" };
    expect(prepareTodoTabLabelsCommit(current, draft, { archived: "搁置" })).toEqual({
      ok: true,
      value: { archived: "搁置", pending: "待处理" },
      changed: true,
    });
  });

  it("归档标签与普通标签共用默认值与保存格式", () => {
    const normalized = normalizeTodoTabLabels({ completed: "已完成", archived: "搁置" });
    expect(normalized.archived).toBe("搁置");
    expect(getTodoTabLabel("archived", normalized, "今天")).toBe("搁置");
    expect(getTodoTabLabel("archived", {}, "今天")).toBe("已搁置");
  });

  it("窗口最小宽度包含操作区和 Tab 后的 20 像素安全间距", () => {
    expect(todoTabWindowMinWidth(520, 28)).toBe(568);
    expect(todoTabWindowMinWidth(240, 28)).toBe(400);
    expect(todoTabWindowMinWidth(520, 28, 32, 8)).toBe(608);
  });


  it("隐藏的状态键只保留已知项并去重", () => {
    // 只影响显示：未知键、重复键直接忽略，不因为一条脏数据就整页报错。
    expect(normalizeTodoTabHidden(["archived", "pending", "pending", "not-a-tab"])).toEqual([
      "archived",
      "pending",
    ]);
    expect(normalizeTodoTabHidden(undefined)).toEqual([]);
    expect(normalizeTodoTabHidden("archived")).toEqual([]);
  });

  it("浮球定位到隐藏状态时临时显示入口，离开后仍按原隐藏设置", () => {
    const hidden = normalizeTodoTabHidden(["pending", "archived"]);
    expect(isTodoTabVisible("pending", hidden, 2, null)).toBe(false);
    expect(isTodoTabVisible("pending", hidden, 2, "pending")).toBe(true);
    expect(isTodoTabVisible("pending", hidden, 0, "pending")).toBe(true);
    expect(isTodoTabVisible("archived", hidden, 1, "stopped")).toBe(true);
    expect(isTodoTabVisible("pending", hidden, 2, null)).toBe(false);
    expect(isTodoTabVisible("today", hidden, 0, null)).toBe(false);
  });
});

describe("侧栏条目的状态改名", () => {
  it("侧栏的「已搁置」对应设置里的 archived 标签，不是另起一个键", () => {
    // 这两边曾经是两套名字：侧栏叫 stopped、设置存 archived。
    // 对不上就会出现"改了名没反应"，所以固定在这里断言。
    expect(VIEW_TO_TAB_KEY.stopped).toBe("archived");
    expect(VIEW_TO_TAB_KEY["in-progress"]).toBe("in_progress");
    expect(Object.values(VIEW_TO_TAB_KEY)).toHaveLength(5);
  });

  it("改名只覆盖那一个键，其他状态的名字保持不动", () => {
    const before = { pending: "未开始", archived: "搁置" };
    const next = withTabLabel(before, "today", "今天要做");
    expect(next).toEqual({ pending: "未开始", archived: "搁置", today: "今天要做" });
    expect(before).toEqual({ pending: "未开始", archived: "搁置" });
  });

  it("恢复默认名称是把这个键去掉，不能留下空字符串", () => {
    // 留空字符串会被后端校验当成非法值整批拒收，也就永远恢复不了默认名。
    const next = withoutTabLabel({ pending: "待办", archived: "搁置" }, "pending");
    expect(next).toEqual({ archived: "搁置" });
    expect(withTabLabel({}, "pending", "").pending).toBe("");
  });

  it("只有改过名字的状态才给出「恢复默认名称」", () => {
    expect(customizedViews({ pending: "待办" })).toEqual(["pending"]);
    expect(customizedViews({ archived: "搁置" })).toEqual(["stopped"]);
    expect(customizedViews({})).toEqual([]);
    expect(customizedViews({ pending: "   " })).toEqual([]);
    // 未知键不该凭空造出一个侧栏条目。
    expect(customizedViews({ "not-a-tab": "无" })).toEqual([]);
  });

  it("没改过的名字不算变化，不该触发保存与「已保存」提示", () => {
    // 点名进输入框再点出来，什么都没动；如果这里判定成"有变化"，
    // 就会平白写一次库并弹一句「名称已保存」，让人以为自己动了什么。
    const saved = { pending: "未开始", archived: "搁置" };
    expect(sameTodoTabLabels({ ...saved }, saved)).toBe(true);
    expect(sameTodoTabLabels({ archived: "搁置", pending: "未开始" }, saved)).toBe(true);
    expect(sameTodoTabLabels({}, {})).toBe(true);
  });

  it("改了名、加了键、删了键都算变化", () => {
    expect(sameTodoTabLabels({ pending: "待办" }, { pending: "未开始" })).toBe(false);
    expect(sameTodoTabLabels({ pending: "未开始", today: "今天要做" }, { pending: "未开始" })).toBe(false);
    expect(sameTodoTabLabels({}, { pending: "未开始" })).toBe(false);
    // 键在但值是空串，与键不存在是同一件事（空名本来就不允许保存），
    // 这里按"没变化"处理，免得把一次空白输入也算成改动。
    expect(sameTodoTabLabels({ pending: "" }, {})).toBe(true);
  });
});
