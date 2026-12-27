use shadow_core::ipc::{send_ndjson_request, send_ndjson_request_with_timeout};
use shadow_core::json::escape_json_string;
pub(crate) use shadow_core::workspace::global_service_root;
use shadow_core::workspace::resolve_workspace_endpoint;
use std::collections::{HashMap, HashSet};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Clone)]
pub struct ManagedDaemons {
    children: Arc<Mutex<HashMap<String, Child>>>,
    explicitly_stopped: Arc<Mutex<HashSet<String>>>,
    closing: Arc<AtomicBool>,
}

impl Default for ManagedDaemons {
    fn default() -> Self {
        let children = Arc::new(Mutex::new(HashMap::<String, Child>::new()));
        let weak = Arc::downgrade(&children);
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(1));
            let Some(children) = weak.upgrade() else {
                break;
            };
            if let Ok(mut entries) = children.lock() {
                entries.retain(|_, child| !matches!(child.try_wait(), Ok(Some(_))));
            };
        });
        Self {
            children,
            explicitly_stopped: Default::default(),
            closing: Default::default(),
        }
    }
}

#[cfg(windows)]
fn hide_console_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_console_window(_cmd: &mut Command) {}

fn home_dir() -> PathBuf {
    env::var("HOME")
        .or_else(|_| env::var("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn resolve_bin_path(cmd: &str) -> Option<String> {
    let runnable = |p: &Path| -> bool {
        let mut command = Command::new(p);
        hide_console_window(&mut command);
        command
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    };
    if runnable(Path::new(cmd)) {
        return Some(cmd.to_string());
    }
    #[allow(unused_variables)]
    let home = home_dir();
    let mut candidates: Vec<PathBuf> = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = env::var("APPDATA") {
            candidates.push(
                PathBuf::from(&appdata)
                    .join("npm")
                    .join(format!("{}.cmd", cmd)),
            );
        }
        candidates.push(PathBuf::from(r"C:\Program Files\nodejs").join(format!("{}.exe", cmd)));
    }
    #[cfg(not(target_os = "windows"))]
    {
        candidates.push(PathBuf::from("/opt/homebrew/bin").join(cmd));
        candidates.push(PathBuf::from("/usr/local/bin").join(cmd));
        candidates.push(home.join(".volta").join("bin").join(cmd));
        let nvm_dir = home.join(".nvm").join("versions").join("node");
        if let Ok(entries) = fs::read_dir(nvm_dir) {
            let mut versions: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path().join("bin").join(cmd))
                .filter(|p| p.exists())
                .collect();
            versions.sort();
            versions.reverse();
            candidates.extend(versions);
        }
    }
    for c in candidates {
        if c.exists() && runnable(&c) {
            return Some(c.to_string_lossy().to_string());
        }
    }
    None
}

fn next_id(prefix: &str) -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("qs-{}-{}", prefix, nanos)
}

fn probe_daemon_health(socket_path: &str) -> Result<String, String> {
    let req = format!(
        r#"{{"id":{},"method":"health"}}"#,
        escape_json_string(&next_id("probe"))
    );
    send_ndjson_request(socket_path, &req)
}

#[derive(Debug, PartialEq)]
enum DaemonHealth {
    Ready,
    Incompatible(u32),
}

// A responsive v0.3.9 daemon supports the Lanhu queue but not the plugin market.
// Only a successful health reply for this project authorizes an upgrade.
fn inspect_health(raw: &str, project_hash: &str) -> Result<DaemonHealth, String> {
    let reply: serde_json::Value = serde_json::from_str(raw).map_err(|_| "守护进程健康响应无效")?;
    let health = &reply["result"];
    if reply["ok"] != true || health["projectHash"] != project_hash {
        return Err("守护进程健康检查失败或工作区不匹配，请检查项目路径".into());
    }
    let pid = health["pid"]
        .as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .filter(|pid| *pid > 0)
        .ok_or("守护进程未返回有效的进程号")?;
    let supports = |field: &str, required: &[&str]| {
        health[field].as_array().is_some_and(|items| {
            required
                .iter()
                .all(|name| items.iter().any(|item| item.as_str() == Some(*name)))
        })
    };
    let global = health["scope"] == "global"
        && supports("lanhuCatalogActions", &["schedule"])
        && supports(
            "ipcMethods",
            &[
                "global_sources",
                "plugin_command",
                "list_todos",
                "list_all_todos",
            ],
        );
    let project = health["scope"] == "project"
        && supports(
            "ipcMethods",
            &[
                "plugin_command",
                "read_lanhu_snapshot",
                "document_login",
                "lanhu_catalog",
            ],
        )
        && supports(
            "lanhuCatalogActions",
            &["enqueue-refresh", "retry-failed", "schedule"],
        );
    if (global || project) && health["todoScope"] == "global" {
        Ok(DaemonHealth::Ready)
    } else {
        Ok(DaemonHealth::Incompatible(pid))
    }
}

