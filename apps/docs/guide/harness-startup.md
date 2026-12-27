# AI 接入管理 {#启动时自动接入}

## 启动时自动配置客户端

桌面版启动时会检测本机已初始化的 AI 客户端，自动写入或修复 Loom 管理的 MCP 和 Hooks。无需创建工作区或启用市场插件。已有个人配置发生冲突时会跳过该客户端，在「设置 → AI 接入」查看告警。

1. 在「设置 → AI 接入」查看客户端状态。新装的客户端先运行一次，再点「重新检测」和「立即同步」。
2. 从目标 Git 仓库启动客户端，重连 MCP 并[核对项目路径](/guide/ai-agents#完成第一轮验收)。默认从进程工作目录向上查找最近的 Git 仓库。找不到仓库时，受管 MCP 不提供项目工具，受管 Hooks 跳过执行。
3. 客户端从安装目录启动或项目没有 Git 时，可在目标目录执行 `shadow-check harness on --project .`。启动同步会保留这个选择。要恢复自动识别，点击「改为跟随当前仓库」或执行 `shadow-check harness on`。
4. 可以断开单个客户端，或点击「关闭自动接入」。下一次启动会保留选择。需要再次接入时，点击「接入」或「开启自动接入」。

下方的项目目录仅用于预检、规则同步和 [DeepSeek 独立启动命令](/guide/deepseek)。启动同步不会自动同步项目规则。内部适配器 `ai-harness` 仍遵守项目级开关，已停用的项目不提供受管工具。

终端可从以下两条查询开始。`plugin list` 返回本项目各插件的 `manifest.id` 和 `enabled`。`harness status` 返回当前用户保存的 `enabled`、`project`、`agents` 和能力设置。

```sh
shadow-check plugin list --project . --json
shadow-check harness status
```

| 操作 | 终端命令 | 影响 |
| --- | --- | --- |
| 允许当前项目管理接入 | `shadow-check plugin enable ai-harness --project . --json` | 启用项目插件，只保存开关；需要时再执行同步 |
| 打开自动接入并指定项目 | `shadow-check harness on --project .` | 更改用户级开关和活动项目，更新已初始化的客户端 |
| 刷新接入配置 | `shadow-check harness sync` | 按现有开关重新同步，关闭时不会自动打开 |
| 逐个核实客户端 | `shadow-check plugin doctor ai-harness --project . --json` | 检查配置、托管记录和项目是否相符，查看 `result.checks` |
| 关闭用户级自动接入 | `shadow-check harness off` | 停止受管会话的新调用，尝试回收自动配置 |
| 只停用当前项目的接入插件 | `shadow-check plugin disable ai-harness --project . --json` | 关闭该项目的接入能力，触发适用的配置回收 |

只执行符合目标的操作。`harness` 命令在本机管理配置，不要求项目 daemon 已在线。`plugin` 管理命令会尝试连接或启动项目 daemon。**成功写入客户端配置后，仍需单独验证 daemon。**

## 客户端与配置位置

「设置 → AI 接入」列出六种客户端。下表描述自动接入写入的文件，`~` 表示当前用户主目录。

| 客户端 | 受管配置 | 客户端差异 |
| --- | --- | --- |
| Codex | `~/.codex/config.toml`、`~/.codex/hooks.json`，可用 `CODEX_HOME` 改目录 | MCP 使用 TOML 托管段。会话启动、提交提问、编辑前均有 Hook，编辑匹配 `apply_patch` |
| Claude Code | `~/.claude.json`、`~/.claude/settings.json`，设置 `CLAUDE_CONFIG_DIR` 后两份文件都在指定目录 | MCP 与 Hooks 分开写入。支持提交提问以及 `Edit`、`Write`、`MultiEdit` 等事件 |
| Cursor | `~/.cursor/mcp.json` | 自动同步只登记 MCP。显式执行 `shadow-check setup cursor` 还会写 `~/.cursor/hooks.json` |
| Antigravity | `~/.gemini/config/mcp_config.json`、`~/.gemini/config/hooks.json` | 含启动和编辑前 Hooks，覆盖 `replace_file_content`、`write_to_file` 等名称。查询登记链接时显式调用 `pull_source` |
| WorkBuddy | `~/.workbuddy/mcp.json` | 自动合并用户级 MCP 服务，不写编辑 Hooks。固定项目可用 `shadow-check setup workbuddy --project .` |
| DeepSeek Harness | `~/.dsh/cordis.patch.yml`，可用 `DSH_HOME` 改目录 | 通过 Cordis 提供 `loom` MCP，无上述编辑 Hooks。固定项目可用 [DSH 项目配置](/guide/deepseek) |

Hooks 是否真正运行还取决于客户端的事件支持与信任设置。`SessionStart`、`PreToolUse` 对应的动作见[事件对照](/guide/ai-agents#hooks-在哪一步工作)。

## 谁可以改客户端配置

通过 `--project` 指定项目时，其他插件声明的 MCP 或 Skill 由 `ai-harness` 统一写入客户端。核心服务通常叫 `shadow-toolchain`，DeepSeek 中叫 `loom`。声明独立 MCP 的插件使用 `loom-<插件 ID>`，例如 `loom-context7`。Skill 贡献通过 MCP 的 prompts 列表提供，是否显示取决于客户端。

- **自动接入**会直接更新识别出的 Loom MCP 启动项和 shadow-check Hooks。其他服务和个人 Hook 保留。同名但无法确认来自 Loom 的服务仍会报告冲突。
- **手动接入**适用于明确指定项目和客户端。`shadow-check setup <客户端> --project . --no-rules` 仍会写入 MCP 与相应 Hooks。已有文件发生变化时会生成同目录备份。手动生成 Cursor、Antigravity 配置前尤其要核对内容，这两个目标可能整份替换。去掉 `--no-rules` 还可能写入用户级规则。
- **停用与回收**按归属处理。切换插件开关只保存当前作用域状态，不会立即改写客户端；执行同步时回收已停用贡献的托管入口和 Skill，保留其他插件与个人配置。关闭自动接入不会代替手动卸载，已手动配置的核心服务、独立项目启动文件和第三方工具需分别检查。

本机 `~/.config/quiteer-loom/harness/state.json` 保存自动接入状态，`managed-files.json` 记录受管文件、条目归属和未完成的写入。自动同步和手动发布共用写入锁，通过同目录临时文件逐个替换目标。下一次同步会核对中断记录。多个客户端文件可能只更新了一部分，应分别检查结果。

## 同步失败后先查两个状态

启用或停用插件只保存当前作用域的开关，不会顺带改写外部客户端配置。例如停用成功后的返回片段：

```json
{
  "ok": true,
  "toggle": {
    "workspaceUpdated": true,
    "enabled": false,
    "harnessSync": "not_required"
  }
}
```

| `toggle.harnessSync` | 应该核对什么 |
| --- | --- |
| `not_started` | `workspaceUpdated` 为 `false`，开关写入未完成。先解决忙碌、互斥或设置错误，再读回项目配置 `enabled` |
| `not_required` | 开关已保存到当前范围，客户端配置没有改动。需要客户端反映变化时，另行执行显式同步 |

首次接入或修改插件开关后，运行 `shadow-check harness sync --project .` 才会更新客户端配置。同步失败时命令返回非零退出码和结构化错误码（如 `PLUGIN_CONFIG_INVALID`），已保存的开关不受影响。

1. **读回工作区。** 运行 `shadow-check plugin list --project . --json`，按插件 ID 找到 `enabled`。如果收到 `PLUGIN_CONFLICT`，先看 `conflicts` 中会受影响的插件。详情见[插件恢复](/guide/plugin-recovery)。
2. **读回客户端。** 运行 `shadow-check harness status` 核对用户级开关和活动项目，再运行 `shadow-check plugin doctor ai-harness --project . --json` 查看各客户端检查结果。`status` 只报告保存状态，不能证明当前文件都已匹配。
3. **解决冲突后再同步。** 对照失败的文件路径和错误信息检查权限、格式、同名个人配置。若目标是继续接入且两个开关已开启，修复后执行 `shadow-check harness sync --project .`（或在设置中点击「立即同步」）。检查这次报告的 `errors` 数组，即使命令退出码为 0 也要核对。若目标是关闭自动接入，修复后执行 `shadow-check harness off`，核对已回收的条目。

## Harness 每次读取登记链接

Codex 与 Claude Code 在启用相应 Hook 后，`UserPromptSubmit` 会将命中的提问交给 `source-prompt`。例如先问「查询订单接口文档」，再在同一工作区、同一会话问「再查一次」。其他客户端或未命中 Hook 时，让 Agent 先用 `list_sources` 找别名，再用 `pull_source` 传入别名和本次原始问题。

| 目标 | 读取方式 |
| --- | --- |
| 只看已登记的来源 | `shadow-check sources --project . --strict` 或不带参数的 `shadow-check task`。MCP 的 `list_sources` 在部分离线情形仍能列本地登记信息 |
| 读取接口、场景或飞书资料 | `shadow-check pull <别名>`、`shadow-check task <任务 ID 或别名>`、`pull_source`、`get_task_packet` 都按来源策略读取。`get_task_packet` 的旧参数 `version` 不再选择历史版本 |
| 查看蓝湖原型 | 普通问题读取带时间的本地快照。需要访问远端时明确提出拉取或刷新，CLI 使用 `shadow-check pull <别名> --fresh` |
| 总结飞书内容 | 在支持 MCP 提示词的客户端调用 `summarize_feishu_table`，按本次读取结果总结 |

检查本次返回的来源别名、读取时间或快照时间。授权失效、未找到登记链接或读取失败时，报告原因，不能用历史包冒充本轮数据。历史版本仅供查档。登记方法见[接口与场景文档](/guide/source-setup)。

外部拉取插件收到环境变量 `QUITEER_PULL_REQUEST_ID` 时，需要重新读取远端并发布新版本。标准输出只写一个 JSON 对象，`requestId` 匹配本次请求，`taskId` 匹配目标，`version` 是大于原版本的安全整数。日志写入标准错误。回执无效或找不到对应任务包时，Loom 会提示无法核实本次读取。

## 验证桌面和浏览器工具

外部 MCP 由本机另外安装。若已安装 `shadow-daemon` 命令，可运行 `shadow-daemon external-mcp` 查看当前环境检测到的启动程序。只对已安装且已授权的工具做验证，在客户端检查该服务的工具列表。Windows 原生操控、macOS 的 Peekaboo 或浏览器调试工具的可用性，与 Loom 项目 daemon 的在线状态分别验证。
