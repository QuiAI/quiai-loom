# Shadow Toolchain Daemon 接口协议规范（v0.1）

## 1. 本地 IPC 协议（NDJSON over Unix Socket / Named Pipe）

- **端点路径**：
  - macOS / Linux：`~/.cache/shadow-toolchain/<project-hash>/daemon.sock`
  - Windows：`\\.\pipe\shadow-toolchain-<project-hash>`
- **帧格式**：每条消息为单行 UTF-8 JSON，以 `\n` 结尾（NDJSON）。

### 请求格式

```json
{"id":"550e8400-e29b-41d4-a716-446655440000","method":"get_project_context","params":{"caller":"codex"}}
```

### 响应格式

```json
{"id":"550e8400-e29b-41d4-a716-446655440000","ok":true,"result":{"compactText":"Project: example\nFrameworks: node, vue"}}
```

### 支持的方法列表

| Method | 参数 | 返回 |
| :--- | :--- | :--- |
| `health` | 无 | `DaemonHealthResult`（PID、工作区哈希、socket、运行时长） |
| `get_project_context` | `{ caller? }` | `ProjectContextSummary` |
| `get_telemetry` | `{ activityOnly?, after? }` | `TelemetrySnapshot` |
| `plugin_command` | 插件市场命令 | `PluginCommandResult` |
| `shutdown` | 无 | `{ stopping: true }` |

完整方法清单以 `packages/protocol/src/protocol.ts` 中的 `IpcMethod` 为准。

## 2. MCP Server 工具集（Stdio）

基于 [`@modelcontextprotocol/sdk`](https://ts.sdk.modelcontextprotocol.io/server.html) 暴露：

1. `get_telemetry()`
2. `get_daemon_status()`
3. `get_project_context()` 等核心工具
