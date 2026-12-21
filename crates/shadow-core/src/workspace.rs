//! 影子工作区路径解析模块，与 TypeScript 端 `src/workspace/shadow-workspace.ts` 保持字节级一致。

use crate::sha256::sha256_hex;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

// Resolve existing ancestors before creating anything, including when a cache symlink points into the host.
pub fn physical_destination(path: &Path) -> std::io::Result<PathBuf> {
    match fs::canonicalize(path) {
        Ok(p) => Ok(p),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && !path.is_symlink() => {
            match (path.parent(), path.file_name()) {
                (Some(parent), Some(name)) => Ok(physical_destination(parent)?.join(name)),
                _ => Err(e),
            }
        }
        Err(e) => Err(e),
    }
}

#[derive(Debug, Clone)]
pub struct WorkspaceEndpoint {
    pub project_root: String,
    pub project_hash: String,
    pub socket_path: String,
}

pub fn resolve_canonical_path(target: &Path) -> String {
    let abs = if target.is_absolute() {
        target.to_path_buf()
    } else {
        env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(target)
    };

    let resolved = fs::canonicalize(&abs).unwrap_or(abs);
    let raw = resolved.to_string_lossy().to_string();

    // Windows 下 fs::canonicalize 会附带 `\\?\` 前缀，需剥离以与 Node.js fs.realpathSync 哈希对齐
    #[cfg(windows)]
    if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        return stripped.to_string();
    }

    raw
}

pub fn compute_project_hash(canonical_root: &str) -> String {
    sha256_hex(canonical_root.as_bytes())[..16].to_string()
}

/// Private identity for shared services. Never use the caller's working directory.
pub fn global_service_root() -> Result<String, String> {
    let primary = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    let home = env::var_os(primary)
        .map(PathBuf::from)
        .filter(|dir| dir.is_absolute())
        .ok_or("无法确定用户主目录")?;
    let root = home.join(".config/quiteer-loom/global-service");
    fs::create_dir_all(&root).map_err(|e| format!("无法创建全局服务目录：{e}"))?;
    if !fs::symlink_metadata(&root).is_ok_and(|info| info.is_dir() && !info.is_symlink()) {
        return Err("全局服务目录不可用".into());
    }
    Ok(resolve_canonical_path(&root))
}

/// Read the same explicit per-scope switch used by the daemon plugin registry.
/// Scopes never share a switch: the global service and each workspace have their own defaults.
pub fn plugin_is_enabled(home: &Path, canonical_root: &str, id: &str) -> bool {
    let root = home.join(".config/quiteer-loom");
    let settings = root.join(if id == "dbhub" {
        "secrets"
    } else {
        "plugin-settings"
    });
    let shared = matches!(
        id,
        "port-radar"
            | "context7"
            | "quiteer-plugin-feishu-tables"
            | "lanhu-design"
            | "flutter-dart"
            | "web-electron-verify"
            | "quiteer-pilot"
            | "dbhub"
            | "sentry-observability"
    );
    let service = root.join("global-service");
    let global = !service.is_symlink() && resolve_canonical_path(&service) == canonical_root;
    if global && !shared {
        return false;
    }
    let default_enabled = matches!(
        id,
        "port-radar"
            | "git-safety"
            | "ai-harness"
            | "lanhu-design"
            | "quiteer-plugin-feishu-tables"
    );
    let read_setting = |path: &Path| -> Result<Option<bool>, ()> {
        if path.is_symlink() || path.parent().is_some_and(Path::is_symlink) {
            return Err(());
        }
        let text = match fs::read_to_string(path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(()),
        };
        let value = crate::json::parse_json(&text).map_err(|_| ())?;
        if !matches!(value.get("values"), Some(crate::json::JsonValue::Object(_))) {
            return Err(());
        }
        let enabled = value
            .get("enabled")
            .and_then(crate::json::JsonValue::as_bool)
            .ok_or(())?;
        Ok(Some(enabled))
    };
    let directory = if global {
        settings.join("global")
    } else {
        settings.join(compute_project_hash(canonical_root))
    };
    match read_setting(&directory.join(format!("{id}.json"))) {
        Ok(Some(enabled)) => enabled,
        Ok(None) => default_enabled,
        Err(()) => false,
    }
}

