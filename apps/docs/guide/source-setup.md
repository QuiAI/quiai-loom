---
description: 在 QuiAI Loom 登记接口定义和业务说明，管理站点登录，用别名和问题定位原文章节。
---

# 查询项目的接口文档和自定义场景

点击侧栏「资料」展开或折叠接口文档、MasterGo 和其他三个分类。飞书和蓝湖各有独立的一级入口。要隐藏其中一个，点入口旁的取消固定按钮。之后可从「插件」打开对应服务或重新固定。

## 选对来源类型

| 想查的内容 | 桌面入口 | 示例别名 |
| --- | --- | --- |
| 接口路径、请求参数、响应结构 | 资料 → 接口文档 | `orders-api` |
| 设计文件 | 资料 → MasterGo | `checkout-ui` |
| 退款期限、审核条件、售后流程 | 资料 → 其他 | `refund-policy` |

在对应分类点「添加」，填写名称、短别名和完整的 HTTP 或 HTTPS 链接。先选工作区名称或「全局资料」，再点击「保存」。工作区有独立的资料空间，重命名或调整成员不影响新保存的链接。旧项目链接会在所属工作区中显示。终端可用 `shadow-check workspaces source-root 商城` 获取该资料空间，先用 `shadow-check daemon start --project "$root"` 启动该空间的服务，再将同一个路径用于资料命令的 `--project` 参数。这里的 `root` 是上一条命令的输出。不要把账号、密码、访问令牌或 API 密钥写进链接。

「其他」下新增的链接按自定义场景登记。接口文档与自定义场景使用内置只读文档读取器 `builtin-document`。MasterGo 优先使用已安装的对应外部插件。未安装时，后端可通过内置读取器试读能提取正文的网页。画布、图片和需要跨站请求的页面可能无法提取，请用「打开原链接」查看。

也可在已连接守护进程的项目目录登记。先把示例网址换成可访问的实际地址。

```sh
shadow-check sources add api-doc orders-api https://docs.example.org/orders/openapi.json v1 "订单退款接口"
shadow-check sources add scenario refund-policy https://docs.example.org/refunds v1 "退款审核期限和驳回条件"
shadow-check sources --project . --strict
```

## 试读与站点登录

1. 选择工作区链接后点「刷新正文」。公开 HTML、纯文本、Markdown 和 OpenAPI JSON/YAML 通常可以直接读取。若只能读到加载提示，优先登记具体章节或 OpenAPI 定义链接。
2. 动态页面、Swagger UI 和交互式登录需要本机的 Chrome、Chromium 或 Edge。若 Loom 找不到浏览器，可将 `QUITEER_BROWSER_PATH` 设为浏览器可执行文件路径，再重启守护进程。
3. 私有站点点「站点登录 → 打开登录窗口」，在独立浏览器里完成登录并保持窗口打开。回到 Loom 点「确认已完成登录」。全局资料库和工作区登记的链接分别保存站点登录会话。

CLI 可用 `shadow-check sources login orders-api start` 打开登录窗口，登录后执行 `shadow-check sources login orders-api finish`，用 `shadow-check sources login orders-api status` 查看保存状态。确认时会在独立环境中试读原链接，成功后才保存。可跨进程确认，已保存的会话可在守护进程重启后复用。确认前若窗口关闭、超时或所属服务退出，需重新开始。状态查询只检查本机记录，不主动联网验证。若试读被拒绝，请检查权限或重新登录。点「退出登录」并确认或执行 `shadow-check sources login orders-api forget` 会清除此工作区内同源文档链接共用的会话。

## 让 Agent 按问题引用原文

```sh
shadow-check pull "查一下订单退款接口需要哪些参数" --project . --strict
shadow-check pull refund-policy --project . --strict
```

MCP 先用 `list_sources` 查看登记信息，再用 `pull_source` 读取本次内容。遇到多个匹配项，按别名选定来源，保留原问题便于定位章节。

```json
{
  "query": "orders-api",
  "question": "订单退款接口需要哪些参数？请列出必填项并引用接口定义链接。"
}
```

追问时重新读取，核对返回的来源、时间和章节网址。遇到权限错误就检查账号与站点授权。若文档超过 4 MiB，改用范围更小的定义文件或具体页面。

## 蓝湖原型

蓝湖有独立的目录、勾选和快照流程。普通查询使用已有快照，需要联网更新时明确提出拉取或刷新。请按[蓝湖原型插件指南](/plugins/lanhu)完成登录、选页和重试。

[飞书 CLI 插件](/guide/harness-workflow) · [实时读取登记来源](/guide/harness-startup#harness-每次读取登记链接)
