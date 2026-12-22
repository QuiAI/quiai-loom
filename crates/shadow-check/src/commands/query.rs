use crate::cli::CliOptions;
use crate::rpc::{make_request_id, run_required_query, run_simple_compact_cmd};
use shadow_core::ipc::send_ndjson_request_with_timeout;
use shadow_core::json::escape_json_string;
use std::process::ExitCode;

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
