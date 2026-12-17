use clap::{CommandFactory, Parser};
use std::{env, path::Path};

#[derive(clap::Subcommand, PartialEq, Eq)]
pub(crate) enum Subcommand {
    Check,
    Version,
    #[command(skip)]
    Unknown(String),
    Context,
    Status,
    Impact,
    IpcCheck,
    Snapshot,
    Task,
    Sources,
    Pull,
    Todo,
    Map,
    Skim,
    ReleaseNotes,
    Guard,
    Bootstrap,
    SourcePrompt,
    Locks,
    Overlaps,
    Setup,
    Rules,
    Daemon,
    Ui,
    Doctor,
    Ports,
    Skills,
    Worktrees,
    Workspaces,
    History,
    Harness,
    Feishu,
    Telemetry,
    Plugins,
    Help,
}

pub(crate) struct CliOptions {
    pub(crate) subcommand: Subcommand,
    pub(crate) project_root: String,
    pub(crate) cache_dir: Option<String>,
    pub(crate) files: Vec<String>,
    pub(crate) fresh_lint: bool,
    pub(crate) strict: bool,
    pub(crate) json_output: bool,
    pub(crate) error_exit_code: u8,
    pub(crate) caller: String,
    pub(crate) focus: Vec<String>,
    pub(crate) budget: usize,
    pub(crate) max_depth: usize,
}

pub(crate) fn print_agent_help(command: Option<&str>) {
    let help = "shadow-check (Quiteer Loom Agent CLI)
Usage:
  shadow-check --version | -V | version
  shadow-check [check] [files...] [--fresh] [--strict] [--agent <name>] [--project <dir>] [--json]
  shadow-check context [--agent <name>] [--project <dir>] [--json]
  shadow-check status  [--project <dir>] [--json]
  shadow-check impact <file> [--agent <name>] [--project <dir>]
  shadow-check ipc-check [--agent <name>] [--project <dir>]
  shadow-check snapshot [label] [--agent <name>] [--project <dir>]
  shadow-check task [task-id] [--agent <name>] [--project <dir>]
  shadow-check sources add <kind> <alias> <url> [version] [purpose]
  shadow-check sources login <alias> <start|finish|status|forget>
  shadow-check sources [--agent <name>] [--project <dir>]
  shadow-check pull <alias-or-keyword> [--fresh] [--agent <name>] [--project <dir>]
  shadow-check map [--focus <dir>] [--budget <tokens>] [--depth <n>] [--project <dir>]
  shadow-check skim <file> [--project <dir>]
  shadow-check release-notes [base-ref] [--project <dir>]
  shadow-check guard                     (PreToolUse Hook: redirect slow eslint/vue-tsc + enforce file locks)
  shadow-check harness [status|on|off|sync] [--project <dir>]
  shadow-check source-prompt (UserPromptSubmit Hook: read matching registered link)
  shadow-check bootstrap [--project <dir>] (SessionStart Hook: inject compact workspace sources & todos)
  shadow-check todo [done <T-01> | add <title> | rm <T-01>] [--agent <name>] [--project <dir>]
  shadow-check locks [unlock [file]] [--project <dir>]
  shadow-check overlaps [--project <dir>]
  shadow-check setup [all|claude-code|antigravity|codex|cursor|deepseek|workbuddy] [--disable=...] [--project <dir>]
  shadow-check setup deepseek [--external-mcp=chrome-devtools] [--project <dir>] [--json]
  shadow-check rules [show|sync]
  shadow-check daemon [start|stop|status] [--project <dir>]
  shadow-check ui [--module <id>] [--project <dir>]
  shadow-check doctor [--project <dir>] [--json]
  shadow-check ports [list|kill <pid>] [--json]
  shadow-check skills [list|installed [global]|install <id-or-source> [global|project]|enable|disable|detach|uninstall <installation-id>] [--global|--project <dir>]
  shadow-check worktrees [--project <dir>]
  shadow-check workspaces [list|add <path> [name]|rename <id> <name>|remove <id> --yes]
  shadow-check history [list|export|export-file [path]|preview <id>|restore <id> [--token <token>] --yes|remove <id> --yes] [--project <dir>] [--search <text>]
  shadow-check feishu [install|uninstall --yes|login|status|logout|list|create|update|delete|pull] [options]
  shadow-check feishu-tasks [list|show|claim|report|settings] [options] --json
  shadow-check plugin run <id> <action> [args...] [--json]
  shadow-check plugin [list|doctor|enable|disable|inherit|config|cache|status|logs|restart|recover] [--global|--project <dir>] [options] --json
  shadow-check global-sources [list|save|inspect|remove] [options]
  shadow-check all-todos --json
  shadow-check [ports|todo|daemon|status] [options] --global
  shadow-check plugin resources status|check --json
  shadow-check plugin resources install|rollback|cancel <plugin-id> --json
  shadow-check plugins [--project <dir>]
  shadow-check telemetry [--project <dir>] [--json]

Subcommands (designed for AI Coding Agents — ultra-compact plain-text output):
  check    Query aggregated oxlint + TS 7.1/vue-tsc diagnostics (default; reads Hook JSON from stdin)
  context  Print host project stack, key dependency versions, path aliases, and scripts
  status    Print 1-line daemon & engine health summary
  impact    List exported symbols and all files importing <file>
  ipc-check Verify Electron/Tauri frontend invoke() vs backend handlers
  snapshot  Save a non-intrusive Git safety snapshot before refactoring
  task      List or read plugin-materialized Agent task packets
  daemon    Start and wait for health, stop, or inspect the project daemon
  ports     List listening ports or terminate a selected process
  doctor    Inspect Node, MCP, daemon and cache prerequisites
  sources   List or register project links and manage document login
  pull      Fetch the current contents of a registered source
  map       Summarize repository structure
  skim      Print the structure of a source file
  release-notes  Generate release notes from Git history
  guard     Check write ownership before an edit
  harness   Inspect or change automatic harness integration
  source-prompt  Fetch matching registered links for a prompt
  bootstrap Start the daemon and load workspace context
  todo      Read and update workspace todos
  locks     Inspect and release file locks
  overlaps  Compare changes across Git worktrees
  setup     Configure the selected coding client
  rules     Show or synchronize collaboration rules
  ui        Open the desktop workbench
  skills    List, install, enable or disable skills. Detach a local copy or uninstall a managed copy to backup
  worktrees List Git worktrees
  workspaces Manage registered workspaces
  history   Inspect, export or restore recorded operations
  feishu    Manage the Feishu integration
  feishu-tasks  Query and report Feishu Task v2 tasks
  plugin        Manage the workspace plugin market
  plugins   List plugins
  telemetry Inspect daemon activity
  version   Print the installed CLI version";
    if let Some(command) = command {
        let mut matched = false;
        for line in help.lines() {
            let line = line.trim_start();
            let usage = line
                .strip_prefix("shadow-check ")
                .and_then(|args| args.split_whitespace().next());
            if usage == Some(command)
                || (command == "check" && usage == Some("[check]"))
                || line.split_whitespace().next() == Some(command)
            {
                println!("{}", line);
                matched = true;
            }
        }
        if matched {
            return;
        }
    }
    println!("{}", help);
}