fn require_compatible_health(raw: &str, project_hash: &str) -> Result<(), String> {
    match inspect_health(raw, project_hash)? {
        DaemonHealth::Ready => Ok(()),
        DaemonHealth::Incompatible(pid) => Err(format!(
            "守护进程（PID {pid}）与当前工作台不兼容，请检查运行时版本后重新连接"
        )),
    }
}

pub(crate) fn query_compatible_health(project_root: &str) -> Result<String, String> {
    let ep = resolve_workspace_endpoint(existing_project(project_root)?, None);
    let raw = probe_daemon_health(&ep.socket_path)?;
    require_compatible_health(&raw, &ep.project_hash)?;
    Ok(raw)
}

const BUNDLED_DAEMON_CLI: &str = "resources/toolchain/dist/cli/daemon-cli.js";
const BUNDLED_DAEMON_CLI_FLAT: &str = "toolchain/dist/cli/daemon-cli.js";
const DEV_DAEMON_CLI: &str = "modules/toolchain/dist/cli/daemon-cli.js";

/// Collect bundled daemon-cli.js candidates for a directory that contains the desktop executable
/// (e.g. `usr/bin` in an AppImage / .deb, `Contents/MacOS` on macOS, or the exe folder on Windows).
fn bundled_daemon_cli_candidates(exe_dir: &Path) -> Vec<PathBuf> {
    let mut candidates = vec![
        // Windows / cargo-target / some layouts: resources next to the executable
        exe_dir.join(BUNDLED_DAEMON_CLI),
        // macOS .app: Contents/Resources/...
        exe_dir.join("../Resources").join(BUNDLED_DAEMON_CLI),
        exe_dir.join("../Resources").join(BUNDLED_DAEMON_CLI_FLAT),
    ];
    // Linux AppImage / deb / rpm: ${exe_dir}/../lib/<Product Name>/resources/...
    // Product names may contain spaces (e.g. "QuiAI Loom"); scan lib/* instead of hardcoding.
    if let Some(install_prefix) = exe_dir.parent() {
        let lib_dir = install_prefix.join("lib");
        candidates.push(lib_dir.join(BUNDLED_DAEMON_CLI));
        if let Ok(entries) = fs::read_dir(&lib_dir) {
            for entry in entries.flatten() {
                let base = entry.path();
                candidates.push(base.join(BUNDLED_DAEMON_CLI));
                candidates.push(base.join(BUNDLED_DAEMON_CLI_FLAT));
            }
        }
    }
    candidates
}

fn has_desktop_runtime(script: &Path) -> bool {
    script.is_file()
        && script.with_file_name("history.js").is_file()
        && script
            .ancestors()
            .nth(3)
            .is_some_and(|root| root.join("runtime/operation-history.mjs").is_file())
}

pub(crate) fn bundled_daemon_cli_from_exe_dir(exe_dir: &Path) -> Option<PathBuf> {
    bundled_daemon_cli_candidates(exe_dir)
        .into_iter()
        .find(|path| has_desktop_runtime(path))
}

fn monorepo_daemon_cli() -> Option<PathBuf> {
    let mut dir = env::current_dir().ok()?;
    for _ in 0..5 {
        let candidate = dir.join(DEV_DAEMON_CLI);
        if has_desktop_runtime(&candidate) {
            return Some(candidate);
        }
        if !dir.pop() {
            break;
        }
    }
    None
}

