use crate::admin_ops;
use crate::cli::CliOptions;
use crate::output::native_failure;
use std::process::ExitCode;

pub(crate) fn setup(opts: &CliOptions) -> ExitCode {
    match shadow_core::history::tracked("cli", "配置 AI 工具", &opts.project_root, "", || {
        admin_ops::run_setup(
            &opts.project_root,
            &opts.files,
            opts.json_output,
            opts.cache_dir.as_deref(),
        )
    }) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("[shadow-check setup] {}", e);
            ExitCode::from(1)
        }
    }
}

pub(crate) fn rules(opts: &CliOptions) -> ExitCode {
    let action = opts.files.first().map(String::as_str).unwrap_or("");
    let run = || admin_ops::run_rules(&opts.project_root, &opts.files, opts.json_output);
    let result = if action == "sync" {
        shadow_core::history::tracked("cli", "同步项目规则", &opts.project_root, "", run)
    } else {
        run()
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("[shadow-check rules] {}", e);
            ExitCode::from(1)
        }
    }
}

pub(crate) fn skills(opts: &CliOptions) -> ExitCode {
    let action = opts.files.first().map(String::as_str).unwrap_or("");
    let run = || admin_ops::run_skills(&opts.project_root, &opts.files);
    let result = match action {
        "install" => {
            shadow_core::history::tracked("cli", "安装 Skill", &opts.project_root, "", run)
        }
        "uninstall" => {
            shadow_core::history::tracked("cli", "卸载 Skill", &opts.project_root, "", run)
        }
        _ => run(),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => native_failure(&e, opts.json_output),
    }
}
