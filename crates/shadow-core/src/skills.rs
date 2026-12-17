use crate::json::{escape_json_string as quote, parse_json};
use crate::sha256::sha256_hex;
use crate::workspace::{physical_destination, resolve_cache_base_dir, resolve_workspace_endpoint};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub fn skill_workspace(project: &str) -> PathBuf {
    let endpoint = resolve_workspace_endpoint(project, None);
    resolve_cache_base_dir(None)
        .join(endpoint.project_hash)
        .join("skills")
}

// The installer may delete existing skill directories before writing. Only run it
// in a fresh, private staging directory, never against a real client or project.
fn download(
    daemon: &Path,
    node: &Path,
    work: &Path,
    source: &str,
    skill: &str,
) -> Result<(), String> {
    let root = daemon.ancestors().nth(3).ok_or("无效的工具链目录")?;
    let entry = Path::new("node_modules/skills/bin/cli.mjs");
    let mut installer = root.join(entry);
    if !installer.is_file() && root.ends_with("modules/toolchain") {
        // npm workspaces hoist dependencies in a source checkout.
        installer = root.join("../..").join(entry);
    }
    if !installer.is_file() {
        return Err("安装包缺少 Skills 安装器，请重新安装完整的 Quiteer Loom。".into());
    }
    let mut command = Command::new(node);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let agent = if source == NODE {
        "claude-code"
    } else {
        "codex"
    };
    command
        .arg(installer)
        .args(["add", source, "--skill", skill, "--agent", agent, "--copy"]);
    command
        .arg("-y")
        .current_dir(work)
        .env("HOME", work)
        .env("USERPROFILE", work)
        .env("XDG_CONFIG_HOME", work.join(".config"))
        .env("CODEX_HOME", work.join(".codex"))
        .env("CLAUDE_CONFIG_DIR", work.join(".claude"))
        .env("NO_COLOR", "1")
        .env("DISABLE_TELEMETRY", "1")
        .env("GIT_TERMINAL_PROMPT", "0");
    let out = crate::plugin::output(&mut command, Instant::now() + Duration::from_secs(120))
        .map_err(|e| match e.kind() {
            io::ErrorKind::TimedOut => {
                "技能下载超过 2 分钟，已停止安装。请检查网络后重试。".to_string()
            }
            _ => format!("无法运行 Skills 安装器（{}）：{e}", node.display()),
        })?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let write_failure = stdout
        .lines()
        .any(|line| line.contains('✗') && line.contains('→'));
    if !out.status.success() || write_failure {
        let stderr = String::from_utf8_lossy(&out.stderr);
        if stdout.contains("spawn git ENOENT") || stderr.contains("spawn git ENOENT") {
            return Err("下载此 Skill 需要 Git，请安装 Git 后重新打开 Quiteer Loom。".into());
        }
        let log = if stderr.trim().is_empty() {
            stdout.trim()
        } else {
            stderr.trim()
        };
        let details = log
            .lines()
            .skip_while(|line| {
                ![
                    "Failed to clone",
                    "No matching skills",
                    "No valid skills",
                    "Failed to install",
                ]
                .iter()
                .any(|reason| line.contains(reason))
            })
            .take(6)
            .collect::<Vec<_>>()
            .join("\n");
        let details = if details.is_empty() { log } else { &details };
        return Err(format!("安装 {source} 失败\n{details}"));
    }
    Ok(())
}

pub const BUILTIN: &str = "builtin:quiteer-shadow";
const NODE: &str = "jasnell/node-skills";
// CLI id, allow-listed repository, exact installed directory name.
pub const CATALOG: &[(&str, &str, &str)] = &[
    ("quiteer-shadow", BUILTIN, "quiteer-shadow"),
    ("node-experimental-check", NODE, "node-experimental-check"),
    ("node-test-runner", NODE, "node-test-runner"),
    (
        "vue-best-practices",
        "vuejs-ai/skills",
        "vue-best-practices",
    ),
    ("antfu-vue", "antfu/skills", "vue"),
    (
        "modern-web-guidance",
        "GoogleChrome/modern-web-guidance",
        "modern-web-guidance",
    ),
    (
        "chrome-devtools",
        "ChromeDevTools/chrome-devtools-mcp",
        "chrome-devtools",
    ),
    (
        "playwright-cli",
        "microsoft/playwright-cli",
        "playwright-cli",
    ),
    (
        "web-design-guidelines",
        "vercel-labs/agent-skills",
        "web-design-guidelines",
    ),
];

