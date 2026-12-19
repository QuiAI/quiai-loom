use crate::cli::CliOptions;
use crate::hooks::{
    extract_files_from_hook_payload, hook_event_name, is_antigravity_agent, read_stdin_if_piped,
};
use crate::output::{diagnostic_failure, handle_unreachable};
use crate::rpc::{
    build_get_diagnostics_req, build_trigger_lint_req, make_request_id, run_required_query,
    run_simple_compact_cmd,
};
use shadow_core::ipc::{send_ndjson_request, send_ndjson_request_with_timeout};
use shadow_core::json::{escape_json_string, parse_json, JsonValue};
use std::{collections::HashSet, process::ExitCode};

pub(crate) fn impact(opts: &CliOptions, socket_path: &str) -> ExitCode {
    let Some(file) = opts.files.first() else {
        eprintln!("Usage: shadow-check impact <file>");
        return ExitCode::from(1);
    };
    let req = format!(
        r#"{{"id":{},"method":"get_file_impact","params":{{"file":{},"caller":{}}}}}"#,
        escape_json_string(&make_request_id("impact")),
        escape_json_string(file),
        escape_json_string(&opts.caller)
    );
    run_required_query(
        send_ndjson_request_with_timeout(socket_path, &req, 20_000),
        opts.json_output,
        "无法查询文件影响范围",
    )
}

pub(crate) fn ipc_check(opts: &CliOptions, socket_path: &str) -> ExitCode {
    let req = format!(
        r#"{{"id":{},"method":"check_ipc_bridge","params":{{"caller":{}}}}}"#,
        escape_json_string(&make_request_id("ipc")),
        escape_json_string(&opts.caller)
    );
    run_simple_compact_cmd(socket_path, &req, opts.json_output, opts.strict)
}

pub(crate) fn run(opts: CliOptions, socket_path: &str) -> ExitCode {
    let raw_stdin = read_stdin_if_piped();
    // Antigravity PostToolUse hooks must print a JSON object and keep the tool result intact.
    let antigravity_post = opts.fresh_lint
        && !opts.json_output
        && is_antigravity_agent(&opts.caller)
        && hook_event_name(&raw_stdin).as_deref() == Some("PostToolUse");
    let code = run_with_stdin(opts, socket_path, raw_stdin);
    if antigravity_post {
        println!("{{}}");
        ExitCode::SUCCESS
    } else {
        code
    }
}

