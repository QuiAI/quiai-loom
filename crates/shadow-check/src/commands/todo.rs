use crate::cli::CliOptions;
use crate::rpc::{make_request_id, run_confirmed_write, run_simple_compact_cmd};
use shadow_core::ipc::send_ndjson_request;
use shadow_core::json::escape_json_string;
use std::process::ExitCode;

pub(crate) fn todo(opts: &CliOptions, socket_path: &str) -> ExitCode {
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
