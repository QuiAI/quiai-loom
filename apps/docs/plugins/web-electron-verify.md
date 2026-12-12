---
description: 用 CDP 附着正在运行的 Chromium 或 Electron 页面，核对目标并采集截图、页面结构和错误现场。
---

# Web / Electron 验证

## 场景

复现白屏后，先确认连接到发生问题的页面，再采集截图、页面结构、控制台与网络错误。`web-electron-verify` 复用已有窗口，适合保留登录态和复现现场。

## 依赖

默认无需填写地址。Harness 可直接运行 `attach-check`，插件会检查本机 9222、9223、9333 和项目根目录 `package.json` 的 scripts 中声明的 `--remote-debugging-port`（合计最多 12 个端口）。多个实例时由 Harness 传入完整的 `--url` 匹配页面，仍有歧义时用 `--cdp-endpoint` 指定本次连接。若尚未开启 CDP，Harness 可在启动受控调试实例时传入 `--remote-debugging-port=9222`，再执行验证。插件不会执行项目脚本或重启窗口。

- 只向本机开放调试端口。
- 优先复用本机的 `playwright-cli` 或 `chrome-devtools-mcp`，至少有一个可用即可。默认首选 Playwright CLI。缺少验证工具时，Windows x64 用户可在「插件市场 → 下载组件」获取。之后可在「插件详情 → 运行组件」检查更新或回退。
- 各工作区共享运行组件，采集产物按范围保存。体检只检查运行组件。浏览器未启动时插件可以保持启用，Harness 在执行验证时选择目标。

## 一步验证

启用插件后，在项目根目录验证附着。只有一个目标页面时可直接运行。

```sh
shadow-check plugin web-electron-verify attach-check --json
```

核对返回的 `backend` 与 `page`。若有多个页面，加 `--url` 指定唯一匹配的完整地址。需要保存现场时，把下面的示例地址换成当前页面的实际地址。

```sh
shadow-check plugin web-electron-verify capture-bundle --url "http://localhost:5173/" --json
```

按 `bundlePath` 打开清单，按 `screenshotPath` 检查截图。Playwright 保存 HTML，Chrome DevTools MCP 保存可访问性快照。日志与网络记录受附着时机和后端缓冲限制。外置缓存中的原始制品可能包含业务数据，分享前先审阅。

## 常见报错

- **CDP 不可用**　核对调试端口与应用的 HTTP 服务端口。验证时只认提供浏览器版本和调试 WebSocket 地址的 CDP 端点。
- **附着或采集失败**　排除重复标签页并核对完整 URL。Electron 截图超时时，将应用窗口恢复到正常渲染状态。旧配置禁止复用实例时，由 Harness 启动新实例，再传 `--fresh-instance`。
