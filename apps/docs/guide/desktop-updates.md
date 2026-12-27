# 更新桌面工作台

启动桌面端时会在后台自动检查正式版本。发现新版本后会自动下载并校验签名，期间可以继续工作。校验通过后，主界面顶部出现提示条，选择「稍后」会保留已下载的更新包，下次启动时再次提示；需要立即生效时保存当前编辑，点击「重启更新」。

也可以在「设置」核对「工作台版本」，点击「检查更新」手动检查、下载并重启更新。使用 CLI 也可以打开更新窗口。

```sh
shadow-check ui --module updates
```

## 签名失败或无法更新

保留当前可用版本，记录安装包名称、系统与错误信息，核对网络与来源后选择「重新下载」。如果签名仍不通过，请停止安装该包，保留报错并[反馈问题](https://github.com/QuiAI/quiai-loom/issues)。不要绕过签名检查。没有内置发布公钥的开发构建可能只提供正式发布页入口。

## 手动安装与版本核对

从 [GitHub Releases](https://github.com/QuiAI/quiai-loom/releases) 选择匹配系统和架构的正式包，按[首次安装](./getting-started)操作。重启后在「设置」核对工作台版本。若另装过命令行，还要执行 `shadow-check --version`，重新连接后用 `shadow-check status --project . --json` 核对项目和 `result.runtimePath`。独立 CLI 的 PATH 可能仍指向旧版。

[查看 v0.4.0 升级与回退步骤](./migrate-040)

### 维护者配置更新签名

本地打包直接使用 `apps/desktop/src-tauri/tauri.conf.json` 中的 `plugins.updater.pubkey`，无需设置环境变量或提供私钥。公钥缺失，或与构建时提供的 `LOOM_UPDATER_PUBLIC_KEY` 不一致时，构建会停止。

正式发布时，GitHub Actions 仓库变量 `LOOM_UPDATER_PUBLIC_KEY` 应与内置公钥一致。签名私钥保存在仓库 Secret `TAURI_SIGNING_PRIVATE_KEY`，有口令时还需设置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。离线备份私钥和口令，切勿写入源码或安装包。

仅在建立独立更新通道时，才需要在受信任的机器上运行 `npx tauri signer generate -w <私钥保存路径>` 生成新的密钥对，并将 `.pub` 文件内容写入该通道的桌面配置和仓库变量。

正式标签应与桌面版本一致。发布工作流将所有支持平台的安装包上传至同一个草稿，签名并生成 `latest.json`。发布草稿前，请确认签名任务成功、清单已上传。升级链依赖已安装客户端内置的公钥，新版本须延续该密钥。

### 维护者同步更新说明

发布正式版或编辑 GitHub Release 正文后，在 GitHub Actions 打开 **Sync desktop updater notes**，选择 **Run workflow**，使用 `main` 分支并输入完整标签（如 `v0.4.0`）。工作流从该正式版重新读取正文，仅替换现有 `latest.json` 的 `notes`，保留发布日期、下载地址和平台签名，无需重新打包。完成后下载该版本的 `latest.json` 核对说明。
