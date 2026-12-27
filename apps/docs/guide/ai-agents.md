# 让 Agent 读到刚创建的待办

待办按本机用户共享。在桌面创建一条待办，在任意项目的 Agent 会话中调用 `list_todos` 即可核对。待办编号不能证明代码工具连接到了哪个项目。

## 接入客户端

1. 启动 Loom，在「设置 → AI 接入」查看已自动接入的客户端。
2. 从目标 Git 仓库启动客户端并重连 MCP。客户端无法提供仓库目录时，可用 `shadow-check harness on --project .` 指定项目。

只用终端时，在目标仓库根目录执行以下命令。第一条检查工作区插件，后两条检查用户级自动接入与当前客户端。需要启用插件或更改自动接入时，按 [AI 接入管理](/guide/harness-startup) 操作。

```sh
shadow-check plugin list --project . --json
shadow-check harness status
shadow-check plugin doctor ai-harness --project . --json
```

### 升级已有的手动接入

手动接入把项目路径写进客户端配置。升级后若仍调用旧脚本，先核对客户端中的 `shadow-toolchain` 启动路径、`--project` 与个人配置，备份后再更新。下面的命令**会写入用户级 Codex 配置及 Hooks**，`--no-rules` 仅跳过规则文件。已由自动接入管理的条目请在目标仓库执行 `shadow-check harness sync --project .`。

```sh
shadow-check setup codex --project . --no-rules
```

其他客户端的配置位置与差异见 [客户端对照](/guide/harness-startup#客户端与配置位置)。DeepSeek 用户可直接使用 [DSH 项目启动配置](/guide/deepseek)。

## 完成第一轮验收

1. 在桌面「待办」新建一条有辨识度的记录。也可以运行 `shadow-check todo add "验收登录页" --global --json`。
2. 请 Agent 使用 `list_todos`，参数设为 `status: "all"`、`includeDetails: true`，核对编号、标题和状态。
3. 换一个项目，用 `update_todo_status` 将这条练习待办设为 `done`。在桌面刷新「已完成」，或运行 `shadow-check todo --global --strict --json` 对照结果。
4. 要核对代码工具的项目范围，请在目标目录运行 `shadow-check status --project . --json`，与 Agent 的 `get_daemon_status` 返回的项目路径对照。

遇到 `TODO_WRITE_UNCONFIRMED` 时先查列表，避免重复创建。[排查连接](./troubleshooting)

## Hooks 在哪一步工作

| 事件 | Loom 执行的操作 |
| --- | --- |
| `SessionStart` | `bootstrap` 探测或启动 daemon，读取已登记的来源和待办摘要 |
| `UserPromptSubmit` | `source-prompt` 读取匹配的登记链接，适用于 Codex 和 Claude Code |
| `PreToolUse` | `guard` 对匹配的写入检查文件租约，发现冲突时阻止编辑 |

实际触发取决于客户端支持的事件、工具名和信任设置。MCP 可以独立调用。需要确认本次问答读到的来源时，见[登记链接读取规则](/guide/harness-startup#harness-每次读取登记链接)。
