# AGENTS.md — QuiAI Loom 仓库协作红线

## 核心红线（开工前必读，一票否决）

- 保证相同输入与工程状态得到唯一结果。失败时返回非零退出码、结构化错误码和 `incomplete: true`。
- 只用标准 CLI / MCP / Hooks 接入，保持模型与 Harness 无关，禁止内置 AI 生成。
- 保持宿主仓库零侵入，将影子状态、索引与缓存隔离在宿主工作树之外。
- 保持 GUI 与 CLI 能力对等，让 Agent 可通过 CLI / MCP 完成每项核心操作。
- 保持内核极简，只收高频、通用、确定性能力，通过稳定契约接入外部资料源。
- 新需求、PR 或方案与任一红线冲突时，立即停止实现并向用户提出异议。完整定义以 [DESIGN.md](./DESIGN.md) 为准。

本文件仅用于约束维护 `QuiAI/quiai-loom` 源码仓库本身的 AI Coding Agent（Codex / Claude Code / Antigravity / Cursor）。

## 1. 产品定位与架构铁律
- **适用工程**：本地影子工具链同时服务桌面工作台与 Coding Harness。工具按调用目录执行，外部能力通过插件接入。
- **100% 宿主仓库零侵入**：任何功能绝不得向用户业务仓库写入规则、配置、缓存、图片或额外 Git 提交。所有运行时数据必须隔离在 `~/.cache/shadow-toolchain/<project-hash>/`、`~/.config/quiteer-loom/`（密钥文件权限 `0600`）与独立引用 `refs/quiteer-snapshots/*`。
- **GUI 与 CLI 100% 功能对等**：桌面端给人用，Rust `shadow-check` 与 Node `shadow-daemon` CLI 给 Harness 用；新增桌面端管理能力时必须同步暴露对应 CLI 子命令或 MCP 工具。
- **禁止引入 Vitest**：TypeScript 测试统一使用 Node 内置测试运行器（`tsx --test`），Rust 测试统一使用 `cargo test`。

## 2. 仓库目录地图

Python 影响分析由 CLI 与 MCP 共用的 `modules/toolchain/src/tools/python-impact.ts` 处理。使用 PATH 中项目外的 Python 3 隔离解析 AST，禁止导入目标模块。缺失解释器、文件不可读或语法错误须报告影响范围不完整。

项目上下文从根目录 `pyproject.toml` 的 `[project]` 读取 Python 名称和版本约束。变更地图时同步核对 Rust CLI 和 TypeScript MCP 的源码后缀、忽略目录和顶层符号提取，回归见 `repo_map::tests` 与 `modules/toolchain/test/python-context.test.ts`。
- `crates/shadow-core/` 提供 Rust 标准库实现的 NDJSON IPC、JSON 解析和工作区路径哈希。
- `crates/shadow-check/` 构建原生 CLI。命令解析见 `src/cli.rs`，分发见 `src/main.rs`、`src/commands/`。转发选项与 Node 共用 `modules/toolchain/runtime/forwarded-options.json`。
- `packages/protocol/` 定义桌面端与守护进程共享的 IPC、MCP、插件和工作区目录类型。
- `modules/toolchain/` 包含 `shadow-daemon`、MCP Server、插件市场、文件锁、操作历史和待办。CLI 源码在 `src/cli/`，修改后先重新构建再测随包入口。
- `modules/plugins/` 与 `plugins/` 都有随包插件。发布清单与资源复制见 `scripts/prepare-sidecars.mjs`。
- `apps/desktop/` 使用 Tauri 2、React 19、TypeScript、Vite、Tailwind CSS、Radix UI 和 Zustand。原生桥接在 `src-tauri/src/`，前端调用封装在 `src/bridge/`。
- `apps/docs/` 是 VitePress 文档站，版本变更记录在 `docs/releases/`。
- npm 工作区使用 `@quiai/loom-*`，`packages/compat-*` 兼容旧的 `@shadow/*` 调用。

