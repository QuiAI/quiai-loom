# Loom 插件市场协议 v1

QuiAI Loom 随包提供 **4 类、14 个市场插件**。CLI 与 Tauri 通过当前工作区的守护进程读取插件的启用状态、配置和调用记录。`@quiai/loom-protocol` 导出 `LoomPluginManifest`、`PluginCommands`、`PluginCommandResult` 和 `PluginRuntimeManager`。

## 内置目录

用 `loom plugin list --project . --json` 检查当前项目的实际注册结果。每一项的 `category` 与 `manifest.category` 一致，下表列出随包清单的 ID、名称及声明值。

| 分类 | 插件 ID | 清单名称 | `runtimeMode` | `uiSurface` |
| --- | --- | --- | --- | --- |
| `collaboration` | `quiteer-plugin-feishu-tables` | 飞书 CLI | `in-process` | `workspace-page` |
| `collaboration` | `lanhu-design` | 蓝湖原型 | `in-process` | `workspace-page` |
| `ai-knowledge` | `ai-harness` | AI 接入 | `in-process` | `drawer` |
| `ai-knowledge` | `codegraph` | CodeGraph CLI | `external-cli` | `drawer` |
| `ai-knowledge` | `context7` | Context7 依赖文档 | `mcp-bridge` | `toggle` |
| `ai-knowledge` | `graphify` | Graphify | `external-cli` | `drawer` |
| `dev-diagnostics` | `frontend-diagnostics` | 前端项目诊断 | `in-process` | `drawer` |
| `dev-diagnostics` | `flutter-dart` | Flutter / Dart 调试 | `mcp-bridge` | `drawer` |
| `dev-diagnostics` | `dbhub` | DBHub | `mcp-bridge` | `drawer` |
| `dev-diagnostics` | `quiteer-pilot` | QuiAI Pilot (qpilot) | `external-cli` | `drawer` |
| `dev-diagnostics` | `web-electron-verify` | Playwright 验收 | `external-cli` | `drawer` |
| `dev-ops` | `port-radar` | 端口雷达 | `in-process` | `toggle` |
| `dev-ops` | `git-safety` | Git 安全 | `in-process` | `toggle` |
| `dev-ops` | `sentry-observability` | Sentry Observability | `external-cli` | `drawer` |

桌面对应「协作与资料源」2 个、「AI 接入与知识」4 个、「研发诊断与工具」5 个、「研发运维与安全」3 个。`plugins/antigravity` 是 Antigravity 接入包，不计入市场。旧分类 `requirements` 映射到 `collaboration`，`code-intel` 和 `docs` 映射到 `ai-knowledge`，`security-ops` 映射到 `dev-ops`。`database`、`verify`、`diagnostics` 以及缺省或未识别的值都归入 `dev-diagnostics`。

**岗位预设**按已注册的插件 ID 组合。首次引导展示「通用办公 / 产品」「测试验收」「前端开发」「后端 / 全栈」，市场还提供第五组「跨端客户端」。若切换会停用已有插件，选择「覆盖」按预设调整，选择「仅追加」保留已有插件。启用状态以工作区实际结果为准。

## 清单与体检

用户级清单位于 `~/.config/quiteer-loom/plugins/<plugin-id>/plugin.json`。文件须为不超过 128 KiB 的普通 JSON 文件，目录名与 `id` 一致，`manifestVersion` 为 `1`。内置飞书表格在既有清单的 `market` 对象声明 v1 字段，沿用外层的 ID、名称、版本和描述。

| `uiSurface` | 声明要求 |
| --- | --- |
| `toggle` | 支持开关与体检，`configSchema` 可选 |
| `drawer` | 必须声明 `configSchema`，可提供配置和体检抽屉 |
| `workspace-page` | 必须声明 `workspaceRoute`，含 `routeId`、`label` 和 `icon` |

清单可选声明 `scope`：取 `global` 的插件可在未选择工作区的全局服务中启用（Context7、DBHub、飞书、蓝湖、Flutter / Dart、Playwright 验收、QuiAI Pilot、端口雷达、Sentry）；省略或 `project` 的插件必须先选择工作区。全局服务与每个工作区各自保存显式开关与配置，互不继承；旧数据里的 `inheritEnabled` 字段被忽略，按其保存的 `enabled` 值生效。`loom plugin inherit` 命令与 Tauri `plugin_inherit` 已移除。

桌面按已启用插件和导航配置决定实际入口。例如 `frontend-diagnostics` 在插件市场用配置抽屉，在顶栏提供「代码诊断」。`git-safety` 提供概览模块和「设置 → Git 安全」。清单中的 `capabilities` 可写字符串或 `{ kind, name }` 对象。仅声明能力不会注册可执行代码。外部插件如只提供描述且没有可用的 MCP 或 Skill，体检会说明适配器缺失，启用返回 `PLUGIN_RUNTIME_UNAVAILABLE`。更新清单后重启工作区守护进程。

### 会话注入声明 `injection`

| 字段 | 约束 | 作用 |
| --- | --- | --- |
| `summary` | 必填，≤512 字符 | 会话门禁注入的一句话用法；`{cli}` 替换为解析后的 Loom CLI 调用 |
| `triggers` | 可选，1–32 个去重关键词，每个 ≤64 字符 | 声明后为按需数据源：仅在 `user_prompt` 命中关键词时注入；未声明则作为工程底座在 `session_start` 常驻 |