// Node receives the original argv. Validate before it can migrate a registry,
// write client settings or start a daemon, including the plugin aliases.
pub(crate) fn validate_forwarded_options(command: &str, args: &[String]) -> Result<(), String> {
    type Options = std::collections::HashMap<String, Vec<String>>;
    let schema: std::collections::HashMap<String, Options> = serde_json::from_str(include_str!(
        "../../../modules/toolchain/runtime/forwarded-options.json"
    ))
    .expect("invalid forwarded option definitions");
    let options = &schema[command];
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        let flag = arg.as_str();
        if !flag.starts_with('-') || matches!(flag, "--json" | "--help" | "-h" | "--global") {
            continue;
        }
        if options["flags"].contains(arg) || options["inline"].iter().any(|p| flag.starts_with(p)) {
            continue;
        }
        if !options["values"].contains(arg) {
            return Err(format!(
                "未知选项 (unknown option): {}。请查看 shadow-check --help",
                flag.split('=').next().unwrap()
            ));
        }
        if iter.next().is_none_or(|value| value.starts_with("--")) {
            return Err(format!("{flag} 缺少参数值。"));
        }
    }
    Ok(())
}

#[derive(Parser)]
#[command(
    name = "shadow-check",
    disable_help_flag = true,
    disable_help_subcommand = true
)]
struct Verb {
    #[command(subcommand)]
    command: Subcommand,
}

/// Routes whose payload belongs to a plugin or Node. Clap resolves the verb;
/// the selected handler still receives the original argv tail verbatim.
#[derive(clap::Subcommand, PartialEq, Eq)]
pub(crate) enum RawSubcommand {
    Plugin,
    FeishuTasks,
    GlobalSources,
    AllTodos,
}

