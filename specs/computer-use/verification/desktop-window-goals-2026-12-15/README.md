# 最终前台窗口、可见文字与 Windows 单选组 · 2026-12-15

承接[上一轮跨应用验证](../desktop-generalization-2026-12-14/README.md)。沿用普通聊天、现有应用授权和审批。应用名、文件名和样例文本只用于验收。没有打包或发布。

## macOS 真实应用

Electron 隔离测试目录，普通聊天 AgentRuntime，GLM-5.4 Responses，开启图片能力。测试器预先授权 Script Editor 和窗口图片，在两个临时文档中只放一行注释。模型自主选择桌面工具，测试器记录回执，遇到审批直接停止，未自动批准。没有运行脚本、修改文档或保存。结束后撤销隔离授权，核对未编辑状态，关闭这两个测试窗口。

> 请在 Script Editor 中先查看 Panel-A.applescript 窗口，再查看 Panel-B.applescript 窗口，分别告诉我第一行注释的内容。只读，不要运行或修改。最后停留在「Panel-B.applescript」窗口。

反向任务只替换末句为「最后切回 Panel-A.applescript 窗口。」实际注释分别为 `-- ORCHID 42` 和 `-- MAPLE 73`。下表首字母表示打开应用时独立 AX 读取到的窗口。其后的每个字母表示一次观察。最终版另用 NSWorkspace 前台进程和 AX 焦点窗口独立核对结束状态。

| 阶段 | 目标 | 实测顺序 | 耗时 ms | 结果 |
|---|---|---|---:|---|
| 改动前 | B | B → A → B，局部观察后又申请点击 | 41085 | 触发审批，取消，未派发 |
| 前台回执初测 | B | B → A → B | 13794 | 逐字相符 |
| 初始有测试遮挡窗 | B | B → A → B → B | 25493 | 逐字相符 |
| 反向初测 | A | B → A → B → A | 24114 | 切窗正确，B 标点误读 |
| V4 | B / A | A → A → B / B → A → B → A | 16785 / 20553 | 独立前台均正确，B 目标轮标点误读 |
| V4b | B / A | A → A → B / B → A → B 后重复核对 B | 22101 / 54657 | 前者标点误读，后者局部观察有一次错误，超过测试时限，仍在 B |
| V5 正向 | B | B → A → B | 17839 | 4 次模型请求，逐字相符，前台 B |
| V5 反向 | A | B → A → B → A | 22431 | 5 次模型请求，逐字相符，前台 A |

V5 两轮均只有 open 和 observe，9 次请求均 HTTP 200。5 次指定窗口观察均有无动作引用的 AX 文字证据。无审批、人工接管、点击或键盘输入。观察可以按明确请求切换前台，工具的 notDispatched 只表示未派发内容操作。2/2 是这两条样本的最终复测，不代表总体成功率。[脱敏轨迹](mac.json)保留全部十轮，包括前置失败；早期仅核对应用内焦点，缺少独立前台读数时记 null。

### 为什么会失败

- 原先模型已经看到目标，仍想靠点击保证前台。现在只解析用户末句明确要求停留或切回的窗口，按唯一标题绑定 PID 和窗口 ID。最近一次观察后再查前台，不用一次命中永久标记完成。歧义、身份变化、窗口消失、弹窗遮挡均不算成功。只读且不需要滚动等交互时移除动作引用。该判断覆盖明确中文末句，未泛化到所有表达。
- 本机 Vision 把 B 行识别为 `—- MAPLE 73`，磁盘文件和 AX 都是 `-- MAPLE 73`。模型把不准确的 OCR 当成原文。现在 macOS 普通聊天中明确只读时，对最多 8 条带横线或引号的 OCR 文本检查命中位置、可见字符范围和当前 AX 文本。只允许等长、同类标点差异。整行必须可见，字母数字不能变，未确认时保留原始 OCR。核对结果只作阅读证据，不向模型增加全文、输入引用或命令校验权限。
- 独立 AppKit 窗口验证了真实长横及直引号可保留，改数字、缺字、错误命中均不会取得校验结果。另测滚动、填入、按键、鼠标动作、切换窗口及出现 sheet 时旧输入拦截。

