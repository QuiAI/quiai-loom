---
description: 在 Git 工作区外构建 CodeGraph 索引，查询调用方、被调用方和影响范围。
---

# CodeGraph CLI

要查「谁调用了这个函数」或「改它可能影响什么」，可以启用 CodeGraph。需要查最短路径、社区聚类或高连接节点时，可继续使用 [Graphify](/plugins/graphify)。如需[分析跨仓关系](/plugins/#代码图谱)，可在「选择工作区」中点击整组，直接分析 JS、TS、Vue 脚本。两个引擎[按仓库互斥](/plugins/#代码图谱)，默认关闭。切换后保留各自的索引。

## 安装与验证

在「插件 → 代码图谱」选择工作区，展开「高级工具」并选择 CodeGraph CLI，缺少组件时点击「一键安装运行环境」。Loom 会从 npm 仓库获取与平台匹配的 CLI 和运行时，校验后自动自检。无需预装 npm。如果 Git 工作区检查失败，请确认本机有 Git 并在工作区设置中核对项目。安装引擎不会初始化或改动仓库。

CLI 用户也可在终端安装。

```sh
shadow-check plugin resources install codegraph --json
```

也可以在启动守护进程前将 `QUITEER_CODEGRAPH_CLI` 设为已安装包的 `npm-shim.js` 绝对路径。插件会检查版本和平台组件，关闭上游遥测与自动下载。无需在项目中运行 `codegraph init` 或安装 MCP。

自检通过后点击「全量建图」。也可以在项目目录运行以下命令。

```sh
shadow-check plugin doctor codegraph --json
shadow-check plugin enable codegraph --switch --json
shadow-check plugin run codegraph build --json
shadow-check plugin run codegraph status --json
```

## 查询与更新

用实际符号名替换下面的 `serviceEnabled`。搜索最多显示 100 项。调用关系保留上游的关系类型和行号，`imports` 表示导入，`calls` 表示静态识别的调用。两层影响范围包含目标符号。动态调用、同名符号和跨语言关系需要回到源码核对。

```sh
shadow-check plugin run codegraph query serviceEnabled --json
shadow-check plugin run codegraph callers serviceEnabled --json
shadow-check plugin run codegraph callees serviceEnabled --json
shadow-check plugin run codegraph impact serviceEnabled --json
shadow-check plugin run codegraph sync --json
```

## 扫描范围与存储

插件通过 Git 读取工作区已跟踪和未忽略的未跟踪文件，从中选取支持的源码和常用项目清单。跳过符号链接、依赖和构建目录。未纳入快照的配置、资源和子模块可能影响识别结果。每次建图、同步或查询都需要在外置缓存中临时复制所选文件，预留相应磁盘空间。

索引保存在 `~/.cache/shadow-toolchain/<项目哈希>/plugins/codegraph/`。正常结束后移除临时副本，索引仍可能含有源码片段和符号信息。可通过插件详情清缓存，或运行 `shadow-check plugin cache clear codegraph --json`。

- `CODEGRAPH_STALE` 表示缺少索引或文件内容已变更。首次建图用 `build`，更新用 `sync`。
- `CODEGRAPH_SYMBOL` 表示目标缺失或重名。先用 `query` 核对定义和位置。
- `CODEGRAPH_INCOMPLETE` 表示索引或查询结果不完整。检查解析错误、超过 4 MiB 的源码或被截断的关系结果。
