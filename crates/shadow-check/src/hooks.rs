//! Hook payload parsing for tool hooks.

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


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_antigravity_paths() {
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
        assert!(is_antigravity_agent("antigravity"));
        assert!(!is_antigravity_agent("claude-code"));
    }
}