#[derive(Parser)]
#[command(
    name = "shadow-check",
    disable_help_flag = true,
    disable_help_subcommand = true
)]
struct RawVerb {
    #[command(subcommand)]
    command: RawSubcommand,
}

pub(crate) fn raw_subcommand(first: &str) -> Option<RawSubcommand> {
    if !<RawSubcommand as clap::Subcommand>::has_subcommand(first) {
        return None;
    }
    RawVerb::try_parse_from(["shadow-check", first])
        .ok()
        .map(|verb| verb.command)
}

/// These options have historically been accepted by every native command. The
/// positional tail stays opaque to preserve each handler's grammar and order.
#[derive(Parser, Default)]
#[command(
    name = "shadow-check",
    disable_help_flag = true,
    args_override_self = true
)]
struct NativeArgs {
    #[arg(long)]
    project: Option<String>,
    #[arg(long)]
    cache_dir: Option<String>,
    #[arg(long)]
    agent: Option<String>,
    #[arg(long)]
    fresh: bool,
    #[arg(long)]
    strict: bool,
    #[arg(long)]
    focus: Vec<String>,
    #[arg(long)]
    budget: Vec<String>,
    #[arg(long)]
    depth: Vec<String>,
    #[arg(long)]
    exit_code: Vec<String>,
    #[arg(long)]
    json: bool,
    #[arg(short = 'h', long)]
    help: bool,
    #[arg(long)]
    global: bool,
    #[arg(long)]
    loom_managed: bool,
    #[arg(value_name = "ARGS")]
    files: Vec<String>,
}

fn invalid_option(value: &str) -> String {
    let flag = value.split('=').next().unwrap_or_default();
    format!("未知选项或缺少参数值 (unknown option or missing value): {flag}。请查看 shadow-check --help")
}

fn native_args(
    mut command: Subcommand,
    args: &[String],
) -> Result<(Subcommand, NativeArgs), String> {
    let schema = NativeArgs::command();
    let mut tokens = vec!["shadow-check".to_owned()];
    let mut external_mcp = None;
    let mut cursor = args.iter().peekable();
    while let Some(token) = cursor.next() {
        let arg = token.as_str();
        // Skills scope validation needs the raw argv, including these two
        // malformed forms, so that it can emit INVALID_SCOPE, not INVALID_ARGUMENT.
        if command == Subcommand::Skills
            && (arg.starts_with("--global=") || (arg == "--project" && cursor.peek().is_none()))
        {
            continue;
        }
        if command == Subcommand::Setup {
            if let Some(value) = arg.strip_prefix("--external-mcp=") {
                if external_mcp.is_some() || value.split(',').any(|name| name.trim().is_empty()) {
                    return Err("请只指定一次 --external-mcp，多个名称用逗号分隔。".into());
                }
                external_mcp = Some(token.clone());
                continue;
            }
        }
        // Escape only the handler-owned positional stream. Otherwise clap would
        // treat a legacy setup/UI flag as an option rather than hand it through.
        if !arg.starts_with('-')
            || arg.starts_with("--disable=")
            || matches!(arg, "--no-rules" | "--module" | "--popout")
        {
            tokens.push(format!(":{arg}"));
            continue;
        }
        if arg.starts_with("--project=") {
            tokens.push(token.clone());
            continue;
        }
        let definition = schema.get_arguments().find(|def| {
            def.get_long()
                .is_some_and(|long| arg.strip_prefix("--") == Some(long))
                || def.get_short().is_some_and(|short| {
                    arg.strip_prefix('-').is_some_and(|rest| {
                        let mut chars = rest.chars();
                        chars.next() == Some(short) && chars.next().is_none()
                    })
                })
        });
        let Some(definition) = definition else {
            return Err(invalid_option(arg));
        };
        if definition.get_action().takes_values() {
            let value = cursor.next().ok_or_else(|| invalid_option(arg))?;
            // A split option historically consumes the very next token (even
            // if it starts with '-') and only --project has a public inline
            // form. Normalize internally after that legacy spelling check.
            tokens.push(format!("{arg}={value}"));
        } else {
            if matches!(arg, "--help" | "-h") {
                command = Subcommand::Help;
            }
            tokens.push(token.clone());
        }
    }

    let mut native = NativeArgs::try_parse_from(tokens).map_err(|error| error.to_string())?;
    for file in &mut native.files {
        file.remove(0);
    }
    if let Some(option) = external_mcp {
        if !matches!(
            native.files.first().map(String::as_str),
            Some("deepseek" | "deepseek-harness" | "dsh")
        ) {
            return Err("--external-mcp 仅支持 setup deepseek。".into());
        }
        native.files.push(option);
    }
    Ok((command, native))
}

