# 版权与分发范围（社区源码预览版）

PomeTodo 社区源码预览版的项目许可证为 GPL-3.0-only，全文见根目录 LICENSE。底层组件各自的第三方许可证保持有效，不因项目的 GPL 声明而改变。作者早期公开代码及其许可历史不受本次发布影响。以下说明仅适用于这一份源代码树，不是安装包或官方服务的许可声明。

## 直接包含的第三方源码、图标与许可

- selection-hook v2.1.1（0xfullex）：MIT，原始来源与内容校验值见 src-tauri/selection-native/vendor/selection-hook/SOURCE-MANIFEST.json；保留同目录 LICENSE。适配层与构建规则见 src-tauri/selection-native。
- Lucide 图标：ISC；其 Feather 派生图标保留对应 MIT 声明。见 docs/licenses/lucide/LICENSE。
- Phosphor Icons @phosphor-icons/react 2.1.10：MIT，静态路径数据；见 docs/licenses/phosphor/LICENSE。
- pinyin-pro 3.29.4：MIT，依赖由包管理器获取，许可副本见 docs/licenses/pinyin-pro/LICENSE。
- docs/licenses/supplemental.json 保存已核对的额外上游声明；WebView2 许可与通知文本不等于打包了运行环境。此源码包不包含 WebView2 运行环境。
- package.json、pnpm-lock.yaml、Cargo.toml、Cargo.lock 描述构建依赖；第三方依赖仍遵循其各自许可。分发二进制前须核对、随附对应二进制依赖的许可证与所需源码义务。

## 公开范围与隔离

项目自有代码沿用同一作者既有项目的可用逻辑，并保留来源注释。社区源码预览版不含官网账户实现、网关、付费/结算服务、真实用户资料、官方自动更新实现、原版小沫动画、未确认的旧品牌素材、模型权重或字体二进制。社区源码预览版所用图标为单独的临时替代图形；当前小沫的提醒逻辑与独立图形不等于授权原有动画。

测试图片为人工生成的虚构样例，不是客户截图。详见 src-tauri/tests/fixtures/README.md。实际系统 OCR 测试依赖系统中文识别组件。

仅对本次直接包含、已确认范围的源代码与替代素材进行分发。尚无明确授权的旧素材不在此次发布中；如果未来分发安装包或附带依赖，将另行核对相应许可、版权声明及对应源码义务。项目的公开前提与作者早期自有待办模块说明保留于经典提交历史。
