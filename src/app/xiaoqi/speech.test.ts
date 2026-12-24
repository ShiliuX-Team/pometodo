import { describe, expect, it } from "vitest";
import { speechWins } from "./speech";

describe("球说话的那一格", () => {
  it("高一层顶掉在说的，同层后来者顶掉前者，低一层直接丢弃", () => {
    expect(speechWins(null, "hover")).toBe(true);
    expect(speechWins("hover", "scene")).toBe(true);
    expect(speechWins("scene", "reply")).toBe(true);
    expect(speechWins("reply", "reply")).toBe(true);
    // 回执正在说，场景与概要都不许插嘴——也不排队，免得留下看不见的"待说的话"。
    expect(speechWins("reply", "scene")).toBe(false);
    expect(speechWins("reply", "hover")).toBe(false);
    expect(speechWins("scene", "hover")).toBe(false);
  });

});