## 3. 防回归禁区（改动前必核对）
- **真实状态**　未配置目录时保持为空，不预置示例工作区、假链接、待办或成功状态。桌面、CLI 和 Agent 共用全局待办。
- **工作区**　实际目录仅在「设置 → 工作区」`/settings?tab=workspaces` 的 `WorkspaceEditor` 展示和管理，支持原生多选与多行粘贴。CLI 对应 `shadow-check workspaces folders`。其他页面使用 `WorkspacePicker`，只展示和选择工作区名。禁止路径输入、最近目录、成员选择、保存目录、隐式回退首仓以及全局当前工作区。CodeGraph 和 Graphify 共享选择，星图默认使用 `workspaces graph --overview`。批量启用和创建快照必须确认。监控按范围合并实时流、历史与文件锁，保留部分失败提示。
- **资料范围**　飞书、蓝湖和其他资料源使用 `SourceScope`。工作区独立资料空间由 `shadow-check workspaces source-root <名称>` 解析，改名和成员变更须保留身份，删除后同名重建必须隔离。旧链接操作保留原归属，禁止改写旧 `workspaces.json` 授权、插件开关和全局待办。
- **界面与路由**　沿用 `apps/desktop/src/components/ui/` 的 React 组件和 `src/index.css` 主题变量，验证浅色与深色模式。React Bits 动效使用 `src/components/react-bits/` 并随包保留 `public/react-bits-license.md`，遵循系统减弱动效偏好。首页为「工作台」。路由见 `src/App.tsx` 的 HashRouter，导航见 `src/layout/AppShell.tsx`。保留服务可见性、各 Hub 的标签页和旧深链跳转。
- **操作确认**　删除、移除、强杀和强制解锁必须先请求二次确认，再执行操作。沿用现有受控 Dialog 确认流程。取消不得写入数据。
- **AI 接入**　桌面启动时在 `src/main.tsx` 调用一次无项目的 `sync`，在「设置 → AI 接入」管理。保留内部 `ai-harness` 适配器和项目开关，插件市场和岗位预设不展示它。自动接入只更新受管项，保留个人配置、关闭或断开偏好和显式指定的项目。默认按客户端调用目录定位 Git 仓库，工作区选择仅影响预检、规则同步和项目启动命令。CLI 对应 `shadow-check harness status|sync|on|off`。测试注入时隔离 HOME、客户端配置目录和缓存。
- **资料与登录**　站点登录使用 `SourceLoginBar`，验证成功后按项目或全局资料库、站点隔离保存。仅可展示会话状态，凭据不得写入日志、命令行参数或预览。飞书优先使用官方 CLI 扫码授权，网页登录仅作为次要备用入口。备用登录必须独立于 lark-cli，有 OAuth 应用走官方授权，无应用凭据时用独立浏览器验证并保存站点会话。独立网页会话支持只读多维表格和任务，CLI 对应 `shadow-check feishu web-read --url <链接>` 和 `shadow-check feishu web-tasks [--url <清单链接>]`。按可见范围展示，区分空列表、未加载、无权限和登录失效。严禁把网页会话当作 API 写入授权。保留自建应用。退出前须确认。登录测试只用临时 HOME、测试站点和模拟授权。
- **Hook 与 CLI**　按实际接入端核对 `bootstrap`、`source-prompt`、`guard`。v0.5.10 已移除前端诊断插件、`shadow-check check`、独立的 `--fresh` 自动检查 Hook、`get_diagnostics` 和 `trigger_lint`。资料拉取的 `pull … --fresh` 仍有效。
- **蓝湖定时拉取**　计划按来源显式开启，后台服务负责调度，与页面和工作区选择无关。桌面启动时仅为已启用计划恢复对应服务，尊重显式停用与冷却限制。界面与后台共用 `LanhuSchedule`。调度回归测试见 `modules/toolchain/test/lanhu-schedule.test.ts`。
- **启动自检绝不造假**：`apps/desktop/src-tauri/src/setup_tools.rs` 中 `all_core_ok` 必须同时校验 `sidecar_ok && bundled_tc_ok && cache_ok && npx_ok`。
- **三端打包路径兼容**：修改 `daemon_manager.rs`、`setup_tools.rs` 或 `admin_ops.rs` 的资源寻址时，必须同时兼容 Windows（`resources/toolchain/...`）、macOS `.app`（`../Resources/...`）与 Linux AppImage/deb/rpm（`../lib/<entry>/...`）。
- **内置 MCP 防断链**：自动接入使用随包 Node 和 `dist/mcp/managed.js` 的绝对路径。固定项目配置使用 `dist/mcp/server.js`。写入前校验入口和 Hook 所需的 CLI。

## 4. 提交 PR 前必跑验证
```bash
npm run build:ts
npm --workspace @quiai/loom-toolchain test
npm --workspace @quiai/loom-desktop run build
cargo test --workspace
```
- 涉及 Sidecar、守护进程或打包脚本时，先执行 `npm run build:cli`，再执行 `node scripts/prepare-sidecars.mjs --strict`，确保随包 CLI 与根包版本一致。
- 先构建工具链和桌面前端。将 `QUITEER_BROWSER_PATH` 与 `CHROMIUM_PATH` 指向本机 Chrome 或 Chromium，执行 `node --import tsx --test --test-concurrency=2 apps/desktop/test/*.test.* apps/desktop/test/source-navigation.mjs scripts/test-desktop-workspaces.mjs scripts/test-desktop-source-login.mjs`。资料源兼容性 CI 使用同一组测试。
- 发版前执行 `node scripts/check-release-version.mjs v<版本号>`，严格打包后依次运行 `node scripts/test-packaged-plugins.mjs`、`node scripts/test-packaged-graphs.mjs`。独立 CLI 归档使用 `TAURI_TARGET_TRIPLE` 指定目标后运行 `node scripts/package-cli.mjs`。在无法读取现有桌面安装目录的干净环境中验证缺失运行时的报错。测试期间不要重新生成正在使用的随包资源。
- macOS 上若临时目录经符号链接解析或 Unix Socket 路径过长，可为测试进程设置 `TMPDIR=/private/tmp`。隔离 HOME 时让 PATH 优先使用已安装的 Node 实际目录，避免版本管理器重新下载运行时。
- 涉及文档站时运行 `npm run build:docs`。涉及 `.github/workflows/release.yml` 时，保持 `gh release upload` 显式携带 `--repo "${GITHUB_REPOSITORY}"`。
- 技术栈、路由、命令、验证方式或功能边界有变化时，同步核对并更新本文件和相关使用指南。
