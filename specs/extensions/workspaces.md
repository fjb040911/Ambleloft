# 扩展工作空间开发指南

适用版本为源码预览版。扩展在 `contributes.workspace` 声明导航、目录和项目内工具。宿主统一提供 Activity Bar、侧栏、概览、项目树、创建确认、聊天和消息中心。扩展控制资源类型、账号、访问授权、业务指标、业务操作及结果文案。服务端维护项目清单和访问权限。

## 最小声明

```json
{
  "workspace": {
    "title": "资料库",
    "icon": "database",
    "overview": "概览",
    "activity": "同步记录",
    "projects": "我的资料库",
    "directory": "example.library.directory",
    "create": "example.library.create",
    "createTitle": "新建资料库",
    "nameLabel": "资料库名称",
    "agentOperations": ["example.library.search"]
  }
}
```

完整的字段类型见 [SDK 声明](contracts/sdk.d.ts)，结构约束见 [清单 schema](contracts/extension.schema.json)。示例为 contributes 下的片段。每个操作还需在 operations 注册，并在扩展中提供处理函数。

- directory 仅向 page 开放，设为 read 和 projectScoped=false。输入为空对象，输出 result 字符串，内容为 WorkspaceDirectory 的 JSON。scope 必须按服务实例和用户稳定区分，禁止放入密钥。项目 ID 在同一 scope 内唯一。activity 项必须引用返回的项目，time 为 Unix 毫秒时间。目录上限为 500 个项目、200 条活动、8 个指标。当前视图每 12 秒刷新目录，用户也能手动刷新。
- create 可选，仅向 page 开放，设为 write 和 projectScoped=false。必须声明 name、scope、requestId 三个必填字段。宿主展示确认后调用，服务端按用户及 requestId 幂等处理并重验权限。result 字符串编码 WorkspaceCreateResult。宿主复读清单，只打开同一 scope 下已授权的返回项目。未确定远端写入结果时先刷新，再决定是否重试。
- agentOperations 只接受本扩展向 agent 开放的项目级操作。宿主按当前项目过滤工具，调用时再次校验。扩展从 InvocationContext.workspace 取得 scope 和 externalProjectId，每次访问都应校验当前账号和项目权限。模型输入不决定项目身份。扩展代码仍需用户信任，业务端仍需鉴权。

## 项目与任务

目录查询不会批量创建本地项目。首次打开项目时按扩展 ID、scope、远端项目 ID 生成稳定的本地 ID，保存无路径的 extension 类型记录。显示名可更新，身份不可改写。聊天和卡片沿用宿主任务存储。普通项目列表不展示这类记录。切换账号或权限被回收时，旧聊天不自动转移到其他工程，也不删除本地历史。此机制不提供跨设备聊天同步或对本地历史的远程擦除。

## 工程内只读专家

在 `contributes.workspace` 可选声明 `experts`。旧扩展不声明时，聊天入口维持原样。以下片段使用上文资料库的查询操作。

```json
{
  "experts": [{
    "id": "catalog-review",
    "title": "目录核对",
    "description": "按当前资料库的索引核对条目。",
    "skills": ["catalog-check"],
    "operations": ["example.library.search"]
  }]
}
```

在包内提供 `workspace-skills/catalog-check/SKILL.md`，使用 UTF-8，文件不超过 8 KiB。技能名与目录相同。正文应明确使用哪些证据、何时停止和数据缺失时的处理方式。

```markdown
---
name: catalog-check
description: 核对当前资料库的目录条目和版本
---

调用 example.library.search，根据实际返回的标题和版本作答。索引缺失时提示用户，不推测正文。
```

- 允许 1 至 12 个角色，每个引用 1 至 4 个技能。技能目录独立于全局技能目录。仅接受当前工程 `agentOperations` 中标为 read 的子集，扩展作者仍需确保处理函数本身遵守只读约束。
- 用户可以直接使用默认助手，或在新任务中选择专家。草稿可改，首次发送后固定。宿主记录工程、扩展、包摘要、角色 ID 和显示名。每次开始或继续时，从临时校验副本加载对应的技能正文，不把技能正文写入任务记录。
- 包摘要变化后，已发送的专家任务保留历史，新任务可选择新版本。卸载、停用、文件变更或工程不匹配均不能退回更宽的默认权限。后台通知保持单独的只读分析策略，不加载专家技能。
- 在宿主目录运行 `node --test tests/workspace-expert-runtime.test.cjs` 和 `node_modules/.bin/playwright test workspace-experts`，验证技能注入、权限、历史和界面。

