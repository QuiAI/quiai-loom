//! CLI error presentation and exit policies.

use std::env;
use std::process::ExitCode;

pub(crate) fn argument_error(message: String) -> ExitCode {
    if env::args().any(|arg| arg == "--json") {
        println!(
            "{}",
            serde_json::json!({
                "ok": false,
                "status": "error",
                "code": "INVALID_ARGUMENT",
                "incomplete": true,
                "message": message
            })
        );
    } else {
        eprintln!("shadow-check: {message}");
    }
    ExitCode::from(2)
}

pub(crate) fn native_failure(message: &str, json_output: bool) -> ExitCode {
    let code = [
        "PLUGIN_CIRCUIT_OPEN",
        "GIT_WORKTREE_REQUIRED",
        "PLUGIN_TIMEOUT",
        "PLUGIN_BUSY",
        "PLUGIN_STORAGE_ERROR",
        "PLUGIN_STORAGE_UNSAFE",
        "PLUGIN_DISABLED",
    ]
    .into_iter()
    .find(|code| message.contains(code))
    .unwrap_or("PLUGIN_CALL_FAILED");
    if json_output {
        println!(
            "{}",
            serde_json::json!({
                "ok": false,
                "status": "error",
                "incomplete": true,
                "code": code,
                "error": message
            })
        );
    }
    eprintln!("[shadow-check] {message}");
    ExitCode::FAILURE
}

pub(crate) fn plugin_disabled(id: &str, json_output: bool) -> ExitCode {
    let message = format!("Workspace plugin {id} is disabled or its settings are unavailable");
    if json_output {
        println!(
            "{}",
            serde_json::json!({
                "ok": false,
                "status": "error",
                "error": {
                    "code": "PLUGIN_DISABLED",
                    "message": message,
                    "incomplete": true
                }
            })
        );
    }
    eprintln!("[shadow-check] {message}");
    ExitCode::from(1)
}

pub(crate) fn diagnostic_failure(json: bool, code: &str, message: &str) -> ExitCode {
    if json {
        println!(
            "{}",
            serde_json::json!({
                "ok": false,
                "status": "error",
                "incomplete": true,
                "code": code,
                "message": message
            })
        );
    }
    eprintln!("[shadow-check] {message}");
    ExitCode::FAILURE
}

pub(crate) fn handle_unreachable(strict: bool, err: &str) -> ExitCode {
    if strict {
        eprintln!("[shadow-check] Daemon unavailable: {}", err);
        ExitCode::from(1)
    } else {
        eprintln!("[shadow-check] Daemon offline — skipped diagnostics (run `shadow-check daemon start` or open Quiteer Loom)");
        ExitCode::SUCCESS
    }
}
