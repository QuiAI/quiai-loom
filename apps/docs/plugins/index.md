---
description: 对照 QuiAI Loom 内置工作区插件的用途、依赖、权限、联网时机、桌面入口和最短验收命令。
---

# 内置插件

打开左侧「插件市场」，从下方四类中挑选需要的插件，也可以从[岗位与预设](/guide/roles)开始。仓库里的 `plugins/antigravity` 是客户端接入包，不计入工作区插件。

左侧进入「插件市场」时，**管理范围默认是全局**。飞书 CLI、蓝湖原型、Context7、DBHub、Flutter / Dart、Web / Electron 验证、QuiAI Pilot、Sentry 和端口雷达支持全局开关。Git 安全和代码图谱需要在插件详情设置目录。

可在「设置 → 工作区」收藏多个目录，在插件详情选择目录并保存。全局服务与每个工作区各自保存显式开关和配置，互不影响、互不继承；旧版的「跟随全局开关」已移除，已有开关按各自保存的值生效。切换开关不会复制或改写另一范围的连接、密钥与缓存。

## 启用后去哪里操作

- **工作台**　从「已启用工具」进入插件。需要修改目录时，打开对应插件详情。
- **独立页面**　飞书和蓝湖可分别从「插件」打开或固定到侧栏。Sentry 和 DBHub 点「进入数据页」，分别查询异常事件和数据库结构。首次查询前先配置凭据并完成体检。
- **插件详情**　Context7、代码图谱、Flutter / Dart、DBHub、Web / Electron 验证、QuiAI Pilot、端口雷达和 Git 安全在详情中查看配置与可用操作。需要 Agent 调用时，按下方各插件说明核对 CLI 或 MCP 入口。
- **监控**　打开「监控 → 服务与插件运行态」查看运行情况。工具无法使用时，先区分服务离线、插件停用和缺少凭据，再看[恢复步骤](/guide/plugin-recovery)。

## 分清三个状态

| 启用状态 | 运行健康 | 配置同步 |
| --- | --- | --- |
| 卡片开关表示所选范围是否启用了插件。推荐标签只表示项目技术栈匹配。 | 「运行态」显示空闲、运行中、降级或熔断。打开插件详情看体检结果，再执行下方验收命令。 | 「AI 接入」检查受管客户端的 MCP 与 Hooks。同步完成后，在客户端核对工具列表，必要时重连。 |
| `shadow-check plugin list --json` 查看 `enabled` | `shadow-check plugin status --json` 查看运行状态和近期调用 | `shadow-check harness status` 查看接入情况 |

切换开关只保存当前范围的启停状态，不会改写 AI 客户端配置：`toggle.harnessSync` 恒为 `not_required`（仅开关写入失败前为 `not_started`）。需要让客户端反映插件贡献变化时，显式运行 `shadow-check harness sync --project .`；同步失败时按[插件排障](/guide/plugin-recovery)处理，无需重复切换开关。

下方命令在目标项目根目录运行。先启用对应插件，再按指南完成授权或配置。若使用独立 CLI，请先用 `shadow-check daemon status` 确认工作区守护进程在线。

## 下载和管理运行组件

代码图谱支持 macOS（Apple 芯片和 Intel）、Windows x64、Linux x64。选择引擎后，缺少依赖时点击「一键安装运行环境」。下载、校验和自检在同一页完成。安装失败可重试，或取消后稍后再装。组件位于用户目录下的 `~/.config/quiteer-loom/tools/plugin-resources/`，同一用户的工作区共享组件和版本。

Context7、DBHub 和 Web / Electron 验证也支持以上四种平台。缺少工具时，在插件详情使用「一键安装运行环境」。优先下载匹配平台的签名包。没有匹配包时，Loom 使用随包 Node 和校验过的 npm，按锁文件从 npm 官方仓库安装，禁用依赖安装脚本。需要联网和系统 tar。DBHub 仍需填写自己的连接串。

QuiAI Pilot 缺少可执行文件时，在启用后点击「一键安装 qpilot」，或运行 `shadow-check plugin quiteer-pilot upgrade --json`。安装会校验发布包和可执行文件版本。需要同步到本机 AI 工具时，再单独点击「同步 Skill」。

更新和回退会影响共享组件的工作区。密钥、数据库连接和业务缓存不会随组件共享。下载后仍需单独核对授权、数据库连接和 CDP 端口。