## 后台结果与消息

1. 经用户确认的项目级写操作在输出 schema 声明 taskWatch 并返回 JSON 字符串。TaskWatch 包含事件 id 及同扩展内的本地操作名 operation。宿主绑定原任务、卡片、项目、模型和扩展版本，并持久化监听。
2. 监听操作必须为 page 可调用的项目级 read，按 eventId 返回 taskResult 字符串，内容符合 TaskResult。pending 继续查询，closed 停止，notify 仅发消息，completed 请求一次只读模型分析。分析使用 title、instruction 和 data，不能执行写入。仅提供分析所需的摘要。
3. notification 可标记 pending。宿主决定跳转目标并按事件去重。点击消息时，重新检查目录和任务归属，打开原对话并定位卡片。新提交的监听登记完成后，该任务上次的待处理项会解除。桌面横幅省略工程名称与结果详情。
4. 宿主运行时执行监听，最长七天。退出期间不接收实时消息，重启后恢复有效监听。撤销授权、任务归档、扩展版本或模型身份变化可能终止监听。系统通知取决于用户权限和免打扰设置，消息中心保留已送达记录。

## 声明式侧栏和视图注册

在 `contributes.workspace` 同时声明 `views` 和 `sidebar`。原有的 `directory`、`overview`、`activity`、`projects` 和操作声明继续生效。省略两个新字段时保留原有布局。旧宿主使用严格的清单校验，请先升级宿主。

下面的片段放在已有工作空间声明中。独立页面和项目页面还需要配置同一扩展的 `contributes.home`。

```json
{
  "views": [
    { "id": "library.start", "type": "overview" },
    { "id": "library.history", "type": "activity" },
    { "id": "library.catalog", "type": "page", "title": "目录检索" },
    { "id": "library.reader", "type": "projectPage" }
  ],
  "sidebar": {
    "sections": [
      {
        "type": "navigation",
        "title": "资料库",
        "items": [
          { "view": "library.start", "icon": "layout-dashboard" },
          { "view": "library.catalog", "icon": "book-open", "when": "ready" },
          { "view": "library.history", "icon": "history", "badge": "running" }
        ]
      },
      { "type": "projectTree", "title": "我的书架" }
    ],
    "footer": { "type": "connectionStatus" }
  }
}
```

### 侧栏

- 分组和菜单按数组顺序排列。可声明多个 `navigation` 分组，至多一棵 `projectTree`。省略 `footer` 会隐藏底部连接状态。
- 每个菜单选择一个 `view` 或一个 `action`。动作可选 `browse`、`import`、`create`。前两项需要声明 `resources` 且目录允许资源操作。创建动作和项目树右侧的加号都需要声明 `create` 且当前目录返回 `canCreate: true`。
- 菜单可用 `title` 覆盖默认文案。图标取自 SDK 的 `WorkspaceSidebarIcon`。徽标 `running` 汇总排队和运行中的活动，`pending` 汇总该扩展待处理的任务通知。零值不显示。
- `when` 支持 `ready`、`canCreate`、`hasProjects`、`resources`，仅控制可见性。宿主在打开工程或执行业务操作时仍校验账号、工程归属和授权。
- 最多声明 32 个视图和 12 个分组，每组最多 16 个菜单。视图 ID 在扩展内唯一。每个视图最多绑定一个菜单，默认入口为已注册的 `overview`。

### 页面

`overview`、`activity` 使用宿主标准页面。每个 `page` 注册一个独立页面。可选的 `projectPage` 仅从目录中提供 `pageTitle` 的工程进入，由宿主传入已核验的 `workspaceTarget`。菜单不能直接指向项目页面。

扩展的页面共用已有的隔离入口。通过初始化上下文选择组件，切换视图会销毁上一个页面实例。页面可以将需要保留的草稿写入已获授权的扩展存储。

```js
const context = await window.ambleExtension.initialize()
switch (context.workspaceViewId) {
  case 'library.catalog':
    renderCatalog()
    break
  case 'library.reader':
    if (context.workspaceTarget) renderReader(context.workspaceTarget)
    break
  default:
    renderHome()
}
```

