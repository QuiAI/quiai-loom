# Sentry Observability

在插件中心打开「研发运维与安全 → Sentry Observability」，填写自建 Sentry 根地址、组织标识和项目标识。多个项目使用英文逗号分隔。填写只读 Token，或在启动工作区守护进程前设置 `SENTRY_AUTH_TOKEN`。运行 Doctor 检查鉴权和每个项目的读取权限，然后启用插件。

桌面数据页使用全局连接。工作区管理中可为每个源文件夹绑定一个项目，用于筛选全局表格。CLI 在目标仓库运行 `loom plugin config set sentry-observability --key boundProject --value frontend --json` 修改绑定。全局连接命令使用 `--global`。

```sh
loom plugin config set sentry-observability --key baseUrl --value https://sentry.example.org --global
loom plugin config set sentry-observability --key orgSlug --value engineering --global
loom plugin config set sentry-observability --key projectSlug --value frontend,api --global
loom plugin doctor sentry-observability --json --global
loom plugin enable sentry-observability --json --global
loom plugin sentry-observability list_issues --status unresolved --environment production --sort freq --json --global
loom plugin sentry-observability get_crash_packet --issue-id 123 --json --global
loom plugin sentry-observability release_regressions --release v1.2.3 --json --global
```

持久化 Token 时，通过标准输入传给 `loom plugin config set sentry-observability --key authToken --global --stdin`。Issue 查询支持 `--sort freq|date|user` 和 `--release`。发版检查按首次出现的版本筛选，每次查询遍历配置项目中的结果页。现场包包含最新事件的结构化数据和可复制的 Markdown。
