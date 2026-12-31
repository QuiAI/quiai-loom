# 按岗位使用

7 类岗位用法共用 5 组预设。可以先按工作内容选一组，再按项目增减插件。首次引导提供下表中的 5 组预设。AI 客户端在启动时自动接入，可在设置中管理。

## 5 组预设

| 桌面显示名称 | 预设 ID | 预设包含的插件 |
| --- | --- | --- |
| 通用办公 / 产品 | `general-product` | 飞书 CLI、蓝湖原型 |
| 测试验收 | `qa-verify` | 飞书 CLI、蓝湖原型、Web / Electron 验证、端口雷达 |
| 前端开发 | `frontend` | 端口雷达、Git 安全、Context7、蓝湖原型、Sentry |
| 后端 / 全栈 | `backend-fullstack` | DBHub、端口雷达、Git 安全、Context7、Sentry |
| 跨端客户端 | `client-cross` | Flutter / Dart、Web / Electron 验证、端口雷达、Git 安全 |

预设保留已有图谱选择。需要时可在[代码图谱](../plugins/#代码图谱)中选择 CodeGraph CLI 或 Graphify。外部账号授权、数据库连接和调试环境需要分别准备。[查看每个插件的依赖与权限](../plugins/)

## 7 类岗位用法

先[连接项目](./getting-started)，在项目根目录执行 `shadow-check status --project . --json`，确认在线且 `result.projectRoot` 正确。下面每一行都是一个可以交给同事复核的任务。命令中的文件、来源别名和目标页面请换成本项目的真实值。

| 岗位 | 建议预设 | 做一次可读回的验收 |
| --- | --- | --- |
| 前端 | 前端开发 | 在项目根目录执行 `shadow-check map --focus src --budget 800`，核对目录摘要与入口文件，再用 `shadow-check impact <file> --json` 检查公共模块引用。[插件目录](../plugins/) |
| 后端 | 后端 / 全栈 | 为测试库配置只读凭据，用 `shadow-check plugin dbhub schema --json` 读回已知表名，检查是否截断。[DBHub](../plugins/dbhub) |
| Python 开发 | 后端 / 全栈 | 在包含 `pyproject.toml` 的根目录运行 `shadow-check context`，核对项目和 Python 版本约束。`shadow-check map --budget 800` 列出源码与顶层符号。`shadow-check impact backend/worker.py` 用项目外的 Python 3 隔离解析标准布局及 src 布局下的直接静态导入，跳过虚拟环境。动态导入、自定义搜索路径和转导出链需人工核对。解释器不可用或文件解析失败时，结果标为不完整。 |
| 全栈 | 后端 / 全栈 | 在联调环境执行 `shadow-check ports list`，将前端和 API 的监听端口、PID 与「端口雷达」逐项对照。[端口雷达](../plugins/port-radar) |
| 产品 | 通用办公 / 产品 | 选定已授权需求表，执行 `shadow-check pull requirements --strict`，对照原表的一条需求编号和最近修改的字段。[飞书 CLI](./harness-workflow) |
| 运营 | 通用办公 / 产品 | 在「工作台 → 新建待办」输入「复核活动上线时间」，执行 `shadow-check todo --project . --strict`，把读回的编号和标题发给交接人。[待办验收](./getting-started#verify) |
| 设计 | 通用办公 / 产品 | 同步原型目录并选页，执行 `shadow-check sources catalog proto get --json`，核对选中页面和失败列表。[蓝湖原型](../plugins/lanhu) |
| 测试 | 测试验收 | 打开唯一一个待测调试页面，运行 `shadow-check plugin web-electron-verify attach-check --json`，用 `page` 确认附着对象，用 `backend` 确认验证工具。[Web / Electron 验证](../plugins/web-electron-verify) |

前端或测试转做 Flutter 客户端时，也可选「跨端客户端」。用 `shadow-check plugin flutter-dart devices --json` 核对目标设备 ID，再开始调试。[Flutter / Dart](../plugins/flutter-dart)

## 已有工作区重新引导

先用 `shadow-check plugin list --project . --json` 记下已启用的插件，再到「设置 → 重新引导」。当现有插件超出新预设时，先阅读将关闭的插件名单。

- **仅追加**　保留已有插件，补齐新预设中的插件。
- **覆盖**　启用新组合，停用组合外的已启用插件。相关命令、页面或受管接入可能随之变化。
- **取消**　放弃这次切换，沿用当前组合。

若没有需要关闭的插件，可直接追加。选「先以最小工作台进入」时，已有工作区可能提示「禁用并进入」。若只想保留原配置，请取消。操作后重新读取 `plugin list`，并用 `shadow-check plugin status --project . --json` 核对健康状态。部分步骤失败时，先[查看实际状态再恢复](./plugin-recovery)。
