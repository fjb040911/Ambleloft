# 普通聊天桌面操控 P0–P1 复测 · 2026-12-14

承接 [P0 记录](../desktop-p0-2026-12-14/)、[普通聊天控件验证](../glm54-controls-2026-12-14/) 和 [Windows R6](../windows-charmap-r6-2026-12-14/)。使用已有 Agent Loop、应用授权、Host Tool Bridge、macOS 原生探针和 Windows-MCP 0.9.1。未切换浏览器和传统 Windows UIA 后端，未添加应用流程、Skill、生产配置或发布任务。

## 实施范围

| 能力 | 当前行为 | 验证边界 |
|---|---|---|
| 状态和接管 | 非激活浮窗显示应用、阶段和动作类型。每个任务有菜单栏或托盘控制。按目标窗口中心选择显示器，Windows 按物理坐标转换。共享紧急停止键为 macOS ⌘ ⇧ F12、Windows Ctrl Shift F12。最后一个任务关闭时注销，冲突时仍能用浮窗 | 浮窗和按钮在 Mac 真实窗口复测。多屏转换、并发注销和快捷键冲突有自动化覆盖，尚未验证实体多显示器、物理快捷键和两端托盘菜单 |
| 页面就绪与核验 | 对空界面、过渡状态和未达预期的动作，在原窗口最多追加 3 次只读采样，间隔 180、420、800 ms。无显式预期的悬停只追加一次。支持按准确标签核对 visible、selected、checked、unchecked、dialog | changed 只表示观测变化。matched 只说明指定状态有证据。未提供预期的任务仍需模型核对 |
| 回执与恢复 | 返回最近 5 个有派发结果的动作、未满足的当前预期、工具耗时及异常处理建议。旧引用与明确未派发允许在原授权下重读。重复无进展时停下。未知派发限制为观察，暂停使旧引用失效 | 不把观察重试转成动作重放。已派发动作无法撤销。未实现整项业务自动验真 |
| 视觉定位 | inspectRegion 按当前窗口左上角为原点，x、y、width、height 均以千分比表达，重新截图并刷新引用。返回 regionRefs 及局部图，最多放大 2 倍、1280×960、JPEG 1.2 MB | 需要明确的整窗图授权和模型图片能力。已有候选图授权不会升级。坐标仅供观察，无可核实引用的画布或图标仍不可直接操作 |
| 动作协议 | 设备按最新引用列出 actions。新增 hover、rightClick、drag、select、type、pressKey、inspectRegion，Windows-MCP 补 doubleClick 和 scroll。保留已有 click、navigate、fill 和受限查询 | 动作取决于角色、窗口、驱动、授权和当前任务。Windows 传统 UIA 不获得这套新增手势。两端控件覆盖仍有差异 |
| 安全边界 | 拖动需同次观察的不同起终引用，原生复核路径、窗口归属和两端像素。type 只允许经确认向已核实的空字段填写本轮用户原文，禁换行，最长 120 字符。pressKey 仅支持方向键、翻页、Tab 和查找组合键。右键、拖动、通用文本输入和按键须逐项确认，保留原发送和删除审批 | 不开放任意键串或终端回车。type 使用原生控件写入和回读，不提供向任意焦点注入文本。安全前置条件不足时不执行 |

动作参数与分类见 [desktop-tools](../../../../core/computer-use/desktop-tools.cjs) 和 [desktop-actions](../../../../core/computer-use/desktop-actions.cjs)。区域只列出有坐标证据的控件，省略的控件不能靠猜测坐标补点。窗口和图像均为不可信数据。审批返回只允许从宿主界面切回同一已授权窗口，再复核身份与当前状态。

## macOS arm64

本轮使用开发环境 Electron，辅助功能与屏幕录制均有效。使用临时测试授权和隔离数据目录，结束后撤销。未验正式安装包、首次授权或全链路物理接管。

### GLM-5.4 普通聊天

通过隔离的真实 AgentRuntime 新建普通任务，Responses，模型视觉开启。测试器只提供任务原句并监听回执，不指定导航步骤。遇到审批会终止测试。下表时间来自工具边界，不含模型推理、联网和首次名称匹配失败。

