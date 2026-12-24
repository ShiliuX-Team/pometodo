# PomeTodo 社区源码预览版

PomeTodo 是 Windows 轻量待办工具。此分支是独立的社区源码预览，基于新版桌面客户端，保留新版工作台、本地待办、截图附件、备份、浮球、专注计时、小沫提醒逻辑及自带 API Key 的智能整理。经典版仍保留在 main 分支和原有版本发布页。

## 使用范围

- Windows 10 / 11 x64；其他平台尚未完成验证。
- 本地待办无需登录，数据使用独立目录。社区版没有官网账号、付费服务、微信小程序同步或官方自动更新；自带 Key 请求会发送到自己选择的服务商（DeepSeek、千问、智谱），费用由自己的服务商账户承担。
- 小沫原版动画及未确认授权的旧品牌素材未随源码分发，预览版使用独立替代图形。没有附带模型权重或字体二进制。
- 本次仅发布源码，不提供安装包。下载 ZIP 后不能直接运行软件；请勿覆盖正式版数据，开发与测试使用虚构资料。

## 开发与构建

准备 Windows 10 / 11 x64、Node.js 22（至少 22.13）、pnpm 11、Rust stable、Visual Studio C++ Build Tools、Windows SDK 和 WebView2。参考 [Tauri Windows 构建环境](https://v2.tauri.app/start/prerequisites/#windows)。本地中文 OCR 另需系统中文识别组件。

在本仓库根目录执行：

    corepack pnpm install --frozen-lockfile
    corepack pnpm tauri dev
    corepack pnpm build
    corepack pnpm test
    corepack pnpm run build:desktop

首次安装依赖需要联网；完整缓存准备好后才能离线构建。build:desktop 构建可执行文件，不生成安装包，不发布或部署。请保持默认功能配置；official-services 需要独立私有实现，不属于本仓库。semantic-lab 是实验功能，不用于正常构建。

此次预览源代码通过 Windows 本地前端类型检查、生产构建、168 套共 1426 项前端测试，以及 28 项 Windows 原生专项测试（包含两项虚构图片的系统中文 OCR 实测）。这些是定向验证，不代表所有功能、安全、硬件与系统环境已经验收。

## 参与和许可

项目采用 [GPL-3.0-only](LICENSE)；第三方组件的授权和分发边界见 [NOTICE](docs/NOTICE.md)。原有经典版和许可历史保持不变。本次发布不授权第三方未确认素材，也不调整官网商业服务。

社区源码问题请通过 [Issues](https://github.com/ShiliuX-Team/pometodo/issues) 报告，注明 community-preview-20261225、Windows 版本、第一次失败的操作，以及必要的脱敏错误片段。官网版或微信小程序请使用 [ShiliuX 官网](https://www.shiliux.com/)的官方联系方式；安全问题请私下报告，不要公开真实任务、附件、密钥、账户或付款信息。