const GLOBAL: &[(&str, &str)] = &[
    (".agents/skills", "共享目录"),
    (".codex/skills", "Codex"),
    (".claude/skills", "Claude Code"),
    (".cursor/skills", "Cursor"),
    (".gemini/config/skills", "Gemini 配置"),
    (".gemini/skills", "Gemini CLI"),
    (".gemini/antigravity/skills", "Antigravity"),
    (".gemini/antigravity-cli/skills", "Antigravity CLI"),
];
const PROJECT: &[(&str, &str)] = &[
    (".agents/skills", "共享目录"),
    (".claude/skills", "Claude Code"),
    (".codex/skills", "Codex"),
    (".cursor/skills", "Cursor"),
    (".agent/skills", "Antigravity"),
    (".gemini/skills", "Gemini CLI"),
];

struct Root {
    dir: PathBuf,
    client: &'static str,
    origin: &'static str,
}

struct Library {
    home: PathBuf,
    host: Option<PathBuf>,
    shadow: Option<PathBuf>,
    codex_home: Option<PathBuf>,
    claude_home: Option<PathBuf>,
}

struct Item {
    id: String,
    dir: PathBuf,
    active: PathBuf,
    enabled: bool,
    manageable: bool,
    dependents: Vec<String>,
    receipt: PathBuf,
    removable: bool,
    json: String,
}

fn error(e: io::Error) -> String {
    format!("技能目录操作失败：{e}")
}

fn linked(path: &Path) -> bool {
    // symlink_metadata also covers Windows directory junctions.
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    meta.is_symlink()
}

fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path)?.write_all(bytes)
}

// Hash every relative name and file, including added scripts and empty folders.
// Unknown files, symlinks or an unreadable tree invalidate ownership.
fn tree(dir: &Path, copy_to: Option<&Path>) -> io::Result<String> {
    if linked(dir) {
        return Err(io::Error::other("技能目录含链接"));
    }
    let mut entries = fs::read_dir(dir)?.collect::<io::Result<Vec<_>>>()?;
    entries.sort_by_key(|entry| entry.file_name());
    let mut bytes = Vec::new();
    for entry in entries {
        let path = entry.path();
        let dest = copy_to.map(|root| root.join(entry.file_name()));
        if linked(&path) {
            return Err(io::Error::other("技能内容含链接"));
        }
        let kind = entry.file_type()?;
        let hash = if kind.is_dir() {
            if let Some(d) = &dest {
                fs::create_dir(d)?;
            }
            tree(&path, dest.as_deref())?
        } else if kind.is_file() {
            let data = fs::read(&path)?;
            if let Some(d) = &dest {
                write_new(d, &data)?;
                #[cfg(unix)]
                fs::set_permissions(d, fs::metadata(&path)?.permissions())?;
            }
            sha256_hex(&data)
        } else {
            return Err(io::Error::other("未知技能文件类型"));
        };
        bytes.push(u8::from(kind.is_dir()));
        bytes.extend_from_slice(entry.file_name().as_encoded_bytes());
        bytes.push(0);
        bytes.extend_from_slice(hash.as_bytes());
    }
    Ok(sha256_hex(&bytes))
}

fn stamp() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!(
        "{}-{at}-{}",
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    )
}

impl Library {
    fn open(project: &str) -> Result<Self, String> {
        let home = std::env::home_dir()
            .filter(|p| p.is_absolute())
            .ok_or("无法定位用户技能目录")?;
        let host = (!project.is_empty()).then(|| PathBuf::from(project));
        let shadow = host.as_ref().map(|_| skill_workspace(project));
        let configured = |key| {
            std::env::var_os(key)
                .map(PathBuf::from)
                .filter(|p| p.is_absolute())
        };
        Ok(Self {
            home,
            host,
            shadow,
            codex_home: configured("CODEX_HOME"),
            claude_home: configured("CLAUDE_CONFIG_DIR"),
        })
    }

