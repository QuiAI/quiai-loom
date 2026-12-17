mod admin_ops;
mod cli;
mod commands;
mod config_merge;
mod hooks;
mod output;
mod repo_map;
mod rpc;

use cli::{parse_cli_args, print_agent_help, Subcommand};
use commands::{check, forwarded, hooks_cmd, repo, setup, sources, todo, workspace};
use output::argument_error;
use shadow_core::workspace::resolve_workspace_endpoint;
use std::{env, process::ExitCode};

#[cfg(test)]
use commands::workspace::test_workspace;

fn main() -> ExitCode {
    if let Some(status) = forwarded::early() {
        return status;
    }
    let opts = match parse_cli_args() {
        Ok(opts) => opts,
        Err(message) => return argument_error(message),
    };
    let opts = match workspace::apply_scope(opts) {
        Ok(opts) => opts,
        Err(status) => return status,
    };
    match &opts.subcommand {
        Subcommand::Version => {
            println!("shadow-check {}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        Subcommand::Unknown(name) => {
            eprintln!("未知命令 {}。使用 shadow-check --help 查看命令，或用 shadow-check check <file> 检查文件。", name);
            return ExitCode::from(1);
        }
        Subcommand::Harness => return forwarded::harness(),
        _ => {}
    }
    let Some(opts) = hooks_cmd::managed_hook_options(opts) else {
        return ExitCode::SUCCESS;
    };
    // These commands own scope/endpoint selection or do not use IPC.
    match opts.subcommand {
        Subcommand::SourcePrompt => return hooks_cmd::run_source_prompt(&opts),
        Subcommand::Map => return repo::map(&opts),
        Subcommand::Skim => return repo::skim(&opts),
        Subcommand::ReleaseNotes => return repo::release_notes(&opts),
        Subcommand::Guard => return hooks_cmd::guard(&opts),
        Subcommand::Bootstrap => return hooks_cmd::bootstrap(&opts),
        Subcommand::Locks => return repo::locks(&opts),
        Subcommand::Overlaps => return repo::overlaps(&opts),
        Subcommand::Setup => return setup::setup(&opts),
        Subcommand::Rules => return setup::rules(&opts),
        Subcommand::Daemon => return workspace::daemon(&opts),
        Subcommand::Ui => return workspace::ui(&opts),
        Subcommand::Doctor => return workspace::doctor(&opts),
        Subcommand::Ports => return workspace::ports(&opts),
        Subcommand::Skills => return setup::skills(&opts),
        Subcommand::Worktrees => return workspace::worktrees(&opts),
        Subcommand::Workspaces => return forwarded::workspaces(),
        Subcommand::Feishu | Subcommand::History => return forwarded::history_or_feishu(&opts),
        Subcommand::Telemetry => return workspace::telemetry(&opts),
        Subcommand::Plugins => return workspace::plugins(&opts),
        Subcommand::Help => {
            let mut args = env::args().skip(1);
            let mut command = args.next();
            if command.as_deref() == Some("help") {
                command = args.next();
            }
            print_agent_help(command.as_deref().filter(|s| !s.starts_with('-')));
            return ExitCode::SUCCESS;
        }
        _ => {}
    }

    let endpoint = resolve_workspace_endpoint(&opts.project_root, opts.cache_dir.as_deref());
    let socket_path = &endpoint.socket_path;
    match opts.subcommand {
        Subcommand::Status => workspace::run_status_cmd(socket_path, opts.json_output),
        Subcommand::Impact => check::impact(&opts, socket_path),
        Subcommand::IpcCheck => check::ipc_check(&opts, socket_path),
        Subcommand::Snapshot => repo::snapshot(&opts, socket_path),
        Subcommand::Task => sources::task(&opts, socket_path),
        Subcommand::Sources => sources::sources(&opts, socket_path),
        Subcommand::Pull => sources::pull(&opts, socket_path),
        Subcommand::Todo => todo::todo(&opts, socket_path),
        Subcommand::Context => {
            rpc::run_context_cmd(socket_path, &opts.caller, opts.json_output, opts.strict)
        }
        // The legacy entry point falls back to check after all other dispatches.
        _ => check::run(opts, socket_path),
    }
}
