//! Hook payload parsing and lint-command recognition.

use shadow_core::json::parse_json;
use std::collections::HashSet;
use std::io::{self, IsTerminal, Read};

/// 从 Codex `apply_patch` 或标准 unified diff 文本中提取被修改的文件路径
fn extract_files_from_patch_text(patch: &str) -> Vec<String> {
    let mut files = Vec::new();
    for line in patch.lines() {
        let header = line.trim_start();
        for prefix in [
            "*** Update File:",
            "*** Add File:",
            "*** Move to:",
            "+++ b/",
        ] {
            if let Some(rest) = header.strip_prefix(prefix) {
                // Only the first space after a Codex header belongs to the delimiter.
                let candidate = if cfg!(windows) {
                    rest.trim()
                } else if prefix.ends_with(':') {
                    rest.strip_prefix(' ').unwrap_or(rest)
                } else {
                    // Unified diff headers delimit the optional timestamp with a tab.
                    rest.split_once('\t').map_or(rest, |(file, _)| file)
                };
                if !candidate.is_empty() && candidate != "/dev/null" {
                    files.push(candidate.to_string());
                }
            }
        }
    }
    files
}

pub(crate) fn extract_files_from_hook_payload(raw_stdin: &str) -> Vec<String> {
    let trimmed = raw_stdin.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let Ok(val) = parse_json(trimmed) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut push_unique = |s: &str| {
        let s = if cfg!(windows) { s.trim() } else { s };
        if !s.is_empty() && seen.insert(s.to_string()) {
            out.push(s.to_string());
        }
    };

    for key in [
        "file_path",
        "path",
        "Path",
        "target_file",
        "TargetFile",
        "targetFile",
        "absolute_path",
        "AbsolutePath",
    ] {
        if let Some(s) = val.get(key).and_then(|v| v.as_str()) {
            push_unique(s);
        }
    }
    // Claude-style tool_input and Antigravity toolCall.args payloads.
    for input in [val.get("tool_input"), val.get("toolCall").and_then(|c| c.get("args"))] {
        let Some(input) = input else { continue };
        for key in [
            "file_path",
            "path",
            "Path",
            "target_file",
            "TargetFile",
            "targetFile",
            "absolute_path",
            "AbsolutePath",
        ] {
            if let Some(s) = input.get(key).and_then(|v| v.as_str()) {
                push_unique(s);
            }
        }
        for patch_key in ["patch", "input", "diff"] {
            if let Some(patch_str) = input.get(patch_key).and_then(|v| v.as_str()) {
                for f in extract_files_from_patch_text(patch_str) {
                    push_unique(&f);
                }
            }
        }
    }
    if let Some(patch_str) = val.get("patch").and_then(|v| v.as_str()) {
        for f in extract_files_from_patch_text(patch_str) {
            push_unique(&f);
        }
    }
    if let Some(arr) = val.get("files").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(s) = item.as_str() {
                push_unique(s);
            }
        }
    }

    out
}

fn lint_invocation(argv: &[&str], depth: u8) -> bool {
    let mut args = argv;
    while let Some((word, rest)) = args.split_first() {
        if matches!(*word, "env" | "command" | "exec")
            || word.split_once('=').is_some_and(|(key, _)| {
                !key.is_empty() && key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
            })
        {
            args = rest;
        } else {
            break;
        }
    }
    let Some((exe, args)) = args.split_first() else {
        return false;
    };
    let name = exe
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(exe)
        .to_ascii_lowercase();
    let name = name
        .strip_suffix(".cmd")
        .or_else(|| name.strip_suffix(".exe"))
        .unwrap_or(&name);
    if depth < 4 && matches!(name, "bash" | "sh" | "zsh" | "dash") {
        if let [flag, script, ..] = args {
            if matches!(*flag, "-c" | "-lc") {
                return shell_runs_lint(script, depth + 1);
            }
        }
    }

    let tool_args = match (name, args) {
        ("pnpm" | "npm", ["exec", rest @ ..]) => rest,
        ("npx" | "pnpm" | "yarn", rest) => rest,
        _ => &[][..],
    };
    if let [compiler, flag, ..] = tool_args {
        if matches!(*compiler, "tsc" | "vue-tsc") && flag.eq_ignore_ascii_case("--noemit") {
            return true;
        }
    }

    let first = args
        .first()
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let second = args
        .get(1)
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    matches!(
        (name, first.as_str(), second.as_str()),
        ("npm" | "pnpm", "run", "lint" | "typecheck")
            | ("pnpm", "lint" | "typecheck" | "eslint" | "vue-tsc", _)
            | ("pnpm", "exec", "eslint" | "vue-tsc")
            | ("yarn", "lint", _)
            | ("npx", "eslint" | "vue-tsc", _)
            | ("tsc" | "vue-tsc", "--noemit", _)
    )
}

