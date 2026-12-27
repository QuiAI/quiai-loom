# 插件诊断与恢复

先在项目根目录运行 `shadow-check status --project . --json`，确认 `ok: true`、`result.projectRoot` 和 `result.runtimePath`。部分插件命令会尝试启动 daemon，排查离线问题时应先记录原始状态。

## 启动与启用时自动检查依赖

打开桌面应用、切换工作区或刷新时，Loom 会在后台检查已启用的插件，跳过停用项。打开「插件市场」，顶部的「插件依赖」会列出缺少的组件和待配置项。点击对应行的「一键安装」即可下载，不用逐个打开插件详情。安装完成后自动复查该插件，仍缺账号授权或连接信息的项目会留在列表中。

检查失败时可以单独重试。依赖检查不会切换插件开关，也不会自动下载组件或解除熔断。

在插件详情页启用、切换图谱引擎或使用角色向导时，Loom 会自动检查当前插件的运行组件和配置。缺少必需项时，开关保持启用，详情页显示「已启用 · 未就绪」。批量启用时可在向导里逐项处理。

- Context7、DBHub、Web / Electron 验收、Graphify 和 CodeGraph 缺少运行组件时，点击「一键安装运行环境」。QuiAI Pilot 提供「一键安装 qpilot」。
- 飞书默认使用官方 CLI 扫码授权，首次连接时按需安装。安装失败或无法扫码时请点「使用网页登录」，可[独立登录网页版](/guide/harness-workflow#cli-安装失败时)。Flutter / Dart 需要本机 SDK，已有 SDK 时可在「插件配置」中填写路径。账号授权、数据库地址和 Sentry 配置需要单独完成。
- 启用本身不会下载组件。安装完成后会自动复查。需要再次检查时可点「Doctor 自检」。

命令行运行 `shadow-check plugin enable context7 --project . --json` 后，查看 `result.enabled` 确认开关状态，查看 `result.doctor.status` 和 `result.doctor.checks` 确认各项依赖。若缺少 Context7 MCP，可运行 `shadow-check plugin resources install context7 --json`，再运行 `shadow-check plugin doctor context7 --project . --json`。

## 按需停用缺少必需项的插件

CLI 默认只体检。要在确认缺少必需项时一起停用，显式加 `--disable-missing`。例如在全局范围检查 Sentry。

```sh
shadow-check plugin doctor sentry-observability --global --disable-missing --json
shadow-check plugin list --global --json
```

体检未通过仍会返回非零退出码。查看 `doctor.checks[].missingRequired` 确认缺少的项目，核对 `toggle.enabled` 和列表中的 `enabled` 确认最终开关。

## 从清单到恢复

以 Git 安全为例。换插件时，把 `git-safety` 替换为[目录](../plugins/)里的真实 ID。

```sh
shadow-check plugin list --project . --json
shadow-check plugin status --project . --json
shadow-check plugin logs git-safety --tail 20 --project . --json
```

1. **查开关**　从 `list` 结果中的 `manifest.id` 找到目标，读取 `enabled`。找不到时先查安装包和当前 daemon 的路径。若已停用且确实需要，运行 `shadow-check plugin enable git-safety --project . --json`，再读一次清单。
2. **查健康**　`status` 返回全项目插件状态。按 `result.plugins[].id` 找到条目，核对 `status`、`consecutiveFailures`、`lastError` 和 `cachePath`。`idle` 表示当前空闲，`running` 表示有调用在执行，`degraded` 需要检查失败记录，`disabled` 表示停用。
3. **查原因**　`logs` 读取当前进程保存的近期日志。重启前保留脱敏记录。核对可执行文件路径、账号授权、目录读写权限和网络。等待正在执行的调用完成后再处理 `PLUGIN_BUSY`。
4. **修复后再恢复**　默认连续 3 次计入熔断的失败会使插件进入 `circuit_open`。普通调用会收到 `PLUGIN_CIRCUIT_OPEN`。在修复根因后执行下面的恢复命令，它会重置失败计数并重新体检。体检仍报错时，查看失败项，不要反复重置。

```sh
shadow-check plugin recover git-safety --project . --json
shadow-check plugin status --project . --json
shadow-check plugin git-safety locks --project . --strict
```

核对失败计数、体检结果和原操作是否恢复。熔断期间仍可在插件详情点击「Doctor 自检」，或运行 `shadow-check plugin doctor git-safety --project . --json` 查看检查项。自检不会解除熔断。确认后点击「解除熔断并自检」或执行上面的恢复命令。恢复会重置计数，缺失的工具和账号授权仍需单独处理。`plugin restart` 对已禁用或已熔断的插件会报错。清缓存可能丢失本地制品，不能替代恢复。

## 预设切换和 --switch 的影响

岗位预设的「仅追加 / 覆盖」决定整组插件的取舍。`--switch` 仅用于单个插件的 `enable` 命令。当目标或已启用插件声明 `conflictsWith` 时，普通启用会返回 `PLUGIN_CONFLICT`。查看冲突详情里的 `target`、`enabled` 和 `reason`，先确认停用影响。

只有接受这些冲突插件被停用时，才使用 `shadow-check plugin enable <id> --switch --project . --json`，把 `<id>` 换成目标 ID。操作会先检查相关插件是否空闲，再停用直接互斥的插件并启用目标。完成后重新读取清单，核对所有受影响的开关和客户端工具。

## 开关已变，客户端没变

切换插件开关只保存当前作用域的启停状态，不会改写 AI 客户端配置；需要客户端反映变化时另行执行 `shadow-check harness sync --project .`。

| 返回值 | 下一步 |
| --- | --- |
| `toggle.workspaceUpdated: false`、`harnessSync: not_started` | 本次开关写入未完成。先解决忙碌、互斥或设置错误，重新核对 `enabled`。 |
| `workspaceUpdated: true`、`harnessSync: not_required` | 开关已保存，客户端配置未改动。需要时运行 `shadow-check harness sync --project .`，再在客户端重载后核对实际工具。 |
| 显式 `harness sync` 返回失败 | 已保存的开关不受影响。按错误码和冲突提示修复后重新同步，不要反复切换开关。 |

用 `shadow-check harness status --project .` 检查接入。确认目标客户端和受管范围，解决冲突后再执行 `shadow-check harness sync --project .`，重载客户端并复查 `tools/list`。[配置归属与冲突保护](./harness-startup)