门禁只按已启用插件的清单拼装文本，不启动插件进程、不探测 `doctor`。缺少 `injection` 的旧清单沿用通用提示。会话注入与插件执行解耦：注入始终保留，插件能力由 Harness / Agent 通过 MCP 或 CLI 显式调用。

项目推荐检查根目录及三层以内的子项目清单，不安装依赖。前端诊断会根据 `package.json`、TypeScript、Oxlint 或 ESLint 配置判断初始启用状态，由单一 `frontend-diagnostics` 插件承载，声明 `lint`、`typecheck`、`fresh-diagnostics`；配置项 `lintEnabled` 和 `typecheckEnabled` 分别控制 Oxlint 与 TypeScript / Vue 检查。两项默认均为 `true`。

适配器实现 `doctor(ctx)`，返回 `{ key, label, status, version?, detail?, installCmd? }[]`。`status` 取 `pass`、`warn` 或 `fail`。`installCmd` 供用户复制。检查项失败时返回 `PLUGIN_DOCTOR_FAILED` 和 `doctor.checks`，CLI 退出码为 1。尚未运行体检时列表摘要为 `null`。

## CLI 与 Tauri

独立 CLI 归档提供 `loom` 和 `shadow-check`。用 `--project <dir>` 指定工作区，默认当前目录。Tauri 参数为 `projectRoot` 和下表列出的其余参数。

| `loom plugin … --json` | Tauri 命令 | 其余参数 |
| --- | --- | --- |
| `list` | `plugin_list` | |
| `doctor <id>` | `plugin_doctor` | `id` |
| `enable <id> [--switch]` | `plugin_enable` | `id`、`switchConflicts?` |
| `disable <id>` | `plugin_disable` | `id` |
| `config get <id>` | `plugin_config_get` | `id` |
| `config set <id> --key <k> --value <v>` | `plugin_config_set` | `id`、`key`、`value` |
| `cache clear <id>` | `plugin_cache_clear` | `id` |
| `status` | `plugin_status` | |
| `logs <id> --tail 100` | `plugin_logs` | `id`、`tail?` |
| `restart <id>` | `plugin_restart` | `id` |
| `recover <id>` | `plugin_recover` | `id` |

`configSchema` 支持 `string`、`number` 和 `boolean`。CLI 按字段类型解析文本，Tauri 传 JSON 原生值。密钥只能声明为 `type: "string"`、`secret: true`，禁止默认值。CLI 设置 DBHub 的 `dsn` 或 Sentry 的 `authToken` 时，必须用 `--stdin` 代替 `--value`。设置默认保存在 `~/.config/quiteer-loom/plugin-settings/<project-hash>/<plugin-id>.json`（全局服务保存在 `plugin-settings/global/`），DBHub 单独保存在 `~/.config/quiteer-loom/secrets/<project-hash>/dbhub.json`（全局服务保存在 `secrets/global/`）。Unix 文件权限为 `0600`。配置读写响应将已保存的密钥替换为 `********`。

成功时返回 `{ ok: true, result }`。失败时返回 `{ ok: false, code, message, incomplete: true }`，CLI 退出非零。启用和停用只提交当前工作区开关，不会改写 Harness 配置，`toggle.harnessSync` 恒为 `not_required`（仅开关写入失败时为 `not_started`）。需要让外部 Harness 配置反映开关变化时，显式运行 `loom harness sync --project <目录>`。

## 运行时语义

- 同一插件一次执行一个调用，重复占用返回 `PLUGIN_BUSY`。连续三次计入失败的调用触发熔断，后续调用返回 `PLUGIN_CIRCUIT_OPEN`。插件失败计数保存在工作区设置中。
- `recover` 重置失败计数并重新体检。已熔断时先恢复，才能 `restart`。重启会清空延迟采样和体检摘要，调用已注册的重启逻辑。超时任务仍在清理时，需要等待其退出。
- `status` 返回各运行态计数、缓存字节数、插件状态和最近 50 条调用。`p50LatencyMs` 采用最近 100 个延迟样本的下中位数，无样本时为 `null`。每个插件最多保留 500 条运行日志，默认返回最近 100 条。调用流、延迟和日志随守护进程重启而重置。
- 默认缓存目录为 `~/.cache/shadow-toolchain/<project-hash>/plugins/<plugin-id>/`。清理飞书表格缓存会移除该目录中的任务包、附件和恢复副本。清理 Git 安全缓存会保留文件租约。清理前应先确认插件及其数据范围。

## AI 接入

`ai-harness` 默认启用。停用后该工作区不再同步或运行托管贡献，但已写入客户端的配置不会被开关自动改写；若要移除 Loom 管理的配置，可用 `loom harness off`。需要写入或重新同步时，先启用插件，再显式运行 `loom harness sync --project <目录>`。

`loom plugin doctor ai-harness --json` 检查 Codex、Claude Code、Cursor、Antigravity 和 DeepSeek Harness 的本机配置、启动程序与托管项。可用 `loom plugin config set ai-harness --key deepseekProjectOverlay --value false --json` 按工作区关闭 DeepSeek 项目启动配置。

[插件治理协议](./plugin-governance.md) · [清单校验](../packages/protocol/src/plugin-validation.ts) · [注册与默认启用策略](../modules/toolchain/src/plugins/market.ts) · [桌面入口与岗位预设](../apps/desktop/src/components/OnboardingModal.tsx)