命令行可用 `shadow-check plugin resources status --json` 查看本地组件，用 `shadow-check plugin resources check --json` 联网检查更新。以下命令按需单独执行，示例中的 `context7` 可替换为 `graphify`、`codegraph`、`dbhub` 或 `web-electron-verify`。

| 操作 | CLI |
| --- | --- |
| 下载组件 | `shadow-check plugin resources install context7 --json` |
| 取消进行中的下载 | `shadow-check plugin resources cancel context7 --json` |
| 回退到上一版本 | `shadow-check plugin resources rollback context7 --json` |

## 协作与资料源

<span id="飞书表格汇聚-·-quiteer-plugin-feishu-tables"></span>

### [飞书 CLI](/guide/harness-workflow) · `quiteer-plugin-feishu-tables`

- **入口与依赖**　在「插件市场 → 飞书 CLI」启用后，从「插件 → 打开飞书」管理安装、账号和飞书任务。首次绑定时可按需安装官方 `lark-cli`。表格和文档链接在「飞书」页面。
- **权限与联网**　授权、拉取或回填时访问飞书。读表、写记录和任务评论取决于账号权限，完成任务还受本机开关控制。
- **最短验收**　`shadow-check feishu status` 查看绑定账号。表格访问权限需再对目标链接试读。

### [蓝湖原型](/plugins/lanhu) · `lanhu-design`

- **入口与依赖**　侧栏「蓝湖」或「插件 → 打开蓝湖」。联网同步需要 Chrome、Chromium 或 Edge。
- **权限与联网**　读取公开页面或已授权原型，快照和截图保存在本机。登录、同步、拉取、刷新及失败页重试才需要访问站点。
- **最短验收**　将 `proto` 替换为已登记的来源别名，运行 `shadow-check sources catalog proto get` 核对同步和失败页数。

## AI 接入与知识

### [AI 接入](/guide/harness-startup) · `ai-harness`

- **入口与依赖**　桌面启动时自动接入已初始化的受支持客户端。通过「设置 → AI 接入」管理，内部适配器不在市场展示。
- **权限与联网**　检查本机配置，同步时写入用户级受管条目。配置检查在本地完成，安装外部工具时可能联网。
- **最短验收**　`shadow-check plugin doctor ai-harness --json` 核对受管配置与本机客户端是否一致。

### [Context7 依赖文档](/plugins/context7) · `context7`

- **入口与依赖**　「插件市场 → Context7 依赖文档」。联网查询使用 `context7-mcp`，API Key 可选。
- **权限与联网**　本地只读依赖清单。下载组件和查询上游文档时需要联网。
- **最短验收**　`shadow-check plugin context7 scan --json` 核对识别出的清单和库名。

### 代码图谱

选择工作区即可查看星图。星点对应文件，点击可查看引用方向、函数和行号，橙色连线表示跨仓依赖。大图优先显示跨仓和连接较多的文件，最多显示 260 个星点。搜索会先在全部分析结果中匹配，再绘制筛选后的星图。

星图只读分析 JS、TS、Vue 的脚本部分，按包清单、相对路径、路径别名和导入追踪依赖、转出和调用，支持按关系、文件或符号筛选。无需先安装或启用引擎。运行期注入、模板事件和跨语言服务调用不在识别范围内。遇到包名冲突或无法定位的内部入口请检查分析提示。

```sh
shadow-check workspaces graph 商城 --overview --json
shadow-check workspaces graph 商城 getProduct --json
shadow-check workspaces run 商城 codegraph build --json
shadow-check workspaces run 商城 codegraph callers getProduct --json
```

批量建图和查询按仓库独立执行。只包含一个项目的工作区可在高级工具中切换引擎。新仓库默认关闭。切换会停用原引擎，两个索引分别保留在工作树外。旧配置如同时启用了两者，请重新选择一个引擎或关闭图谱。

| 想完成的任务 | 选择引擎 | 在项目目录执行 |
| --- | --- | --- |
| 查调用方、被调用方和两层影响范围 | [CodeGraph CLI](/plugins/codegraph) | `shadow-check plugin enable codegraph --switch --json` |
| 找模块聚类、关键节点和最短路径 | [Graphify](/plugins/graphify) | `shadow-check plugin enable graphify --switch --json` |

不带 `--switch` 时，如另一个引擎已启用，命令会返回 `PLUGIN_CONFLICT` 并保留原选择。引擎忙碌时请等当前操作结束再切换。要关闭图谱，可点击「关闭图谱」，或执行 `shadow-check plugin disable <当前引擎 ID> --json`。

