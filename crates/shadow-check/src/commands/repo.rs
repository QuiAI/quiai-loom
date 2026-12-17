use crate::cli::CliOptions;
use crate::output::{native_failure, plugin_disabled};
use crate::rpc::{
    make_request_id, run_compact_response, run_confirmed_write, run_required_query,
    run_simple_compact_cmd,
};
use crate::{admin_ops, repo_map};
use shadow_core::ipc::{send_ndjson_request, send_ndjson_request_with_timeout};
use shadow_core::json::escape_json_string;
use shadow_core::workspace::resolve_workspace_endpoint;
use std::process::ExitCode;

pub(crate) fn map(opts: &CliOptions) -> ExitCode {
    let out = match repo_map::generate_repo_map(
        &opts.project_root,
        &opts.focus,
        opts.budget,
        opts.max_depth,
    ) {
        Ok(map) => map,
        Err(message) => {
            if opts.json_output {
                println!(
                    "{}",
                    serde_json::json!({
                        "ok": false, "incomplete": true, "code": "INVALID_PROJECT_ROOT", "error": message
                    })
                );
            } else {
                eprintln!("{message}");
            }
            return ExitCode::FAILURE;
        }
    };
    if opts.json_output {
        println!(
            r#"{{"ok":true,"compactText":{}}}"#,
            escape_json_string(&out)
        );
    } else {
        println!("{}", out);
    }
    ExitCode::SUCCESS
}

pub(crate) fn skim(opts: &CliOptions) -> ExitCode {
    let Some(target) = opts.files.first() else {
        eprintln!("Usage: shadow-check skim <file> [--project <dir>]");
        return ExitCode::from(1);
    };
    match repo_map::skim_file_skeleton(&opts.project_root, target) {
        Ok(out) => {
            if opts.json_output {
                println!(
                    r#"{{"ok":true,"compactText":{}}}"#,
                    escape_json_string(&out)
                );
            } else {
                println!("{}", out);
            }
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("[shadow-check] {}", err);
            ExitCode::from(1)
        }
    }
}

pub(crate) fn release_notes(opts: &CliOptions) -> ExitCode {
    let ep = resolve_workspace_endpoint(&opts.project_root, opts.cache_dir.as_deref());
    let base_part = opts
        .files
        .first()
        .map(|b| format!(r#","baseRef":{}"#, escape_json_string(b)))
        .unwrap_or_default();
    let req = format!(
        r#"{{"id":{},"method":"generate_release_notes","params":{{"caller":{}{}}}}}"#,
        escape_json_string(&make_request_id("cmd")),
        escape_json_string(&opts.caller),
        base_part
    );
    run_compact_response(
        send_ndjson_request(&ep.socket_path, &req),
        opts.json_output,
        true,
    )
}

pub(crate) fn locks(opts: &CliOptions) -> ExitCode {
    let ep = resolve_workspace_endpoint(&opts.project_root, opts.cache_dir.as_deref());
    let first = opts.files.first().map(|s| s.as_str());
    if first == Some("unlock") {
        let file_arg = opts.files.get(1);
        let params = match file_arg {
            Some(f) => format!(r#"{{"file":{}}}"#, escape_json_string(f)),
            None => r#"{"all":true}"#.to_string(),
        };
        let req = format!(
            r#"{{"id":{},"method":"release_file_locks","params":{}}}"#,
            escape_json_string(&make_request_id("unlock")),
            params
        );
        return run_confirmed_write(
            send_ndjson_request(&ep.socket_path, &req),
            opts.json_output,
            "File unlock",
            "WRITE_UNCONFIRMED",
        );
    }
    let req = format!(
        r#"{{"id":{},"method":"list_file_locks","params":{{}}}}"#,
        escape_json_string(&make_request_id("locks"))
    );
    run_simple_compact_cmd(&ep.socket_path, &req, opts.json_output, opts.strict)
}

pub(crate) fn overlaps(opts: &CliOptions) -> ExitCode {
    let ep = resolve_workspace_endpoint(&opts.project_root, opts.cache_dir.as_deref());
    let req = format!(
        r#"{{"id":{},"method":"scan_branch_overlaps","params":{{}}}}"#,
        escape_json_string(&make_request_id("overlaps"))
    );
    let response = send_ndjson_request_with_timeout(&ep.socket_path, &req, 31_000);
    if let Ok(raw) = &response {
        if let Ok(mut reply) = serde_json::from_str::<serde_json::Value>(raw) {
            if reply["result"]["incomplete"] == true {
                if opts.json_output {
                    reply["ok"] = false.into();
                    reply["incomplete"] = true.into();
                    reply["code"] = "GIT_SCAN_INCOMPLETE".into();
                    println!("{}", reply);
                } else {
                    eprintln!(
                        "GIT_SCAN_INCOMPLETE: {}",
                        reply["result"]["compactText"]
                            .as_str()
                            .unwrap_or("工作树扫描不完整")
                    );
                }
                return ExitCode::FAILURE;
            }
        }
    }
    run_required_query(response, opts.json_output, "无法扫描工作树重叠")
}

pub(crate) fn snapshot(opts: &CliOptions, socket_path: &str) -> ExitCode {
    if !shadow_core::workspace::workspace_plugin_enabled(
        std::path::Path::new(&opts.project_root),
        "git-safety",
    ) {
        return plugin_disabled("git-safety", opts.json_output);
    }
    if opts.files.first().map(|s| s.as_str()) == Some("list") {
        return match admin_ops::run_list_snapshots(&opts.project_root) {
            Ok(()) => ExitCode::SUCCESS,
            Err(e) => native_failure(&e, opts.json_output),
        };
    }
    let label = opts
        .files
        .first()
        .map(|s| s.as_str())
        .unwrap_or("agent-snapshot");
    let req = format!(
        r#"{{"id":{},"method":"create_snapshot","params":{{"label":{},"caller":{}}}}}"#,
        escape_json_string(&make_request_id("snap")),
        escape_json_string(label),
        escape_json_string(&opts.caller)
    );
    run_confirmed_write(
        send_ndjson_request_with_timeout(socket_path, &req, 31_000),
        opts.json_output,
        "Snapshot creation",
        "WRITE_UNCONFIRMED",
    )
}
