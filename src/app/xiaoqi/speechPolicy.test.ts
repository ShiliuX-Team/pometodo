import { expect, it } from "vitest";
import { speechAllowed } from "./speech";

it("关闭互动话语只禁闲聊，必要进度、失败及说明保留", () => {
  expect(speechAllowed(false, "interaction")).toBe(false);
  for (const purpose of ["progress", "error", "instruction"] as const) {
    expect(speechAllowed(false, purpose)).toBe(true);
  }
  expect(speechAllowed(true, "interaction")).toBe(true);
});
