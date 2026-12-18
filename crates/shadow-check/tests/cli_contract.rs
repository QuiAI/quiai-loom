use shadow_core::json::parse_json;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

fn bundled_cli_fixture() -> (tempfile::TempDir, PathBuf) {
    let built_cli = Path::new(env!("CARGO_BIN_EXE_shadow-check"));
    // Keep the bundled layout without copying an executable. On Linux, a
    // concurrent test spawn can inherit the copy's open write descriptor
    // before exec and cause ETXTBSY when this fixture starts.
    let fixture = tempfile::Builder::new()
        .prefix("shadow-check-bundle-")
        .tempdir_in(built_cli.parent().unwrap())
        .unwrap();
    let executable = fixture.path().join(built_cli.file_name().unwrap());
    fs::hard_link(built_cli, &executable).unwrap();
    (fixture, executable)
}

#[test]
fn version_help_offline_and_removed_commands_work_without_a_daemon() {
    let root = std::env::temp_dir().join(format!(
        "loom-cli-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let host = root.join("host");
    fs::create_dir_all(&host).unwrap();
    fs::write(host.join("source.ts"), "export const x=1").unwrap();
    let run = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_shadow-check"))
            .args(args)
            .current_dir(&host)
            .env("HOME", &root)
            .env("USERPROFILE", &root)
            .env("SHADOW_TOOLCHAIN_CACHE_DIR", root.join("cache"))
            .output()
            .unwrap()
    };
    for command in [vec!["worktrees"], vec!["snapshot", "list"]] {
        let result = run(&command);
        assert!(!result.status.success());
        assert!(!result.stderr.is_empty());
        assert!(result.stdout.is_empty());
    }
    let blocked = root.join("not-a-directory");
    fs::write(&blocked, b"unchanged").unwrap();
    let selected = blocked.join("cache");
    let result = run(&[
        "doctor",
        "--cache-dir",
        selected.to_str().unwrap(),
        "--json",
    ]);
    let report = parse_json(std::str::from_utf8(&result.stdout).unwrap()).unwrap();
    assert_eq!(report.get("cacheWritable").unwrap().as_bool(), Some(false));
    assert_eq!(report.get("cacheDir").unwrap().as_str(), selected.to_str());
    let result = run(&["doctor", "--json"]);
    let report = parse_json(std::str::from_utf8(&result.stdout).unwrap()).unwrap();
    assert_eq!(report.get("cacheWritable").unwrap().as_bool(), Some(true));
    let result = Command::new(env!("CARGO_BIN_EXE_shadow-check"))
        .args(["ports", "list", "--json"])
        .current_dir(&host)
        .env("HOME", &root)
        .env("USERPROFILE", &root)
        .env("PATH", &blocked)
        .output()
        .unwrap();
    // Windows may find netstat in the Windows system directory independently of PATH.
    if !cfg!(windows) {
        assert!(!result.status.success());
        let error = parse_json(std::str::from_utf8(&result.stdout).unwrap()).unwrap();
        assert_eq!(error.get("ok").unwrap().as_bool(), Some(false));
        assert!(error
            .get("error")
            .unwrap()
            .as_str()
            .unwrap()
            .contains("lsof"));
    }
    for args in [
        &["plugin", "port-radar", "ports", "kill"][..],
        &["plugin", "port-radar", "kill"],
    ] {
        let result = run(args);
        assert!(!result.status.success());
        assert!(String::from_utf8_lossy(&result.stderr).contains("ports kill <pid>"));
    }
    for spelling in ["version", "-V", "--version"] {
        let result = run(&[spelling]);
        assert!(result.status.success());
        assert_eq!(
            String::from_utf8(result.stdout).unwrap().trim(),
            format!("shadow-check {}", env!("CARGO_PKG_VERSION"))
        );
    }
    let help = String::from_utf8(run(&["ports", "--help"]).stdout).unwrap();
    assert!(help.contains("ports [list|kill"));
    assert!(!help.contains("shadow-check setup"));
    assert_eq!(run(&["help", "ports"]).stdout, help.as_bytes());
    for cmd in ["foobarbaz", "logs"] {
        assert!(!run(&[cmd]).status.success());
    }
    for cmd in [
        vec!["fmt", "--check", "source.ts"],
        vec!["dev", "start"],
        vec!["dev", "logs"],
        vec!["build"],
    ] {
        let result = run(&cmd);
        assert!(!result.status.success());
        assert!(String::from_utf8_lossy(&result.stderr).contains("removed"));
    }
    for args in [["add", "offline"], ["done", "T-01"], ["rm", "T-01"]] {
        let result = run(&["todo", args[0], args[1]]);
        assert_eq!(result.status.code(), Some(1));
        assert!(String::from_utf8_lossy(&result.stderr).contains("Todo write unconfirmed"));
        let json = run(&["todo", args[0], args[1], "--json"]);
        assert_eq!(json.status.code(), Some(1));
        let payload = parse_json(std::str::from_utf8(&json.stdout).unwrap()).unwrap();
        assert_eq!(payload.get("ok").unwrap().as_bool(), Some(false));
    }
    for args in [
        vec![
            "sources",
            "add",
            "api-doc",
            "api",
            "https://example.org/api",
            "--json",
        ],
        vec!["sources", "rm", "api", "--json"],
        vec!["locks", "unlock", "source.ts", "--json"],
        vec!["snapshot", "offline", "--json"],
    ] {
        let result = run(&args);
        assert_eq!(result.status.code(), Some(1), "{args:?}");
        let payload = parse_json(std::str::from_utf8(&result.stdout).unwrap()).unwrap();
        assert_eq!(payload.get("ok").and_then(|v| v.as_bool()), Some(false));
        assert_eq!(
            payload
                .get("error")
                .and_then(|e| e.get("code"))
                .and_then(|v| v.as_str()),
            Some("WRITE_UNCONFIRMED")
        );
    }
    let hook = run(&["source.ts", "--fresh"]);
    assert!(hook.status.success());
    assert!(String::from_utf8_lossy(&hook.stderr).contains("skipped diagnostics"));
    let text = run(&["impact", "source.ts"]);
    assert_eq!(text.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&text.stderr).contains("无法查询文件影响范围"));
    for args in [
        &["overlaps", "--json"][..],
        &["status", "--json"],
        &["impact", "source.ts", "--json"],
    ] {
        let result = run(args);
        assert!(!result.status.success());
        let payload = parse_json(std::str::from_utf8(&result.stdout).unwrap()).unwrap();
        assert_eq!(payload.get("ok").unwrap().as_bool(), Some(false));
        assert_eq!(
            payload.get("error").unwrap().get("code").unwrap().as_str(),
            Some("OFFLINE")
        );
    }
    assert_eq!(
        fs::read_to_string(host.join("source.ts")).unwrap(),
        "export const x=1"
    );
    assert_eq!(fs::read_dir(&host).unwrap().count(), 1);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn snapshot_list_orders_by_capture_time_even_when_newer_ref_points_at_older_commit() {
    let repo = tempfile::tempdir().unwrap();
    let git = |date: &str, args: &[&str]| {
        let output = Command::new("git")
            .current_dir(repo.path())
            .env("GIT_AUTHOR_NAME", "QA")
            .env("GIT_COMMITTER_NAME", "QA")
            .env("GIT_AUTHOR_EMAIL", "qa@example.invalid")
            .env("GIT_COMMITTER_EMAIL", "qa@example.invalid")
            .env("GIT_AUTHOR_DATE", date)
            .env("GIT_COMMITTER_DATE", date)
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    };
    let old = "2001-01-01T00:00:00Z";
    let recent = "2025-01-01T00:00:00Z";
    git(old, &["init"]);
    git(old, &["commit", "--allow-empty", "-m", "old head"]);
    git(recent, &["commit", "--allow-empty", "-m", "newer object"]);
    git(
        recent,
        &["update-ref", "refs/quiteer-snapshots/100-first", "HEAD"],
    );
    git(
        recent,
        &["update-ref", "refs/quiteer-snapshots/101-second", "HEAD~1"],
    );
    let home = tempfile::tempdir().unwrap();
    let listed = Command::new(env!("CARGO_BIN_EXE_shadow-check"))
        .env("HOME", home.path())
        .env("USERPROFILE", home.path())
        .args(["snapshot", "list"])
        .current_dir(repo.path())
        .output()
        .unwrap();
    assert!(listed.status.success());
    let text = String::from_utf8(listed.stdout).unwrap();
    assert!(text.find("101-second").unwrap() < text.find("100-first").unwrap());
}

#[test]
fn feishu_tasks_preserves_json_and_nonzero_status_from_node_runtime() {
    let (fixture, executable) = bundled_cli_fixture();
    let runtime = fixture.path().join("resources/toolchain/dist/cli");
    fs::create_dir_all(&runtime).unwrap();
    fs::write(
        runtime.join("daemon-cli.js"),
        r#"
const [command, action, guid, flag, comment, json] = process.argv.slice(2);
if (command !== 'feishu-tasks' || action !== 'report' || guid !== 'task-1' ||
    flag !== '--comment' || comment !== 'review --complete "quoted"' || json !== '--json') {
  process.exit(2);
}
console.log(JSON.stringify({ok:false,error:{code:'FEISHU_TASK_SCOPE_REQUIRED',apiCode:99991672}}));
process.exitCode = 1;
"#,
    )
    .unwrap();
    let output = Command::new(executable)
        .current_dir(fixture.path())
        .args([
            "feishu-tasks",
            "report",
            "task-1",
            "--comment",
            "review --complete \"quoted\"",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(
        output.stderr.is_empty(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let payload = parse_json(std::str::from_utf8(&output.stdout).unwrap()).unwrap();
    assert_eq!(
        payload.get("ok").and_then(|value| value.as_bool()),
        Some(false)
    );
    let error = payload.get("error").unwrap();
    assert_eq!(
        error.get("code").and_then(|value| value.as_str()),
        Some("FEISHU_TASK_SCOPE_REQUIRED")
    );
    assert_eq!(
        error.get("apiCode").and_then(|value| value.as_u64()),
        Some(99991672)
    );
}

#[test]
fn map_respects_both_project_forms_and_rejects_invalid_roots() {
    let root = std::env::temp_dir().join(format!("loom-map-cli-{}", std::process::id()));
    let other = root.join("other = project");
    fs::create_dir_all(&other).unwrap();
    let file = root.join("alpha.ts");
    fs::write(&file, "export const alpha = 1").unwrap();
    let run = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_shadow-check"))
            .current_dir(&root)
            .arg("map")
            .args(args)
            .output()
            .unwrap()
    };
    let empty = run(&["--project=other = project", "--json"]);
    assert!(empty.status.success());
    assert!(String::from_utf8_lossy(&empty.stdout).contains("0/0 files"));
    fs::write(other.join("beta.ts"), "export const beta = 1").unwrap();
    let split = run(&["--project", "other = project", "--json"]);
    let joined = run(&["--project=other = project", "--json"]);
    assert!(split.status.success() && joined.status.success());
    assert_eq!(split.stdout, joined.stdout);
    let text = String::from_utf8(joined.stdout).unwrap();
    assert!(text.contains("beta.ts") && !text.contains("alpha.ts"));
    for invalid in ["missing", "alpha.ts", ""] {
        let output = run(&[&format!("--project={invalid}"), "--json"]);
        assert!(!output.status.success());
        let json = parse_json(std::str::from_utf8(&output.stdout).unwrap()).unwrap();
        assert_eq!(json.get("ok").unwrap().as_bool(), Some(false));
        assert_eq!(json.get("incomplete").unwrap().as_bool(), Some(true));
        assert_eq!(
            json.get("code").unwrap().as_str(),
            Some("INVALID_PROJECT_ROOT")
        );
        let plain = run(&["--project", invalid]);
        assert!(!plain.status.success() && !plain.stderr.is_empty());
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn invalid_native_options_fail_before_setup_or_hook_execution() {
    let root = tempfile::tempdir().unwrap();
    let run = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_shadow-check"))
            .args(args)
            .current_dir(root.path())
            .env("HOME", root.path())
            .env("USERPROFILE", root.path())
            .output()
            .unwrap()
    };
    for args in [
        &["setup", "deepseek", "--typo=private", "--json"][..],
        &["setup", "dsh", "--external-mcp=", "--json"],
        &["setup", "all", "--external-mcp=chrome-devtools", "--json"],
        &["--json", "--unknwon"],
        &["status", "--json", "-z"],
    ] {
        let result = run(args);
        assert_eq!(result.status.code(), Some(2));
        let error: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
        assert_eq!(error["ok"], false);
        assert_eq!(error["incomplete"], true);
        assert_eq!(error["code"], "INVALID_ARGUMENT");
        assert!(!error["message"].as_str().unwrap().contains("private"));
    }
    let result = run(&["setup", "deepseek", "--typo"]);
    assert_eq!(result.status.code(), Some(2));
    assert!(String::from_utf8(result.stderr).unwrap().contains("--typo"));
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
}

#[test]
fn forwarded_commands_reject_unknown_options_before_loading_the_runtime() {
    let home = tempfile::tempdir().unwrap();
    let run = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_shadow-check"))
            .args(args)
            .current_dir(home.path())
            .env("HOME", home.path())
            .env("USERPROFILE", home.path())
            .output()
            .unwrap()
    };
    for command in [
        &["workspaces", "list"][..],
        &["workspaces", "add", "."],
        &["workspaces", "remove", "id", "--yes"],
        &["harness", "status"],
        &["harness", "sync", "--project", ".", "--disable=lint"],
        &["history", "list", "--search", "two words", "--page", "1"],
        &["history", "restore", "id", "--token", "private", "--yes"],
        &["feishu", "status"],
        &["feishu", "update", "--url", "private", "--input", "-"],
        &["plugin", "ai-harness", "harness", "status"],
        &["plugin", "ai-harness", "setup", "deepseek"],
        &["plugin", "quiteer-plugin-feishu-tables", "feishu", "status"],
    ] {
        let mut args = command.to_vec();
        args.extend(["--qa-unknown-option", "--json"]);
        let result = run(&args);
        assert_eq!(result.status.code(), Some(2), "{args:?}");
        let error: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
        assert_eq!(error["ok"], false);
        assert_eq!(error["incomplete"], true);
        assert_eq!(error["code"], "INVALID_ARGUMENT");
        assert!(error["message"]
            .as_str()
            .unwrap()
            .contains("--qa-unknown-option"));
    }
    let plain = run(&["harness", "status", "--typo=private"]);
    assert_eq!(plain.status.code(), Some(2));
    let message = String::from_utf8(plain.stderr).unwrap();
    assert!(message.contains("--typo") && !message.contains("private"));
    assert_eq!(fs::read_dir(home.path()).unwrap().count(), 0);
}

#[test]
fn implicit_check_and_invalid_argument_envelopes_survive_clap() {
    let fixture = tempfile::tempdir().unwrap();
    let host = fixture.path().join("host");
    let project = fixture.path().join("project=fixture");
    fs::create_dir_all(&host).unwrap();
    fs::create_dir_all(&project).unwrap();
    fs::write(project.join("barefile"), "export const x = 1;\n").unwrap();

    let run = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_shadow-check"))
            .args(args)
            .current_dir(&host)
            .env("HOME", fixture.path())
            .env("USERPROFILE", fixture.path())
            .env("SHADOW_TOOLCHAIN_PROJECT", &host)
            .env("SHADOW_TOOLCHAIN_CACHE_DIR", fixture.path().join("cache"))
            .output()
            .unwrap()
    };
    let selected = format!("--project={}", project.display());
    let implicit = run(&["barefile", "--project", "not-selected", &selected, "--json"]);
    let explicit = run(&["check", "barefile", &selected, "--json"]);
    assert_eq!(implicit.status, explicit.status);
    assert_eq!(implicit.stdout, explicit.stdout);
    assert_eq!(implicit.stderr, explicit.stderr);
    let payload = parse_json(std::str::from_utf8(&implicit.stdout).unwrap()).unwrap();
    assert_eq!(payload.get("ok").and_then(|v| v.as_bool()), Some(false));
    assert_eq!(
        payload.get("status").and_then(|v| v.as_str()),
        Some("error")
    );

    let invalid = run(&["check", "--invalid-option=private-marker", "--json"]);
    assert_eq!(invalid.status.code(), Some(2));
    assert!(invalid.stderr.is_empty());
    let stdout = String::from_utf8(invalid.stdout).unwrap();
    assert!(!stdout.contains("private-marker"));
    let payload = parse_json(&stdout).unwrap();
    assert_eq!(
        payload.get("code").and_then(|v| v.as_str()),
        Some("INVALID_ARGUMENT")
    );
    assert_eq!(
        payload.get("incomplete").and_then(|v| v.as_bool()),
        Some(true)
    );
    assert_eq!(
        payload.get("status").and_then(|v| v.as_str()),
        Some("error")
    );
}

#[test]
fn canonical_plugin_run_keeps_native_and_runtime_alias_contracts() {
    let (fixture, executable) = bundled_cli_fixture();
    let run = |args: &[&str]| {
        Command::new(&executable)
            .args(args)
            .current_dir(fixture.path())
            .env("HOME", fixture.path())
            .env("USERPROFILE", fixture.path())
            .env("SHADOW_TOOLCHAIN_PROJECT", fixture.path())
            .env("SHADOW_TOOLCHAIN_CACHE_DIR", fixture.path().join("cache"))
            .output()
            .unwrap()
    };
    let canonical = run(&[
        "plugin",
        "run",
        "git-safety",
        "snapshot",
        "--not-a-flag",
        "--json",
    ]);
    let legacy = run(&["plugin", "git-safety", "snapshot", "--not-a-flag", "--json"]);
    assert_eq!(canonical.status.code(), Some(2));
    assert_eq!(canonical.status, legacy.status);
    assert_eq!(canonical.stdout, legacy.stdout);
    assert_eq!(canonical.stderr, legacy.stderr);
    let payload: serde_json::Value = serde_json::from_slice(&canonical.stdout).unwrap();
    assert_eq!(payload["code"], "INVALID_ARGUMENT");
    assert_eq!(payload["status"], "error");
    for args in [
        &["plugin", "run", "--json"][..],
        &["plugin", "run", "fixture-plugin", "--json"][..],
    ] {
        let invalid = run(args);
        assert_eq!(invalid.status.code(), Some(2));
        let payload: serde_json::Value = serde_json::from_slice(&invalid.stdout).unwrap();
        assert_eq!(payload["code"], "INVALID_ARGUMENT");
        assert_eq!(payload["status"], "error");
    }

    let runtime = fixture.path().join("resources/toolchain/dist/cli");
    fs::create_dir_all(&runtime).unwrap();
    fs::write(
        runtime.join("daemon-cli.js"),
        "console.log(JSON.stringify(process.argv.slice(2))); process.exitCode = 3;\n",
    )
    .unwrap();
    let reserved = run(&["plugin", "run", "disable", "fixture-plugin", "--json"]);
    assert_eq!(reserved.status.code(), Some(2));
    let payload: serde_json::Value = serde_json::from_slice(&reserved.stdout).unwrap();
    assert_eq!(payload["code"], "INVALID_ARGUMENT");
    assert_eq!(payload["status"], "error");

    // The fixture records argv without performing a management operation.
    let legacy_manage = run(&["plugin", "disable", "fixture-plugin", "--json"]);
    assert_eq!(legacy_manage.status.code(), Some(3));
    let argv: Vec<String> = serde_json::from_slice(&legacy_manage.stdout).unwrap();
    assert_eq!(argv, ["plugin", "disable", "fixture-plugin", "--json"]);

    let tail = [
        "fixture-plugin",
        "action",
        "value --flag with spaces",
        "--json",
    ];
    let canonical = run(&[&["plugin", "run"][..], &tail].concat());
    let legacy = run(&[&["plugin"][..], &tail].concat());
    assert_eq!(canonical.status.code(), Some(3));
    assert_eq!(canonical.status, legacy.status);
    assert_eq!(canonical.stdout, legacy.stdout);
    assert_eq!(canonical.stderr, legacy.stderr);
    let argv: Vec<String> = serde_json::from_slice(&canonical.stdout).unwrap();
    assert_eq!(argv, [&["plugin"][..], &tail].concat());
}