/// Shared locator used by Start Daemon and the startup self-check.
/// A dev session can outlive the copy of the resources in target/debug.
/// Installed builds resolve their matching runtime from the platform's bundle.
pub(crate) fn find_daemon_cli_script() -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(repo) = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(3) {
        let dev = repo.join(DEV_DAEMON_CLI);
        if has_desktop_runtime(&dev) {
            return Some(dev);
        }
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            if let Some(found) = bundled_daemon_cli_from_exe_dir(exe_dir) {
                return Some(found);
            }
        }
    }
    // AppImage runtime sets APPDIR to the mount root even if current_exe is unusual
    if let Ok(appdir) = env::var("APPDIR") {
        let usr_bin = PathBuf::from(appdir).join("usr").join("bin");
        if let Some(found) = bundled_daemon_cli_from_exe_dir(&usr_bin) {
            return Some(found);
        }
    }
    monorepo_daemon_cli()
}

fn locate_daemon_entry() -> Result<(String, Vec<String>), String> {
    let node_bin = resolve_bin_path("node").unwrap_or_else(|| "node".to_string());

    if let Ok(explicit) = env::var("QUITEER_DAEMON_SCRIPT") {
        if PathBuf::from(&explicit).exists() {
            return Ok((node_bin, vec![explicit]));
        }
    }
    if let Some(script) = find_daemon_cli_script() {
        let node_bin = shadow_core::bundled_node(&script)
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or(node_bin);
        return Ok((node_bin, vec![script.to_string_lossy().to_string()]));
    }
    // 回退：确认 PATH 中存在 shadow-daemon 才调用，否则返回清晰排查指引
    if let Some(bin) = resolve_bin_path("shadow-daemon") {
        return Ok((bin, Vec::new()));
    }
    Err("未找到内置 shadow-daemon（resources/toolchain/dist/cli/daemon-cli.js）。请先执行 npm run build:ts && node scripts/prepare-sidecars.mjs，或下载完整正式版安装包。".to_string())
}

pub(crate) fn existing_project(project_root: &str) -> Result<&str, String> {
    if project_root.is_empty() {
        return Err("请先选择一个真实存在的本地项目目录".to_string());
    }
    let root_path = Path::new(project_root);
    if !root_path.exists() {
        return Err(format!(
            "项目目录不存在，请检查路径或重新选择目录：{}",
            project_root
        ));
    }
    if !root_path.is_dir() {
        return Err(format!(
            "输入路径不是有效目录，请检查路径或重新选择目录：{}",
            project_root
        ));
    }
    Ok(project_root)
}

// Restore only scopes with an enabled, persisted plan. A directory bookmark
// or a cached project alone is never a reason to start a background service.
fn scheduled_project(dir: &Path) -> Option<String> {
    let read = |name: &str| -> Option<serde_json::Value> {
        let file = dir.join(name);
        if !fs::symlink_metadata(&file).ok()?.is_file() {
            return None;
        }
        serde_json::from_slice(&fs::read(file).ok()?).ok()
    };
    let plans = read("lanhu-schedules.json")?;
    let enabled = plans.as_object()?.iter().any(|(key, value)| {
        key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit())
            && value["enabled"] == true
            && value["minutes"].as_u64().is_some_and(|n| n >= 10)
            && value["nextRunAt"].as_u64().is_some_and(|n| n > 0)
    });
    if !enabled {
        return None;
    }
    let meta = read("metadata.json")?;
    let project = meta["projectRoot"].as_str()?;
    if !Path::new(project).is_absolute() || !Path::new(project).is_dir() {
        return None;
    }
    let ep = resolve_workspace_endpoint(project, None);
    (dir.file_name()?.to_str()? == ep.project_hash && meta["projectHash"] == ep.project_hash)
        .then_some(ep.project_root)
}

pub(crate) fn restore_lanhu_schedules(state: ManagedDaemons) {
    thread::spawn(move || {
        let cache = shadow_core::workspace::resolve_cache_base_dir(None);
        let Ok(entries) = fs::read_dir(cache) else { return };
        for entry in entries.flatten() {
            if state.closing.load(Ordering::Acquire) {
                break;
            }
            if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                continue;
            }
            if let Some(root) = scheduled_project(&entry.path()) {
                if ensure_daemon_started(&state, &root, false).is_err() {
                    eprintln!("蓝湖定时服务未能恢复，请在蓝湖页面检查项目服务状态。");
                }
            }
        }
    });
}

