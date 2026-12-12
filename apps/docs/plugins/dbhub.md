---
description: 配置 DBHub 只读访问，查询数据库对象名称和类型，不执行任意 SQL。
---

# DBHub 数据库结构

## 场景

核对订单表或字段名时，`dbhub` 只调用 `search_objects` 查询对象元数据。返回字段限于 `name`、`schema`、`table`、`type`，不读取业务行，也不提供任意 SQL 执行入口。

## 依赖

1. 在「插件市场 → 研发诊断与工具 → DBHub」查看体检。需要 Node.js 22.5 或更高版本。Loom 优先复用已有的 `@bytebase/dbhub@2.1.0`。缺失时，Windows x64 用户可在「插件市场 → 下载组件」获取，之后到「插件详情 → 运行组件」检查更新或回退。工作区共享组件，各自保留连接和密钥。
2. 在「连接设置」填写数据库连接串并保存。默认按连接串识别类型。已有的显式类型仍须和连接串一致。远程库使用只读账号，SQLite 填已有文件的绝对路径，例如 `sqlite:///var/lib/example.db`。
3. 启用插件。用 CLI 保存连接串时，把安全输入通过标准输入传给 `shadow-check plugin config set dbhub --key dsn --stdin --json`，避免连接串进入命令历史。

## 一步验证

体检只核对配置及本地组件。在项目根目录查询表名，验证数据库连接和账号权限。远程库会连接配置的服务，本地 SQLite 无需联网。

```sh
shadow-check plugin dbhub schema --object-type table --json
```

检查 `results` 中是否有已知表。单次最多返回 100 项，`truncated` 为 `true` 时可加 `--pattern "order%"` 缩小范围。MCP 工具 `dbhub_schema` 使用 `objectType` 和 `pattern` 两个参数。

## 常见报错

- **`PLUGIN_CONFIG_INVALID`**　检查数据库类型与连接串协议是否匹配，SQLite 文件是否存在。探查始终以只读模式启动。
- **`PLUGIN_RUNTIME_UNAVAILABLE`**　重新体检并检查运行组件。清缓存会移除旧版缓存内安装的 DBHub，保留用户级共享组件。
- **`PLUGIN_TIMEOUT`**　检查目标服务与网络，再调整 `queryTimeoutMs`。默认 10000 毫秒，可设为 1 至 120000 的整数。