pub(crate) fn parse_cli_args() -> Result<CliOptions, String> {
    parse_args(env::args().skip(1).collect())
}

/// Keep plugin-owned argv unchanged, stripping only the canonical routing word.
pub(crate) fn plugin_invocation(args: &[String]) -> Result<&[String], String> {
    match args {
        [verb, rest @ ..] if verb == "run" => {
            let [id, action, ..] = rest else {
                return Err(
                    "Usage: shadow-check plugin run <id> <action> [args...] [--json]".into(),
                );
            };
            if id.is_empty() || id.starts_with('-') || action.is_empty() || action.starts_with('-')
            {
                return Err(
                    "Usage: shadow-check plugin run <id> <action> [args...] [--json]".into(),
                );
            }
            // The legacy Node dispatcher multiplexes plugin IDs and management
            // verbs. A canonical run must never turn an ID into a management action.
            if matches!(
                id.as_str(),
                "list"
                    | "doctor"
                    | "enable"
                    | "disable"
                    | "inherit"
                    | "config"
                    | "cache"
                    | "status"
                    | "logs"
                    | "restart"
                    | "recover"
                    | "schema"
                    | "resources"
                    | "sentry_list_issues"
                    | "sentry_get_crash_packet"
                    | "sentry_release_regressions"
            ) {
                return Err("plugin run requires a plugin ID, not a management command.".into());
            }
            Ok(rest)
        }
        _ => Ok(args),
    }
}

fn parse_args(mut args: Vec<String>) -> Result<CliOptions, String> {
    if args.first().map(String::as_str) == Some("plugin")
        && plugin_invocation(&args[1..])?.len() != args.len() - 1
    {
        args.remove(1);
    }

    // Legacy native routes under "plugin" are equivalent to the core spellings.
    // Other plugin namespaces are dispatched as raw argv before this parser.
    if args.starts_with(&["plugin".into(), "git-safety".into()]) {
        args.drain(..2);
    } else if args.starts_with(&["plugin".into(), "port-radar".into()]) {
        if args.get(2).map(String::as_str) == Some("ports") {
            args.drain(..2);
        } else {
            args.splice(..2, ["ports".into()]);
        }
    }

    // Only argv[1] can be a command; options followed by a bare word are
    // still an implicit check of that word, not a new subcommand.
    let (command, start) = match args.first().map(String::as_str) {
        Some("--version" | "-V") => (Subcommand::Version, 1),
        Some("--help" | "-h") => (Subcommand::Help, 1),
        Some(first) if !first.starts_with('-') => {
            match Verb::try_parse_from(["shadow-check", first]) {
                Ok(verb) => (verb.command, 1),
                Err(_) if !first.contains(['/', '\\', '.']) && !Path::new(first).exists() => {
                    (Subcommand::Unknown(first.to_owned()), 1)
                }
                Err(_) => (Subcommand::Check, 0),
            }
        }
        _ => (Subcommand::Check, 0),
    };
    let (mut subcommand, native) = if matches!(
        command,
        Subcommand::Harness | Subcommand::Workspaces | Subcommand::History | Subcommand::Feishu
    ) {
        let raw = &args[start..];
        validate_forwarded_options(&args[0], raw)?;
        // Node owns its argument values and must receive them unchanged.
        let command = if raw.iter().any(|a| matches!(a.as_str(), "--help" | "-h")) {
            Subcommand::Help
        } else {
            command
        };
        (command, NativeArgs::default())
    } else {
        native_args(command, &args[start..])?
    };

    let project_root = native.project.unwrap_or_else(|| {
        env::var("SHADOW_TOOLCHAIN_PROJECT").unwrap_or_else(|_| {
            env::current_dir()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_else(|_| ".".to_owned())
        })
    });
    let mut files = native.files;
    if let Subcommand::Unknown(name) = &subcommand {
        if Path::new(&project_root).join(name).is_file() {
            files.insert(0, name.clone());
            subcommand = Subcommand::Check;
        }
    }

    Ok(CliOptions {
        subcommand,
        project_root,
        cache_dir: native.cache_dir,
        files,
        fresh_lint: native.fresh,
        strict: native.strict,
        json_output: native.json,
        error_exit_code: last_valid(&native.exit_code, 2),
        caller: native
            .agent
            .unwrap_or_else(|| env::var("SHADOW_AGENT").unwrap_or_else(|_| "hook-cli".to_owned())),
        focus: native.focus,
        budget: last_valid(&native.budget, 1200),
        max_depth: last_valid(&native.depth, 6),
    })
}