pub fn ensure_daemon_started(
    state: &ManagedDaemons,
    project_root: &str,
    explicit_connect: bool,
) -> Result<String, String> {
    let project_root = existing_project(project_root)?;
    let ep = resolve_workspace_endpoint(project_root, None);
    let mut stopped = state
        .explicitly_stopped
        .lock()
        .map_err(|_| "守护进程状态不可用")?;
    if explicit_connect {
        stopped.remove(&ep.socket_path);
    }
    if stopped.contains(&ep.socket_path) {
        return Err("守护进程已停止，请点击连接后重试".into());
    }
    let running = || {
        format!(
            r#"{{"started":false,"alreadyRunning":true,"projectHash":{},"socketPath":{}}}"#,
            escape_json_string(&ep.project_hash),
            escape_json_string(&ep.socket_path)
        )
    };
    let current = probe_daemon_health(&ep.socket_path)
        .ok()
        .map(|raw| inspect_health(&raw, &ep.project_hash))
        .transpose()?;
    if current == Some(DaemonHealth::Ready) {
        return Ok(running());
    }
    // Resolve a replacement before asking an older daemon to release the endpoint.
    let (cmd, mut args) = locate_daemon_entry()?;
    if let Some(DaemonHealth::Incompatible(pid)) = current {
        let req = format!(
            r#"{{"id":{},"method":"shutdown"}}"#,
            escape_json_string(&next_id("upgrade-stop"))
        );
        send_ndjson_request_with_timeout(&ep.socket_path, &req, 5_000)
            .map_err(|e| format!("旧版守护进程未确认停止，请重新连接：{e}"))?;
        let deadline = Instant::now() + Duration::from_secs(5);
        while let Ok(raw) = probe_daemon_health(&ep.socket_path) {
            match inspect_health(&raw, &ep.project_hash)? {
                DaemonHealth::Ready => return Ok(running()),
                DaemonHealth::Incompatible(other) if other != pid || Instant::now() >= deadline => {
                    return Err(format!(
                        "旧版守护进程（PID {other}）仍占用当前项目，请稍后重新连接"
                    ));
                }
                _ => thread::sleep(Duration::from_millis(100)),
            }
        }
        // The endpoint can close before our old child exits. It is not a pending start.
        let mut children = state.children.lock().map_err(|_| "守护进程状态不可用")?;
        if children
            .get(&ep.socket_path)
            .is_some_and(|child| child.id() == pid)
        {
            if let Some(mut child) = children.remove(&ep.socket_path) {
                thread::spawn(move || child.wait());
            }
        }
    }

    args.push("start".to_string());
    args.push("--project".to_string());
    args.push(ep.project_root.clone());

    let mut command = Command::new(&cmd);
    command.env("QUITEER_DESKTOP_MANAGED", "1");
    hide_console_window(&mut command);
    {
        let mut children = state.children.lock().map_err(|_| "守护进程状态不可用")?;
        if state.closing.load(Ordering::Acquire) {
            return Err("桌面端正在退出".into());
        }
        let starting = match children.get_mut(&ep.socket_path) {
            Some(child) => child.try_wait().map_err(|e| e.to_string())?.is_none(),
            None => false,
        };
        if !starting {
            let child = command
                .args(&args)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("拉起后台守护进程失败 ({}): {}", cmd, e))?;
            children.insert(ep.socket_path.clone(), child);
        }
    }

    drop(stopped);

    // daemon-cli retries the workspace lock for up to 12 seconds after a restart.
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        if let Ok(raw) = probe_daemon_health(&ep.socket_path) {
            require_compatible_health(&raw, &ep.project_hash)?;
            return Ok(format!(
                r#"{{"started":true,"alreadyRunning":false,"projectHash":{},"socketPath":{}}}"#,
                escape_json_string(&ep.project_hash),
                escape_json_string(&ep.socket_path)
            ));
        }
        thread::sleep(Duration::from_millis(100));
    }

    Err("守护进程已启动但 IPC 端点暂未就绪，请稍后重试连接".to_string())
}

pub fn stop_managed_daemon(state: &ManagedDaemons, project_root: &str) -> Result<String, String> {
    let ep = resolve_workspace_endpoint(project_root, None);
    let mut stopped = state
        .explicitly_stopped
        .lock()
        .map_err(|_| "守护进程状态不可用")?;
    stopped.insert(ep.socket_path.clone());
    let req = format!(
        r#"{{"id":{},"method":"shutdown"}}"#,
        escape_json_string(&next_id("stop"))
    );
    if probe_daemon_health(&ep.socket_path).is_ok() {
        shadow_core::ipc::send_ndjson_request_with_timeout(&ep.socket_path, &req, 10_000)?;
    }
    if let Ok(mut map) = state.children.lock() {
        if let Some(child) = map.remove(&ep.socket_path) {
            reap(child);
        }
    }

    Ok(format!(
        r#"{{"stopped":true,"projectHash":{}}}"#,
        escape_json_string(&ep.project_hash)
    ))
}

