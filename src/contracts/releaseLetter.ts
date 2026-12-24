/** 每一版发给用户的那封信。
 *
 *  文案内置在客户端，不从更新清单读：清单里那份 `releaseNotes` 说的是"将要装的那版"，
 *  装完之后本机版本的说明在本地已经没有；而 0.1.4 那侧也没有把说明存下来的逻辑。
 *  靠清单落盘的话，第一次升级（0.2.0 → 0.2.1）永远弹不出来。
 *
 *  代价是发版时两处都要写（清单的 releaseNotes ＋ 这里），所以 `releaseLetter.test.ts`
 *  钉住这里的版本必须和 `tauri.conf.json` 一致——对不上就是这封信还没换，测试直接红。 */
export const RELEASE_LETTER_VERSION = "0.2.18";

/** 已读记本机，不入库：换机、重装不该把同一封信再弹一次，更不该占一个需要同步的设置字段。 */
export const RELEASE_LETTER_SEEN_KEY = "pometodo.release-letter-seen";

/** 正文第一行当标题用（弹窗不另起标题栏），其余按作者排好的换行原样显示。 */
export const releaseLetter = `0.2.18 更新说明

更新与安装
· 更新交接：先正常退出旧版，再安装并打开新版
· 安装位置：不再自动沿用临时测试目录，保留有效的自选安装位置
· 系统目录旧版：迁移到用户目录，清理旧版时需要管理员授权
· 资料保留：任务与附件原样保留，同目录更新覆盖前备份程序文件`;

/** 这一版的信；对不上版本（比如还在跑旧版）就返回 null，弹窗和「关于」里的入口都不出现。 */
export function releaseLetterFor(version: string): string | null {
  return version === RELEASE_LETTER_VERSION ? releaseLetter : null;
}