/// Native consumers share the workspace toggle written by the plugin market.
pub fn workspace_plugin_enabled(project: &Path, id: &str) -> bool {
    let primary = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    let alternate = if cfg!(windows) { "HOME" } else { "USERPROFILE" };
    let Some(home) = env::var_os(primary).or_else(|| env::var_os(alternate)) else {
        return false;
    };
    plugin_is_enabled(Path::new(&home), &resolve_canonical_path(project), id)
}

pub fn resolve_cache_base_dir(explicit: Option<&str>) -> PathBuf {
    if let Some(dir) = explicit {
        return PathBuf::from(dir);
    }
    if let Ok(env_dir) = env::var("SHADOW_TOOLCHAIN_CACHE_DIR") {
        if !env_dir.is_empty() {
            return PathBuf::from(env_dir);
        }
    }
    if let Ok(xdg) = env::var("XDG_CACHE_HOME") {
        if !xdg.is_empty() {
            return PathBuf::from(xdg).join("shadow-toolchain");
        }
    }
    let home = env::var("HOME")
        .or_else(|_| env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join(".cache").join("shadow-toolchain")
}

pub fn resolve_workspace_endpoint(
    project_root: &str,
    _cache_dir: Option<&str>,
) -> WorkspaceEndpoint {
    let canonical = resolve_canonical_path(Path::new(project_root));
    let project_hash = compute_project_hash(&canonical);

    #[cfg(windows)]
    let socket_path = format!(r"\\.\pipe\shadow-toolchain-{}", project_hash);

    #[cfg(not(windows))]
    let socket_path = resolve_cache_base_dir(_cache_dir)
        .join(&project_hash)
        .join("daemon.sock")
        .to_string_lossy()
        .to_string();

    WorkspaceEndpoint {
        project_root: canonical,
        project_hash,
        socket_path,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_length_is_16_hex_chars() {
        let h = compute_project_hash("/tmp/example-vue-project");
        assert_eq!(h.len(), 16);
        assert!(h.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn native_toggles_are_explicit_per_scope() {
        let home = env::temp_dir().join(format!("loom-scope-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        let settings = home.join(".config/quiteer-loom/plugin-settings");
        let root = resolve_canonical_path(&home.join("project"));
        let project = settings.join(compute_project_hash(&root));
        fs::create_dir_all(&project).unwrap();
        fs::create_dir_all(settings.join("global")).unwrap();
        let off = r#"{"enabled":false,"values":{}}"#;
        fs::write(settings.join("global/port-radar.json"), off).unwrap();
        fs::write(
            settings.join("global/context7.json"),
            r#"{"enabled":true,"values":{}}"#,
        )
        .unwrap();
        // Global switches never leak into a workspace; each scope keeps its own default.
        assert!(plugin_is_enabled(&home, &root, "port-radar"));
        assert!(plugin_is_enabled(&home, &root, "git-safety"));
        assert!(!plugin_is_enabled(&home, &root, "context7"));
        fs::write(project.join("port-radar.json"), off).unwrap();
        assert!(!plugin_is_enabled(&home, &root, "port-radar"));
        // Legacy inheritEnabled files are honoured as their stored explicit switch.
        fs::write(
            project.join("port-radar.json"),
            r#"{"enabled":true,"inheritEnabled":true,"values":{"port":1}}"#,
        )
        .unwrap();
        assert!(plugin_is_enabled(&home, &root, "port-radar"));
        assert!(!plugin_is_enabled(&home, &root, "context7"));
        let service_dir = home.join(".config/quiteer-loom/global-service");
        fs::create_dir_all(&service_dir).unwrap();
        let service = resolve_canonical_path(&service_dir);
        // Project-scoped native plugins stay off in the global service.
        assert!(!plugin_is_enabled(&home, &service, "git-safety"));
        assert!(!plugin_is_enabled(&home, &service, "port-radar"));
        assert!(plugin_is_enabled(&home, &service, "context7"));
        let secrets = home.join(".config/quiteer-loom/secrets/global");
        fs::create_dir_all(&secrets).unwrap();
        fs::write(
            secrets.join("dbhub.json"),
            r#"{"enabled":true,"values":{}}"#,
        )
        .unwrap();
        assert!(plugin_is_enabled(&home, &service, "dbhub"));
        assert!(!plugin_is_enabled(&home, &root, "dbhub"));
        fs::remove_dir_all(home).unwrap();
    }
}
