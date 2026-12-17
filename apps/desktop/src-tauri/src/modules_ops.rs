use shadow_core::json::escape_json_string;
use shadow_core::skills;
use std::fs;
use std::process::Command;

/// 2. 多端 AI 全局规则同步中心（严格零侵入，仅写入用户全局目录，绝不碰宿主仓库）
const GLOBAL_RULE_TARGETS: [&str; 3] = [
    "~/.codex/AGENTS.md",
    "~/.gemini/config/rules/quiteer-loom.md",
    "~/.claude/CLAUDE.md",
];

fn expand_home_path(raw: &str) -> std::path::PathBuf {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".to_string());
    if let Some(rest) = raw.strip_prefix("~/") {
        std::path::PathBuf::from(home).join(rest)
    } else {
        std::path::PathBuf::from(raw)
    }
}

pub fn read_project_rules(_project_root: &str) -> String {
    let mut items = Vec::new();
    let mut primary_content = String::new();

    for target in GLOBAL_RULE_TARGETS {
        let p = expand_home_path(target);
        let exists = p.exists();
        let len = if exists {
            let content = fs::read_to_string(&p).unwrap_or_default();
            if primary_content.is_empty() && !content.trim().is_empty() {
                primary_content = content.clone();
            }
            content.len()
        } else {
            0
        };
        items.push(format!(
            r#"{{"path":{},"exists":{},"bytes":{}}}"#,
            escape_json_string(target),
            exists,
            len
        ));
    }

    format!(
        r#"{{"content":{},"files":[{}]}}"#,
        escape_json_string(&primary_content),
        items.join(",")
    )
}

pub fn sync_project_rules(
    _project_root: &str,
    content: &str,
    targets: Vec<String>,
) -> Result<String, String> {
    let mut synced = Vec::new();
    for target in targets {
        if !GLOBAL_RULE_TARGETS.contains(&target.as_str()) {
            return Err(format!(
                "安全拦截：仅允许写入用户全局规则目录，禁止写入 {}",
                target
            ));
        }
        let dest = expand_home_path(&target);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建全局规则目录失败: {}", e))?;
        }
        shadow_core::backup::backup_existing(&dest).map_err(|e| format!("创建备份失败: {e}"))?;
        let begin_marker = "<!-- quiteer-loom:begin -->";
        let end_marker = "<!-- quiteer-loom:end -->";
        let block = format!("{}\n{}\n{}", begin_marker, content.trim(), end_marker);
        let merged = if dest.exists() {
            let existing =
                fs::read_to_string(&dest).map_err(|e| format!("读取 {target} 失败: {e}"))?;
            if let (Some(start), Some(end_rel)) =
                (existing.find(begin_marker), existing.find(end_marker))
            {
                let end = end_rel + end_marker.len();
                if start <= end_rel {
                    format!("{}{}{}", &existing[..start], block, &existing[end..])
                } else {
                    format!("{}\n\n{}\n", existing.trim_end(), block)
                }
            } else if existing.trim().is_empty() {
                format!("{}\n", block)
            } else {
                format!("{}\n\n{}\n", existing.trim_end(), block)
            }
        } else {
            format!("{}\n", block)
        };
        fs::write(&dest, merged).map_err(|e| format!("写入 {} 失败: {}", target, e))?;
        synced.push(escape_json_string(&target));
    }
    Ok(format!(r#"{{"synced":[{}]}}"#, synced.join(",")))
}

/// 3. Git Worktree 与 AI 改前安全快照（使用独立 refs/quiteer-snapshots/*，零污染提交历史与 stash）
pub fn list_git_worktrees(project_root: &str) -> Result<String, String> {
    let out = Command::new("git")
        .args(["-C", project_root, "worktree", "list", "--porcelain"])
        .output()
        .map_err(|e| format!("读取 git worktree 失败: {}", e))?;

    if !out.status.success() {
        return Err(format!(
            "读取 git worktree 失败: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }

    let text = String::from_utf8_lossy(&out.stdout);
    let mut trees = Vec::new();
    let mut cur_path = String::new();
    let mut cur_branch = String::from("detached");

    for line in text.lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            if !cur_path.is_empty() {
                trees.push(format!(
                    r#"{{"path":{},"branch":{}}}"#,
                    escape_json_string(&cur_path),
                    escape_json_string(&cur_branch)
                ));
            }
            cur_path = p.trim().to_string();
            cur_branch = "detached".to_string();
        } else if let Some(b) = line.strip_prefix("branch ") {
            cur_branch = b.trim().trim_start_matches("refs/heads/").to_string();
        }
    }
    if !cur_path.is_empty() {
        trees.push(format!(
            r#"{{"path":{},"branch":{}}}"#,
            escape_json_string(&cur_path),
            escape_json_string(&cur_branch)
        ));
    }

    Ok(format!("[{}]", trees.join(",")))
}

/// 4. 客户端与 CLI 共用目录清单、安装白名单和单项归属校验。
pub fn install_curated_skill(
    project_root: &str,
    source: &str,
    skill_flag: Option<String>,
    global_scope: bool,
) -> Result<String, String> {
    if source == skills::BUILTIN {
        return skills::install_curated(
            project_root,
            None,
            source,
            skill_flag.as_deref(),
            global_scope,
        );
    }
    let daemon = crate::daemon_manager::find_daemon_cli_script()
        .ok_or("未找到工具链，请重新安装完整的 Quiteer Loom。")?;
    let node = shadow_core::bundled_node(&daemon)
        .or_else(|| crate::setup_tools::resolve_executable("node"))
        .ok_or("未找到 Node 运行时，请重新安装完整的 Quiteer Loom。")?;
    skills::install_curated(
        project_root,
        Some((&daemon, &node)),
        source,
        skill_flag.as_deref(),
        global_scope,
    )
}

pub fn list_installed_skills(project_root: &str) -> Result<String, String> {
    skills::list_installed(project_root)
}

pub fn uninstall_installed_skill(project_root: &str, id: &str) -> Result<String, String> {
    skills::uninstall(project_root, id)
}

/// 5. 发现用户全局外部插件（~/.config/quiteer-loom/plugins/*/plugin.json），零预置第三方业务厂商
pub fn discover_external_plugins() -> String {
    let mut dirs = Vec::new();
    if let Some(cli) = crate::daemon_manager::find_daemon_cli_script() {
        if let Some(root) = cli.ancestors().nth(4) {
            dirs.push(root.join("plugins"));
        }
    }
    dirs.push(expand_home_path("~/.config/quiteer-loom/plugins"));
    let mut seen = std::collections::HashSet::new();
    let mut manifests = Vec::new();
    for dir in dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(raw) = fs::read_to_string(entry.path().join("plugin.json")) else {
                continue;
            };
            let Ok(manifest) = shadow_core::json::parse_json(&raw) else {
                continue;
            };
            if let Some(id) = manifest.get("id").and_then(|v| v.as_str()) {
                if seen.insert(id.to_owned()) {
                    manifests.push(raw);
                }
            }
        }
    }
    format!("[{}]", manifests.join(","))
}