fn reap(mut child: Child) {
    for _ in 0..40 {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
}

pub fn stop_all_managed_daemons(state: &ManagedDaemons) {
    state.closing.store(true, Ordering::Release);
    if let Ok(mut map) = state.children.lock() {
        for (socket, child) in map.drain() {
            let _ = shadow_core::ipc::send_ndjson_request_with_timeout(
                &socket,
                r#"{"id":"desktop-exit","method":"shutdown"}"#,
                10_000,
            );
            reap(child);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_valid_enabled_schedules_restore_existing_project_services() {
        let root = env::temp_dir().join(next_id("scheduled-project"));
        let project = root.join("project");
        fs::create_dir_all(&project).unwrap();
        let ep = resolve_workspace_endpoint(project.to_str().unwrap(), None);
        let dir = root.join(&ep.project_hash);
        fs::create_dir(&dir).unwrap();
        let metadata = serde_json::json!({"projectHash": ep.project_hash, "projectRoot": ep.project_root});
        fs::write(dir.join("metadata.json"), metadata.to_string()).unwrap();
        let save = |enabled| {
            let plans = serde_json::json!({("a".repeat(64)): {"enabled":enabled,"minutes":10,"nextRunAt":1,"failures":0}});
            fs::write(dir.join("lanhu-schedules.json"), plans.to_string()).unwrap();
        };
        assert_eq!(scheduled_project(&dir), None);
        save(false);
        assert_eq!(scheduled_project(&dir), None);
        save(true);
        assert_eq!(scheduled_project(&dir), Some(ep.project_root));
        fs::remove_dir(project).unwrap();
        assert_eq!(scheduled_project(&dir), None);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_moved_workspace_fails_validation_before_any_ipc_probe() {
        let root = env::temp_dir().join(next_id("moved-workspace"));
        fs::create_dir(&root).unwrap();
        assert!(existing_project(root.to_str().unwrap()).is_ok());
        fs::remove_dir(&root).unwrap();
        assert!(existing_project(root.to_str().unwrap())
            .unwrap_err()
            .contains("不存在"));
    }

    #[test]
    fn archive_reads_cannot_restart_an_explicitly_stopped_project() {
        let root = env::temp_dir().join(next_id("explicit-stop"));
        fs::create_dir(&root).unwrap();
        let project = root.to_str().unwrap();
        let state = ManagedDaemons::default();
        stop_managed_daemon(&state, project).unwrap();
        assert!(ensure_daemon_started(&state, project, false)
            .unwrap_err()
            .contains("点击连接"));
        assert!(state.children.lock().unwrap().is_empty());
        fs::remove_dir(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn externally_exited_child_is_reaped_while_desktop_stays_open() {
        let state = ManagedDaemons::default();
        let child = Command::new("sh").args(["-c", "exit 0"]).spawn().unwrap();
        state
            .children
            .lock()
            .unwrap()
            .insert("fixture".into(), child);
        for _ in 0..50 {
            if state.children.lock().unwrap().is_empty() {
                return;
            }
            thread::sleep(Duration::from_millis(100));
        }
        panic!("exited daemon still registered");
    }

    #[test]
    fn finds_linux_appimage_lib_product_resource_path() {
        let tmp = env::temp_dir().join(format!(
            "ql-daemon-locate-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let exe_dir = tmp.join("usr").join("bin");
        let script = tmp
            .join("usr")
            .join("lib")
            .join("QuiAI Loom")
            .join(BUNDLED_DAEMON_CLI);
        fs::create_dir_all(&exe_dir).unwrap();
        fs::create_dir_all(script.parent().unwrap()).unwrap();
        // sibling files in usr/lib must not confuse the scan
        fs::write(tmp.join("usr").join("lib").join("libdummy.so"), b"").unwrap();
        // A stale Windows-style copy without the history command must be skipped.
        let stale = exe_dir.join(BUNDLED_DAEMON_CLI);
        fs::create_dir_all(stale.parent().unwrap()).unwrap();
        fs::write(&stale, b"// legacy daemon-cli").unwrap();
        assert!(bundled_daemon_cli_from_exe_dir(&exe_dir).is_none());
        fs::write(&script, b"// test daemon-cli").unwrap();
        fs::write(script.with_file_name("history.js"), b"").unwrap();
        assert!(bundled_daemon_cli_from_exe_dir(&exe_dir).is_none());
        let runtime = script.ancestors().nth(3).unwrap().join("runtime");
        fs::create_dir_all(&runtime).unwrap();
        fs::write(runtime.join("operation-history.mjs"), b"").unwrap();

        let found = bundled_daemon_cli_from_exe_dir(&exe_dir).expect("should find bundled script");
        assert_eq!(found, script);

        // previously checked paths must still be missing
        assert!(!exe_dir
            .join("../Resources")
            .join(BUNDLED_DAEMON_CLI)
            .is_file());

        fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn rejects_missing_or_non_directory_project_root() {
        let state = ManagedDaemons::default();
        let tmp = env::temp_dir().join(format!(
            "ql-daemon-invalid-root-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let missing = tmp.join("does-not-exist");
        let missing_err = ensure_daemon_started(&state, missing.to_string_lossy().as_ref(), true)
            .expect_err("missing directory must fail");
        assert!(missing_err.contains("项目目录不存在"), "got: {missing_err}");

        fs::create_dir_all(&tmp).unwrap();
        let file_path = tmp.join("not-a-dir.txt");
        fs::write(&file_path, b"hello").unwrap();
        let file_err = ensure_daemon_started(&state, file_path.to_string_lossy().as_ref(), true)
            .expect_err("file path must fail");
        assert!(file_err.contains("不是有效目录"), "got: {file_err}");

        fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn plugin_market_requires_more_than_the_legacy_lanhu_health_check() {
        let mut health = serde_json::json!({"ok": true, "result": {
            "pid": 42, "projectHash": "project",
            "ipcMethods": ["health", "document_login", "read_lanhu_snapshot", "lanhu_catalog"],
            "lanhuCatalogActions": ["enqueue-refresh", "retry-failed", "schedule"]
        }});
        let legacy = health.to_string();
        assert_eq!(
            inspect_health(&legacy, "project"),
            Ok(DaemonHealth::Incompatible(42))
        );
        assert!(require_compatible_health(&legacy, "project").is_err());

        health["result"]["ipcMethods"]
            .as_array_mut()
            .unwrap()
            .push("plugin_command".into());
        assert!(require_compatible_health(&health.to_string(), "project").is_err());
        health["result"]["scope"] = "project".into();
        assert!(require_compatible_health(&health.to_string(), "project").is_err());
        health["result"]["todoScope"] = "global".into();
        assert_eq!(
            require_compatible_health(&health.to_string(), "project"),
            Ok(())
        );
        for field in ["ipcMethods", "lanhuCatalogActions"] {
            let required = health["result"][field].as_array().unwrap();
            for item in required.iter().filter(|item| *item != "health") {
                let mut missing = health.clone();
                missing["result"][field]
                    .as_array_mut()
                    .unwrap()
                    .retain(|value| value != item);
                assert!(
                    require_compatible_health(&missing.to_string(), "project").is_err(),
                    "{item}"
                );
            }
        }
    }

    #[test]
    fn shared_service_does_not_need_project_engines() {
        let response = serde_json::json!({"ok":true, "result":{"pid":7, "projectHash":"shared",
            "scope":"global","todoScope":"global","lanhuCatalogActions":["schedule"],"ipcMethods":["global_sources","plugin_command","list_todos","list_all_todos"]}});
        assert_eq!(
            inspect_health(&response.to_string(), "shared"),
            Ok(DaemonHealth::Ready)
        );
        assert!(inspect_health(&response.to_string(), "another").is_err());
    }

    #[test]
    fn failed_or_foreign_health_cannot_authorize_a_restart() {
        for raw in [
            "not json",
            r#"{"ok":false,"result":{"pid":42,"projectHash":"project"}}"#,
            r#"{"ok":true,"result":{"pid":42,"projectHash":"other"}}"#,
            r#"{"ok":true,"result":{"projectHash":"project"}}"#,
        ] {
            assert!(inspect_health(raw, "project").is_err());
        }
    }
}
