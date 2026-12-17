use crate::admin_ops;
use crate::cli::{
    raw_subcommand, validate_forwarded_options, CliOptions, RawSubcommand, Subcommand,
};
use crate::output::argument_error;
use shadow_core::json::escape_json_string;
use std::{env, process::ExitCode};

pub(crate) fn early() -> Option<ExitCode> {
    let first = env::args().nth(1);
    let raw_command = first.as_deref().and_then(raw_subcommand);
    let global_command = match raw_command.as_ref() {
        Some(RawSubcommand::GlobalSources) => Some("global-sources"),
        Some(RawSubcommand::AllTodos) => Some("all-todos"),
        _ => None,
    };
    if let Some(command) = global_command {
        return Some(
            match admin_ops::run_toolchain_command(
                command,
                &env::args().skip(2).collect::<Vec<_>>(),
            ) {
                Ok(()) => ExitCode::SUCCESS,
                Err(error) => {
                    eprintln!("{error}");
                    ExitCode::FAILURE
                }
            },
        );
    }
    let mut plugin_args = env::args().skip(2);
    let native_plugin = match (plugin_args.next().as_deref(), plugin_args.next().as_deref()) {
        (Some("git-safety"), Some("snapshot" | "locks" | "overlaps" | "guard")) => true,
        (Some("port-radar"), Some("list" | "kill")) => true,
        (Some("port-radar"), Some("ports")) => {
            matches!(plugin_args.next().as_deref(), Some("list" | "kill"))
        }
        _ => false,
    };
    if raw_command == Some(RawSubcommand::Plugin) && !native_plugin {
        if env::args()
            .skip(2)
            .take(3)
            .eq(["lanhu-design", "sources", "catalog"].map(String::from))
        {
            let result = env::current_exe().and_then(|exe| {
                std::process::Command::new(exe)
                    .args(env::args().skip(3))
                    .status()
            });
            return Some(match result {
                Ok(status) => ExitCode::from(status.code().unwrap_or(1) as u8),
                Err(error) => {
                    eprintln!("{error}");
                    ExitCode::FAILURE
                }
            });
        }
        let args: Vec<String> = env::args().skip(2).collect();
        if let [id, group, rest @ ..] = args.as_slice() {
            if matches!(
                (id.as_str(), group.as_str()),
                ("ai-harness", "harness" | "setup") | ("quiteer-plugin-feishu-tables", "feishu")
            ) {
                if let Err(message) = validate_forwarded_options(group, rest) {
                    return Some(argument_error(message));
                }
            }
        }
        return Some(match admin_ops::run_plugin(&args) {
            Ok(status) => ExitCode::from(status),
            Err(message) => {
                println!(
                    "{}",
                    serde_json::json!({
                        "ok": false, "code": "PLUGIN_RUNTIME_UNAVAILABLE", "message": message, "incomplete": true
                    })
                );
                ExitCode::FAILURE
            }
        });
    }
    if raw_command == Some(RawSubcommand::FeishuTasks) {
        let args: Vec<String> = env::args().skip(2).collect();
        return Some(match admin_ops::run_feishu_tasks(&args) {
            Ok(status) => ExitCode::from(status),
            Err(error) => {
                println!(
                    r#"{{"ok":false,"error":{{"code":"FEISHU_TASK_UNAVAILABLE","message":{}}}}}"#,
                    escape_json_string(&error)
                );
                ExitCode::FAILURE
            }
        });
    }
    if let Some(command @ ("fmt" | "build" | "dev")) = first.as_deref() {
        eprintln!("shadow-check {} has been removed.", command);
        return Some(ExitCode::from(1));
    }
    None
}

pub(crate) fn harness() -> ExitCode {
    let mut args: Vec<String> = env::args().skip(2).collect();
    if args.is_empty() {
        args.push("status".to_string());
    }
    if let Ok(exe) = env::current_exe() {
        args.extend(["--sidecar".to_string(), exe.to_string_lossy().into_owned()]);
    }
    match admin_ops::run_toolchain_command("harness", &args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{}", error);
            ExitCode::from(1)
        }
    }
}

pub(crate) fn workspaces() -> ExitCode {
    match admin_ops::run_toolchain_command("workspaces", &env::args().skip(2).collect::<Vec<_>>()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("[shadow-check workspaces] {}", e);
            ExitCode::from(1)
        }
    }
}

pub(crate) fn history_or_feishu(opts: &CliOptions) -> ExitCode {
    let command = if opts.subcommand == Subcommand::Feishu {
        "feishu"
    } else {
        "history"
    };
    match admin_ops::run_toolchain_command(command, &env::args().skip(2).collect::<Vec<_>>()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("[shadow-check {}] {}", command, e);
            ExitCode::from(1)
        }
    }
}
