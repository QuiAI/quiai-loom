use serde_json::Value;

pub fn merge_mcp_profile(old: &str, generated: &str) -> Result<String, String> {
    let mut profile: Value =
        serde_json::from_str(if old.is_empty() { "{}" } else { old }).map_err(|e| e.to_string())?;
    let generated: Value = serde_json::from_str(generated).map_err(|e| e.to_string())?;
    let servers = profile
        .as_object_mut()
        .ok_or("MCP 用户配置应为对象")?
        .entry("mcpServers")
        .or_insert_with(|| serde_json::json!({}))
        .as_object_mut()
        .ok_or("mcpServers 应为对象")?;
    let incoming = generated["mcpServers"]
        .as_object()
        .ok_or("缺少 mcpServers")?;
    for (name, desired) in incoming {
        if name != "shadow-toolchain" && servers.contains_key(name) {
            continue;
        }
        let server = servers
            .entry(name)
            .or_insert_with(|| serde_json::json!({}))
            .as_object_mut()
            .ok_or("同名 MCP 配置无效")?;
        if server.contains_key("url") || server.get("type").is_some_and(|v| v != "stdio") {
            return Err(format!("同名 MCP 配置冲突：{name}"));
        }
        let fields = desired.as_object().ok_or("生成的 MCP 配置应为对象")?;
        for (key, value) in fields {
            server.insert(key.clone(), value.clone());
        }
    }
    Ok(serde_json::to_string_pretty(&profile).map_err(|e| e.to_string())? + "\n")
}

pub fn merge_hooks(old: &str, generated: &str) -> Result<String, String> {
    let mut doc: Value = serde_json::from_str(if old.trim().is_empty() { "{}" } else { old })
        .map_err(|e| format!("hooks.json: {e}"))?;
    let root = doc.as_object_mut().ok_or("hooks.json 应为对象")?;
    let hooks = root
        .entry("hooks")
        .or_insert_with(|| serde_json::json!({}))
        .as_object_mut()
        .ok_or("hooks 应为对象")?;
    // Remove retired Loom hooks (for example the removed PostToolUse check)
    // before inserting the currently managed handlers.
    let existing_events: Vec<String> = hooks.keys().cloned().collect();
    for event in existing_events {
        if let Some(rows) = hooks.get_mut(&event).and_then(Value::as_array_mut) {
            strip_loom_rows(rows);
            if rows.is_empty() {
                hooks.remove(&event);
            }
        }
    }
    let desired: Value = serde_json::from_str(generated).map_err(|e| e.to_string())?;
    for (event, rows) in desired["hooks"].as_object().ok_or("缺少生成的 hooks")? {
        let list = hooks
            .entry(event)
            .or_insert_with(|| serde_json::json!([]))
            .as_array_mut()
            .ok_or_else(|| format!("hooks.{event} 应为数组"))?;
        for row in rows.as_array().ok_or("生成的 hooks 应为数组")? {
            if !list.contains(row) {
                list.push(row.clone());
            }
        }
    }
    Ok(serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())? + "\n")
}

fn is_loom_hook_command(value: &Value) -> bool {
    let Some(command) = value.get("command").and_then(Value::as_str) else {
        return false;
    };
    let command = command.trim();
    if !command.to_ascii_lowercase().contains("shadow-check") {
        return false;
    }
    ["bootstrap", "guard", "--fresh", "source-prompt"]
        .iter()
        .any(|sub| command.contains(&format!(" {} ", sub)))
}

fn strip_loom_rows(rows: &mut Vec<Value>) {
    rows.retain_mut(|row| {
        if let Some(nested) = row.get_mut("hooks").and_then(Value::as_array_mut) {
            nested.retain(|hook| !is_loom_hook_command(hook));
            return !nested.is_empty();
        }
        !is_loom_hook_command(row)
    });
}

