---
description: 登记蓝湖原型，按目录勾选页面并拉取快照，区分空白页和失败页，按需刷新与重试。
---

# 蓝湖原型与页面快照

产品、开发和测试可以围绕同一批页面核对需求。`lanhu-design` 先同步目录，再按勾选范围保存正文和截图。普通提问读取带时间的本地快照，手动刷新或已开启的定时计划到期时才访问蓝湖。

## 登记原型与登录

1. 在「插件市场」启用「蓝湖原型」。打开「资料库 → 蓝湖原型」，已有链接点「查看目录」。新原型点「+ 添加链接」登记地址，保存后再打开目录。
2. 同步需要 Chrome、Chromium 或 Edge。若找不到浏览器，可设置 `QUITEER_BROWSER_PATH` 指向可执行文件，然后重启工作区守护进程。
3. 公开原型可直接试读。受限原型请点「登录此站点」，在独立浏览器完成登录，保持窗口打开并返回 Loom 点击「完成登录」。

已有会话可复用。也可在插件详情中填写 `cookie`，或者同时填写 `token` 和部署对应的 `tokenCookieName`。显式凭据只用于已登记的 HTTPS 来源。请勿将凭据放入链接、终端示例或反馈截图。

## 从目录到一页可核对的内容

1. 选中来源，点击「同步目录」。目录里出现页面标题后，先勾选一页。
2. 点击「拉取所选」，等待串行队列结束。普通拉取跳过已有缓存的页面，需要更新时再用「刷新所选页面」。
3. 点击页面标题，在「原型缓存预览」核对正文、更新时间和字数。有截图时可复制本地截图路径。要中断批次，点「停止队列」，已完成的页面会保留。

在项目根目录执行以下只读命令。将 `proto` 替换为 `shadow-check sources` 列出的真实别名。

```sh
shadow-check sources catalog proto get --json
```

查看 `queue.running`、`catalog.pages` 和 `catalog.failedPages`。队列已接受请求时，页面可能仍未完成。确认目标页已有 `syncedAt`，并检查是否还有失败记录。

## 按来源定时拉取

在「资料 → 蓝湖原型」打开来源，点击「同步目录」旁的「定时拉取：关」。开启后选 10 分钟、30 分钟、1 小时、4 小时，或输入至少 10 分钟的整数，点击「保存计划」。每个来源默认关闭，保存后经过一个间隔再执行首次拉取。

每轮先同步目录，再刷新上次保存的勾选页。未勾选时只更新已同步页面，排除人工确认的空白页。没有缓存和勾选时只同步目录。操作栏显示上次成功时间、下次计划和失败原因。已有任务执行时跳过本轮，连续失败会延长间隔。授权失效时，点击「登录此站点」恢复会话。

工作台切换工作区会暂停原工作区的计划。全局资料库由全局服务单独调度。服务停止后不执行，恢复时对过期计划只执行一次，不补跑所有错过的轮次。工作区命令在对应的守护进程中生效。

```sh
shadow-check sources catalog proto schedule 30 --json
shadow-check sources catalog proto get --json
shadow-check sources catalog proto schedule off --json
```

全局链接使用 `shadow-daemon global-sources inspect --stdin`，从标准输入传入链接当前的 `id`、`revision`、`"op":"schedule"` 和 `"schedule":{"enabled":true,"minutes":30}`。关闭时将 `enabled` 改为 `false`。

## 什么时候需要联网

打开「查看目录」时只读取本机登录状态、目录和缓存页。上次未完成的页面会标为「待重试」或「有缓存 · 待更新」，打开页面不会触发重试。若来源提示「仅查看本地资料」，仍可浏览已保存的原型。需要更新时，在插件市场选择该来源所属的管理范围，进入蓝湖详情恢复同步，再手动拉取。

| 操作 | 行为 |
| --- | --- |
| `shadow-check pull proto` | 读取本地分页缓存或快照，返回时间信息。没有快照时会提示先拉取。 |
| `shadow-check pull proto --fresh` | 明确请求联网拉取该来源。若正在冷却，核对返回的说明和可重试时间。 |
| MCP `pull_source` | 用 `query` 指定来源，用 `question` 原样传递用户问题。普通提问查缓存，明确要求刷新才发起联网请求。 |

正文和 PNG 位于工作区影子目录的 `plugins/lanhu-design/snapshots/`。清理插件缓存会移除这些内容，账号会话与限流记录仍保留。

## CLI 选页与队列

以下操作会同步目录或拉取页面。先替换来源别名，随后从 `catalog.pages` 复制每页完整的 `url` 替换 `PAGE_URL`。地址含 `&` 时保留引号。

```sh
shadow-check sources catalog proto sync --json
```

```sh
shadow-check sources catalog proto enqueue "PAGE_URL" --json
```

| 需要做什么 | 替换 `enqueue` 的动作 |
| --- | --- |
| 只保存勾选范围 | `select`。后续拉取仍须显式传入页面 URL。 |
| 等待拉取结束 | `pull` 跳过已有缓存，`refresh` 重新拉取所选页。 |
| 后台重新拉取 | `enqueue-refresh`。用 `get` 查询进度，`cancel` 请求停止，这两个动作无需 URL。 |
| 读取单页缓存 | `page`，后接一个页面 URL。 |

## 空白页、失败与重试

- **已确认空白页**　Axure 确认的空白页按 0 字计入已同步。刷新得到空白结果时，已有有效正文与截图会保留。未能验证的空结果按失败处理。
- **部分页面失败**　排除登录失效或网络问题后，点击「重试未完成页」。也可以指定单页重试。等待该次队列结束，再决定是否重试全部剩余失败页。
- **HTTP 429**　按提示等待服务冷却结束。目录同步与页面拉取分别有冷却记录，普通拉取默认间隔 10 分钟。失败页重试仍受服务限流约束。

```sh
shadow-check sources catalog proto retry-failed "PAGE_URL" --json
```

```sh
shadow-check sources catalog proto retry-failed --json
```

例如 B、C 都失败，单独重试 B 后仍失败，下一次省略 URL 会重试 B 和 C。若 B 已成功，则只重试 C。重试沿用持久化失败记录，保留已成功页面的缓存和原有勾选范围。