fn run_with_stdin(opts: CliOptions, socket_path: &str, raw_stdin: String) -> ExitCode {
    let effective_caller = if opts.caller == "hook-cli" && raw_stdin.contains("apply_patch") {
        "codex".to_string()
    } else {
        opts.caller.clone()
    };
    let stdin_files = extract_files_from_hook_payload(&raw_stdin);

    let mut target_files = Vec::new();
    let mut seen = HashSet::new();
    for f in opts.files.into_iter().chain(stdin_files) {
        if seen.insert(f.clone()) {
            target_files.push(f);
        }
    }

    let mut lint_failure = None;
    if opts.fresh_lint && !target_files.is_empty() {
        let lint_req = build_trigger_lint_req(&target_files, &effective_caller);
        // The lint engine itself can take up to 30s. Leave room for IPC and journal writes.
        let raw = match send_ndjson_request_with_timeout(socket_path, &lint_req, 35_000) {
            Ok(raw) => raw,
            Err(err) if !opts.json_output && !opts.strict => {
                return handle_unreachable(false, &err)
            }
            Err(err) => return diagnostic_failure(opts.json_output, "IPC_UNAVAILABLE", &err),
        };
        lint_failure = match parse_json(&raw) {
            Ok(reply) if reply.get("ok").and_then(JsonValue::as_bool) == Some(true) => reply
                .get("result")
                .and_then(|r| r.get("lintFailure"))
                .and_then(JsonValue::as_str)
                .map(str::to_owned),
            Ok(reply) => Some(
                reply
                    .get("error")
                    .and_then(|e| e.get("message"))
                    .and_then(JsonValue::as_str)
                    .unwrap_or("lint request failed")
                    .to_owned(),
            ),
            Err(err) => Some(format!("invalid lint response: {err}")),
        };
    }

    let diag_req = build_get_diagnostics_req(
        &target_files,
        &effective_caller,
        opts.fresh_lint,
        lint_failure.as_deref(),
    );
    let raw_resp = match if opts.fresh_lint {
        send_ndjson_request_with_timeout(socket_path, &diag_req, 20_000)
    } else {
        send_ndjson_request(socket_path, &diag_req)
    } {
        Ok(resp) => resp,
        Err(err) if !opts.json_output && !opts.strict => return handle_unreachable(false, &err),
        Err(err) => return diagnostic_failure(opts.json_output, "IPC_UNAVAILABLE", &err),
    };

    let parsed = match parse_json(&raw_resp) {
        Ok(v) => v,
        Err(err) => {
            return diagnostic_failure(opts.json_output, "INVALID_RESPONSE", &err.to_string());
        }
    };

    if parsed.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        let msg = parsed
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .unwrap_or("Unknown daemon error");
        let code = parsed
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str)
            .unwrap_or("DAEMON_ERROR");
        return diagnostic_failure(opts.json_output, code, msg);
    }

    let result = parsed.get("result");
    if opts.json_output {
        if let Some(code) = result
            .and_then(|r| r.get("code"))
            .and_then(JsonValue::as_str)
        {
            let mut envelope: serde_json::Value =
                serde_json::from_str(&raw_resp).unwrap_or_default();
            envelope["ok"] = false.into();
            envelope["incomplete"] = true.into();
            envelope["code"] = code.into();
            println!("{envelope}");
        } else {
            println!("{raw_resp}");
        }
    }
    let diag_count = result
        .and_then(|r| r.get("diagnostics"))
        .and_then(|d| d.as_array())
        .map(|a| a.len())
        .unwrap_or(0);

    if !opts.json_output && diag_count > 0 {
        if let Some(text) = result
            .and_then(|r| r.get("compactText"))
            .and_then(|t| t.as_str())
        {
            if !text.is_empty() && text != "OK: 0 diagnostics" {
                eprintln!("{}", text);
            }
        }
    }

    if let Some(detail) = result
        .and_then(|r| r.get("lintFailure"))
        .and_then(JsonValue::as_str)
    {
        if opts.json_output || diag_count == 0 {
            eprintln!("[shadow-check] Lint incomplete: {detail}");
        }
    }
    let (code, warning) = check_outcome(result, opts.fresh_lint, opts.strict, opts.error_exit_code);
    if let Some(warning) = warning {
        eprintln!("[shadow-check] {}", warning);
    }
    ExitCode::from(code)
}

fn check_outcome(
    result: Option<&JsonValue>,
    fresh: bool,
    strict: bool,
    diagnostic_exit: u8,
) -> (u8, Option<String>) {
    let mut errors = result
        .and_then(|r| r.get("summary"))
        .and_then(|s| s.get("errorCount"))
        .and_then(|n| n.as_u64())
        .unwrap_or(0);
    let freshness = result.and_then(|r| r.get("typecheckFreshness"));
    let incomplete = result
        .and_then(|r| r.get("incomplete"))
        .and_then(JsonValue::as_bool)
        == Some(true);
    let warning = if fresh || (incomplete && freshness.is_some()) {
        fresh_warning(freshness)
    } else {
        None
    };
    if incomplete {
        return (1, warning);
    }
    if warning.is_some() {
        if strict {
            return (1, warning);
        }
        // Preserve cached diagnostics in JSON without blocking a Hook on
        // stale type errors. Old daemons still use their legacy count.
        if let Some(lint_errors) = freshness
            .and_then(|f| f.get("lintErrorCount"))
            .and_then(|n| n.as_u64())
        {
            errors = lint_errors;
        }
    }
    if fresh
        && strict
        && result
            .and_then(|r| r.get("lintFailure"))
            .and_then(JsonValue::as_str)
            .is_some()
    {
        return (1, warning);
    }
    (if errors > 0 { diagnostic_exit } else { 0 }, warning)
}