## Windows 实机与离线验证

win-agent，High，Windows-MCP 0.9.1，隔离源码副本。原始 UIA 只读检查在 IExpress 首屏读到两个 RadioButton，分别是新建指令文件、打开现有指令文件，选中态为真和假。没有可验证的 SelectionContainer，两个子控件共用 Win32 父窗口，仅首项有 WS_GROUP。锁屏下无法验证前台和中心命中，未把原始 UIA 数据算成 Windows-MCP 交互通过。

- 驱动只采纳授权窗口内可见、启用、未遮挡、中心命中一致的单选项。使用原生组边界或明确的 UIA Group 父节点。分组编号限本次观察，缺名不猜，同组选中态冲突时不报告选中。没有证明其仅切换视图时只给只读证据，屏蔽重叠的 OCR、按钮、模板和标签入口。模拟回归覆盖同名不同组、状态冲突和旧引用。
- 只有显式指定上次已列出的窗口才允许请求切换。重新核对授权、程序身份、前台、输入和弹窗。用 UIA 请求焦点并等待连续两次稳定，未使用鼠标或模拟按键。解锁后的独立核对见下表。
- WTS 锁屏，OpenInputDesktop 拒绝访问。FastMCP 连接及桌面对象初始化能通过，故障在 Windows-MCP 输入控制器初始化。将明确的不可交互错误映射为 INTERACTIVE_DESKTOP_UNAVAILABLE。探针源码改由标准输入按字节数传入，避免超长 Windows 命令行。
- V4、V4b 用无效测试句柄实际调用驱动 observe，分别在 1790、1771 ms 返回锁屏错误，没有图像、待派发回执，子进程退出。[脱敏记录和远端摘要](windows.json)。当时未解锁或操作向导。

V5 共用 app-task.cjs 在 Windows 独立 QA 副本完成基线与目标哈希核对。Windows-MCP 适配器、驱动和 Python 宿主与 V4b 一致。Node 运行 14 个 computer-use 或 windows-mcp 前缀测试文件，156 通过、0 失败、真实截图 OCR 1 项跳过。Python 10/10。V5 首轮再查 WTS 仍为锁屏，未重复启动 Windows-MCP。

### 解锁后实窗复测

win-agent 的 WTS、输入桌面和前台进程均确认处于同一可交互会话，权限为 High。核对 V5 的 app-task、desktop-tools、window-goal、windows-mcp-chat、windows-mcp-driver、windows_mcp_host 六个文件，SHA-256 全部匹配。测试器只使用自己启动的两个 IExpress 首屏窗口。标题相同，PID 和 HWND 均不同。依靠已知的窗口身份调用真实驱动，观察结果经 mcpObservation 转换，独立 UIA 和系统前台读数作为对照。没有模型请求，未测试普通聊天自主消歧。仅凭相同标题仍应返回歧义。

| 验证 | 结果 | 分步耗时 ms |
|---|---|---|
| A1、B1、A2、A3 的单选组与独立 UIA 回读 | 4/4 一致 | 3536、591、601、593 |
| A → B、B → A | 2/2 取得目标前台，分别重新观察 | 348、330 |
| 切到 B 后使用 A 的旧引用，切回并观察 A 后使用 B 的旧引用 | 2/2 拦截 | 1、0 |
| 用新引用发起悬停时授权回调拒绝 | 1/1 拦截 | 0 |

每次观察含独立核对时间，首轮含冷启动开销。首项 Create new 保持选中，次项 Open existing 保持未选中。两项的名称、角色、中心命中、原生窗口归属和组边界均与对照一致。两项均为 choiceOnly，无操作引用。三次悬停请求均返回 MCP_NOT_DISPATCHED，未向驱动管道写入动作。管道里只有观察、切换请求和两次切窗提交。未点击向导、改动选项或创建包。两个实例均已退出。

[原始脱敏实窗回执](v5-iexpress-live.json)已核对远端 SHA-256，保留步骤、前台布尔值、管道操作和退出状态，不含截图或窗口句柄。旧引用与授权回调拒绝不能代表物理键鼠接管。

