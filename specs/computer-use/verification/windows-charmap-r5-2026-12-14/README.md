# Windows R5 普通聊天视觉验收 · 2026-12-14

用户在 win-agent 验收聊天直接授权本轮隔离字符映射表的窗口图像。使用 R5 Windows-MCP 驱动、GLM-5.4 Responses 和 Ambleloft 隔离普通聊天，初始窗口已打开且高级查看未勾选。新聊天唯一输入为「给我看字符映射表的高级查看界面」。没有规定操作步骤。

| 工具调用 | 耗时 | 结果 |
|---|---:|---|
| computer_use_open_app | 2 ms | 发现应用 |
| computer_use_open_app | 3,250 ms | 复用窗口，勾选状态为假，有可操作引用 |
| computer_use_app_window / navigate | 12,942 ms | 单次派发，回读 checked=true，出现分组依据和字符集下拉框 |

同一窗口独立 BM_GETCHECK 从 0 变 1，UIA 检出高级区 5 个控件。模型回答已勾选并指出两个下拉框。5 次请求均为 HTTP 200，其中 2 次携带候选局部图，合计 3 个图像条目。模型没有另行请求整窗图。下图为验收器独立留存，非模型输入。任务内审批、代批、接管均为 0，浮条进入核验并关闭。验收后关闭测试窗口、撤销临时授权、清理密钥材料。

[脱敏工具轨迹与模型原答](trace.json) · [耗时与确认合并评估](../windows-navigation-2026-12-14/README.md)

![实际窗口](charmap-advanced.jpg)
