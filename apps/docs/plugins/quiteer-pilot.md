---
description: 使用 QuiAI Pilot（qpilot）检查本机可调试目标，读取页面结构、截图和 qpilot 事件。
---

# QuiAI Pilot (qpilot)

需要验收 Electron / Web 界面、确认当前窗口真实状态时，可以启用 `quiteer-pilot`。它通过本机 CDP 检查目标页面与应用状态，不执行项目脚本，也不修改业务仓库。

## 安装与验证

在「插件市场 → QuiAI Pilot (qpilot)」启用插件。缺少可执行文件时，在详情页点击「一键安装 qpilot」，或在目标工作区执行：

```sh
shadow-check plugin quiteer-pilot upgrade --json
```

安装会校验发布包和可执行文件版本。也可以填写插件配置 `binaryPath` 指向本机已安装的 qpilot。自检通过后，查看当前可用目标与页面信息：

```sh
shadow-check plugin quiteer-pilot doctor --json
shadow-check plugin quiteer-pilot targets --json
shadow-check plugin quiteer-pilot inspect --json
shadow-check plugin quiteer-pilot events --json
```

## 常见问题

- **找不到 qpilot 可执行文件**　运行 `shadow-check plugin doctor quiteer-pilot --json` 核对自检，重新安装或修正 `binaryPath`。
- **没有可用调试目标**　确认目标应用已使用 `--remote-debugging-port` 启动。可在插件配置 `cdpEndpoint` 中固定调试地址，如 `http://127.0.0.1:9222`。
- **需要同步 Skill**　在插件详情点击「同步 Skill」，或执行 `shadow-check plugin quiteer-pilot install-skill --json`；该操作会改写 AI 客户端配置，需显式执行。
