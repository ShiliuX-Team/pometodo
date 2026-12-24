import { expect, it } from "vitest";
import { DOCK_FACE, MENU_POOL } from "./director";
import { DROP_FACE, DROP_FAILURE_FACE } from "./drop";
import { readFileSync } from "node:fs";

it("贴边打盹，观察组使用斜眼东张西望偷瞄，19只用于受挫", () => {
  expect(DOCK_FACE).toBe("01");
  expect(MENU_POOL).toEqual(["14", "21", "16"]);
  expect(DROP_FACE).toBe("04");
  expect(DROP_FAILURE_FACE).toBe("19");
});
it("不再因为刷新发现历史逾期就额外催促", () => {
  const source = readFileSync(new URL("../FloatingBall.tsx", import.meta.url), "utf8");
  expect(source).not.toContain("这件还等着呢");
  expect(source).not.toContain('showScene("overdue"');
});

it("显示器宽度变化触发朝向重算，不能只依赖球位变化", () => {
  const source = readFileSync(new URL("../FloatingBall.tsx", import.meta.url), "utf8");
  expect(source).toContain("setFacingWidth(window.innerWidth)");
  expect(source).toContain('>= facingWidth / 2 ? "left" : "right"');
});