    fn roots(&self) -> Vec<Root> {
        let mut roots: Vec<_> = GLOBAL
            .iter()
            .map(|&(folder, client)| {
                let custom = match folder {
                    ".codex/skills" => self.codex_home.as_ref(),
                    ".claude/skills" => self.claude_home.as_ref(),
                    _ => None,
                };
                let dir = custom
                    .map(|root| root.join("skills"))
                    .unwrap_or_else(|| self.home.join(folder));
                Root {
                    dir,
                    client,
                    origin: "global",
                }
            })
            .collect();
        if let Some(host) = &self.host {
            roots.extend(PROJECT.iter().map(|&(folder, client)| Root {
                dir: host.join(folder),
                client,
                origin: "repository",
            }));
        }
        if let Some(shadow) = &self.shadow {
            roots.extend(PROJECT[..2].iter().map(|&(folder, client)| Root {
                dir: shadow.join(folder),
                client,
                origin: "shadow",
            }));
        }
        roots
    }

    fn records(&self) -> PathBuf {
        self.home.join(".config/quiteer-loom/skills")
    }

    fn writable(&self, path: &Path) -> Result<(), String> {
        if !path.is_absolute() || path.ancestors().any(linked) {
            return Err(format!("技能目录不安全，已拒绝写入 {}", path.display()));
        }
        if let Some(host) = &self.host {
            let project = host.canonicalize().map_err(error)?;
            let resolved = physical_destination(path).map_err(error)?;
            if resolved.starts_with(&project) || project.starts_with(resolved) {
                return Err("技能管理不能写入项目目录".into());
            }
        }
        Ok(())
    }

    fn receipt(&self, dir: &Path) -> PathBuf {
        self.records().join(format!(
            "{}.json",
            sha256_hex(dir.as_os_str().as_encoded_bytes())
        ))
    }

    fn disabled_root(&self, root: &Path) -> PathBuf {
        self.records()
            .join("disabled")
            .join(sha256_hex(root.as_os_str().as_encoded_bytes()))
    }

    fn disabled(&self, dir: &Path) -> PathBuf {
        self.disabled_root(dir.parent().unwrap())
            .join(dir.file_name().unwrap())
    }

    fn list(&self) -> Result<Vec<Item>, String> {
        let mut items = Vec::new();
        let roots = self.roots();
        for (root, enabled) in roots.iter().flat_map(|r| [(r, true), (r, false)]) {
            let scope = if root.origin == "global" {
                "global"
            } else {
                "project"
            };
            if !enabled && root.origin == "repository" {
                continue;
            }
            let folder = if enabled {
                root.dir.clone()
            } else {
                self.disabled_root(&root.dir)
            };
            let entries = match fs::read_dir(&folder) {
                Ok(entries) => entries,
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(e) => return Err(error(e)),
            };
            for entry in entries {
                let dir = entry.map_err(error)?.path();
                let file = dir.join("SKILL.md");
                let link = linked(&dir);
                if !file.is_file() && (enabled || !link) {
                    continue;
                }
                let Some(name) = dir.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                let active = root.dir.join(name);
                let text = if !enabled && link {
                    String::new()
                } else {
                    fs::read_to_string(&file).map_err(error)?
                };
                let total = text.chars().count();
                let header = text
                    .strip_prefix("---")
                    .and_then(|rest| rest.split_once("\n---"))
                    .map(|(head, _)| head.chars().count() + 7)
                    .unwrap_or(total.min(180));
                let receipt = self.receipt(&active);
                let record = fs::read_to_string(&receipt).unwrap_or_default();
                let parsed = parse_json(&record).ok();
                let field = |key| {
                    parsed
                        .as_ref()
                        .and_then(|v| v.get(key))
                        .and_then(|v| v.as_str())
                };
                let source = field("source").unwrap_or("");
                let known = CATALOG
                    .iter()
                    .any(|&(_, src, target)| src == source && target == name);
                // Only move the directory entry itself. Never follow a link for mutation.
                let manageable = root.origin != "repository"
                    && self.writable(&root.dir).is_ok()
                    && self.writable(&folder).is_ok()
                    && self.writable(&receipt).is_ok()
                    && roots.iter().filter(|r| r.dir == root.dir).count() == 1
                    && (link || self.writable(&dir).is_ok());
                let mut dependents = Vec::new();
                if manageable && enabled && !link {
                    if let Ok(actual) = dir.canonicalize() {
                        for other in &roots {
                            let candidate = other.dir.join(name);
                            if candidate != dir
                                && candidate.canonicalize().is_ok_and(|p| p == actual)
                            {
                                dependents.push(other.client.to_owned());
                            }
                        }
                    }
                }
                let removable = manageable
                    && known
                    && !link
                    && dependents.is_empty()
                    && tree(&dir, None).is_ok_and(|hash| Some(hash.as_str()) == field("digest"));
                let target = fs::read_link(&dir).unwrap_or_default();
                let id = sha256_hex(
                    format!(
                        "{}\0{}\0{}\0{}\0{removable}\0{target:?}\0{text}",
                        root.origin,
                        root.client,
                        dir.display(),
                        record
                    )
                    .as_bytes(),
                );
                let json = format!(
                    r#"{{"id":{},"name":{},"scope":{},"origin":{},"client":{},"path":{},"source":{},"removable":{},"manageable":{},"enabled":{},"link":{},"dependents":[{}],"alwaysOnTokens":{},"triggerTokens":{}}}"#,
                    quote(&id),
                    quote(name),
                    quote(scope),
                    quote(root.origin),
                    quote(root.client),
                    quote(&dir.to_string_lossy()),
                    quote(if known { source } else { "" }),
                    removable,
                    manageable,
                    enabled,
                    link,
                    dependents
                        .iter()
                        .map(|s| quote(s))
                        .collect::<Vec<_>>()
                        .join(","),
                    if enabled { (header / 4).max(1) } else { 0 },
                    if enabled { (total / 4).max(1) } else { 0 }
                );
                items.push(Item {
                    id,
                    dir,
                    active,
                    manageable,
                    enabled,
                    dependents,
                    receipt,
                    removable,
                    json,
                });
            }
        }
        items.sort_by(|a, b| a.dir.cmp(&b.dir));
        Ok(items)
    }

