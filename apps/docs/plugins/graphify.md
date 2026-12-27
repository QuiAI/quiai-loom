---
description: 用 Graphify 在工作树外构建本地代码图谱，查询关联节点与最短路径。
---

# Graphify 代码图谱

## 场景

接手陌生仓库时，用 `graphify` 找连接最多的节点，再沿着关系定位源文件。插件使用本地代码解析与 Leiden 聚类，查询读取最近一次成功构建的图谱。需要跟踪函数调用或增量同步时，可切换到 [CodeGraph CLI](/plugins/codegraph)。如需[分析跨仓关系](/plugins/#代码图谱)，可在「选择工作区」中点击整组，直接分析 JS、TS、Vue 脚本。两个引擎[按仓库互斥](/plugins/#代码图谱)，默认关闭。切换后保留各自的索引。

## 依赖

选择工作区，在「插件 → 代码图谱」中选择 Graphify。体检会优先查找已有的 Python 3.11.5 至 3.14、Graphify 0.9.129 和 Leiden 后端。

如果自检未通过，点击「一键安装运行环境」。Loom 会下载和校验独立的 Python、Graphify 和 Leiden，完成后自动自检。无需手动安装 Python、pip 或 uv。Windows x64 使用已签名清单中的整包，macOS 和 Linux 使用固定的 Python 发行包与经过哈希校验的 PyPI 二进制包。首次安装需要联网，失败后可重试。

自检通过后，点击「构建 / 更新图谱」，完成后点击「查看关键节点」。可在「图谱状态」核对上次建图时间。

同一用户的工作区共享运行组件。建图读取当前工作树，使用 `--code-only` 模式，输出保存在工作区的外置插件缓存中。

## 一步验证

CLI 用户可执行以下命令。已有兼容环境时可跳过第一行。

```sh
shadow-check plugin resources install graphify --json
shadow-check plugin doctor graphify --json
shadow-check plugin enable graphify --switch --json
shadow-check plugin run graphify build --json
```

核对 `scope` 指向目标目录，再看 `builtAt`、`nodes`、`edges` 和 `diagnostics`。首次构建为全量，后续可复用已有图谱。要强制重建，在 `build` 后加 `--full`。

查看连接最多的十个节点，从结果中选择一个 ID 替换示例值。

```sh
shadow-check plugin graphify god-nodes --json
shadow-check plugin graphify query neighbors "NODE_ID" --json
```

## 常见报错

- **找不到运行时**　用 `shadow-check plugin doctor graphify --json` 检查 Python、包版本和 Leiden。多套 Python 共存时，可在启动守护进程前用 `QUITEER_GRAPHIFY_PYTHON` 指向目标解释器。
- **查不到节点或同名节点过多**　运行 `shadow-check plugin graphify status --json` 确认图谱时间。代码变更后重新建图，重名时用节点 ID 查询。