fn shell_runs_lint(command: &str, depth: u8) -> bool {
    let mut args = Vec::new();
    let mut word = String::new();
    let mut started = false;
    let mut quote = None;
    let mut chars = command.chars().peekable();
    while let Some(ch) = chars.next() {
        if quote.is_none() && ch == '#' && !started {
            while chars.next_if(|c| *c != '\n').is_some() {}
            continue;
        }
        if ch == '\\' && quote != Some('\'') {
            if let Some(next) = chars.next_if(|c| c.is_whitespace() || "'\"\\;&|".contains(*c)) {
                if next != '\n' {
                    word.push(next);
                    started = true;
                }
                continue;
            }
        }
        if quote == Some(ch) {
            quote = None;
        } else if quote.is_none() && matches!(ch, '\'' | '"') {
            quote = Some(ch);
            started = true;
        } else if quote.is_none() && (ch.is_whitespace() || ";&|".contains(ch)) {
            if started {
                args.push(std::mem::take(&mut word));
                started = false;
            }
            if ";&|\n".contains(ch) {
                if lint_invocation(&args.iter().map(String::as_str).collect::<Vec<_>>(), depth) {
                    return true;
                }
                args.clear();
            }
        } else {
            word.push(ch);
            started = true;
        }
    }
    if started {
        args.push(word);
    }
    lint_invocation(&args.iter().map(String::as_str).collect::<Vec<_>>(), depth)
}

pub(crate) fn is_redundant_lint_command(raw_stdin: &str) -> bool {
    let Ok(value) = parse_json(raw_stdin.trim()) else {
        return shell_runs_lint(raw_stdin, 0);
    };
    let input = value
        .get("tool_input")
        .or_else(|| value.get("toolCall").and_then(|call| call.get("args")))
        .unwrap_or(&value);
    let Some(command) = ["command", "CommandLine", "cmd"]
        .iter()
        .find_map(|key| input.get(key))
    else {
        return false;
    };
    if let Some(text) = command.as_str() {
        return shell_runs_lint(text, 0);
    }
    command
        .as_array()
        .and_then(|argv| {
            argv.iter()
                .map(|arg| arg.as_str())
                .collect::<Option<Vec<_>>>()
        })
        .is_some_and(|argv| lint_invocation(&argv, 0))
}

pub(crate) fn read_stdin_if_piped() -> String {
    if io::stdin().is_terminal() {
        return String::new();
    }
    let mut buf = String::new();
    let _ = io::stdin().read_to_string(&mut buf);
    buf
}

pub(crate) fn is_antigravity_agent(agent: &str) -> bool {
    matches!(agent.to_ascii_lowercase().as_str(), "antigravity" | "gemini")
}