    fn remove(&self, id: &str) -> Result<String, String> {
        self.manage(id, "uninstall")
    }

    fn manage(&self, id: &str, action: &str) -> Result<String, String> {
        let item = self
            .list()?
            .into_iter()
            .find(|row| row.id == id && row.manageable)
            .ok_or("技能已变化或属于只读目录，请刷新清单。")?;
        if !item.dependents.is_empty() {
            return Err(format!(
                "请先停用引用此目录的客户端链接：{}",
                item.dependents.join("、")
            ));
        }
        self.writable(item.dir.parent().unwrap())?;
        if matches!(action, "enable" | "disable") {
            let enabled = action == "enable";
            if enabled == item.enabled {
                return Err("技能状态已变化，请刷新清单。".into());
            }
            let dest = if enabled {
                item.active.clone()
            } else {
                self.disabled(&item.active)
            };
            self.writable(&dest)?;
            fs::create_dir_all(dest.parent().unwrap()).map_err(error)?;
            if fs::symlink_metadata(&dest).is_ok() {
                return Err("目标已有同名技能，未覆盖。".into());
            }
            fs::rename(&item.dir, &dest).map_err(error)?;
            if enabled && !dest.join("SKILL.md").is_file() {
                fs::rename(&dest, &item.dir).map_err(error)?;
                return Err("链接目标不可用，请先启用对应的共享技能。".into());
            }
            return Ok(format!(r#"{{"enabled":{enabled}}}"#));
        }
        if action != "detach" && !(action == "uninstall" && item.removable) {
            return Err("请明确确认卸载此本地副本。".into());
        }
        // Move only this verified installation out of discovery. Never recursively
        // delete a client directory. A cross-device move fails without data loss.
        let backup = self
            .records()
            .join("removed")
            .join(format!("{id}-{}", stamp()));
        self.writable(&backup)?;
        fs::create_dir_all(backup.parent().unwrap()).map_err(error)?;
        self.writable(&item.receipt)?;
        fs::rename(&item.dir, &backup).map_err(error)?;
        if !item.active.exists() && item.receipt.is_file() {
            if let Err(e) = fs::remove_file(item.receipt) {
                fs::rename(&backup, &item.dir).map_err(error)?;
                return Err(error(e));
            }
        }
        Ok(format!(
            r#"{{"removed":1,"backup":{}}}"#,
            quote(&backup.to_string_lossy())
        ))
    }

    fn install_targets(
        &self,
        source: &str,
        name: &str,
        global: bool,
    ) -> Vec<(&'static str, PathBuf)> {
        self.roots()
            .into_iter()
            .filter(|r| {
                if !global {
                    return r.origin == "shadow" && r.client == "Claude Code";
                }
                r.origin == "global"
                    && match source {
                        BUILTIN => matches!(r.client, "Codex" | "Claude Code" | "Gemini 配置"),
                        NODE => r.client == "Claude Code",
                        _ => {
                            r.client == "共享目录"
                                || (r.client != "Gemini 配置"
                                    && r.dir.parent().is_some_and(Path::is_dir))
                        }
                    }
            })
            .map(|r| (r.client, r.dir.join(name)))
            .collect()
    }

    fn check_targets(&self, targets: &[(&str, PathBuf)]) -> Result<(), String> {
        self.writable(&self.records())?;
        for (_, target) in targets {
            self.writable(target)?;
            self.writable(&self.receipt(target))?;
        }
        Ok(())
    }

    // Presence is independent of Loom ownership. Inspect only actual destinations,
    // including directories and receipts which don't appear in the SKILL.md list.
    fn catalog(&self, global: bool) -> Result<String, String> {
        if !global && !self.host.as_ref().is_some_and(|host| host.is_dir()) {
            return Err("请先选择有效的项目目录".into());
        }
        let mut rows = Vec::new();
        for &(id, source, name) in CATALOG {
            if !global && source != NODE {
                continue;
            }
            let targets = self.install_targets(source, name, global);
            let mut installed = Vec::new();
            let mut occupied = Vec::new();
            let mut missing = Vec::new();
            for (client, target) in &targets {
                if target.join("SKILL.md").is_file()
                    || fs::symlink_metadata(self.disabled(target)).is_ok()
                {
                    installed.push(quote(client));
                } else if target.try_exists().map_err(error)?
                    || self.receipt(target).try_exists().map_err(error)?
                {
                    occupied.push(quote(client));
                } else {
                    missing.push(quote(client));
                }
            }
            let can_install = !missing.is_empty() && self.check_targets(&targets).is_ok();
            rows.push(format!(
                r#"{{"id":{},"installed":[{}],"occupied":[{}],"missing":[{}],"canInstall":{}}}"#,
                quote(id),
                installed.join(","),
                occupied.join(","),
                missing.join(","),
                can_install,
            ));
        }
        Ok(format!("[{}]", rows.join(",")))
    }

    fn install(
        &self,
        runtime: Option<(&Path, &Path)>,
        source: &str,
        flag: Option<&str>,
        global: bool,
    ) -> Result<String, String> {
        let (_, _, name) = CATALOG
            .iter()
            .copied()
            .find(|&(_, src, target)| src == source && flag.map_or(src != NODE, |f| f == target))
            .ok_or("仅允许安装精选目录中的指定技能")?;
        if !global && (source != NODE || !self.host.as_ref().is_some_and(|host| host.is_dir())) {
            return Err("项目影子安装仅支持两项 Node.js 技能，请先选择有效的项目目录".into());
        }
        let targets = self.install_targets(source, name, global);
        self.check_targets(&targets)?;
        let records = self.records();
        let work = records.join(format!("prepare-{}", stamp()));
        fs::create_dir_all(&records).map_err(error)?;
        fs::create_dir(&work).map_err(error)?;
        let result = (|| {
            let stage = work
                .join(if source == NODE {
                    ".claude/skills"
                } else {
                    ".agents/skills"
                })
                .join(name);
            if source == BUILTIN {
                fs::create_dir_all(&stage).map_err(error)?;
                write_new(
                    &stage.join("SKILL.md"),
                    include_bytes!("../../../skills/quiteer-shadow/SKILL.md"),
                )
                .map_err(error)?;
            } else {
                let (daemon, node) = runtime.ok_or("安装外部技能需要随包工具链")?;
                download(daemon, node, &work, source, name)?;
            }
            if !stage.join("SKILL.md").is_file() {
                return Err(format!("未找到下载的技能 {name}"));
            }
            let digest = tree(&stage, None).map_err(error)?;
            let mut paths = Vec::new();
            let mut skipped = Vec::new();
            for (_, target) in targets {
                let receipt = self.receipt(&target);
                // A download may have taken a while. Recheck the physical parents.
                self.writable(&target)?;
                self.writable(&receipt)?;
                if target.try_exists().map_err(error)?
                    || receipt.try_exists().map_err(error)?
                    || fs::symlink_metadata(self.disabled(&target)).is_ok()
                {
                    skipped.push(quote(&target.to_string_lossy()));
                    continue;
                }
                fs::create_dir_all(target.parent().unwrap()).map_err(error)?;
                fs::create_dir(&target).map_err(error)?;
                let copied = tree(&stage, Some(&target)).map_err(error)?;
                if copied != digest {
                    return Err("安装内容已变更，请刷新清单。".into());
                }
                let record = format!(
                    r#"{{"source":{},"digest":{},"created":{}}}"#,
                    quote(source),
                    quote(&digest),
                    quote(&stamp())
                );
                write_new(&receipt, record.as_bytes()).map_err(error)?;
                paths.push(quote(&target.to_string_lossy()));
            }
            if paths.is_empty() {
                return Err("目标位置已有同名技能或安装记录，未覆盖任何文件。".into());
            }
            Ok(format!(
                r#"{{"installed":true,"paths":[{}],"skipped":[{}]}}"#,
                paths.join(","),
                skipped.join(",")
            ))
        })();
        let _ = fs::remove_dir_all(work);
        result
    }
}

pub fn list_installed(project: &str) -> Result<String, String> {
    let items = Library::open(project)?.list()?;
    Ok(format!(
        "[{}]",
        items
            .into_iter()
            .map(|item| item.json)
            .collect::<Vec<_>>()
            .join(",")
    ))
}

pub fn list_curated(project: &str, scope: &str) -> Result<String, String> {
    let global = match scope {
        "global" => true,
        "project" => false,
        _ => return Err("范围应为 global 或 project".into()),
    };
    Library::open(project)?.catalog(global)
}

pub fn manage_copy(project: &str, id: &str, action: &str) -> Result<String, String> {
    Library::open(project)?.manage(id, action)
}

pub fn uninstall(project: &str, id: &str) -> Result<String, String> {
    Library::open(project)?.remove(id)
}

pub fn install_curated(
    project: &str,
    runtime: Option<(&Path, &Path)>,
    source: &str,
    flag: Option<&str>,
    global: bool,
) -> Result<String, String> {
    Library::open(project)?.install(runtime, source, flag, global)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Library {
        let base = std::env::temp_dir().join(format!("loom-skills-{}", stamp()));
        let home = base.join("home");
        let host = base.join("repo");
        fs::create_dir_all(&home).unwrap();
        fs::create_dir(&host).unwrap();
        Library {
            home: home.canonicalize().unwrap(),
            host: Some(host),
            shadow: Some(base.join("cache/skills")),
            codex_home: None,
            claude_home: None,
        }
    }

    fn add(dir: PathBuf, data: &str) -> PathBuf {
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("SKILL.md"), data).unwrap();
        dir
    }

    fn status(library: &Library, global: bool, id: &str) -> crate::json::JsonValue {
        let rows = parse_json(&library.catalog(global).unwrap()).unwrap();
        rows.as_array()
            .unwrap()
            .iter()
            .find(|row| row.get("id").unwrap().as_str() == Some(id))
            .unwrap()
            .clone()
    }

    #[test]
    fn curated_status_counts_local_copies_without_claiming_ownership() {
        let library = fixture();
        add(
            library.home.join(".codex/skills/quiteer-shadow"),
            "personal",
        );
        let partial = status(&library, true, "quiteer-shadow");
        assert_eq!(
            partial.get("installed").unwrap().as_array().unwrap().len(),
            1
        );
        assert_eq!(partial.get("missing").unwrap().as_array().unwrap().len(), 2);
        assert_eq!(partial.get("canInstall").unwrap().as_bool(), Some(true));
        add(
            library.home.join(".claude/skills/quiteer-shadow"),
            "personal",
        );
        add(
            library.home.join(".gemini/config/skills/quiteer-shadow"),
            "personal",
        );
        let full = status(&library, true, "quiteer-shadow");
        assert_eq!(full.get("installed").unwrap().as_array().unwrap().len(), 3);
        assert_eq!(full.get("canInstall").unwrap().as_bool(), Some(false));
        assert!(library.list().unwrap().iter().all(|item| !item.removable));
        assert!(!library.records().exists());
        fs::remove_dir_all(library.home.parent().unwrap()).unwrap();
    }

    #[test]
    fn curated_status_checks_the_actual_scope_client_alias_and_orphaned_receipts() {
        let mut library = fixture();
        library.claude_home = Some(library.home.join("custom"));
        add(library.home.join(".agents/skills/vue"), "local");
        assert_eq!(
            status(&library, true, "antfu-vue")
                .get("installed")
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let name = "node-test-runner";
        add(
            library.home.join(".codex/skills").join(name),
            "other client",
        );
        add(
            library
                .host
                .as_ref()
                .unwrap()
                .join(".claude/skills")
                .join(name),
            "repo",
        );
        assert_eq!(
            status(&library, false, name)
                .get("canInstall")
                .unwrap()
                .as_bool(),
            Some(true)
        );
        assert_eq!(
            status(&library, true, name)
                .get("canInstall")
                .unwrap()
                .as_bool(),
            Some(true)
        );
        let target = library
            .claude_home
            .as_ref()
            .unwrap()
            .join("skills")
            .join(name);
        fs::create_dir_all(&target).unwrap();
        assert_eq!(
            status(&library, true, name)
                .get("occupied")
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            1
        );
        fs::create_dir_all(library.records()).unwrap();
        fs::write(library.receipt(&target), "{}").unwrap();
        fs::remove_dir(&target).unwrap();
        let orphan = status(&library, true, name);
        assert_eq!(orphan.get("canInstall").unwrap().as_bool(), Some(false));
        assert!(orphan
            .get("installed")
            .unwrap()
            .as_array()
            .unwrap()
            .is_empty());
        assert_eq!(
            status(&library, false, name)
                .get("canInstall")
                .unwrap()
                .as_bool(),
            Some(true)
        );
        add(
            library
                .shadow
                .as_ref()
                .unwrap()
                .join(".claude/skills")
                .join(name),
            "shadow",
        );
        assert_eq!(
            status(&library, false, name)
                .get("canInstall")
                .unwrap()
                .as_bool(),
            Some(false)
        );
        fs::remove_dir_all(library.home.parent().unwrap()).unwrap();
    }

    #[test]
    fn local_toggle_restores_without_overwrite_and_detach_preserves_files() {
        let library = fixture();
        let target = add(
            library.home.join(".claude/skills/node-test-runner"),
            "personal",
        );
        let row = library.list().unwrap().remove(0);
        library.manage(&row.id, "disable").unwrap();
        assert!(!target.exists());
        assert_eq!(
            status(&library, true, "node-test-runner")
                .get("canInstall")
                .unwrap()
                .as_bool(),
            Some(false)
        );
        let off = library.list().unwrap().remove(0);
        assert!(!off.enabled);
        add(target.clone(), "different");
        assert!(library.manage(&off.id, "enable").is_err());
        assert_eq!(
            fs::read_to_string(target.join("SKILL.md")).unwrap(),
            "different"
        );
        fs::remove_dir_all(&target).unwrap();
        library.manage(&off.id, "enable").unwrap();
        let saved = parse_json(&library.manage(&row.id, "detach").unwrap()).unwrap();
        let backup = Path::new(saved.get("backup").unwrap().as_str().unwrap());
        assert_eq!(
            fs::read_to_string(backup.join("SKILL.md")).unwrap(),
            "personal"
        );
        let repo = add(
            library
                .host
                .as_ref()
                .unwrap()
                .join(".claude/skills/example"),
            "repo",
        );
        let repo_id = library.list().unwrap().remove(0).id;
        for action in ["disable", "detach"] {
            assert!(library.manage(&repo_id, action).is_err());
        }
        assert!(repo.exists());
        fs::remove_dir_all(library.home.parent().unwrap()).unwrap();
    }

    #[test]
    fn same_name_keeps_project_client_and_shadow_identity() {
        let mut library = fixture();
        let other = add(
            library.home.join(".codex/skills/quiteer-shadow"),
            "personal",
        );
        let host = add(
            library
                .host
                .as_ref()
                .unwrap()
                .join(".agents/skills/quiteer-shadow"),
            "repo",
        );
        let shadow = add(
            library
                .shadow
                .as_ref()
                .unwrap()
                .join(".claude/skills/quiteer-shadow"),
            "prior",
        );
        let result = library.install(None, BUILTIN, None, true).unwrap();
        assert_eq!(
            parse_json(&result)
                .unwrap()
                .get("skipped")
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let rows = library.list().unwrap();
        assert_eq!(rows.len(), 5);
        assert_eq!(rows.iter().filter(|r| r.removable).count(), 2);
        for row in rows.iter().filter(|r| !r.removable) {
            assert!(library.remove(&row.id).is_err());
        }
        assert!(library.remove("quiteer-shadow").is_err());
        assert!(library.remove("../.claude/skills/quiteer-shadow").is_err());
        let managed = rows
            .iter()
            .find(|r| r.dir.starts_with(library.home.join(".claude")))
            .unwrap();
        let moved = parse_json(&library.remove(&managed.id).unwrap()).unwrap();
        assert!(Path::new(moved.get("backup").unwrap().as_str().unwrap())
            .join("SKILL.md")
            .is_file());
        assert!(!managed.dir.exists());
        for (dir, text) in [(other, "personal"), (host, "repo"), (shadow, "prior")] {
            assert_eq!(fs::read_to_string(dir.join("SKILL.md")).unwrap(), text);
        }
        assert!(library
            .home
            .join(".gemini/config/skills/quiteer-shadow/SKILL.md")
            .is_file());
        library.host = None;
        library.shadow = None;
        assert_eq!(library.list().unwrap().len(), 2);
        assert!(library
            .install(None, NODE, Some("node-test-runner"), false)
            .is_err());
        assert!(library.install(None, BUILTIN, None, false).is_err());
        assert!(library.install(None, BUILTIN, Some("other"), true).is_err());
        fs::remove_dir_all(library.home.parent().unwrap()).unwrap();
    }

    #[test]
    fn changed_skill_and_reinstalled_copy_reject_stale_removal() {
        let library = fixture();
        library.install(None, BUILTIN, None, true).unwrap();
        let row = library.list().unwrap().remove(0);
        fs::write(row.dir.join("my-notes.txt"), "mine").unwrap();
        assert!(library.remove(&row.id).is_err());
        assert_eq!(
            fs::read_to_string(row.dir.join("my-notes.txt")).unwrap(),
            "mine"
        );
        fs::remove_file(row.dir.join("my-notes.txt")).unwrap();
        library.remove(&row.id).unwrap();
        library.install(None, BUILTIN, None, true).unwrap();
        assert!(library.remove(&row.id).is_err());
        assert!(row.dir.join("SKILL.md").is_file());
        fs::remove_dir_all(library.home.parent().unwrap()).unwrap();
    }

    #[test]
    fn host_and_redirected_directories_cannot_receive_installations() {
        let mut library = fixture();
        library.host = Some(library.home.clone());
        assert!(library.install(None, BUILTIN, None, true).is_err());
        assert_eq!(fs::read_dir(&library.home).unwrap().count(), 0);
        #[cfg(unix)]
        {
            let repo = library.home.parent().unwrap().join("repo");
            library.host = Some(repo.clone());
            std::os::unix::fs::symlink(&repo, library.home.join(".codex")).unwrap();
            assert!(library.install(None, BUILTIN, None, true).is_err());
            assert_eq!(fs::read_dir(repo).unwrap().count(), 0);
        }
        fs::remove_dir_all(library.home.parent().unwrap()).unwrap();
    }

    #[test]
    fn client_location_override_does_not_bypass_host_protection() {
        let mut library = fixture();
        library.codex_home = library.host.clone();
        assert!(library.install(None, BUILTIN, None, true).is_err());
        assert_eq!(
            fs::read_dir(library.host.as_ref().unwrap())
                .unwrap()
                .count(),
            0
        );
        library.codex_home = Some(library.home.join("custom-codex"));
        library.install(None, BUILTIN, None, true).unwrap();
        let custom = library.home.join("custom-codex/skills/quiteer-shadow");
        assert!(library
            .list()
            .unwrap()
            .iter()
            .any(|row| row.dir == custom && row.removable));
        assert!(!library.home.join(".codex").exists());
        library.claude_home = library.codex_home.clone();
        let aliases: Vec<_> = library
            .list()
            .unwrap()
            .into_iter()
            .filter(|row| row.dir == custom)
            .collect();
        assert_eq!(aliases.len(), 2);
        assert!(aliases.iter().all(|row| !row.removable));
        fs::remove_dir_all(library.home.parent().unwrap()).unwrap();
    }
}
