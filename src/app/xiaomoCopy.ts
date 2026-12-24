/**
 * 小沫第一人格：职场冷幽默。
 *
 * 这里先放可复用的小句池，按编号取值而不是立即随机，保证同一事件可回放、可测试；
 * 未来接入“性格插座”时，只需替换这一层，不必到处改浮球逻辑。
 */
export const XIAOMO_PERSONA_ID = "office-dry-wit-v1";

export type XiaomoTaskAction = "create" | "append" | "start" | "complete" | "today-complete" | "reopen" | "hold" | "waiting" | "waiting-cancel";
export type XiaomoDragStage = "start" | "edge" | "middle" | "docked";
export type XiaomoSelectionShortcutStage = "start" | "complete";

const TASK_LINES: Record<XiaomoTaskAction, readonly string[]> = {
  create: ["记下了"],
  append: ["补上了"],
  start: ["开整"],
  complete: ["成了"],
  "today-complete": ["完活儿！"],
  reopen: ["看来还有下集"],
  hold: ["先放放"],
  waiting: ["等个准话"],
  "waiting-cancel": ["接着办"],
};

const DRAG_LINES: Record<XiaomoDragStage, readonly string[]> = {
  start: ["又换地儿啊！"],
  edge: ["战术性贴边"],
  middle: ["就这儿吧"],
  // 贴边落位不再播报，这里只保留接口兼容；实际落位只切表情，不调用 dragLine。
  docked: ["贴边待命"],
};

const DRAG_FACES: Record<XiaomoDragStage, readonly string[]> = {
  start: ["25", "10"],
  edge: ["10", "25"],
  middle: ["04", "10"],
  docked: ["16"],
};

const SELECTION_SHORTCUT_LINES: Record<XiaomoSelectionShortcutStage, string> = {
  start: "整理中 ..",
  complete: "好了！",
};

function pick(pool: readonly string[], index: number): string {
  if (pool.length === 0) return "";
  const at = Math.trunc(index);
  return pool[((at % pool.length) + pool.length) % pool.length] ?? pool[0] ?? "";
}

export function taskLine(action: XiaomoTaskAction, index = 0): string {
  return pick(TASK_LINES[action], index);
}

export function selectionShortcutLine(stage: XiaomoSelectionShortcutStage): string {
  return SELECTION_SHORTCUT_LINES[stage];
}

export function dragLine(stage: XiaomoDragStage, index = 0): string {
  return pick(DRAG_LINES[stage], index);
}

export function dragFace(stage: XiaomoDragStage, index = 0): string {
  return pick(DRAG_FACES[stage], index);
}
