# QuiAI Loom

QuiAI Loom 是本地插件工作台。桌面和 Agent 共用本机用户的全局待办队列。需要项目目录的插件在各自详情页单独配置，Agent 的代码工具使用调用目录。接入时无需改业务仓库的依赖或规则。不同机器之间不会自动同步。

[下载桌面版](https://github.com/QuiAI/quiai-loom/releases/latest) · [使用文档](https://quiai.github.io/quiai-loom/) · [按岗位上手](./apps/docs/guide/roles.md) · [反馈问题](https://github.com/QuiAI/quiai-loom/issues)

本文面向当前源码，正式安装包以 Releases 标签为准。使用 v0.3.9 时先看[迁移指南](./apps/docs/guide/migrate-040.md)。

## 第一次使用

1. **安装桌面版。** 在 Releases 选择匹配本机架构的安装包。macOS 用 DMG，Windows 用 EXE 或 MSI，Linux 用 AppImage、DEB 或 RPM。[macOS 首次打开说明](./apps/docs/guide/getting-started.md#macos-首次允许打开)
2. **创建待办。** 打开「待办」，输入标题后按回车。第一次读取时，Loom 自动合并同一缓存目录下的旧项目队列，保留原文件和附件。发生编号冲突时会分配新编号，请在全局列表核对。导入过的队列不会重复导入。
3. **配置插件。** 打开「插件 → 插件市场」，进入需要项目的插件详情，选择或输入目录并保存。在「设置 → 工作区」收藏多个目录后，在下拉框点工作区名称可按仓批量操作，点目录可单独使用。代码图谱支持跨仓追踪 JS、TS 和 Vue 脚本间的静态调用。CodeGraph 和 Graphify 共用「代码图谱」入口和目录。
4. **核对 Agent。** 桌面启动时自动配置已检测到的客户端。在[设置 → AI 接入](./apps/docs/guide/harness-startup.md)核对状态，重连 MCP 后，调用 `list_todos` 读回待办。在另一仓库也能看到同一条记录。代码工具的项目范围请另用 `get_daemon_status` 核对。

## 日常怎么用

7 类岗位用法对应 5 组预设。首次引导提供全部 5 组。打开[插件目录](./apps/docs/plugins/index.md)核对以下 12 个市场插件的依赖、权限与验证步骤。

| 分类 | 插件与 ID | 可以核对的结果 |
| --- | --- | --- |
| 协作与资料源 | 飞书 CLI `quiteer-plugin-feishu-tables`、蓝湖原型 `lanhu-design` | 飞书任务、表格记录、任务包历史、原型页面与失败队列 |
| 知识 | CodeGraph CLI `codegraph`、Context7 `context7`、Graphify `graphify` | 调用与影响范围、库文档、项目知识图谱 |
| 研发诊断与工具 | Flutter / Dart `flutter-dart`、DBHub `dbhub`、QuiAI Pilot `quiteer-pilot`、Web / Electron 验证 `web-electron-verify` | 分析结果、数据库结构、桌面与页面验证结果 |
| 研发运维与安全 | Sentry `sentry-observability`、端口雷达 `port-radar`、Git 安全 `git-safety` | 只读事件证据、端口占用者、文件租约和 worktree 重叠 |

在「插件市场 → 飞书 CLI」启用插件后，从「插件市场 → 飞书 CLI → 打开工具」管理安装、账号和飞书任务。已登记的链接都在「资料库」，按飞书资料、蓝湖原型、接口文档和其他分类。[飞书使用指南](./apps/docs/guide/harness-workflow.md)

`plugins/antigravity` 是客户端接入包，单独维护。插件设置、缓存和客户端配置在工作树外。Git 快照使用独立引用 `refs/quiteer-snapshots/*`。[存储位置](./apps/docs/guide/architecture.md) · [命令与 MCP 对照](./apps/docs/reference/capabilities.md)

## 在终端使用

桌面包自带运行时。若终端 PATH 找不到 `shadow-check`，请按[独立 CLI 指南](./apps/docs/guide/getting-started.md)安装匹配版本，解压时保留旁边的 `quiteer-loom-runtime/`。首次使用 CLI 可先运行 `shadow-check bootstrap --project . --strict`。

```sh
shadow-check --version
shadow-check status --project . --json
shadow-check todo --global --strict
shadow-check plugin list --project . --json
```

## 参与开发

准备 Node.js 22、Rust stable，以及当前系统的 [Tauri 2 构建依赖](https://v2.tauri.app/start/prerequisites/)。在仓库根目录运行以下命令。

```sh
npm ci
npm run build:ts
cargo build --release -p quiai-loom-check
node scripts/prepare-sidecars.mjs --strict
npm run dev:desktop
```

工具链回归使用 `npm --workspace @quiai/loom-toolchain test`，Rust 回归使用 `cargo test --workspace`。仅调整桌面布局时，可用 `npm run dev:ui` 在浏览器预览。需要实际 IPC、文件选择或守护进程时使用原生桌面。

[协作约定](./AGENTS.md) · [IPC 协议](./docs/protocol.md) · [插件 SDK](./docs/plugin-sdk.md) · [MIT 许可证](./LICENSE)