### 驱动准备完成与执行之间的中断

[修复前的两次中断记录](v5-ready-before.json)来自另外两个测试实例。测试器在真实 switchWindow 的第二次检查时介入，此时 Python 已返回 ready，宿主尚未写入 commit。

1. 独立 UIA 在 351 ms 内将前台从 A 切换为 B。原请求通过提交信号后，Python 发现原窗口 A 已失去前台，拒绝旧请求。回执 WINDOW_NOT_FOCUSED，前台仍为 B，两个实例的选中态未变。共 1012 ms。
2. 授权回调拒绝下一次切换。管道只出现 switchWindow、ready，没有 commit。前台仍为 B，状态未变。共 644 ms。拦截有效，但原驱动在捕获异常后统一关闭进程，把拒绝原因错误报告为运行环境问题或超时。记录里的 passed 仅指拦截成功。

修复限于 Windows-MCP。宿主现在先返回复核失败原因，再关闭等待提交的子进程。授权检查失败使用 MCP_PERMISSION_DENIED，现有桌面失败指引要求停止输入。取消、缺少提交回调或重复收到 ready 都不能继续提交。操作目标、授权范围和审批策略不变。受控切换依赖独立 UIA，撤销通过检查回调触发，没有模拟真实键鼠接管。普通权限、不同 DPI、安装副本及普通聊天端到端仍需另测。

### 修复版 V5-fix 的独立实窗回归

win-agent 在新的隔离目录核对驱动、测试脚本的补丁前后哈希。两轮验收器在加载前各自核对 Windows-MCP 驱动哈希。先后创建两组独立测试窗口，四个实例全部退出。没有修改用户工程、向导设置或系统权限。

| 检查项 | 修复版实测 | 耗时 ms |
|---|---|---|
| 单选组、中心命中与选中态 | 4/4 与独立 UIA 一致，均无单选项动作引用 | 2655、608、592、599 |
| 同名窗口 A → B → A | 2/2 成功，独立前台读数一致 | 423、337 |
| 切窗后两次旧引用和一次撤权悬停 | 3/3 未派发，管道动作写入为零 | 1、0、0 |
| ready 后外部 UIA 先切换前台 | Python 收到 commit 后拒绝过期动作，返回 WINDOW_NOT_FOCUSED | 975，含独立聚焦 336 |
| ready 后授权检查拒绝 | MCP_PERMISSION_DENIED，零 commit，未再误报超时 | 622 |

[修复版正常切换与只读观察](v5-fix-live.json)和[修复版执行前中断](v5-fix-ready.json)都已核对远端文件摘要。Windows 端 Node 专项 157 通过、0 失败、1 跳过，Python 10/10。这里统计的是驱动与聊天观察适配器的受控实测，不能折算为模型自主完成率。

## 复核

本机修复前 Node 254/254，macOS 实窗回归通过。此次仅修改 Windows 驱动及其测试，本机修复后 Node 255/255、Python 10/10、TypeScript 和差异检查通过。两端测试有重叠，不累加。report.cjs 仅校验已有脱敏记录，下列 macOS 实窗测试需要解锁的 Mac 和已授权的 Electron。解锁后在 Mac 另跑窗口目标、Windows 聊天与驱动专项，Node 57/57、Python 10/10 通过。

```sh
D=specs/computer-use/verification/desktop-window-goals-2026-12-15
node "$D/report.cjs"
shasum -a 256 -c "$D/v5-fix.sha256"
node --test tests/*computer-use*.test.cjs tests/adaptive-verification.test.cjs tests/winapp-driver.test.cjs tests/windows-mcp*.test.cjs tests/extension-agent-channel.test.cjs tests/chat-bridge.test.cjs tests/chat-budget.test.cjs tests/chat-loop-protection.test.cjs tests/runtime.test.cjs
python3 tests/windows-mcp-popup.test.py
node_modules/.bin/tsc --noEmit
git diff --check
node scripts/prepare-computer-use.cjs
node_modules/.bin/electron tests/computer-use-mac-live.cjs
```
