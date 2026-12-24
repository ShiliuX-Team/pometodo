import { readFileSync, existsSync } from "node:fs";
import { expect, test } from "vitest";
const root = new URL("../", import.meta.url);
const path = (p: string) => new URL(p, root);
const read = (p: string) => readFileSync(path(p), "utf8");
const conf = JSON.parse(read("src-tauri/tauri.conf.json"));

test("community app, Windows installer and data stay separate", () => {
  expect(conf.identifier).toBe("com.pome.todo.community-preview");
  expect(conf.mainBinaryName).toBe("pometodo-community-preview");
  expect(conf.productName).toBe("PomeTodo Community Preview");
  expect(conf.bundle).toMatchObject({ active: false, publisher: conf.productName,
    windows: { nsis: { installMode: "currentUser", startMenuFolder: conf.productName } } });
  expect(conf.bundle.windows.nsis.template).toBeUndefined();
  expect(conf.bundle.windows.nsis.headerImage).toBeUndefined();
  expect(conf.bundle.icon.every((p: string) => existsSync(path("src-tauri/" + p)))).toBe(true);
  expect(read("src-tauri/src/runtime_profile.rs")).toContain('"community-preview-data"');
});

test("production-only code and build injection are not part of this source profile", () => {
  expect(existsSync(path("src/features/official"))).toBe(false);
  expect(existsSync(path("src-tauri/src/official.rs"))).toBe(false);
  expect(read("vite.config.ts")).not.toContain("POMETODO_SERVICE_EXTENSION");
  expect(read("src-tauri/src/distribution.rs")).not.toContain("www.shiliux.com");
  expect(read("src-tauri/src/updates.rs")).toContain("require_updates()?");
  expect(read("src-tauri/src/semantic_assets.rs")).toMatch(/if crate::runtime_profile::COMMUNITY_PREVIEW\s*\{\s*return report/);
});
test("community updater is only a compatibility API, not the official update implementation", () => {
  const updater = read("src-tauri/src/updates.rs");
  expect(existsSync(path("src-tauri/src/updates"))).toBe(false);
  expect(updater).not.toMatch(/reqwest|std::process|std::fs|cache::|\.await/);
  expect(updater).toContain('channel: "community-preview"');
  expect(updater).toContain("available: false");
  expect(updater).toContain("release: None");
  expect(read("src-tauri/src/lib.rs")).not.toContain("updates::cleanup_on_start");
  expect(read("src-tauri/src/webview_runtime.rs")).not.toContain("crate::updates::");
  expect(read("src/contracts/updates.ts")).toContain('"community-preview"');
});