#### [CodeGraph CLI](/plugins/codegraph) · `codegraph`

- **入口与依赖**　「插件 → 代码图谱 → CodeGraph CLI」。需要 Git 工作区，可按提示安装 CodeGraph CLI 1.6.7。
- **权限与联网**　安装需要联网。建图和查询使用工作树外的本地快照，代码变更后需要同步。
- **最短验收**　启用后运行 `shadow-check plugin run codegraph build --json`，再用 `callers` 查询实际符号。

#### [Graphify](/plugins/graphify) · `graphify`

- **入口与依赖**　「插件 → 代码图谱 → Graphify → Doctor 自检」。优先复用已有环境，托管组件包含 Python、Graphify 0.9.129 和 Leiden 后端。
- **权限与联网**　读取工作树，写入外置图谱缓存。下载组件需要联网，建图和查询在本地完成。
- **最短验收**　`shadow-check plugin graphify build --json` 检查建图范围、节点数和边数。

## 研发诊断与工具

### [Flutter / Dart 调试](/plugins/flutter-dart) · `flutter-dart`

- **入口与依赖**　「插件市场 → Flutter / Dart 调试 → 配置」。需要 Flutter SDK、Dart MCP 和可用设备。
- **权限与联网**　读取本机设备和已选 VM Service 会话。连接本机调试端口，安装或更新 SDK 时可能联网。
- **最短验收**　`shadow-check plugin flutter-dart devices --json` 查找目标设备 ID。

### [DBHub](/plugins/dbhub) · `dbhub`

- **入口与依赖**　「插件市场 → DBHub → 配置」。需要 DBHub 2.1.0 和数据库连接串。
- **权限与联网**　只查对象名称等元数据。体检不连接数据库，探查远程库时访问目标服务，本地 SQLite 可离线使用。
- **最短验收**　`shadow-check plugin dbhub schema --json` 核对表名和截断标记。

### [Web / Electron 验证](/plugins/web-electron-verify) · `web-electron-verify`

- **入口与依赖**　「插件市场 → Web / Electron 验证 → 配置」。需要已开启 CDP 的应用，以及 Playwright CLI 或 Chrome DevTools MCP。
- **权限与联网**　通过调试端口附着已有页面，可采集截图、页面结构和日志。只向自己控制的 CDP 地址发起连接。
- **最短验收**　`shadow-check plugin web-electron-verify attach-check --json` 核对采集后端和目标页面来源。

### [QuiAI Pilot (qpilot)](/plugins/quiteer-pilot) · `quiteer-pilot`

- **入口与依赖**　「插件市场 → QuiAI Pilot (qpilot)」。需要本机 Chrome / Chromium 或已开启 CDP 的 Electron / Web 实例；缺少可执行文件时可点击「一键安装 qpilot」。
- **权限与联网**　通过本机 CDP 检查页面结构、截图和事件；安装或升级 qpilot、同步 Skill 时联网，常规验收在本地完成。
- **最短验收**　`shadow-check plugin quiteer-pilot doctor --json` 核对可执行文件，再用 `targets` / `inspect` 查看可用调试目标。

## 研发运维与安全

### [Sentry Observability](/plugins/sentry) · `sentry-observability`

- **入口与依赖**　「插件市场 → Sentry Observability → 配置」。需要自建 Sentry 地址、组织和项目标识、只读 Token。
- **权限与联网**　体检和查询都会访问 Sentry。读取异常与最新事件，未解决异常的摘要可缓存在本机。
- **最短验收**　`shadow-check plugin sentry-observability list_issues --json` 核对未解决异常列表。

### [端口雷达](/plugins/port-radar) · `port-radar`

- **入口与依赖**　插件详情「端口雷达」。Windows 使用 `netstat`，macOS 和 Linux 使用 `lsof`。
- **权限与联网**　扫描本机 TCP 监听信息，无需联网。「结束进程」另需系统权限，会影响运行中的应用。
- **最短验收**　`shadow-check ports list` 核对已知服务的端口与 PID。

### [Git 安全](/guide/modules) · `git-safety`

- **入口与依赖**　「插件市场 → Git 安全」。需要 Git 和本地仓库。
- **权限与联网**　本地读取工作树。文件锁写入影子目录，快照写入独立的 `refs/quiteer-snapshots/*` 引用，无需访问远端。
- **最短验收**　`shadow-check overlaps --strict` 检查工作树数量、重叠文件及扫描警告。
