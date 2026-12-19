use crate::daemon_manager::{ensure_daemon_started, existing_project, ManagedDaemons};
use serde_json::{json, Value};
use shadow_core::ipc::send_ndjson_request_with_timeout;
use shadow_core::workspace::resolve_workspace_endpoint;
use tauri::State;

fn unavailable(message: &str) -> Value {
    json!({
        "ok": false,
        "code": "PLUGIN_RUNTIME_UNAVAILABLE",
        "message": message,
        "incomplete": true
    })
}

fn decode_reply(raw: &str) -> Value {
    let reply: Value = match serde_json::from_str(raw) {
        Ok(reply) => reply,
        Err(_) => return unavailable("插件运行时返回了无效响应，请重新连接项目"),
    };
    if reply["ok"] == true {
        if let Some(result) = reply.get("result") {
            if result["ok"].is_boolean() {
                return result.clone();
            }
        }
    }
    if reply["error"]["code"] == "METHOD_NOT_FOUND" {
        return unavailable("当前守护进程不支持 plugin_command，请重新连接项目以切换运行时");
    }
    unavailable("插件运行时响应异常，请检查守护进程状态")
}

async fn call(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    command: &str,
    mut args: Value,
) -> Value {
    let state = state.inner().clone();
    args["command"] = json!(command);
    let request = json!({
        "id": crate::next_id("plugin"),
        "method": "plugin_command",
        "params": args,
    });
    tauri::async_runtime::spawn_blocking(move || {
        let project_root = if project_root.is_empty() {
            match crate::daemon_manager::global_service_root() {
                Ok(root) => root,
                Err(message) => return unavailable(&message),
            }
        } else {
            project_root
        };
        if existing_project(&project_root).is_err() {
            return json!({
                "ok": false, "code": "INVALID_PLUGIN_REQUEST",
                "message": "Project directory does not exist.", "incomplete": true
            });
        }
        if let Err(message) = ensure_daemon_started(&state, &project_root, false) {
            return unavailable(&message);
        }
        let endpoint = resolve_workspace_endpoint(&project_root, None);
        let timeout = if request["params"]["id"] == "graphify"
            && request["params"]["input"]["args"][0] == "build"
        {
            435_000
        } else {
            310_000
        };
        send_ndjson_request_with_timeout(&endpoint.socket_path, &request.to_string(), timeout)
            .map(|raw| decode_reply(&raw))
            .unwrap_or_else(|_| unavailable("插件请求未收到响应，请检查守护进程并核对操作结果"))
    })
    .await
    .unwrap_or_else(|_| unavailable("插件请求执行失败，请检查守护进程状态"))
}

#[tauri::command]
pub async fn plugin_list(
    state: State<'_, ManagedDaemons>,
    project_root: String,
) -> Result<Value, Value> {
    Ok(call(state, project_root, "plugin_list", json!({})).await)
}

#[tauri::command]
pub async fn plugin_status(
    state: State<'_, ManagedDaemons>,
    project_root: String,
) -> Result<Value, Value> {
    Ok(call(state, project_root, "plugin_status", json!({})).await)
}

#[tauri::command]
pub async fn plugin_doctor(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
) -> Result<Value, Value> {
    Ok(call(state, project_root, "plugin_doctor", json!({ "id": id })).await)
}

#[tauri::command]
pub async fn plugin_enable(
    switch_conflicts: Option<bool>,
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
) -> Result<Value, Value> {
    Ok(call(
        state,
        project_root,
        "plugin_enable",
        json!({ "id": id, "switchConflicts": switch_conflicts.unwrap_or(false) }),
    )
    .await)
}

#[tauri::command]
pub async fn plugin_disable(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
) -> Result<Value, Value> {
    Ok(call(state, project_root, "plugin_disable", json!({ "id": id })).await)
}

#[tauri::command]
pub async fn plugin_inherit(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
) -> Result<Value, Value> {
    Ok(call(state, project_root, "plugin_inherit", json!({ "id": id })).await)
}

#[tauri::command]
pub async fn plugin_config_get(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
) -> Result<Value, Value> {
    Ok(call(
        state,
        project_root,
        "plugin_config_get",
        json!({ "id": id }),
    )
    .await)
}

#[tauri::command]
pub async fn plugin_cache_clear(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
) -> Result<Value, Value> {
    Ok(call(
        state,
        project_root,
        "plugin_cache_clear",
        json!({ "id": id }),
    )
    .await)
}

#[tauri::command]
pub async fn plugin_restart(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
) -> Result<Value, Value> {
    Ok(call(state, project_root, "plugin_restart", json!({ "id": id })).await)
}

#[tauri::command]
pub async fn plugin_recover(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
) -> Result<Value, Value> {
    Ok(call(state, project_root, "plugin_recover", json!({ "id": id })).await)
}

#[tauri::command]
pub async fn plugin_config_set(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
    key: String,
    value: Value,
) -> Result<Value, Value> {
    Ok(call(
        state,
        project_root,
        "plugin_config_set",
        json!({ "id": id, "key": key, "value": value }),
    )
    .await)
}

#[tauri::command]
pub async fn plugin_logs(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
    tail: Option<Value>,
) -> Result<Value, Value> {
    let mut args = json!({ "id": id });
    if let Some(tail) = tail {
        args["tail"] = json!(tail);
    }
    Ok(call(state, project_root, "plugin_logs", args).await)
}

#[tauri::command]
pub async fn plugin_data(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    id: String,
    input: Value,
) -> Result<Value, Value> {
    Ok(call(
        state,
        project_root,
        "desktop_data",
        json!({ "id": id, "input": input }),
    )
    .await)
}

#[tauri::command]
pub async fn plugin_sentry(
    state: State<'_, ManagedDaemons>,
    project_root: String,
    action: String,
    input: Option<Value>,
) -> Result<Value, Value> {
    Ok(call(state, project_root, "plugin_sentry", json!({
        "id": "sentry-observability", "action": action, "input": input.unwrap_or(json!({})), "caller": "desktop"
    })).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forwards_identical_success_and_failure_envelopes() {
        for result in [
            json!({ "ok": true, "result": [] }),
            json!({ "ok": false, "code": "PLUGIN_CIRCUIT_OPEN", "message": "Open", "incomplete": true }),
        ] {
            let raw = json!({ "id": "1", "ok": true, "result": result }).to_string();
            assert_eq!(decode_reply(&raw), result);
        }
        for raw in ["{}", "not-json"] {
            let failure = decode_reply(raw);
            assert_eq!(failure["code"], "PLUGIN_RUNTIME_UNAVAILABLE");
            assert_eq!(failure["ok"], false);
            assert_eq!(failure["incomplete"], true);
        }
    }

    #[test]
    fn identifies_an_unsupported_plugin_method_after_a_daemon_switch() {
        let failure = decode_reply(r#"{"ok":false,"error":{"code":"METHOD_NOT_FOUND"}}"#);
        assert_eq!(failure["code"], "PLUGIN_RUNTIME_UNAVAILABLE");
        assert_eq!(failure["incomplete"], true);
        assert!(failure["message"]
            .as_str()
            .unwrap()
            .contains("plugin_command"));
    }
}
