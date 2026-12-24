import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RELEASE_LETTER_SEEN_KEY, RELEASE_LETTER_VERSION, releaseLetter, releaseLetterFor } from "./releaseLetter";

const tauriConfPath = fileURLToPath(new URL("../../src-tauri/tauri.conf.json", import.meta.url));
const appShellPath = fileURLToPath(new URL("../app/AppShell.tsx", import.meta.url));

describe("每版一封信", () => {
  it("更新信绑定到 0.2.18", () => {
    expect(RELEASE_LETTER_VERSION).toBe("0.2.18");
  });

  it("信的版本必须和要发的这一版对齐——对不上就是发版前还没写这封", () => {
    const config = JSON.parse(readFileSync(tauriConfPath, "utf8")) as { version: string };
    expect(config.version).toBe(RELEASE_LETTER_VERSION);
  });

  it("Windows打包校验的四处版本与更新信一致", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
    const cargo = readFileSync(new URL("../../src-tauri/Cargo.toml", import.meta.url), "utf8");
    const lock = readFileSync(new URL("../../src-tauri/Cargo.lock", import.meta.url), "utf8");
    expect(pkg.version).toBe(RELEASE_LETTER_VERSION);
    expect(cargo.match(/^version\s*=\s*"([^"]+)"/m)?.[1]).toBe(RELEASE_LETTER_VERSION);
    expect(lock.match(/name = "pometodo-desktop"\r?\nversion = "([^"]+)"/)?.[1]).toBe(RELEASE_LETTER_VERSION);
  });

  it("只认本机这一版：版本对不上既不弹，也不给「关于」里的入口", () => {
    expect(releaseLetterFor(RELEASE_LETTER_VERSION)).toBe(releaseLetter);
    expect(releaseLetterFor("0.1.4")).toBeNull();
    expect(releaseLetterFor("0.2.0")).toBeNull();
    expect(releaseLetterFor("0.2.5")).toBeNull();
    expect(releaseLetterFor("0.2.6")).toBeNull();
    expect(releaseLetterFor("0.2.7")).toBeNull();
    expect(releaseLetterFor("0.2.8")).toBeNull();
    expect(releaseLetterFor("0.2.9")).toBeNull();
    expect(releaseLetterFor("0.2.10")).toBeNull();
    expect(releaseLetterFor("0.2.11")).toBeNull();
    expect(releaseLetterFor("0.2.12")).toBeNull();
    expect(releaseLetterFor("0.2.13")).toBeNull();
    expect(releaseLetterFor("0.2.14")).toBeNull();
    expect(releaseLetterFor("0.2.15")).toBeNull();
    expect(releaseLetterFor("0.2.16")).toBeNull();
    expect(releaseLetterFor("0.2.17")).toBeNull();
  });

  it("第一行当标题用，所以短；正文保留作者排好的换行", () => {
    const [heading, ...rest] = releaseLetter.split("\n");
    expect(heading.length).toBeLessThanOrEqual(24);
    expect(rest.join("\n")).toContain("\n");
  });

  it("这版真正交付的东西，信里得点得到名字", () => {
    expect(releaseLetter).toContain("正常退出旧版");
    expect(releaseLetter).toContain("临时测试目录");
    expect(releaseLetter).toContain("管理员");
    expect(releaseLetter).toContain("任务与附件原样保留");
    expect(releaseLetter).toContain("备份");
    // 红线：不夸口、不许诺、不再带群二维码。
    expect(releaseLetter).not.toContain("永久免费");
    expect(releaseLetter).not.toContain("无限");
    expect(releaseLetter).not.toContain("微信群二维码");
    expect(releaseLetter).not.toContain("扫码加入");
  });

  it("更新信简短、直接，使用面向用户的语气", () => {
    expect(releaseLetter).not.toContain("我们");
    expect(releaseLetter.split("\n")[0]).toBe("0.2.18 更新说明");
    expect(releaseLetter.length).toBeLessThan(400);
  });

  it("弹之前先记下已读版本号：还没点掉就重启，下次开机不该再弹一遍", () => {
    const shell = readFileSync(appShellPath, "utf8");
    expect(shell).toContain("window.localStorage.getItem(RELEASE_LETTER_SEEN_KEY)");
    expect(shell).toContain("if (seen === info.version) return;");
    // 0.2.17 起更新信不再带微信群二维码。
    expect(shell).not.toContain("releaseLetterWechat");
    expect(shell).not.toContain("微信交流群");
    expect(shell).not.toContain("release-letter-wechat");
    // 记本机不入库：同一封信不该因为同步到另一台机器就在那边也弹一次。
    expect(RELEASE_LETTER_SEEN_KEY).toBe("pometodo.release-letter-seen");
  });
});
