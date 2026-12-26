use crate::cli::CliOptions;
use crate::rpc::{make_request_id, run_confirmed_write, run_simple_compact_cmd};
use shadow_core::ipc::send_ndjson_request;
use shadow_core::json::escape_json_string;
use std::process::ExitCode;

pub(crate) fn todo(opts: &CliOptions, socket_path: &str) -> ExitCode {
    // The desktop can serve the shared queue even when no project daemon is running.
    // Probe before sending a mutation. Never retry a write on a second endpoint.
    let cache = shadow_core::workspace::resolve_cache_base_dir(opts.cache_dir.as_deref());
    let global = shadow_core::workspace::global_service_root()
        .ok()
        .map(|root| {
            shadow_core::workspace::resolve_workspace_endpoint(&root, opts.cache_dir.as_deref())
        });
    let mut socket_path = socket_path;
    if let Some(ep) = &global {
        let probe = r#"{"id":"todo-scope","method":"health"}"#;
        if let Ok(raw) = send_ndjson_request(&ep.socket_path, probe) {
            let reply = serde_json::from_str::<serde_json::Value>(&raw).unwrap_or_default();
            let health = &reply["result"];
            let expected =
                shadow_core::workspace::resolve_canonical_path(&cache.join(&ep.project_hash));
            if health["scope"] == "global"
                && health["todoScope"] == "global"
                && health["projectHash"] == ep.project_hash
                && health["shadowDir"] == expected
            {
                socket_path = &ep.socket_path;
            } else if socket_path == ep.socket_path {
                let message = "全局待办服务版本或缓存路径不匹配，请重启 Loom 后重试。";
                if opts.json_output {
                    println!(
                        "{}",
                        serde_json::json!({"ok":false,"code":"TODO_SCOPE_MISMATCH","incomplete":true,"message":message})
                    );
                } else {
                    eprintln!("{message}");
                }
                return ExitCode::FAILURE;
            }
        }
    }
    let first = opts.files.first().map(|s| s.as_str());
    if first == Some("rm") || first == Some("delete") {
        let Some(id) = opts.files.get(1) else {
            eprintln!("Usage: shadow-check todo rm <T-01>");
            return ExitCode::from(1);
        };
        let req = format!(
            r#"{{"id":{},"method":"delete_todo","params":{{"id":{}}}}}"#,
            escape_json_string(&make_request_id("todo")),
            escape_json_string(id)
        );
        return run_confirmed_write(
            send_ndjson_request(socket_path, &req),
            opts.json_output,
            "Todo write",
            "TODO_WRITE_UNCONFIRMED",
        );
    }
    if first == Some("done") {
        let Some(id) = opts.files.get(1) else {
            eprintln!("Usage: shadow-check todo done <T-01>");
            return ExitCode::from(1);
        };
        let req = format!(
            r#"{{"id":{},"method":"update_todo_status","params":{{"id":{},"status":"done","caller":{}}}}}"#,
            escape_json_string(&make_request_id("todo")),
            escape_json_string(id),
            escape_json_string(&opts.caller)
        );
        return run_confirmed_write(
            send_ndjson_request(socket_path, &req),
            opts.json_output,
            "Todo write",
            "TODO_WRITE_UNCONFIRMED",
        );
    }
    if first == Some("add") {
        let title = opts
            .files
            .iter()
            .skip(1)
            .cloned()
            .collect::<Vec<_>>()
            .join(" ");
        if title.is_empty() {
            eprintln!("Usage: shadow-check todo add <title>");
            return ExitCode::from(1);
        }
        let req = format!(
            r#"{{"id":{},"method":"add_todo","params":{{"title":{}}}}}"#,
            escape_json_string(&make_request_id("todo")),
            escape_json_string(&title)
        );
        return run_confirmed_write(
            send_ndjson_request(socket_path, &req),
            opts.json_output,
            "Todo write",
            "TODO_WRITE_UNCONFIRMED",
        );
    }
    let req = format!(
        r#"{{"id":{},"method":"list_todos","params":{{"status":"all","caller":{}}}}}"#,
        escape_json_string(&make_request_id("todo")),
        escape_json_string(&opts.caller)
    );
    run_simple_compact_cmd(socket_path, &req, opts.json_output, opts.strict)
}
