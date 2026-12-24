import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createGuessSearchRunner, readSearchGuessEnabled } from "../features/todo/searchGuess";

const shell = readFileSync(new URL("./AppShell.tsx", import.meta.url), "utf8");
const todo = readFileSync(new URL("../features/todo/TodoPage.tsx", import.meta.url), "utf8");
const settings = readFileSync(new URL("../features/settings/SettingsPage.tsx", import.meta.url), "utf8");

// 执行磁盘上的真实接线表达式/回调，不在测试里复制能力判据；不启动 Tauri 或访问用户资料。
function expression(source: string, name: string) {
  const value = source.match(new RegExp(`const ${name} = ([^;]+);`))?.[1];
  if (!value) throw new Error(`missing ${name}`);
  return value;
}
const allowedFor = new Function("info", `return ${expression(shell, "searchGuessAllowed")};`);

describe("语义搜索构建能力门禁", () => {
  it.each([
    [null, false],
    [{ floatingBallSkin: "xiaomo" }, false],
    [{ floatingBallSkin: "xiaomo", semanticSearchAvailable: false }, false],
    [{ floatingBallSkin: "xiaomo", semanticSearchAvailable: "true" }, false],
    [{ floatingBallSkin: "classic", semanticSearchAvailable: true }, false],
    [{ floatingBallSkin: "xiaomo", semanticSearchAvailable: true }, true],
  ])("能力与皮肤组合 %j → %s", (info, expected) => {
    expect(allowedFor(info)).toBe(expected);
  });

  it.each([false, true])("allowed=%s 时宿主状态读取遵守门禁", allowed => {
    const effect = [...shell.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/g)]
      .find(match => match[1].includes("semanticModelServices.read()"));
    expect(effect).toBeDefined();
    const read = vi.fn(async () => ({ phase: "none", reason: null, modelReady: false }));
    new Function("searchGuessAllowed", "semanticModelServices", "setSemanticModel", "setSemanticStatusRead", effect![1])(
      allowed, { read }, vi.fn(), vi.fn(),
    );
    expect(read).toHaveBeenCalledTimes(allowed ? 1 : 0);
    expect(effect![2]).toContain("searchGuessAllowed");
  });

  it.each([false, true])("allowed=%s 时准备入口本身也遵守门禁", allowed => {
    const callback = shell.match(/const startSemanticPrepare = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[([^\]]*)\]\);/);
    expect(callback).not.toBeNull();
    const prepare = vi.fn(async () => ({ phase: "ready", reason: null, modelReady: true }));
    new Function("searchGuessAllowed", "semanticPrepareStartedRef", "setSemanticModel", "semanticModelServices", callback![1])(
      allowed, { current: false }, vi.fn(), { prepare },
    );
    expect(prepare).toHaveBeenCalledTimes(allowed ? 1 : 0);
    expect(callback![2]).toContain("searchGuessAllowed");
  });

  it.each([undefined, false])("旧 guess=true 在能力 %s 时也不能发出搜索请求", async capability => {
    const persisted = { getItem: () => "1" } as unknown as Storage;
    const guessSettingOn = readSearchGuessEnabled(persisted);
    expect(guessSettingOn).toBe(true);
    const searchGuessAllowed = allowedFor({ floatingBallSkin: "xiaomo", semanticSearchAvailable: capability });
    const active = new Function("searchGuessAllowed", "guessSettingOn", "guessModelReady", "semanticSearch", "searching", "showOverview",
      `return ${expression(todo, "guessActive")};`)(searchGuessAllowed, guessSettingOn, true, () => undefined, true, false);
    const request = vi.fn(async () => ({ fieldIds: [], guessIds: [] }));
    const timers: Array<() => void> = [];
    const runner = createGuessSearchRunner({ request, setTimer: callback => timers.push(callback), clearTimer: () => undefined });
    try {
      runner.setEnabled(active);
      runner.onQuery("虚构关键词");
      timers.forEach(callback => callback());
      expect(request).not.toHaveBeenCalled();
      expect(active).toBe(false);
    } finally { runner.dispose(); }
  });

  it("待办页不可用时拿不到搜索/探测入口与准备状态，设置页收到同一构建能力", () => {
    expect(shell).toContain("semanticSearch={searchGuessAllowed ? semanticSearch : undefined}");
    expect(shell).toContain("semanticStatus={searchGuessAllowed ? semanticStatusProbe : undefined}");
    expect(shell).toContain("semanticModelPhase={searchGuessAllowed ? semanticModel.phase : undefined}");
    expect(shell).toContain("semanticSearchAvailable={info.semanticSearchAvailable === true}");
    expect(settings).toContain("semanticSearchAvailable = false");
    expect(settings).toContain("semanticSearchAvailable={semanticSearchAvailable}");
    expect(settings).toMatch(/function changeSearchGuess\(next: boolean\) \{\s*if \(!semanticSearchAvailable\) return;/);
  });
});