视图 ID 只用于路由。页面沿用已有的 `home.when`、包校验和权限机制。声明里不允许 URL、脚本或任意文件路径。新增页面时更新扩展的清单和入口代码，重新打包安装即可。

## 验证

运行 `node --test tests/extension-workspace.test.cjs tests/extension-task-events.test.cjs` 检查项目隔离、授权、切换视图、消息与模型去重。新增声明同步维护在 extension-tooling 的 contracts 与 manifest 校验器，打包前分别执行 SDK 构建。

## 目录模板和只读资源

WorkspaceDirectory 可声明 presets 和 presetLabel。每个项目可引用一个 preset，宿主从已授权目录校验选项，向创建操作传递 preset，随后检查新项目实际模板。未提供 presets 的扩展保持原有创建协议。扩展应在操作输入 schema 声明可选的 preset，并由服务端再次检查。

sections 中未指定 preset 的分组出现在概览，指定后展示于对应模板的项目页。每项包含名称、说明和可选的纯文本预览，单项预览最多 8192 字符。宿主不会执行、解析为 HTML 或从本地文件系统取内容。不要在目录响应内嵌凭据或受限大文件。

## 工作空间资源浏览与导入

扩展在 contributes.workspace.resources 声明入口文案、文件扩展名和两个操作，目录响应 resources 为 true 时启用。配置见 WorkspaceResources 和 WorkspaceListing。宿主仅处理列表、纯文本预览、文件选择、用户确认、所属账号与项目身份校验。

- browse 仅 page 可读，接收 scope、可选的 project、path 和 file。路径由提供方解释，宿主不会按远端路径读取本地文件。
- connect 仅 page 可写，接收 scope 和 name。接入时提交 path 与 revision，上传时提交 files，每项含相对名称 name 与 Base64 编码 data。可选 project 表示向当前项目追加资源。写入后返回 id，宿主重新读取目录并核对结果。确认界面仅包含文件名称等摘要。
- 上传最多 32 份 UTF-8 文本，原始总量最多 128 KiB。扩展需要在服务端重新校验权限、文件类型、大小及路径。浏览结果最多 100 个目录、100 份文件，单次预览最多 8192 个字符。
- Agent 无权直接操作文件选择器、上传和目录浏览。需要公开给 Agent 的能力由扩展单独声明项目级操作。

## 项目级扩展页面

有 home 的工作空间提供方可在目录的项目上返回可选的 pageTitle，最长 40 个字符。项目页及已完成的活动详情均可打开同一扩展的隔离页面。页面的 initialize() 结果包含 workspaceTarget，含 projectId 和可选 activityId。未设置 pageTitle 的项目保持原有布局。

projectId 来自宿主当前已登记的提供方项目。主进程核对窗口上下文、扩展所有权、项目类型，项目切换时关闭该视图。页面调用项目级操作仅限该项目。activityId 是导航提示，不是授权凭据，提供方仍须按当前账号、项目、资源逐项校验。扩展自主管理页面内容和领域操作，宿主不解释活动内容。

## 从提供方项目页面交给模型分析

页面可调用所属扩展的 projectScoped 写操作。声明布尔输入 startAnalysis，明确传 true，并在输出 schema 声明 taskWatch 或 taskResult。宿主每次展示默认模型和费用提示，要求用户确认，不允许记住授权。此入口仅对当前项目的 workspaceTarget 生效。扩展无权指定模型、对话、工具或其他项目。

- 直接交接时返回 taskResult 字符串，编码 {id,state:"completed",title,instruction,data}，UTF-8 不超过 12000 字节。宿主新建聊天并打开。id 是提供方不透明的来源标识，限 1–100 个字母、数字、下划线或短横线。
- 异步交接返回 taskWatch 字符串，编码 {id,operation}。宿主保存事件和项目、模型、扩展版本引用。轮询调用同扩展、同项目下声明 taskResult 的页面只读操作，尚未建聊时不传 task。回调必须核对访问权限和事件归属。完成后用持久化回执去重，通知可带用户回到新聊天。失败可返回 notify 而不调用模型。
- 首轮只读，数据视为不可信，禁用工具。后续交互由用户发起并遵循原有授权。所属扩展在该对话的操作中通过 task.originId 收到来源标识。聊天顶部提供项目页入口，workspaceTarget.originId 和 activityId 分别提示来源与最近的关联通知。二者都不能用作鉴权。