/// Antigravity hooks are named top-level objects. Drop the legacy Claude-style
/// Loom wrapper and merge the managed handlers under "quiteer-loom".
pub fn merge_agy_hooks(old: &str, generated: &str) -> Result<String, String> {
    let mut doc: Value = serde_json::from_str(if old.trim().is_empty() { "{}" } else { old })
        .map_err(|e| format!("hooks.json: {e}"))?;
    let root = doc.as_object_mut().ok_or("hooks.json 应为对象")?;
    if let Some(legacy) = root.get_mut("hooks").and_then(Value::as_object_mut) {
        let events: Vec<String> = legacy.keys().cloned().collect();
        for event in events {
            if let Some(rows) = legacy.get_mut(&event).and_then(Value::as_array_mut) {
                strip_loom_rows(rows);
                if rows.is_empty() {
                    legacy.remove(&event);
                }
            }
        }
        if legacy.is_empty() {
            root.remove("hooks");
        }
    }
    let generated: Value = serde_json::from_str(generated).map_err(|e| e.to_string())?;
    let incoming = generated["quiteer-loom"]
        .as_object()
        .ok_or("缺少生成的 quiteer-loom hooks")?;
    if !root.get("quiteer-loom").is_some_and(Value::is_object) {
        root.insert("quiteer-loom".into(), serde_json::json!({}));
    }
    let hooks = root
        .get_mut("quiteer-loom")
        .and_then(Value::as_object_mut)
        .unwrap();
    for (event, rows) in incoming {
        let list = hooks
            .entry(event.clone())
            .or_insert_with(|| serde_json::json!([]))
            .as_array_mut()
            .ok_or_else(|| format!("quiteer-loom.{event} 应为数组"))?;
        strip_loom_rows(list);
        for row in rows.as_array().ok_or("生成的 hooks 应为数组")? {
            if !list.contains(row) {
                list.push(row.clone());
            }
        }
    }
    let stale_events: Vec<String> = hooks
        .keys()
        .filter(|event| !incoming.contains_key(*event))
        .cloned()
        .collect();
    for event in stale_events {
        if let Some(rows) = hooks.get_mut(&event).and_then(Value::as_array_mut) {
            strip_loom_rows(rows);
            if rows.is_empty() {
                hooks.remove(&event);
            }
        }
    }
    Ok(serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())? + "\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_setup_preserves_user_permissions_hooks_and_servers() {
        let old = r#"{"model":"personal","permissions":{"deny":["Bash"]},"hooks":{"Stop":[{"handler":"user"}],"SessionStart":[{"handler":"first"}]}}"#;
        let generated = r#"{"hooks":{"SessionStart":[{"handler":"loom"}]}}"#;
        let once = merge_hooks(old, generated).unwrap();
        assert_eq!(merge_hooks(&once, generated).unwrap(), once);
        let doc: Value = serde_json::from_str(&once).unwrap();
        assert_eq!(doc["model"], "personal");
        assert_eq!(doc["permissions"]["deny"][0], "Bash");
        assert_eq!(doc["hooks"]["Stop"][0]["handler"], "user");
        assert_eq!(doc["hooks"]["SessionStart"][0]["handler"], "first");
        let mcp = r#"{"mcpServers":{"shadow-toolchain":{"command":"shadow-mcp","args":[]}}}"#;
        let profile =
            merge_mcp_profile(r#"{"mcpServers":{"mine":{"command":"other"}}}"#, mcp).unwrap();
        let active: Value = serde_json::from_str(&profile).unwrap();
        assert_eq!(active["mcpServers"]["mine"]["command"], "other");
        assert!(merge_mcp_profile(r#"{"mcpServers":{"shadow-toolchain":{"type":"http","url":"https://example.invalid"}}}"#, mcp).is_err());
        assert!(merge_hooks(r#"{"hooks":{"SessionStart":{}}}"#, generated).is_err());
    }

    #[test]
    fn antigravity_setup_migrates_legacy_hooks_and_preserves_named_entries() {
        let old = r#"{"hooks":{"PostToolUse":[{"matcher":"Edit","hooks":[{"command":"shadow-check --fresh --agent antigravity"},{"command":"custom"}]}]},"personal":{"Stop":[]}}"#;
        let generated = r#"{"quiteer-loom":{"SessionStart":[{"type":"command","command":"shadow-check bootstrap --agent antigravity"}],"PreToolUse":[{"matcher":"run_command","hooks":[{"type":"command","command":"shadow-check guard --agent antigravity"}]}]}}"#;
        let once = merge_agy_hooks(old, generated).unwrap();
        let doc: Value = serde_json::from_str(&once).unwrap();
        let legacy = &doc["hooks"]["PostToolUse"][0]["hooks"];
        assert_eq!(legacy.as_array().unwrap().len(), 1);
        assert_eq!(legacy[0]["command"], "custom");
        assert_eq!(doc["personal"]["Stop"], serde_json::json!([]));
        assert_eq!(doc["quiteer-loom"]["SessionStart"][0]["command"], "shadow-check bootstrap --agent antigravity");
        assert_eq!(doc["quiteer-loom"]["PreToolUse"][0]["matcher"], "run_command");
        assert_eq!(merge_agy_hooks(&once, generated).unwrap(), once);
    }
}
