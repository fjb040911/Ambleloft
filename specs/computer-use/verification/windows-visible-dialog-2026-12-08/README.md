# Windows 可见对话框与 macOS 回归

普通聊天在两端共用目标标题匹配与动作判定。UIA 在有授权的前台窗口内读取可见的标准对话框或提供 Modal WindowPattern 的控件。宿主在匹配用户明确要求展示的标题后返回 displayedDestination 和 observe。单独一个同名按钮或菜单项不足以证明对话框已显示。遇到需要继续操作面板的任务，可显式观察控件。

本机 macOS 源码工作区运行 Computer Use、MCP 和连接器相关回归，92 项通过。独立 PR 工作区重新编译 macOS 原生探针，TypeScript 检查通过，Computer Use 66 项通过，包含模拟 UIA 对话框与 macOS 对话框。以上计数不代表 Windows 实机验收。
