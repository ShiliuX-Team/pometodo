import { expect, it } from "vitest";
import type { RepeatRule } from "../../contracts/todo";
import { repeatForSave } from "./repeatDraft";

const rule: RepeatRule = { unit: "month", interval: 1, anchor: "2026-10-31", weekdays: [5], monthDay: 31, until: null, mode: "fixed" };
it("旧任务只改正文省略重复字段，明确删除规则发null，新建写已知规则", () => {
  expect(repeatForSave(null, undefined, true)).toBeUndefined();
  expect(repeatForSave(structuredClone(rule), rule, true)).toBeUndefined();
  expect(repeatForSave(null, rule, true)).toBeNull();
  expect(repeatForSave(rule, null, true)).toEqual(rule);
  expect(repeatForSave(null, null, false)).toBeNull();
  expect(repeatForSave(rule, null, false)).toEqual(rule);
});
