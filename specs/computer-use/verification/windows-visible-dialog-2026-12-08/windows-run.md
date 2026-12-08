# Windows 实机验收

测试源提交为 4f41fcc4d126b3eb0c9ef9974f4b2121409318c0。Windows x64 原生探针和引擎进程宿主均重新编译，客户端前端通过 TypeScript 检查和 Vite 构建。固定引擎为 0.172.0。Windows 针对性回归 45/45 通过。

- 原生探针 SHA-256 为 4138fa9dd61015be29e2dd49a44f593e0661d021d8cd0dcf5983e08b000f6d97。
- 引擎进程宿主 SHA-256 为 454410d763ccc51a6385e9a720ba6cc9dae0d52b9a5e46fe198f3084c44750d2。
- 测试宿主在 Windows 交互会话 1，High 完整性（S-1-16-12288）。这是隔离源码验收。
- WPS 12.1.0.29690。开始前在合成空白 RTF 对应窗口中打开「选项」，没有修改现有文档或选项设置。选项目标 HWND 253431182，owner 和 root owner 都是合成主窗口 HWND 983646；两个窗口属于不同的 WPS 进程。Win32 类为 bosa_sdm_Microsoft Office Word 11.0。UIA 角色为 Window，原生探针把它检测为可见模态对话框。原生单独观察见 [native-observe.json](native-observe.json)。

## 真实普通聊天

隔离客户端恢复了此前授权的 WPS，使用 glm-5.4。每轮用户只输入「打开选项给我看」。工具收发日志只保留合成窗口和公开对话框标题，验收限制只读观察，没有发送图像。没有替模型选择窗口、点击界面或批准请求。

| 实测 | 回执 | 最终状态 |
| --- | --- | --- |
| 对话层直接回复 | 未进入桌面工具 | 没有操作 |
| 执行层完整观察 | 同一观察中返回 visibleDialogs 为 ["选项"]、displayedDestination 为 "选项"，可用动作只有 observe | 零点击、零审批。100 秒后验收器停止等待，结束记录仍是同一对话框在前台 |
| 自然完成复测 | 模型自主绑定 WPS 并观察前台对话框，回执包含 visibleDialogs 为 ["选项"] | glm-5.4 自然完成并确认可见。零点击、零审批。没有返回 displayedDestination。结束时同一对话框仍在前台 |

[自然完成轨迹](glm-visible-dialog-trace.json) · [包含双字段的真实工具轨迹](glm-visible-dialog-receipt-before-timeout.json) · [真实结束时的前台窗口](window-after.json)

首个旧分支启动尝试找到了缺少的 Windows 引擎进程宿主。按仓库脚本编译后，无凭据诊断确认能进入模型请求，最新 PR 头真实聊天随后通过该阶段。临时模型配置和私钥已清理。

仅保留 [自然完成后的实际选项面板](wps-options-after.jpg)，其 SHA-256 为 add4cd1537bb8631aea990aff2ad97ffe0a2d944c9d74b8ebf09578454a15c44。截图仅取独立对话框，不包含文档或用户名。
