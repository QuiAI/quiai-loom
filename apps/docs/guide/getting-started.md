# 安装并连接第一个项目

首次验收只需要一个本地目录。选好工作区后，先确认守护进程在线且路径正确，再创建一条待办并读回编号和标题。前端诊断、飞书授权和 AI 客户端接入可以稍后单独验证。

## 选择安装包

本页按 v0.4.1 的界面和命令编写。先在[官方发行页](https://github.com/TaiAiAc/quiteer-loom/releases/latest)核对标签。若安装的是 v0.3.9，请参照[新旧入口对照](./migrate-040)。

- **使用桌面工作台**　桌面包带有 `shadow-check`、Node、daemon 和 MCP 所需资源，直接打开应用。终端能否找到 `shadow-check` 取决于 PATH。
- **只用终端**　跳到[安装独立 CLI](#install-cli)。无需先装桌面版。

| 系统 | 在发布页选择 | 第一次打开 |
| --- | --- | --- |
| macOS | Apple 芯片选 `aarch64.dmg`，Intel 芯片选 `x64.dmg` | 将应用拖到「应用程序」，从那里启动 |
| Windows x64 | `x64-setup.exe` 或 `x64_en-US.msi` | 安装完成后从开始菜单打开 Quiteer Loom |
| Linux x64 | Debian/Ubuntu 选 `amd64.deb`，RPM 系选 `.x86_64.rpm`，单文件运行可选 `.AppImage` | 新版 AppImage 以 Ubuntu 24.04（glibc 2.39）为构建基线，需有执行权限 |

<span id="macos-未签名应用首次打开"></span>

### macOS 首次允许打开

若系统因开发者未签名拦住来自官方发行页的应用，先尝试打开一次，再到「系统设置 → 隐私与安全性」，找到本次拦截并点「仍要打开」。如果系统提示文件损坏，重新核对下载来源和芯片架构。

## 桌面版先选工作区

1. 在「工作区管理」点「+ 新建工作区」，选择本地仓库根目录。初次试用可以在一个空目录运行 `git init`，记录绝对路径和 `git status --short` 的初始输出。
2. 选择[岗位预设](./roles)，或点「先以最小工作台进入」只验证待办。若先看到引导再选目录，预设会在选择工作区后按追加方式应用。已有工作区请先看清将停用的插件。
3. 核对仓库路径与「本地服务已连接」状态。若离线，点「启动本地服务」或「重新连接」。在「工作台 → 新建待办」输入「核对退款按钮文案」，保存后记下实际编号。
4. 在同一工作区重新打开待办核对内容。要让终端或 Agent 使用这个项目，请继续做[跨入口验证](#verify)。

## 一个工作区管理多个仓库 {#multi-repo}

例如一个产品由前端和 API 两个仓库组成。先用前端目录创建工作区，再在同一工作区点「+ 添加文件夹」选择 API 目录。两个仓库平级显示，各有自己的本地服务。

1. 在「工作台」或「工具」通过「当前仓库」切换目录。工作台上方是待办队列，下方是已启用工具。代码诊断、Git 快照和端口排查前先核对目录。
2. 在「插件市场」单独选择「管理范围」。例如只给 API 仓库配置 DBHub，就选择该工作区下的 API 目录。切换管理范围不会切换当前仓库。
3. 「待办」和「资料」可以独立筛选。看到其他工作区的记录时，先检查筛选条件。给 Agent 分配任务时，同时提供仓库路径和待办编号。

涉及两个仓库的改动，请分别在两个根目录执行以下命令，核对每次返回的 `result.projectRoot`、插件开关和待办编号。一个仓库连接成功只能证明该目录的服务可用。

```sh
shadow-check status --project . --json
shadow-check plugin list --project . --json
shadow-check todo --project . --strict --json
```

## 准备终端命令 {#install-cli}

先运行 `shadow-check --help`。如果系统找不到命令，可以从同一发行页解压本机的 `shadow-check-*` 压缩包，将 `quiteer-loom-runtime/` 放在可执行文件旁边，把所在目录加入 PATH。也可以先审阅仓库的安装脚本再执行。

::: code-group
```sh [macOS / Linux]
curl -fsSL https://raw.githubusercontent.com/TaiAiAc/quiteer-loom/main/scripts/install-cli.sh -o /tmp/quiteer-install-cli.sh
sh /tmp/quiteer-install-cli.sh
export PATH="$HOME/.local/bin:$PATH"
shadow-check --help
```

```powershell [Windows PowerShell]
$script = Join-Path $env:TEMP 'quiteer-install-cli.ps1'
Invoke-WebRequest 'https://raw.githubusercontent.com/TaiAiAc/quiteer-loom/main/scripts/install-cli.ps1' -OutFile $script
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
shadow-check todo add "核对退款按钮文案" --project . --strict
```

### 跨入口验证 {#verify}

```sh
shadow-check status --project . --json
shadow-check todo --project . --strict
git status --short
```

检查响应成功、`result.projectRoot` 正确、待办编号和标题一致。Git 仓库中再对比操作前后的工作树。待办存放在工作树外。若需接入 Agent，先调 `get_daemon_status` 核对在线状态和项目路径，再调 `list_todos`。离线时仍可能读到旧待办，单看列表无法证明连接成功。

[验证 Agent 接入](./ai-agents) · [按症状排错](./troubleshooting) · [判断诊断是否完成](./state-machines)
