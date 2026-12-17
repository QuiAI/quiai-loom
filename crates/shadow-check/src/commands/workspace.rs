use crate::admin_ops;
use crate::cli::{CliOptions, Subcommand};
use crate::output::{native_failure, plugin_disabled};
use crate::rpc::{make_request_id, run_simple_compact_cmd};
use shadow_core::ipc::send_ndjson_request;
use shadow_core::json::{escape_json_string, parse_json};
use shadow_core::workspace::resolve_workspace_endpoint;
use std::{env, process::ExitCode};

pub(crate) fn apply_scope(mut opts: CliOptions) -> Result<CliOptions, ExitCode> {
    if opts.subcommand == Subcommand::Skills {
        // Global skills use the actual client directories, with no repository or daemon.
        let raw: Vec<_> = env::args().skip(2).collect();
        let scope = match opts.files.first().map(String::as_str) {
            Some("installed") => opts.files.get(1),
            Some("install") => opts.files.get(2),
            _ => None,
        }
        .map(String::as_str);
        let global = raw.iter().any(|arg| arg == "--global") || scope == Some("global");
        let projects: Vec<_> = raw
            .iter()
            .enumerate()
            .filter_map(|(i, arg)| {
                if arg == "--project" {
                    Some(raw.get(i + 1).map_or("", String::as_str))
                } else {
                    arg.strip_prefix("--project=")
                }
            })
            .collect();
        if (global && (!projects.is_empty() || scope == Some("project")))
            || projects.len() > 1
            || projects.iter().any(|p| p.is_empty() || p.starts_with("--"))
            || raw.iter().any(|arg| arg.starts_with("--global="))
        {
            println!(
                "{}",
                serde_json::json!({"ok":false,"code":"INVALID_SCOPE","incomplete":true,
                "message":"技能范围冲突或项目参数无效，请使用 --global 或 --project <dir>。"})
            );
            return Err(ExitCode::FAILURE);
        }
        if global {
            opts.project_root.clear();
        }
    } else if env::args().any(|arg| arg == "--global") {
        if !matches!(
            opts.subcommand,
            Subcommand::Todo | Subcommand::Daemon | Subcommand::Ports | Subcommand::Status
        ) || env::args().any(|arg| arg == "--project" || arg.starts_with("--project="))
        {
            println!(
                "{}",
                serde_json::json!({"ok":false,"code":"INVALID_SCOPE","incomplete":true,
                "message":"此命令不支持全局范围，或同时指定了项目。"})
            );
            return Err(ExitCode::FAILURE);
        }
        opts.project_root = match shadow_core::workspace::global_service_root() {
            Ok(root) => root,
            Err(message) => {
                println!(
                    "{}",
                    serde_json::json!({"ok":false,"code":"GLOBAL_SERVICE_UNAVAILABLE","incomplete":true,"message":message})
                );
                return Err(ExitCode::FAILURE);
            }
        };
        if opts.subcommand == Subcommand::Todo
            && !admin_ops::ensure_daemon_with_cache(&opts.project_root, opts.cache_dir.as_deref())
        {
            println!(
                "{}",
                serde_json::json!({"ok":false,"code":"GLOBAL_SERVICE_UNAVAILABLE","incomplete":true,"message":"全局服务未能启动。"})
            );
            return Err(ExitCode::FAILURE);
        }
    }
    Ok(opts)
}

