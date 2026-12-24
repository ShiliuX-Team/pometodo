# selection-hook 原生取词子集

来源：https://github.com/0xfullex/selection-hook ，固定标签 `v2.1.1`。
许可：MIT，原文见 `LICENSE`。`SOURCE-MANIFEST.json` 保存原始文件 URL 和 SHA-256；上游文件保持原样，构建前校验，不下载 Node/N-API/worker。

这不是上游发布的独立 DLL。实验通过 `native/selection_core.cpp` 包装其 thread-affine `SelectionEngine`，保留 UIA → MSAA → 受保护剪贴板的主要顺序。实验构建时在临时输出中做下列明示适配，原始 vendor 不修改：

- `SetTextRangeCoordinates` 改为全部有效行矩形的外包矩形，向外取整；不使用鼠标位置冒充文字左边缘。
- 禁用 `DocumentRange` 全文回退，只接受实际 `GetSelection`，避免读整篇页面冒充选区。
- 每阶段确认目标仍是前景窗口；初始化与调用在同一 MTA 线程。
- 在修改剪贴板前确认全部已公布格式均可恢复；不支持的私有格式或未完整备份则放弃复制回退。恢复原本为空的剪贴板为空。
- 显式转换 Win32 `OBJID_CLIENT` 常量，消除 MSVC 符号警告。

已知边界：UIA/MSAA 提供者可能阻塞；DLL同步接口不声称能强制取消第三方 COM 调用。MSAA/剪贴板只有文字而无准确矩形时 `pos_level=0`，宿主不能弹出伪造左对齐工具条。所有软件覆盖率必须实际测量。
