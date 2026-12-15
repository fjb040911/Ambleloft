# 普通聊天桌面操控 P0 · 2026-12-14

范围为本地普通聊天的桌面工具。复用原 Agent Loop，未改浏览器、远程项目或模型配置。实机回归通过隔离 Electron 主进程调用产品 createChatTask，使用临时应用授权及本机驱动。测试程序选择动作并通过浮窗 DOM 按钮触发控制，未调用云端模型。不能据此推算模型自主完成率、鼠标物理命中率或安装包行为。

## 通用约定

- 绑定应用后，独立非激活浮窗显示应用和阶段。暂停中断当前工具信号，清除引用和驱动会话。继续后旧动作被替换为观察；停止释放桌面任务并调用现有运行时停止接口。已派发的动作不能撤回。状态条在鼠标所在显示器顶部，未实现跨显示器跟随。
- 首次观测空控件、命名目标未就绪、派发后未观察到变化时，按 180、420、800 毫秒追加只读采样，采样本身另计耗时。保持窗口身份检查，不因等待重放操作。返回 changed、unchanged 或 notReady。变化是界面证据，目标达成需要另行核对。过期引用和明确未派发的预检失败允许刷新，未知结果不重试。
- 仅设置中明确选择整窗视觉的应用可按需使用 observe(windowImage=true)，还需模型支持图片。历史文字和局部图授权不升级。新图使用窗口捕获，限制 1280×960、JPEG 1.2 MB，按原有图片通道返回。图像仅供理解界面，不发放坐标动作。授权整窗时窗口中的敏感文字可能发送给模型。
- 截图为隔离验证中实际返回的窗口，未保留用户文档、输入日志、凭据或全桌面。浮窗截图单独采集。

## macOS arm64

开发环境 Electron 的辅助功能为 true，屏幕录制 granted。首版页面锚点未触发暂停，已替换为只接受该浮窗主帧消息的专用 IPC。

1. 计算器真实窗口返回 41 项。两次隔离会话分别验证无整窗授权拒绝、有整窗授权返回 1 张图。浮窗 visible=true，focused=false。暂停后保持 450 ms，旧操作没有完成，继续返回 dispatched=false 及 41 项。停止回调触发，浮窗销毁，活动状态清除。未保存计算器画面。
2. 字体册初次 89 项，暂停后提交旧选择引用，继续仅重读 89 项。新引用选择简体中文后 dispatched=true，readback=changed，92 项。再单独读取窗口，左侧选中简体中文，标题与字体预览一致。没有添加或删除字体。

![暂停状态条](mac-paused.png)

![真实字体册回读](mac-fonts.jpg)

修订版反向选择「所有字体」成功，92 → 89 项，返回 changed，停止后浮窗销毁。

## Windows x64 首轮

- 原隔离目录保留，测试副本重新校验 7 个文件 SHA256。Electron 41.10.7，Windows-MCP 0.9.1。状态条可见且不抢焦点，未授权整窗图按预期拒绝。
- 记事本路径首次不匹配，系统恢复了已有标签，未编辑、保存或关闭这些文档，不保留窗口内容。计算器一次启动阶段达到 140 秒 QA 上限，未据此判定驱动成功。
- 实际点击首版浮窗按钮触发 Chromium 对 data URL 顶层导航的拒绝，暂停未生效。后续改用独立沙箱 preload，限定 IPC 来源为对应浮窗主帧。首轮临时授权已撤销；CIM 访问受限，不能断言所有子进程已退出。

![首版 Windows 状态条，仅证明显示](win-initial-bar.jpg)

## 自动化

- Node 120/120，涵盖 Computer Use、Windows-MCP、Agent Channel 和自适应验证。补回现有测试缺少的参数采集脚本，直接调用 AgentRuntime.execute，在发起 thread/start 或 resume 后截获参数并退出，无真实模型请求。
- Python 窗口守卫 4/4，TypeScript noEmit 和 git diff --check 通过。以上不替代安装副本与模型端到端验证。

## Windows x64 修订版 · 独立 Win32 测试窗口

High 权限，真实 Electron 状态条、Windows-MCP 和隔离的测试应用。此项只代表受控界面，不能替代系统应用或 WPS。未授权整窗图被拒绝，显式授权后回读 490×270。浮窗暂停后旧请求等待，继续后返回 dispatched=false，目标计数保持 0。新引用导航后计数为 1，回读到 Options。停止按钮生效。

## 复核命令

在仓库根目录运行：

```sh
node --test tests/*computer-use*.test.cjs tests/windows-mcp*.test.cjs tests/adaptive-verification.test.cjs tests/extension-agent-channel.test.cjs
python3 tests/windows-mcp-popup.test.py
node_modules/.bin/tsc --noEmit
```

## Windows 修订版截图与系统应用

![Windows 实际暂停按钮](win-paused.png)

![独立测试窗口初态，仅作界面参考](win-test-start.png)

系统自带 winver.exe 首次未完成绑定。验收程序修正当前消息 ID 并按工具约定先读取隔离授权列表后通过。暂停前、继续后均观察同一窗口 2 个控件，暂停期间只读请求保持等待。停止后浮窗销毁、活动状态清除、再次读取被拒绝，全程前台保持 winver。应用内动作、审批、外部模型请求及图像传输均 0 次，未采集系统授权信息截图。测试授权已撤销，测试进程退出。远端记录位于本轮隔离目录 r2/winver-evidence/result.json 与 r2/winver-first.json。

结论仅覆盖上述调用路径。未测普通用户 Medium、安装包、跨显示器、完整自然语言模型回合。旧版 UIA 整窗图分支仅代码接入，Windows 此轮实机使用 Windows-MCP。停止使用测试运行时回调验证，未运行真实模型中断。未发布。
