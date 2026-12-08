# Windows 可见对话框与 macOS 回归

普通聊天在两端共用目标标题匹配与动作判定。UIA 在有授权的前台窗口内读取可见的标准对话框或提供 Modal WindowPattern 的控件。宿主在匹配用户明确要求展示的标题后返回 displayedDestination 和 observe。单独一个同名按钮或菜单项不足以证明对话框已显示。遇到需要继续操作面板的任务，可显式观察控件。

本机 macOS 源码工作区运行 Computer Use、MCP 和连接器相关回归，92 项通过。独立 PR 工作区重新编译 macOS 原生探针，TypeScript 检查通过，Computer Use 66 项通过，包含模拟 UIA 对话框与 macOS 对话框。以上计数不代表 Windows 实机验收。

## Windows 实机验收摘要

已打开 WPS「选项」时，在重建已有应用授权的隔离配置中新开普通聊天，仅输入「打开选项给我看」。glm-5.4 复用 WPS 会话，三次观察后自然结束。点击 0 次、审批 0 次，无人工接管。结束时由独立窗口检查确认「选项」仍在前台可见。本轮返回可见对话框标题。另一轮返回 displayedDestination 为「选项」，但等待最终答复超时。Windows 定向回归 45 项通过。实机验收宿主为 High 完整性，Medium 桌面仍待验证。截图与逐项轨迹保存在本地验收目录。