fn fresh_warning(freshness: Option<&JsonValue>) -> Option<String> {
    let status = freshness
        .and_then(|f| f.get("status"))
        .and_then(|s| s.as_str())
        .unwrap_or("unverified");
    if matches!(status, "complete" | "not_applicable") {
        return None;
    }
    let detail = freshness
        .and_then(|f| f.get("detail"))
        .and_then(|d| d.as_str())
        .unwrap_or("The daemon did not confirm a TypeScript watch cycle covering the save");
    let files = freshness
        .and_then(|f| f.get("files"))
        .and_then(|f| f.as_array())
        .map(|files| {
            files
                .iter()
                .filter_map(|f| f.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();
    let suffix = if files.is_empty() {
        String::new()
    } else {
        format!(": {}", files)
    };
    Some(format!(
        "Typecheck incomplete ({}): {}{}",
        status, detail, suffix
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cached_checker_failure_is_never_a_clean_check() {
        let result = parse_json(r#"{"summary":{"errorCount":0},"typecheckFreshness":{"status":"checker_exited","detail":"OOM"},"incomplete":true}"#).unwrap();
        let (exit, warning) = check_outcome(Some(&result), false, true, 2);
        assert_eq!(exit, 1);
        assert!(warning.unwrap().contains("checker_exited"));
    }

    #[test]
    fn strict_fresh_fails_if_only_lint_is_unavailable() {
        let failed = parse_json(r#"{"lintFailure":"spawn oxlint ENOENT","summary":{"errorCount":0},"typecheckFreshness":{"status":"complete"}}"#).unwrap();
        assert_eq!(check_outcome(Some(&failed), true, true, 2).0, 1);
        assert_eq!(check_outcome(Some(&failed), true, false, 2).0, 0);
        let req = build_get_diagnostics_req(
            &["alpha.ts".into()],
            "hook-cli",
            true,
            Some("missing \"oxlint\""),
        );
        let parsed = parse_json(&req).unwrap();
        assert_eq!(
            parsed
                .get("params")
                .unwrap()
                .get("lintFailure")
                .unwrap()
                .as_str(),
            Some("missing \"oxlint\"")
        );
    }

    #[test]
    fn reports_incomplete_freshness_and_accepts_complete_checks() {
        for status in ["not_covered", "timeout", "checker_exited"] {
            let f = parse_json(&format!(
                r#"{{"status":"{}","detail":"fixture","files":["src/one.ts"]}}"#,
                status
            ))
            .unwrap();
            let warning = fresh_warning(Some(&f)).unwrap();
            assert!(warning.contains(status));
            assert!(warning.contains("src/one.ts"));
        }
        assert!(fresh_warning(None).unwrap().contains("unverified"));
        for status in ["complete", "not_applicable"] {
            let f = parse_json(&format!(r#"{{"status":"{}"}}"#, status)).unwrap();
            assert_eq!(fresh_warning(Some(&f)), None);
        }
    }

    #[test]
    fn fresh_exit_policy_retains_real_errors_and_fails_open_on_incomplete_hooks() {
        let bad = parse_json(
            r#"{"summary":{"errorCount":1},"typecheckFreshness":{"status":"complete"}}"#,
        )
        .unwrap();
        let clean = parse_json(
            r#"{"summary":{"errorCount":0},"typecheckFreshness":{"status":"complete"}}"#,
        )
        .unwrap();
        let stale = parse_json(r#"{"summary":{"errorCount":1},"typecheckFreshness":{"status":"timeout","lintErrorCount":0}}"#).unwrap();
        let lint = parse_json(r#"{"summary":{"errorCount":1},"typecheckFreshness":{"status":"timeout","lintErrorCount":1}}"#).unwrap();
        let legacy = parse_json(r#"{"summary":{"errorCount":0}}"#).unwrap();
        assert_eq!(check_outcome(Some(&bad), true, true, 2), (2, None));
        assert_eq!(check_outcome(Some(&clean), true, true, 2), (0, None));
        assert_eq!(check_outcome(Some(&stale), true, false, 2).0, 0);
        assert_eq!(check_outcome(Some(&stale), true, true, 2).0, 1);
        assert_eq!(check_outcome(Some(&lint), true, false, 3).0, 3);
        assert_eq!(check_outcome(Some(&stale), false, true, 2), (2, None));
        assert_eq!(check_outcome(Some(&legacy), true, false, 2).0, 0);
        assert_eq!(check_outcome(Some(&legacy), true, true, 2).0, 1);
    }
}