| 原句及版本 | 实际轨迹 | 独立核对 |
|---|---|---|
| 打开 ColorSync 实用工具，给我看滤镜页面。首轮 | 本地化名称未匹配 → 按已授权安装名重新打开 → navigate 一次 → observe → observe 含整窗图 | [模型收到的滤镜窗口](mac-filters.jpg) 显示正确页面。首轮宿主只保留标题，选中态预期缺证据，不能算自动核验通过 |
| 打开 ColorSync 实用工具，给我看设备页面。补选中态证据后 | 本地化名称未匹配 → 安装名复用 1103 ms → navigate 1015 ms，changed、matched | [实际设备窗口](mac-devices.jpg) 标题与高亮工具栏一致 |
| 打开 ColorSync 实用工具，给我看滤镜页面。最终版本 | 本地化名称未匹配 → 安装名复用 1052 ms，20 项 → navigate 1056 ms，changed、matched → 结束 | 另建只读会话读到 41 项，标题及选中项均为滤镜。[实际最终窗口](mac-filters-final.jpg) |

各轮主任务均只有一次派发，没有代批、人工接管或连接器代办。中文应用名仍可能先返回 APP_NOT_FOUND，模型能根据唯一已授权安装名恢复。各次版本和起始状态不同，不能外推总体成功率。

![操控状态条](mac-operating.png)

### 受控真实窗口与原生事件

- 计算器返回 41 项。无整窗权限时拒绝图片请求，显式授权后返回一张。暂停后旧点击保持等待，恢复仅刷新引用，停止后浮窗及活动状态释放。通过浮窗 DOM 按钮触发，不等同于物理输入。
- 字体册从所有字体开始，[区域图](mac-region.jpg) 返回 32 个区域引用。悬停已派发，回读 unchanged，不能推断出现了提示。选择简体中文后 90 → 93 项，状态 changed。首次标题与 OCR 重复导致 ambiguous，修正后仅比较有相应状态的控件，selected 为 matched。两个具备相同状态字段的同名控件仍视为歧义。[选择后的窗口](mac-fonts.jpg) 已核对，最后恢复所有字体。[暂停浮窗](mac-paused.png)。
- 字体册同一组测试中，无显式预期的悬停回读从 6244 ms 降至 2785 ms，每版只有一个样本。未减少目标复核。
- 早期 PID 定向事件返回派发成功，隔离测试窗口未记录移动和按键。原生辅助进程为异步事件保留 80 ms 交付时间。滚轮到达进程也可能没有移动视口。新增命中滚动区内的 AX 滚动条复核，按文档和视口高度限制单次滚动。已尝试 AX 操作后不再补发滚轮。部分自绘界面只收到事件，仍需独立核对状态。
- 新增可重复运行的隔离 AppKit 窗口测试，两次运行均 8/8。基于接收端事件与实际内容验证悬停、上下滚动（1400 → 1488 → 1400）、PageDown 按下与释放、写入 Sample、右键、双击、拖动。该测试直接走原生驱动，未走模型、审批或用户项目。独立 Electron 目标试验未取得可靠的悬停及滚动效果证据，不计通过。

## Windows x64 · win-agent

隔离副本，交互会话 1、Low 完整性令牌。补齐最初缺失的源码片段后，[最终 10 个增量文件](win-delta.sha256) SHA-256 全部核对通过，包含 app-task.cjs 的 f65ef5a90ac1。Windows Node 专项 62/62、Python 7/7、旧引用与未知派发专项 3/3。不同套件可能重叠，不合计为独立场景。

Windows-MCP 0.9.1 私有宿主独立启动成功，进程正常退出。枚举得到 Click、ControlStatus、Move、Scroll、Shortcut、Snapshot，实际工具调用 0。模型只接触宿主过滤后的动作。未调用外部模型。

当前 Electron 在进入验收脚本前退出，单独运行 electron.exe --version 同样返回 0x80000003，未输出可定位崩溃原因的日志。当前令牌级别已确认，尚无证据证明崩溃由令牌直接导致。未提权或绕过隔离。Windows 真实窗口的局部观察、悬停、滚动、拖动、焦点恢复、物理接管和普通聊天自主操作仍待复测。原 R6 的 High 权限成功记录不计入本轮。

## 复现与下一步

本机专项 Node 153/153、Python 7/7，Swift 编译、TypeScript 检查和 git diff --check 通过。[其他本机文件摘要](local.sha256)。测试命令在仓库根目录执行。最后一条仅用于已解锁且授权的 macOS 测试桌面。

```sh
node scripts/prepare-computer-use.cjs
node --test tests/*computer-use*.test.cjs tests/adaptive-verification.test.cjs tests/winapp-driver.test.cjs tests/windows-mcp*.test.cjs tests/extension-agent-channel.test.cjs
python3 tests/windows-mcp-popup.test.py
node_modules/.bin/tsc --noEmit
node_modules/.bin/electron tests/computer-use-mac-live.cjs
```

优先在可启动 Electron 的交互桌面复测 Windows，然后补两端多屏、实际热键与接管、不同 DPI 和安装副本。保留选择器和高风险动作确认。未打包、发布或推送。
