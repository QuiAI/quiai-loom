# Web / Electron 验证

在用户控制的 Electron 渲染进程或 Chromium 页面上附着 CDP。插件市场的抽屉提供配置、环境检查和缓存管理。采集命令接受已打开的目标页面，保留应用和页面状态。

## 使用

优先复用已安装的 Playwright CLI 或 Chrome DevTools MCP。缺少验证工具时，Windows x64 用户可在「插件市场 → 下载组件」获取，也可运行 `shadow-check plugin resources install web-electron-verify --json`。在「插件详情 → 运行组件」中可检查更新或回退。各工作区共享运行组件，连接配置和采集产物单独保存。

从 Loom 源码目录调用下列命令。发行包内使用 `resources/plugins/web-electron-verify/src/cli.mjs` 对应的实际路径。

```sh
node modules/plugins/web-electron-verify/src/cli.mjs doctor --project /path/to/app --json
node modules/plugins/web-electron-verify/src/cli.mjs attach-check --project /path/to/app --json
node modules/plugins/web-electron-verify/src/cli.mjs capture-bundle --project /path/to/app --url http://localhost:5173/ --json
node modules/plugins/web-electron-verify/src/cli.mjs console-errors --project /path/to/app --json
node modules/plugins/web-electron-verify/src/cli.mjs cache clear --project /path/to/app --json
```

默认无需填写地址。Harness 可直接运行 `attach-check`，插件会检查本机 9222、9223、9333 和项目根目录 `package.json` 的 scripts 中声明的 `--remote-debugging-port`（合计最多 12 个端口）。多个实例时由 Harness 传入完整的 `--url` 匹配页面，仍有歧义时用 `--cdp-endpoint` 指定本次连接。若尚未开启 CDP，Harness 可在启动受控调试实例时传入 `--remote-debugging-port=9222`，再执行验证。插件不会执行项目脚本或重启窗口。

插件启用后按需调用。旧版保存的固定地址不再参与选择，Harness 可用 `--cdp-endpoint` 指定本次目标。保留旧版后端偏好和禁止复用实例的限制。禁止复用时由 Harness 启动新实例并传入 `--fresh-instance`。

`doctor` 只检查运行组件。执行验证才会连接 CDP，连接失败会返回结构化错误。Chrome DevTools 使用标准 MCP stdio 连接，通过同一个 CDP 地址附着。存在首选后端时由它执行采集，采集失败时原样报告后端错误码。

## 产物与覆盖范围

产物默认写入 `~/.cache/shadow-toolchain/<project-hash>/plugins/web-electron-verify/`，并遵循 Loom 的 `SHADOW_TOOLCHAIN_CACHE_DIR` 和 `XDG_CACHE_HOME`。命令返回紧凑摘要以及清单和截图的绝对路径。清单包含采集入口、采集后端、观察范围和各产物 SHA-256。相同内容复用同一份清单。摘要仅保留页面来源，原始制品可能包含应用页面或日志中的敏感数据。

Playwright 产物含 PNG、HTML DOM、控制台及网络错误。Chrome DevTools MCP 以可访问性快照保存页面结构。日志与网络错误的观察窗口从附着开始，可获取的历史取决于后端缓冲，完整请求正文不在采集范围。Electron 截图需要正在渲染的窗口，隐藏窗口可能超时。对 HTTP 错误状态和采集窗口内可观察的失败请求分别记录。收集失败时以非零状态和结构化错误码退出。`console-errors` 发现错误时以 `CONSOLE_ERRORS` 退出，同时保留记录供复查。

```sh
npm run build:ts
node --import tsx --test modules/plugins/web-electron-verify/test/verify.test.ts
```
