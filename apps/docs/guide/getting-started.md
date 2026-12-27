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

## 核对 AI 接入

桌面启动时自动为已检测到的客户端配置 MCP 和支持的 Hooks。打开「设置 → AI 接入」核对状态，再重连客户端。无需创建工作区。手动关闭或断开后，重启会保留选择。详见[AI 接入管理](/guide/harness-startup)。

## 分别设置插件目录 {#multi-repo}

打开「插件 → 插件市场」，进入依赖项目的插件详情。选择本地目录，或输入绝对路径，点击「保存目录」。不同插件可以各自保存目录。清空输入并保存可以解除该目录关联。

### 用工作区收藏多个目录

打开「设置 → 工作区」，点击「添加目录」。在系统窗口中，macOS 按住 ⌘、Windows 和 Linux 按住 Ctrl 可点选多个文件夹，按住 Shift 可选择连续的一组。也可以点击「粘贴路径」，每行输入一个绝对路径，然后点击「添加路径」。

新建时可以分多次选择，确认清单和名称后点击「创建工作区」。给已有工作区添加目录时，选完即保存，自动跳过重复目录。左侧支持按名称或路径搜索，右侧可以重命名或移除收藏。

在「选择工作区」下拉框中，点击子目录可选单个仓库，也可以直接选择本地目录。每个下拉框都可以直接点击外层工作区名称，一次选择全部目录。按钮会显示工作区名称和目录数。退出页面后恢复原来的范围。

飞书、蓝湖和资料页合并显示各仓库的资料源。同名资料源会标明仓库，添加资料源时请选择保存仓库。监控、操作历史、Skills 和 AI 项目预检按仓库汇总，点击「单仓详情」可以进入具体仓库。

在「插件 → 代码图谱」选整组，点「分析跨仓关系」可查看仓库之间的导入和调用。也可以逐仓建图、查询符号。Git 安全支持分仓查看工作树和快照，Context7 支持扫描依赖，Flutter 可查看设备，Web / Electron 可检查调试连接。各仓库单独返回结果，部分失败时可查看具体原因。批量启用和创建快照需要确认。

在插件详情里，选中目录后仍需点击「保存目录」。在监控、操作历史、Git、Skills、AI 项目设置、资料和飞书页面，选择只对当前页面生效。工作区不改变全局待办、插件开关或资料授权。移除工作区会保留磁盘文件和已保存的插件目录。

终端可管理同一组收藏。首次使用会读取旧工作区的名称和路径，编辑后独立保存在 `~/.config/quiteer-loom/preferences.json`。旧版 `workspaces list` 管理的登记仍独立保留。

```sh
shadow-check workspaces folders create 商城 ./frontend ./backend
shadow-check workspaces folders add 商城 ./shared
shadow-check workspaces folders list
shadow-check workspaces graph 商城 --json
shadow-check workspaces run 商城 codegraph status --json
shadow-check workspaces folders rename 商城 商城开发
shadow-check workspaces folders remove 商城开发 ./shared --yes
shadow-check workspaces folders delete 商城开发 --yes
```

### 复用最近目录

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
