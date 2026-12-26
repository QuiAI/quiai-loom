# 安装并连接第一个项目

首次使用可以直接创建待办。飞书授权、插件目录和 AI 客户端接入可以单独配置。

## 选择安装包

本页按 v0.4.1 的界面和命令编写。先在[官方发行页](https://github.com/QuiAI/quiai-loom/releases/latest)核对标签。若安装的是 v0.3.9，请参照[新旧入口对照](./migrate-040)。

- **使用桌面工作台**　桌面包带有 `shadow-check`、Node、daemon 和 MCP 所需资源，直接打开应用。终端能否找到 `shadow-check` 取决于 PATH。
- **只用终端**　跳到[安装独立 CLI](#install-cli)。无需先装桌面版。

| 系统 | 在发布页选择 | 第一次打开 |
| --- | --- | --- |
| macOS | Apple 芯片选 `aarch64.dmg`，Intel 芯片选 `x64.dmg` | 将应用拖到「应用程序」，从那里启动 |
| Windows x64 | `x64-setup.exe` 或 `x64_en-US.msi` | 安装完成后从开始菜单打开 QuiAI Loom |
| Linux x64 | Debian/Ubuntu 选 `amd64.deb`，RPM 系选 `.x86_64.rpm`，单文件运行可选 `.AppImage` | 新版 AppImage 以 Ubuntu 24.04（glibc 2.39）为构建基线，需有执行权限 |

<span id="macos-未签名应用首次打开"></span>

### macOS 首次允许打开

若系统因开发者未签名拦住来自官方发行页的应用，先尝试打开一次，再到「系统设置 → 隐私与安全性」，找到本次拦截并点「仍要打开」。如果系统提示文件损坏，重新核对下载来源和芯片架构。

## 在桌面创建待办

打开「待办」，输入标题后按回车，也可以用「图文新建」添加附件。桌面、终端和 Agent 共用同一份本机待办。升级后首次读取会合并旧队列，原记录和附件仍保留。请以合并后的编号为准。

## 分别设置插件目录 {#multi-repo}

打开「插件 → 插件市场」，进入依赖项目的插件详情。选择本地目录，或输入绝对路径，点击「保存目录」。例如，AI 接入可以指向前端目录，Git 安全可以使用另一个仓库。清空输入并保存可以解除该目录关联。

「最近目录」在插件之间共享，优先显示最近保存的 3 个目录。点击快捷选项可填入路径，点击「保存目录」后才会更改当前插件的配置。超过 3 个时，点击「全部目录」可查看最多 12 个有效路径。终端可用 `shadow-check history recent-directories` 查看同一列表。

在各个仓库单独检查代码工具的服务和插件状态。待办与调用目录无关。

```sh
shadow-check status --project . --json
shadow-check plugin list --project . --json
shadow-check todo --global --strict --json
```

## 准备终端命令 {#install-cli}

先运行 `shadow-check --help`。如果系统找不到命令，可以从同一发行页解压本机的 `shadow-check-*` 压缩包，将 `quiteer-loom-runtime/` 放在可执行文件旁边，把所在目录加入 PATH。也可以先审阅仓库的安装脚本再执行。

::: code-group
```sh [macOS / Linux]
curl -fsSL https://raw.githubusercontent.com/QuiAI/quiai-loom/main/scripts/install-cli.sh -o /tmp/quiteer-install-cli.sh
sh /tmp/quiteer-install-cli.sh
export PATH="$HOME/.local/bin:$PATH"
shadow-check --help
```

```powershell [Windows PowerShell]
$script = Join-Path $env:TEMP 'quiteer-install-cli.ps1'
Invoke-WebRequest 'https://raw.githubusercontent.com/QuiAI/quiai-loom/main/scripts/install-cli.ps1' -OutFile $script
& $script
# 若安装器提示 PATH 已更新，请新开一个终端
shadow-check --help
```
:::

### 独立 CLI 完成首次连接

在项目根目录执行。`bootstrap` 会尝试启动或复用当前项目的 daemon。确认 `status` 的 `ok` 为 `true` 且 `result.projectRoot` 与项目真实路径相符后，再执行添加命令。

```sh
shadow-check --version
shadow-check doctor --project . --json
shadow-check bootstrap --project . --strict
shadow-check status --project . --json
```

## 在临时项目里完成一次往返

已在桌面保存的待办可直接读回。仅使用 CLI 时先创建一条，记下响应中的 `result.id`，无需假设编号从几开始。

```sh
shadow-check todo add "核对退款按钮文案" --global --strict
```

### 跨入口验证 {#verify}

```sh
shadow-check status --project . --json
shadow-check todo --global --strict
git status --short
```

检查响应成功、`result.projectRoot` 正确、待办编号和标题一致。Git 仓库中再对比操作前后的工作树。待办存放在工作树外。若需接入 Agent，先调 `get_daemon_status` 核对在线状态和项目路径，再调 `list_todos`。离线时仍可能读到旧待办，单看列表无法证明连接成功。

[验证 Agent 接入](./ai-agents) · [按症状排错](./troubleshooting)
