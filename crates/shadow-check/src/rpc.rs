//! Daemon request builders and response handling.

use crate::output::handle_unreachable;
use shadow_core::ipc::send_ndjson_request;
use shadow_core::json::{escape_json_string, parse_json};
use std::env;
use std::process::ExitCode;
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) fn make_request_id(suffix: &str) -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("rs-{}-{}", nanos, suffix)
}

pub(crate) fn encode_string_array(items: &[String]) -> String {
    let escaped: Vec<String> = items.iter().map(|s| escape_json_string(s)).collect();
    format!("[{}]", escaped.join(","))
}

pub(crate) fn hook_session_id() -> Option<String> {
    ["SHADOW_SESSION_ID", "CODEX_THREAD_ID", "CLAUDE_SESSION_ID"]
        .iter()
        .filter_map(|key| env::var(key).ok())
        .find(|id| !id.is_empty())
}

pub(crate) fn build_trigger_lint_req(files: &[String], caller: &str) -> String {
    let session = hook_session_id()
        .map(|id| format!(r#","sessionId":{}"#, escape_json_string(&id)))
        .unwrap_or_default();
    format!(
        r#"{{"id":{},"method":"trigger_lint","params":{{"files":{},"caller":{}{session}}}}}"#,
        escape_json_string(&make_request_id("lint")),
        encode_string_array(files),
        escape_json_string(caller)
    )
}

pub(crate) fn build_get_diagnostics_req(
    files: &[String],
    caller: &str,
    fresh: bool,
    lint_failure: Option<&str>,
) -> String {
    let id = escape_json_string(&make_request_id("diag"));
    let caller = escape_json_string(caller);
    let targets = if files.is_empty() {
        String::new()
    } else {
        format!(r#","files":{}"#, encode_string_array(files))
    };
    let failure = if fresh && !files.is_empty() {
        let value = lint_failure
            .map(escape_json_string)
            .unwrap_or_else(|| "null".into());
        format!(r#","lintFailure":{value}"#)
    } else {
        String::new()
    };
    format!(
        r#"{{"id":{id},"method":"get_diagnostics","params":{{"includeCompactText":true,"caller":{caller},"fresh":{fresh}{targets}{failure}}}}}"#
    )
}

pub(crate) fn run_context_cmd(
    socket_path: &str,
    caller: &str,
    json_output: bool,
    strict: bool,
) -> ExitCode {
    let req = format!(
        r#"{{"id":{},"method":"get_project_context","params":{{"caller":{}}}}}"#,
        escape_json_string(&make_request_id("ctx")),
        escape_json_string(caller)
    );
    let raw = match send_ndjson_request(socket_path, &req) {
        Ok(r) => r,
        Err(e) => return handle_unreachable(strict, &e),
    };
    if json_output {
        println!("{}", raw);
        return ExitCode::SUCCESS;
    }
    if let Ok(v) = parse_json(&raw) {
        if let Some(text) = v
            .get("result")
            .and_then(|r| r.get("compactText"))
            .and_then(|t| t.as_str())
        {
            println!("{}", text);
            return ExitCode::SUCCESS;
        }
    }
    eprintln!("[shadow-check] Failed to parse project context response");
    ExitCode::from(1)
}

pub(crate) fn run_simple_compact_cmd(
    socket_path: &str,
    req: &str,
    json_output: bool,
    strict: bool,
) -> ExitCode {
    run_compact_response(send_ndjson_request(socket_path, req), json_output, strict)
}

pub(crate) fn run_confirmed_write(
    response: Result<String, String>,
    json_output: bool,
    operation: &str,
    code: &str,
) -> ExitCode {
    match response {
        Ok(raw) => run_compact_response(Ok(raw), json_output, true),
        Err(error) => {
            // A missing reply can also mean the write landed before the connection broke.
            let message = format!("{operation} unconfirmed: {error}. Check daemon status and the current state before retrying.");
            if json_output {
                println!(
                    r#"{{"ok":false,"error":{{"code":{},"message":{}}}}}"#,
                    escape_json_string(code),
                    escape_json_string(&message)
                );
            }
            eprintln!("[shadow-check] {message}");
            ExitCode::from(1)
        }
    }
}

pub(crate) fn run_required_query(
    response: Result<String, String>,
    json_output: bool,
    operation: &str,
) -> ExitCode {
    match response {
        Ok(raw) => run_compact_response(Ok(raw), json_output, true),
        Err(error) => {
            let message = format!("{operation}，守护进程未连接：{error}");
            if json_output {
                println!(
                    r#"{{"ok":false,"error":{{"code":"OFFLINE","message":{}}}}}"#,
                    escape_json_string(&message)
                );
            } else {
                eprintln!("{message}");
            }
            ExitCode::from(1)
        }
    }
}

pub(crate) fn run_compact_response(
    response: Result<String, String>,
    json_output: bool,
    strict: bool,
) -> ExitCode {
    let raw = match response {
        Ok(r) => r,
        Err(e) => return handle_unreachable(strict, &e),
    };
    if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&raw) {
        // Keep partial results readable, but never signal a complete query to scripts.
        if let (true, true, Some(code)) = (
            v["ok"] == true,
            v["result"]["incomplete"] == true,
            v["result"]["code"].as_str(),
        ) {
            if json_output {
                v["code"] = code.into();
                v["incomplete"] = true.into();
                v["ok"] = false.into();
                println!("{}", v);
            } else {
                if let Some(text) = v["result"]["compactText"].as_str() {
                    println!("{}", text);
                }
                eprintln!("[shadow-check] {code}");
            }
            return ExitCode::FAILURE;
        }
        if json_output {
            println!("{}", raw);
        }
        if v.get("ok").and_then(|x| x.as_bool()) != Some(true) {
            let msg = v
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
                .unwrap_or("Daemon error");
            eprintln!("[shadow-check] {}", msg);
            return ExitCode::from(1);
        }
        if json_output {
            return ExitCode::SUCCESS;
        }
        if let Some(text) = v
            .get("result")
            .and_then(|r| r.get("compactText").or_else(|| r.get("markdown")))
            .and_then(|t| t.as_str())
        {
            println!("{}", text);
            return ExitCode::SUCCESS;
        }
    } else {
        eprintln!("[shadow-check] Invalid daemon response");
        return ExitCode::from(1);
    }
    println!("{}", raw);
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_catalog_fails_in_text_and_json_modes() {
        let partial = r#"{"ok":true,"result":{"compactText":"partial","code":"LANHU_CACHE_INCOMPLETE","incomplete":true}}"#;
        for json in [false, true] {
            assert_eq!(
                run_compact_response(Ok(partial.into()), json, true),
                ExitCode::FAILURE
            );
            let page = r#"{"ok":true,"result":{"compactText":"healthy"}}"#;
            assert_eq!(
                run_compact_response(Ok(page.into()), json, true),
                ExitCode::SUCCESS
            );
        }
    }

    #[test]
    fn builds_valid_get_diagnostics_ndjson() {
        let req = build_get_diagnostics_req(&["src/App.vue".to_string()], "codex", false, None);
        let parsed = parse_json(&req).expect("request must be valid json");
        assert_eq!(
            parsed.get("method").and_then(|m| m.as_str()),
            Some("get_diagnostics")
        );
        assert_eq!(
            parsed
                .get("params")
                .and_then(|p| p.get("fresh"))
                .and_then(|v| v.as_bool()),
            Some(false)
        );
    }

    #[test]
    fn builds_fresh_get_diagnostics_ndjson() {
        let req = build_get_diagnostics_req(&[], "hook-cli", true, None);
        let parsed = parse_json(&req).expect("request must be valid json");
        assert_eq!(
            parsed
                .get("params")
                .and_then(|p| p.get("fresh"))
                .and_then(|v| v.as_bool()),
            Some(true)
        );
        assert!(parsed.get("params").and_then(|p| p.get("files")).is_none());
    }
}
