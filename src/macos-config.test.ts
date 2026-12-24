import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import viteConfig from "../vite.config";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

function readProjectJson(path: string): Record<string, any> {
  return JSON.parse(readFileSync(join(projectRoot, path), "utf8"));
}

describe("PomeTodo macOS 构建配置", () => {

  it("将前端语法降到 macOS 10.13 自带 WebKit 可解析的级别", () => {
    expect(viteConfig.build?.target).toBe("safari11");
  });
});