fn last_valid<T: std::str::FromStr>(values: &[String], default: T) -> T {
    values
        .iter()
        .rev()
        .find_map(|s| s.parse().ok())
        .unwrap_or(default)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<CliOptions, String> {
        parse_args(args.iter().map(|arg| (*arg).to_owned()).collect())
    }

    #[test]
    fn native_argument_order_and_repeated_values_are_compatible() {
        let opts = parse(&[
            "setup",
            "dsh",
            "--disable=lint",
            "--focus",
            "one",
            "--depth",
            "4",
            "--exit-code",
            "7",
            "--depth",
            "-1",
            "--project",
            "original",
            "--project=repo=1",
            "--budget",
            "85",
            "--budget",
            "bad",
            "--external-mcp=chrome-devtools",
            "--focus",
            "--as-value",
            "--no-rules",
            "trailing",
            "--json",
        ])
        .unwrap();
        assert!(opts.subcommand == Subcommand::Setup);
        assert_eq!(
            opts.files,
            [
                "dsh",
                "--disable=lint",
                "--no-rules",
                "trailing",
                "--external-mcp=chrome-devtools"
            ]
        );
        assert_eq!(opts.project_root, "repo=1");
        assert_eq!(opts.focus, ["one", "--as-value"]);
        assert_eq!(opts.max_depth, 4);
        assert_eq!(opts.budget, 85);
        assert_eq!(opts.error_exit_code, 7);
        assert!(opts.json_output);
    }

    #[test]
    fn first_token_controls_dispatch_and_unknown_values_are_not_printed() {
        let opts = parse(&["--fresh", "status"]).unwrap();
        assert!(opts.subcommand == Subcommand::Check);
        assert_eq!(opts.files, ["status"]);
        assert!(
            parse(&["plugin", "port-radar", "ports", "kill", "50"])
                .unwrap()
                .subcommand
                == Subcommand::Ports
        );
        assert!(
            parse(&["plugin", "git-safety", "snapshot"])
                .unwrap()
                .subcommand
                == Subcommand::Snapshot
        );
        assert!(parse(&["check", "--private=secret"])
            .err()
            .unwrap()
            .ends_with("--private。请查看 shadow-check --help"));
        assert!(parse(&["check", "--focus=name"]).is_err());
        assert!(parse(&["check", "--"]).is_err());
    }

    #[test]
    fn forwarded_options_keep_values_and_confirmation_flags() {
        for (command, args) in [
            ("workspaces", &["remove", "existing", "--yes", "--json"][..]),
            (
                "harness",
                &[
                    "sync",
                    "--project",
                    "my repo",
                    "--sidecar",
                    "shadow-check",
                    "--disable=lint",
                ],
            ),
            (
                "history",
                &[
                    "list",
                    "--project=.",
                    "--page",
                    "1",
                    "--search",
                    "text --json",
                    "--status",
                    "failed",
                ],
            ),
            ("history", &["restore", "id", "--token", "stamp", "--yes"]),
            ("history", &["--input", "-"]),
            (
                "feishu",
                &["report-back", "--url", "url", "--input", "-", "--progress"],
            ),
            ("feishu", &["uninstall", "--yes", "--expected-cli", "path"]),
        ] {
            let argv = args.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
            validate_forwarded_options(command, &argv).unwrap();
        }
    }

    #[test]
    fn early_raw_verbs_are_classified_without_parsing_payload() {
        use RawSubcommand::{AllTodos, FeishuTasks, GlobalSources, Plugin};

        for (name, expected) in [
            ("plugin", Plugin),
            ("feishu-tasks", FeishuTasks),
            ("global-sources", GlobalSources),
            ("all-todos", AllTodos),
        ] {
            assert!(raw_subcommand(name) == Some(expected));
        }
        assert!(raw_subcommand("ports").is_none());
        assert!(raw_subcommand("--help").is_none());
    }
}
