# Windows x64 Computer Use 候选包 CI · 2026-12-07

## 本次 CI 已验证

[GitHub Actions 运行 47747974461](https://github.com/fjb040911/Ambleloft/actions/runs/47747974461/job/146394042502) 全部步骤通过。构建提交为 `e9a890fa0e4d6f0a3ac8f3fdc98ec6710588bbdd`，使用公开独立 CI 分支 `codex/ci-windows-computer-use-20261207-041521` 上的 Computer Use 源码。未改动默认分支。

- Windows x64 干净安装依赖成功，UIA 探针编译通过。
- Computer Use 共 38 项，37 通过、0 失败、1 跳过。跳过的是依赖 macOS 原生 OCR 的 Termius 磁盘表格测试。
- 生成了 0.9.24 x64 NSIS 与 ZIP。解包后，用包内 Electron 成功加载 Playwright 与驱动模块；UIA 探针哈希匹配且能启动，包内引擎实际返回 `codex-cli 0.172.0`。
- 安装器只完成构建与哈希检查，依赖运行检查使用 ZIP 内容。候选文件随临时 runner 回收，GitHub 留存作业日志和摘要。

| 本次产物 | SHA-256 |
| --- | --- |
| Ambleloft-0.9.24-windows-x64.exe | `027254cdae44713de28caa76c60b0f1238836c95b843df0f938a9697c9651f35` |
| Ambleloft-0.9.24-windows-x64.zip | `93a631c69144c0e374972949063d060d8b5efb5171dccab0b0deb89db3d59718` |

## 作业范围

工作流使用 GitHub 托管的 Windows Server 2022 x64 和 Node 24，安装锁文件中的依赖，使用系统 .NET Framework C# 编译器构建 UI Automation 探针，运行所有 Computer Use 回归套件，然后调用项目的 Windows 打包入口生成 NSIS 和 ZIP。ZIP 解压到 runner 临时目录；验证程序启动包内 x64 Electron 的 Node 模式，在 ASAR 内加载 Playwright、浏览器驱动、原生驱动及会话管理模块，校验 UIA 探针与编译输出的 SHA-256，并启动探针检查参数拒绝路径。打包时校验引擎清单，解包后再次校验并启动包内 Codex。哈希写入 Actions 日志及作业摘要。工作流没有安装器上传步骤。

复跑入口为已包含该工作流的 CI 分支推送，或工作流已进入默认分支后的手动运行。作业仅有 contents: read 权限，打包使用 --publish never。Playwright 通过本机浏览器执行外部网页任务；包内依赖校验覆盖 playwright-core 加载，不证明目标机已安装 Edge。

## 仍需普通用户交互桌面

在 Windows x64 已登录且可交互的桌面中启动实际安装副本，先核对进程令牌完整性为 Medium，再执行四项实测。

| 项目 | 通过条件 |
| --- | --- |
| Edge 办公流程 | 从安装副本启动可见 Edge，在授权的独立测试网页完成流程，读回最终页面状态。 |
| 原生 UIA 操作 | 操作实际外部应用的授权窗口，核对焦点、目标控件和操作后窗口状态。 |
| 权限不足 | 在 Medium 桌面验证访问受限目标时有明确错误，目标无副作用。 |
| 重启恢复 | 中断安装副本后重新打开，确认必要记录恢复，结果未知的操作不被重放。 |

macOS 的阅读区翻页、单窗口截图与 AX 到底核验仍有平台专属实现。本 CI 不将模拟驱动测试计为 Windows 原生能力验收。
