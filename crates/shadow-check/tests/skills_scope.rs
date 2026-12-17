use std::{fs, process::Command};

#[test]
fn global_skill_commands_ignore_cwd_and_reject_conflicting_scopes() {
    let scratch = tempfile::tempdir().unwrap();
    let home = scratch.path().canonicalize().unwrap();
    let host = home.join("host");
    let project_skill = host.join(".claude/skills/quiteer-shadow");
    fs::create_dir_all(&project_skill).unwrap();
    fs::write(project_skill.join("SKILL.md"), "personal").unwrap();

    let run = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_shadow-check"))
            .arg("skills")
            .args(args)
            .current_dir(&host)
            .env("HOME", &home)
            .env("USERPROFILE", &home)
            .env("CODEX_HOME", home.join(".codex"))
            .env("CLAUDE_CONFIG_DIR", home.join(".claude"))
            .env("SHADOW_TOOLCHAIN_CACHE_DIR", home.join("cache"))
            .env("SHADOW_TOOLCHAIN_PROJECT", &host)
            .output()
            .unwrap()
    };
    let json = |args: &[&str]| {
        let result = run(args);
        assert!(result.status.success(), "{result:?}");
        serde_json::from_slice::<serde_json::Value>(&result.stdout).unwrap()
    };

    assert_eq!(json(&["installed", "--global"]), serde_json::json!([]));
    assert_eq!(json(&["installed", "global"]), serde_json::json!([]));
    assert_eq!(json(&["installed"])[0]["origin"], "repository");

    let path = host.to_str().unwrap();
    let inline = format!("--project={path}");
    for args in [
        &["installed", "--project", path, "--global"][..],
        &["installed", "--global", &inline],
        &["uninstall", "id", "--global", "--project", path],
        &["install", "node-test-runner", "project", "--global"],
        &["install", "quiteer-shadow", "global", "--project", path],
        &["installed", "--project"],
        &["installed", "--global=false"],
    ] {
        let result = run(args);
        assert!(!result.status.success(), "{args:?}");
        let error: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
        assert_eq!(error["code"], "INVALID_SCOPE");
        assert_eq!(error["incomplete"], true);
    }
    assert_eq!(
        json(&["--global", "install", "quiteer-shadow"])["installed"],
        true
    );
    let installed = json(&["installed", "--global"]);
    let rows = installed.as_array().unwrap();
    assert_eq!(rows.len(), 3);
    assert!(rows.iter().all(|row| row["origin"] == "global"));
    let id = rows[0]["id"].as_str().unwrap();
    assert_eq!(json(&["uninstall", id, "--global"])["removed"], 1);
    assert_eq!(
        json(&["--global", "installed"]).as_array().unwrap().len(),
        2
    );
    assert_eq!(
        fs::read_to_string(project_skill.join("SKILL.md")).unwrap(),
        "personal"
    );
    assert!(!home.join(".config/quiteer-loom/global-service").exists());
}
