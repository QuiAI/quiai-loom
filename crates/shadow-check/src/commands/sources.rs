use crate::cli::CliOptions;
use crate::output::argument_error;
use crate::rpc::{
    make_request_id, run_compact_response, run_confirmed_write, run_simple_compact_cmd,
};
use shadow_core::ipc::{send_ndjson_request, send_ndjson_request_with_timeout};
use shadow_core::json::escape_json_string;
use std::process::ExitCode;

pub(crate) fn task(opts: &CliOptions, socket_path: &str) -> ExitCode {
    if let Some(task_id) = opts.files.first() {
        let req = format!(
            r#"{{"id":{},"method":"read_live_source","params":{{"query":{},"taskLookup":true,"caller":{}}}}}"#,
            escape_json_string(&make_request_id("task")),
            escape_json_string(task_id),
            escape_json_string(&opts.caller)
        );
        run_compact_response(
            send_ndjson_request_with_timeout(socket_path, &req, 305_000),
            opts.json_output,
            true,
        )
    } else {
        let req = format!(
            r#"{{"id":{},"method":"list_sources","params":{{"caller":{}}}}}"#,
            escape_json_string(&make_request_id("tasks")),
            escape_json_string(&opts.caller)
        );
        run_simple_compact_cmd(socket_path, &req, opts.json_output, opts.strict)
    }
}

pub(crate) fn sources(opts: &CliOptions, socket_path: &str) -> ExitCode {
    let first = opts.files.first().map(|s| s.as_str());
    if first == Some("add") {
        let kind = opts
            .files
            .get(1)
            .map(|s| s.as_str())
            .unwrap_or("feishu-table");
        let alias = opts
            .files
            .get(2)
            .map(|s| s.as_str())
            .unwrap_or("feishu-default");
        let url = opts.files.get(3).map(|s| s.as_str()).unwrap_or("");
        let ver = opts.files.get(4).map(|s| s.as_str()).unwrap_or("v1.0.0");
        if url.is_empty() {
            eprintln!("Usage: shadow-check sources add <feishu-table|lanhu|mastergo|api-doc|scenario> <alias> <url> [version] [purpose]");
            return ExitCode::from(1);
        }
        let plugin_id = match kind {
            "lanhu" => "quiteer-plugin-lanhu",
            "mastergo" => "quiteer-plugin-mastergo",
            "feishu-table" => "quiteer-plugin-feishu-tables",
            "api-doc" | "scenario" => "builtin-document",
            _ => {
                eprintln!("Unknown source kind: {}", kind);
                return ExitCode::from(1);
            }
        };
        let req = format!(
            r#"{{"id":{},"method":"save_source","params":{{"alias":{},"label":{},"kind":{},"pluginId":{},"url":{},"releaseVersion":{},"purpose":{}}}}}"#,
            escape_json_string(&make_request_id("srcadd")),
            escape_json_string(alias),
            escape_json_string(alias),
            escape_json_string(kind),
            escape_json_string(plugin_id),
            escape_json_string(url),
            escape_json_string(ver),
            escape_json_string(opts.files.get(5).map(String::as_str).unwrap_or(""))
        );
        return run_confirmed_write(
            send_ndjson_request(socket_path, &req),
            opts.json_output,
            "Source registration",
            "WRITE_UNCONFIRMED",
        );
    }
    if first == Some("login") {
        let [_, alias, action] = opts.files.as_slice() else {
            eprintln!("Usage: shadow-check sources login <alias> <start|finish|status|forget>");
            return ExitCode::from(1);
        };
        let req = format!(
            r#"{{"id":{},"method":"document_login","params":{{"alias":{},"action":{}}}}}"#,
            escape_json_string(&make_request_id("source-login")),
            escape_json_string(alias),
            escape_json_string(action)
        );
        return run_compact_response(
            send_ndjson_request_with_timeout(socket_path, &req, 60_000),
            opts.json_output,
            true,
        );
    }
    if first == Some("catalog") {
        let [_, alias, action, rest @ ..] = opts.files.as_slice() else {
            eprintln!("Usage: shadow-check sources catalog <alias> <get|sync|select|pull|refresh|enqueue|enqueue-refresh|retry-failed|confirm-blank|cancel|page|schedule> [urls... | minutes | off]");
            return ExitCode::from(1);
        };
        let schedule = if action == "schedule" {
            match rest {
                [value] if value == "off" => serde_json::json!({"enabled": false, "minutes": 10}),
                [value] => match value.parse::<u64>() {
                    Ok(minutes) if minutes >= 10 => {
                        serde_json::json!({"enabled": true, "minutes": minutes})
                    }
                    _ => {
                        return argument_error("定时拉取间隔最低 10 分钟，请输入整数分钟。".into())
                    }
                },
                _ => return argument_error("请指定定时拉取间隔或 off。".into()),
            }
        } else {
            serde_json::Value::Null
        };
        let urls_json = format!(
            "[{}]",
            rest.iter()
                .map(|u| escape_json_string(u))
                .collect::<Vec<_>>()
                .join(",")
        );
        let page_url = rest
            .first()
            .map(|url| escape_json_string(url))
            .unwrap_or_else(|| "null".into());
        let timeout = if matches!(action.as_str(), "pull" | "refresh") {
            1_800_000
        } else {
            305_000
        };
        let req = format!(
            r#"{{"id":{},"method":"lanhu_catalog","params":{{"alias":{},"action":{},"selectedUrls":{},"pageUrl":{},"schedule":{}}}}}"#,
            escape_json_string(&make_request_id("lanhu-catalog")),
            escape_json_string(alias),
            escape_json_string(action),
            urls_json,
            page_url,
            schedule
        );
        return run_compact_response(
            send_ndjson_request_with_timeout(socket_path, &req, timeout),
            opts.json_output,
            true,
        );
    }
    if first == Some("rm") || first == Some("delete") {
        let Some(alias) = opts.files.get(1) else {
            eprintln!("Usage: shadow-check sources rm <alias>");
            return ExitCode::from(1);
        };
        let req = format!(
            r#"{{"id":{},"method":"delete_source","params":{{"alias":{}}}}}"#,
            escape_json_string(&make_request_id("srcrm")),
            escape_json_string(alias)
        );
        return run_confirmed_write(
            send_ndjson_request(socket_path, &req),
            opts.json_output,
            "Source removal",
            "WRITE_UNCONFIRMED",
        );
    }
    let req = format!(
        r#"{{"id":{},"method":"list_sources","params":{{"caller":{}}}}}"#,
        escape_json_string(&make_request_id("sources")),
        escape_json_string(&opts.caller)
    );
    run_simple_compact_cmd(socket_path, &req, opts.json_output, opts.strict)
}

pub(crate) fn pull(opts: &CliOptions, socket_path: &str) -> ExitCode {
    let Some(query) = opts.files.first() else {
        eprintln!("Usage: shadow-check pull <alias-or-keyword>");
        return ExitCode::from(1);
    };
    let req = format!(
        r#"{{"id":{},"method":"read_live_source","params":{{"query":{},"refresh":{},"caller":{}}}}}"#,
        escape_json_string(&make_request_id("pull")),
        escape_json_string(query),
        opts.fresh_lint,
        escape_json_string(&opts.caller)
    );
    run_compact_response(
        send_ndjson_request_with_timeout(socket_path, &req, 305_000),
        opts.json_output,
        true,
    )
}