pub(crate) fn run_status_cmd(socket_path: &str, json_output: bool) -> ExitCode {
    let req = format!(
        r#"{{"id":{},"method":"health"}}"#,
        escape_json_string(&make_request_id("status"))
    );
    let raw = match send_ndjson_request(socket_path, &req) {
        Ok(r) => r,
        Err(e) => {
            if json_output {
                println!(
                    r#"{{"ok":false,"error":{{"code":"OFFLINE","message":{}}}}}"#,
                    escape_json_string(&e)
                );
            } else {
                eprintln!("OFFLINE ({})", e);
            }
            return ExitCode::from(1);
        }
    };
    if json_output {
        println!("{}", raw);
        return ExitCode::SUCCESS;
    }
    if let Ok(v) = parse_json(&raw) {
        if let Some(r) = v.get("result") {
            let pid = r.get("pid").and_then(|x| x.as_u64()).unwrap_or(0);
            let hash = r.get("projectHash").and_then(|x| x.as_str()).unwrap_or("-");
            let errs = r
                .get("summary")
                .and_then(|s| s.get("errorCount"))
                .and_then(|n| n.as_u64())
                .unwrap_or(0);
            let warns = r
                .get("summary")
                .and_then(|s| s.get("warningCount"))
                .and_then(|n| n.as_u64())
                .unwrap_or(0);
            let lint_st = r
                .get("engines")
                .and_then(|e| e.get("lint"))
                .and_then(|l| l.get("status"))
                .and_then(|s| s.as_str())
                .unwrap_or("unknown");
            let ts_name = r
                .get("engines")
                .and_then(|e| e.get("typecheck"))
                .and_then(|t| t.get("name"))
                .and_then(|s| s.as_str())
                .unwrap_or("ts7");
            let ts_st = r
                .get("engines")
                .and_then(|e| e.get("typecheck"))
                .and_then(|t| t.get("status"))
                .and_then(|s| s.as_str())
                .unwrap_or("unknown");
            println!(
                "OK pid={} hash={} lint=oxlint({}) typecheck={}({}) errors={} warnings={}",
                pid, hash, lint_st, ts_name, ts_st, errs, warns
            );
            return ExitCode::SUCCESS;
        }
    }
    println!("{}", raw);
    ExitCode::SUCCESS
}

pub(crate) fn daemon(opts: &CliOptions) -> ExitCode {
    let action = opts.files.first().map(String::as_str).unwrap_or("");
    let run = || admin_ops::run_daemon(&opts.project_root, &opts.files, opts.cache_dir.as_deref());
    let result = if matches!(action, "start" | "stop") {
        shadow_core::history::tracked(
            "cli",
            if action == "start" {
                "启动守护进程"
            } else {
                "停止守护进程"
            },
            &opts.project_root,
            "",
            run,
        )
    } else {
        run()
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("[shadow-check daemon] {}", e);
            ExitCode::from(1)
        }
    }
}

pub(crate) fn ui(opts: &CliOptions) -> ExitCode {
    match admin_ops::run_ui(
        env::args()
            .any(|arg| arg == "--project" || arg.starts_with("--project="))
            .then_some(opts.project_root.as_str()),
        &opts.files,
    ) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("[shadow-check ui] {}", e);
            ExitCode::from(1)
        }
    }
}

pub(crate) fn doctor(opts: &CliOptions) -> ExitCode {
    match admin_ops::run_doctor(
        &opts.project_root,
        opts.json_output,
        opts.cache_dir.as_deref(),
    ) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("[shadow-check doctor] {}", e);
            ExitCode::from(1)
        }
    }
}

pub(crate) fn ports(opts: &CliOptions) -> ExitCode {
    if !shadow_core::workspace::workspace_plugin_enabled(
        std::path::Path::new(&opts.project_root),
        "port-radar",
    ) {
        return plugin_disabled("port-radar", opts.json_output);
    }
    match admin_ops::run_ports(&opts.project_root, &opts.files, opts.json_output) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => native_failure(&e, opts.json_output),
    }
}

pub(crate) fn worktrees(opts: &CliOptions) -> ExitCode {
    match admin_ops::run_worktrees(&opts.project_root) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("[shadow-check worktrees] {}", e);
            ExitCode::from(1)
        }
    }
}

pub(crate) fn telemetry(opts: &CliOptions) -> ExitCode {
    let ep = resolve_workspace_endpoint(&opts.project_root, opts.cache_dir.as_deref());
    let req = format!(
        r#"{{"id":{},"method":"get_telemetry","params":{{}}}}"#,
        escape_json_string(&make_request_id("tel"))
    );
    run_simple_compact_cmd(&ep.socket_path, &req, true, opts.strict)
}

pub(crate) fn plugins(opts: &CliOptions) -> ExitCode {
    let ep = resolve_workspace_endpoint(&opts.project_root, opts.cache_dir.as_deref());
    let req = format!(
        r#"{{"id":{},"method":"list_sources","params":{{"caller":{}}}}}"#,
        escape_json_string(&make_request_id("plg")),
        escape_json_string(&opts.caller)
    );
    run_simple_compact_cmd(&ep.socket_path, &req, opts.json_output, opts.strict)
}

#[cfg(test)]
pub(crate) mod test_workspace {
    use std::{
        env, fs,
        path::PathBuf,
        time::{SystemTime, UNIX_EPOCH},
    };

    pub struct TempDir(pub PathBuf);

    impl TempDir {
        pub fn new(name: &str) -> Self {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = env::temp_dir().join(format!("loom-{name}-{}-{stamp}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}
