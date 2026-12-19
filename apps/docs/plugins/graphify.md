---
description: 用 Graphify 在工作树外构建本地代码图谱，查询关联节点与最短路径。
---

# Graphify 代码图谱

## 场景

接手陌生仓库时，用 `graphify` 找连接最多的节点，再沿着关系定位源文件。插件使用本地代码解析与 Leiden 聚类，查询读取最近一次成功构建的图谱。需要跟踪函数调用或增量同步时，可切换到 [CodeGraph CLI](/plugins/codegraph)。两个引擎[按工作区互斥](/plugins/#代码图谱)，默认关闭。切换后保留各自的索引。

## 依赖

选择工作区，在「插件 → 代码图谱」中选择 Graphify。体检会优先查找已有的 Python 3.11.5 至 3.14、Graphify 0.9.129 和 Leiden 后端。

缺少兼容环境时，Windows x64 用户可在「插件市场 → 下载组件」获取包含 Python、Graphify 和 Leiden 的运行组件。下载需要联网，后续可在「插件详情 → 运行组件」检查更新或回退。

同一用户的工作区共享运行组件。建图读取当前工作树，使用 `--code-only` 模式，输出保存在工作区的外置插件缓存中。

## 一步验证

在目标项目根目录切换到 Graphify 并建图。

```sh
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