### 工程聊天中的身份和选择

- 声明能力协议的扩展可以在目录项目上提供可选的 `accessLabel`，用于展示工程身份。宿主只接收不超过 48 个字符的单行文本，忽略无效值。此字段不参与授权。旧版提供方省略时，宿主隐藏该行。
- 工程权限弹层打开或刷新时，通过 `compatibility` 读取当前账号、工程及已获宿主授权的能力。选择专家后，按角色版本和绑定关系标注可用范围，已发送任务还要受任务操作快照限制。连接异常、身份不匹配或权限未知时不能沿用上次结果。操作执行仍受主进程和业务服务校验。
- 采用扩展聊天菜单的工程在「+」下提供专家二级菜单。发送前，专家、手选技能与业务操作在输入框顶部独立显示，名称与移除按钮是两个独立的焦点。移除专家保留手选项和草稿，停止本次草稿的主动推荐。首次发送后，专家随任务固定，技能与操作按轮次清空。旧任务不补写历史证据。

### 发送后语义匹配和多专家协作

支持 workspace.composer 和能力协议的工程可由宿主在用户发起的聊天轮次传入 `workspaceRouting`。该字段只控制本轮推荐，不能授权工具。旧调用方省略时沿用原有逻辑，`off` 关闭自动方法匹配，`semantic` 使用当前会话已经确认的模型。固定专家、手选操作或方法、附件、后台任务通知及运行中追加消息均不触发语义协作。宿主在收到消息前不会为推荐向模型发送草稿。

候选只来自本工程当前可用的声明、启用且满足依赖的方法、就绪的个人角色或可用的扩展角色。匹配请求包含当前问题、同一会话符合条件的上一问片段和候选标题及简述。随机业务文本不得决定权限。模型只能返回候选短编号。条件不明确时留给主助手处理，模型故障尝试本地匹配。取消、失效和撤权不能用旧的协作结果继续。

单轮最多四项方法、三位专家。每位专家使用当前任务模型，在独立的上下文中选择至多两项只读查询，基于自己的返回给出分析。至少两份分析成功时，每位参与者评审其他人的公开结论。主助手接收去重后的证据、结论和评审，说明分歧和缺失。没有合格查询时，专家只能给出方法建议。互评来自同一模型的不同调用，不能替代独立实验。

- 工具范围取当前工程能力、扩展声明、角色实时绑定和宿主操作路由权限的交集。自动查询只接受封闭的标量参数对象、项目级只读操作，以及仅含字符串 `result` 与可选 `queryEvidence` 的封闭输出。扩展页面、交互卡、写入和任务监视沿用原通道。模型不能指定宿主项目或调用其他专家的工具。
- 相同操作与规范化参数在本轮共享进行中的请求和结果，每个请求者独立鉴权。主助手命中时再次读取工程能力，进入其他操作时清空缓存。不跨轮、跨工程或跨会话复用。查询计数只统计业务操作，授权和目录刷新另计。
- 专家分析每个结果最多接收 12000 个字符并标记截断。其他专家只获公开结论，除非各自独立且获准查询同一结果。超时、取消、角色失效或撤权时禁止沿用失效结果。缺席与评审失败必须可区分于完整协作。
- 用户消息 `workspaceActivity.routing.reviews` 可选的 `reads` 记录操作名、状态及复用标记，`advice` 为公开分析，`feedback` 为交叉评审。活动字段不保存原始工具参数、返回正文或角色指令。手选专家仍遵循首轮固定和版本校验策略。旧消息缺少新字段时继续按旧格式展示。

### 同一基线的变更评审与确认卡

扩展可选择在现有只读查询的封闭输出中声明可选字符串 `reviewPlan`，并在配套的项目级只读 A2UI 操作中声明可选字符串 `reviewedChange`。两项操作都必须已经通过工程能力协议发布并获授权。没有这两个字段的扩展沿用已有方式。业务单位、参数限制、版本检查、预检票据及最终结果比较均由扩展和对应服务负责。

`reviewPlan` 是 JSON 文本，如下所示。

```json
{"version":1,"operation":"library.books.preview","baseline":"revision-21","fields":[{"key":"pages","value":20,"unit":"sheets"}]}
```

