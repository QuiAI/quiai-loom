---
name: quiteer-shadow
description: >-
  Workflow skill for Quiteer Loom's zero-intrusion AI Shadow Toolchain.
  Use in any workspace managed by Quiteer Loom (Vue, React, TypeScript,
  Electron, Tauri, Flutter/Dart, or multi-repo projects) to obey active
  plugin gates, query deterministic data sources, run fast diagnostics &
  verification, create safety snapshots, and keep host repositories clean.
---

# Quiteer Loom Shadow Toolchain Workflow

You are working inside a repository monitored by **Quiteer Loom**. Core law: **never guess from stale memory when an enabled Loom plugin provides an authoritative source of truth.**

## 1. 两层全插件门禁（`plugin_gate` — Mandatory）
- **工程底座门禁（`SessionStart` 常驻）**：会话启动时 `shadow-check bootstrap` 注入 `[Loom 工程底座门禁]`，覆盖已开启的图谱、诊断、验收与安全快照插件。
- **数据源门禁（`UserPromptSubmit` 关键词精准触发）**：蓝湖、飞书、DBHub、Context7、Sentry 平时零注入不干扰主对话；只有提问命中对应关键词时，才瞬时注入 `[Loom 数据源门禁命中]`。
- 凡是门禁中列出的插件，均为本次会话的**强制权威入口**；必须优先调用其 CLI / MCP 工具，禁止绕过或凭旧记忆编造接口、表结构、架构或界面状态。
- 常用单职责插件路由：
  - **代码图谱 (`graphify`)**：跨模块架构探索先跑 `shadow-check plugin run graphify query <keyword>` 或 `god-nodes`。
  - **桌面 GUI 验收 (`quiteer-pilot`)**：Electron / Windows 桌面界面改动后，必须调用 `qpilot` / `shadow-check plugin run quiteer-pilot` 实测验收，禁止盲猜 UI 状态。
  - **Web / Electron 回归 (`web-electron-verify`)**：端到端与视觉回归验收运行 `shadow-check plugin run web-electron-verify`。
  - **代码与类型诊断 (`frontend-lint` / `frontend-typecheck`)**：改完 `.ts`/`.tsx`/`.js`/`.vue` 后直接走 `shadow-check <files...> --fresh`（或 MCP `get_diagnostics`），不要跑慢速全量 `eslint` / `vue-tsc` / `tsc --noEmit`。
  - **依赖文档 (`context7`)**：查第三方库 API 必须走 `shadow-check plugin run context7`，禁止凭旧记忆写过期参数。
  - **数据库 (`dbhub`)**：查表结构与只读 SQL 走 `shadow-check plugin run dbhub`，禁止手猜 Schema。
  - **跨端诊断 (`flutter-dart`)**：Dart / Flutter 改动经由 `shadow-check plugin run flutter-dart` 校验。
  - **线上告警 (`sentry`)**：排查报错先拉取对应 Sentry Issue 堆栈上下文。
  - **安全快照 (`git-safety`)**：多文件重构前先执行 `shadow-check snapshot before-refactor`（或 `create_snapshot`）并遵守文件互斥锁。

## 2. 上下文、低 Token 探索与 IPC 校验
1. **项目技术栈速查（1 次调用）**：首次进入仓库运行 `shadow-check context`（或 `get_project_context`），获取准确框架版本、依赖、路径别名与脚本。
2. **低 Token 目录地图与源码骨架**：
   - 探索陌生目录优先调 `shadow-check map --focus <目录> --budget 1200`（或 `get_repo_map`），不要盲目 `ls -R`。
   - 看大文件结构优先调 `shadow-check skim <文件>`（或 `read_code_skeleton`），只读签名与行号再精准读取目标行段。
3. **影响面与 IPC 桥校验**：
   - 修改公共组件/Store/工具前先跑 `shadow-check impact <file>`（或 `get_file_impact`）。
   - 修改 Electron `ipcMain.handle` 或 Tauri `#[tauri::command]` 后跑 `shadow-check ipc-check`（或 `check_ipc_bridge`）确认零断桥。

## 3. 外部数据源读取与回写（蓝湖 / 飞书 / 接口文档）
- **蓝湖 (`lanhu-design`)**：回答页面/样式/切图/接口问题时，原样透传用户的原始 `question`；默认优先使用返回的带时间戳本地快照（除非用户显式要求重新拉取）。
- **其他数据源（飞书多维表格、飞书任务、自定义业务场景）**：每次追问均调用 `pull_source` 拉取最新数据并引用来源链接；若拉取失败直接如实报错，不拿过期归档充数；若登录过期提示用户在桌面端重新登录。
- 查询前可先调 `list_sources` / `shadow-check sources` 匹配别名；若存在两个相近数据源，先向用户确认别名。
- 修复并确认 0 报错后，若用户要求同步状态或备注，凭任务包中的 `record_id` 调用 `report_back_source(query, recordId, status, note)` 回写。

## 4. 工作区人类待办（Passive & Active）
- **被动提醒**：当 `shadow-check` 或 `get_diagnostics` 附带 `[Workspace Todos: N pending]` 时，完成当前任务后简要询问用户是否顺手处理待办（调用 `list_todos` / `shadow-check todo` 展示）。
- **主动查询**：当用户问「还有什么没做 / 忘了什么 / 下一步做什么」时，立即调用 `list_todos` / `shadow-check todo`，完成后用 `update_todo_status` 标记为 `done`。
- 待办若附带 `[img: <本地路径>]`，可直接读取截图辅助定位。

## 5. 零侵入铁律与三段式 Hook
- **绝不污染宿主仓库**：严禁为 AI 工具修改宿主项目的 lint/tsconfig 配置，严禁启动阻塞式 `dev` 服务抢占人类端口；同一文件同一错误码连续失败两次立即停手查根因。
- **开局绑定 (`SessionStart`)**：`shadow-check bootstrap` 自动注入工程底座门禁、工作区别名与未完成待办。
- **关键词触发 (`UserPromptSubmit`)**：`shadow-check source-prompt` 仅在提问命中已开启数据源关键词时瞬时注入对应数据源门禁，未命中零噪音。
- **防绕路拦截 (`PreToolUse`)**：`shadow-check guard` 拦截慢速全量 `eslint`/`vue-tsc`/`tsc --noEmit` 并引导改走 `shadow-check --fresh`。
- **改后质检 (`PostToolUse`)**：改完代码自动触发增量诊断，0 错静默放行；提测前可调用 `generate_release_notes` 生成 QA 回归清单。
