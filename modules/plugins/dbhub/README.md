# DBHub Schema 探针

DBHub 是插件协议 v1 的 L2 drawer 插件。插件目录识别 Prisma、Drizzle、TypeORM、SQLAlchemy、SQLite 文件及常见数据库配置。连接类型支持 PostgreSQL、MySQL、SQLite 和 SQL Server。

## 启用和配置

在宿主项目目录执行以下命令，也可为每条命令传入 `--project` 指定工作区。

    shadow-check plugin config set dbhub --key dsn --stdin --json
    shadow-check plugin doctor dbhub --json
    shadow-check plugin enable dbhub --json
    shadow-check plugin dbhub schema --object-type table --pattern 'app_%' --json

默认从 DSN 推断数据库类型。若显式设置了 `dbType`，将继续校验两者一致。体检会核对 Node.js（至少 22.5）和 `@bytebase/dbhub@2.1.0`。Loom 优先复用插件缓存或 PATH 中的匹配版本。缺失时，Windows x64 用户可在「插件市场 → 下载组件」获取，也可执行 `shadow-check plugin resources install dbhub --json`。在「插件详情 → 运行组件」可检查更新或回退。下载和体检都不会连接数据库。

配置 DSN 时，把密码管理器或其他安全输入的输出传给标准输入，不要把 DSN 写在命令参数里。

每个工作区的 DBHub 设置保存在 `~/.config/quiteer-loom/secrets/<project-hash>/dbhub.json`。CLI 的配置回读会遮蔽 DSN。SQLite 使用现有数据库的绝对路径，例如 sqlite:///C:/data/project.db 或 sqlite:///var/lib/project.db。

在「插件市场 → DBHub → 配置」保存连接后，通过 CLI 或同一工作区的 MCP 工具 `dbhub_schema` 查询表结构。运行组件可在同一用户的工作区间共享，DSN 和密钥按配置范围保存。

## 只读和缓存

启动器始终带 --readonly。DBHub 2.x 的 TOML 仅启用 search_objects。探针只返回对象名称、Schema、表名和类型，设置 readonly 为 false 也不会开启执行 SQL 的工具。`queryTimeoutMs` 默认 10000 毫秒。超时通过插件运行时记录，熔断可用 `shadow-check plugin recover dbhub --json` 恢复。

临时 TOML 文件位于外置插件缓存，只含 DSN 环境变量占位符。清理插件缓存会移除旧版缓存内安装的运行时，保留用户级共享组件。

## 测试

    node --import tsx --test modules/plugins/dbhub/test/dbhub.test.ts

将 LOOM_TEST_DBHUB_RUNTIME 设为临时安装目录（包含 node_modules/@bytebase/dbhub），可同时运行真实 SQLite 集成用例。