- 仅当本任务已有对应预览记录，且用户希望评估具体优化时才考虑变更评审。首次操作仍沿用原交互。手选操作、固定角色和普通后台完成通知不自动加入团队。
- 每位专家须独立获准读取同一份基线，共享的查询结果必须严格一致。模型从已验证的字段中选择一项并给出新数值。其余标识、原值及单位由宿主从当前基线提取。分析意见和评审反馈都属于参考信息。
- 两至三位专家全部支持试验、绑定和工程权限仍有效、用户已要求预检时，宿主向配套操作传一次 `reviewedChange`。内容为 `{"baseline":"revision-21","key":"pages","unit":"sheets","from":20,"to":24}`。只建议、无共同基线、有异议、证据不足或超时均不自动生成确认卡。
- 扩展再次核对参数和当前版本，返回原生卡片。评审票不授予执行权限。实际提交保持原有确认和幂等机制。旧会话缺少 `proposal` 或 `vote` 时不补写、不重新执行历史操作。

### 多轮目标评审

可选协议沿用 `reviewPlan.version=1`。扩展提供实测指标、基线及其上一轮标识，声明是否允许完成后分析。领域计算、环境一致性与输入校验留在扩展及服务端。没有这些字段的扩展继续支持单次评审。

```json
{"version":1,"operation":"library.books.preview","baseline":"revision-22","parent":"revision-21","automatic":true,"fields":[{"key":"pages","value":24,"unit":"sheets"}],"measurements":[{"key":"duration","title":"耗时","value":1700,"unit":"ms","scales":{"s":1000}}]}
```

1. 智能协作仅在当前任务已有配套预览时识别多轮目标。每位专家独立通过授权，做同一项无额外入参的只读查询。相同请求在本轮共享。模型提取最多六个阈值、方向、原文片段、可调字段和预算。宿主检查数值出处与单位换算，按原始数值比较，缺值用 null。语义理解仍可能出错，确认前应核对目标和实际变更。
2. 默认每次只允许修改一个字段。每个新试验都需全体专家支持，随后预检。`reviewedChange.goalText` 是可选的轮次和目标说明，须由支持多轮的扩展在确认卡展示。只有用户在原生卡片上确认，才能进入原有提交链路。评审没有写权限。
3. 宿主将目标、上次方案、历史测量、配置摘要和角色引用保存在当前任务的卡片记录中，不持久化授权。仅受信任的任务完成通知可触发后续评审。核对任务、工程、扩展版本、卡片、最近一轮、作业、父基线和完整参数集合，并重新检查角色版本和权限。插入新的用户消息后不续接旧卡评审。通知对话本身没有工具权限。
4. 全部目标满足即停止。默认四次复跑，可指定一至六次。每轮按未达标项数加各项归一化差距求和，连续两轮未改善历史最优分数即停止。重复配置、缺失读数、基线不符、权限变化或评审分歧均不再准备新试验。停止原因不证明已达全局最优。

#### 联合试验

扩展可在 `reviewPlan` 声明整数 `maxChanges`（1–6）。缺省为 1。仅在用户提出数值目标、要求联合调优且扩展允许时，模型可建议一组 2–6 个字段。没有目标的普通评审继续使用原有单字段协议。举例：

```json
{
  "baseline":"revision-22",
  "changes":[
    {"key":"pages","unit":"sheets","from":24,"to":30},
    {"key":"copies","unit":"sets","from":10,"to":8}
  ],
  "goalText":"1/4 · 耗时 <= 2000 ms"
}
```

每组共享一个基线。模型仅提出字段编号及绝对新值，宿主从基线绑定原值、字段名、单位。拒绝未授权、重复、不变、非有限和超出声明数量的变更，禁止截断后继续。专家评审整个组合，任何异议都会暂停。扩展须验证每项变更和工程约束，一次预检并完整展示整组参数，再交给用户确认。确认前不得提交或自动分拆作业。

每轮将整组替换应用到基线参数副本，计算完整配置摘要。实测返回后核对摘要，包括未修改字段。所有目标同时满足才达标。目标表会标记上一轮达标但本轮未达标的项，不能用改善抵销未通过的阈值。进展分数只用于判断是否暂停。模型提出的是候选组合，没有遍历参数空间，也不能根据一次组合试验推断每项变更的独立贡献。
