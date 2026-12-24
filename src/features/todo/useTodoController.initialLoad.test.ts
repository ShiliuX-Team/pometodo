import { beforeEach, expect, it, vi } from "vitest";
import type { TodoServices } from "../../contracts/todo";
import { useTodoController } from "./useTodoController";

const hooks = vi.hoisted(() => ({ value: undefined as boolean | undefined, effects: [] as (() => void | (() => void))[], set: vi.fn() }));
vi.mock("react", async original => ({ ...await original<typeof import("react")>(),
  useMemo: (create: () => unknown) => create(),
  useState: (initial: boolean) => { hooks.value ??= initial; return [hooks.value, (value: boolean) => { hooks.value = value; hooks.set(value); }]; },
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect); },
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
beforeEach(() => { hooks.value = undefined; hooks.effects = []; hooks.set.mockClear(); });

it("首次列表响应之前不能把空闲初值当作加载完成", async () => {
  let resolve!: (value: unknown[]) => void;
  const list = new Promise<unknown[]>(done => { resolve = done; });
  const hook = useTodoController({ listTasks: () => list } as unknown as TodoServices);
  expect(hook.initialLoadSettled).toBe(false);
  const stop = hooks.effects[0]();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  expect(hooks.value).toBe(false);
  resolve([]);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  expect(hooks.value).toBe(true);
  stop?.();
});

it("卸载后迟到列表不能恢复已撤下页面的退出许可", async () => {
  let resolve!: (value: unknown[]) => void;
  const list = new Promise<unknown[]>(done => { resolve = done; });
  useTodoController({ listTasks: () => list } as unknown as TodoServices);
  const stop = hooks.effects[0]();
  stop?.();
  resolve([]);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  expect(hooks.value).toBe(false);
});