pub(crate) fn hook_event_name(raw_stdin: &str) -> Option<String> {
    parse_json(raw_stdin.trim())
        .ok()?
        .get("hookEventName")
        .and_then(|v| v.as_str())
        .map(|s| s.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_antigravity_path_and_blocks_pnpm_typecheck() {
        assert_eq!(
            extract_files_from_hook_payload(
                r#"{"tool_input":{"Path":"src/components/user-card.vue"}}"#
            ),
            vec!["src/components/user-card.vue".to_string()]
        );
        assert_eq!(
            extract_files_from_hook_payload(r#"{"Path":"src/App.vue"}"#),
            vec!["src/App.vue".to_string()]
        );
        assert!(is_redundant_lint_command(
            r#"{"tool_input":{"CommandLine":"pnpm typecheck"}}"#
        ));
        assert!(is_redundant_lint_command(
            r#"{"tool_input":{"CommandLine":"pnpm exec eslint src/App.vue"}}"#
        ));
        assert!(!is_redundant_lint_command(
            r#"{"tool_input":{"CommandLine":"git status"}}"#
        ));
        assert!(!is_redundant_lint_command(
            r#"{"tool_input":{"Path":"README.md","content":"Run pnpm typecheck"}}"#
        ));
        assert!(is_redundant_lint_command(
            r#"{"tool_input":{"cmd":"pnpm exec vue-tsc"}}"#
        ));
    }

    #[test]
    fn guard_distinguishes_shell_commands_from_printed_arguments() {
        for command in [
            r#"{"tool_input":{"command":"printf '%s\\n' 'pnpm typecheck'"}}"#,
            r#"echo "text && pnpm exec eslint"; git status"#,
            r#"{"tool_input":{"cmd":["printf","%s","pnpm","typecheck"]}}"#,
            "git status # pnpm typecheck",
            "pnpm typecheck-docs",
        ] {
            assert!(!is_redundant_lint_command(command), "{command}");
        }
        for command in [
            "cd app && pnpm typecheck",
            "git status; npm run lint",
            "npx tsc --noEmit",
            r#"{"tool_input":{"cmd":["bash","-lc","cd app && pnpm exec eslint"]}}"#,
            r#"{"tool_input":{"cmd":["pnpm","exec","vue-tsc"]}}"#,
        ] {
            assert!(is_redundant_lint_command(command), "{command}");
        }
    }

    #[test]
    fn extracts_claude_code_hook_file_path() {
        let payload = r#"{"tool_name":"Edit","tool_input":{"file_path":"src/App.vue"}}"#;
        assert_eq!(
            extract_files_from_hook_payload(payload),
            vec!["src/App.vue".to_string()]
        );
    }

    #[test]
    #[cfg(unix)]
    fn guard_preserves_posix_lease_paths_from_json_and_patch_headers() {
        let payload = r#"{"file_path":" a.ts ","files":["a.ts","src\\b.ts","src/b.ts"," "],"patch":"*** Update File:  c.ts \n+++ b/ d.ts \t\n+++ b/a b.ts\t2026-01-01\n"}"#;
        assert_eq!(
            extract_files_from_hook_payload(payload),
            vec![
                " a.ts ",
                " c.ts ",
                " d.ts ",
                "a b.ts",
                "a.ts",
                "src\\b.ts",
                "src/b.ts",
                " "
            ]
        );
    }

    #[test]
    fn extracts_codex_apply_patch_paths() {
        let payload = r#"{"tool_name":"apply_patch","tool_input":{"input":"*** Begin Patch\n*** Update File: src/App.vue\n@@\n*** Add File: src/utils/new.ts\n*** End Patch"}}"#;
        assert_eq!(
            extract_files_from_hook_payload(payload),
            vec!["src/App.vue".to_string(), "src/utils/new.ts".to_string()]
        );
    }

    #[test]
    fn parses_antigravity_tool_call_payloads() {
        assert_eq!(
            extract_files_from_hook_payload(
                r#"{"hookEventName":"PreToolUse","toolCall":{"name":"write_file","args":{"TargetFile":"src/App.vue"}}}"#
            ),
            vec!["src/App.vue".to_string()]
        );
        assert_eq!(
            extract_files_from_hook_payload(
                r#"{"toolCall":{"args":{"Path":"src/components/user-card.vue"}}}"#
            ),
            vec!["src/components/user-card.vue".to_string()]
        );
        assert!(is_redundant_lint_command(
            r#"{"hookEventName":"PreToolUse","toolCall":{"name":"run_command","args":{"CommandLine":"pnpm typecheck"}}}"#
        ));
        assert!(is_redundant_lint_command(
            r#"{"toolCall":{"args":{"CommandLine":"pnpm exec eslint src/App.vue"}}}"#
        ));
        assert!(!is_redundant_lint_command(
            r#"{"toolCall":{"args":{"CommandLine":"git status"}}}"#
        ));
        assert_eq!(
            hook_event_name(r#"{"hookEventName":"PostToolUse"}"#).as_deref(),
            Some("PostToolUse")
        );
        assert!(is_antigravity_agent("antigravity"));
        assert!(!is_antigravity_agent("claude-code"));
    }
}
