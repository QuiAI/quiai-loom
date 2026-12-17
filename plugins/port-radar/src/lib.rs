use shadow_core::json::escape_json_string;
use shadow_core::plugin::output;
#[cfg(any(windows, test))]
use std::collections::HashMap;
use std::process::{Command, Output};
use std::time::Instant;

/// Process names are optional. Take a local Tool Help snapshot instead of waiting
/// for tasklist to collect session and memory details for every process.
#[cfg(windows)]
fn process_names(deadline: Instant) -> HashMap<u32, String> {
    use std::os::windows::io::{AsRawHandle, HandleOrInvalid, OwnedHandle, RawHandle};

    const TH32CS_SNAPPROCESS: u32 = 2;

    // PROCESSENTRY32W from tlhelp32.h. The heap ID is pointer-sized on both ABIs.
    #[repr(C)]
    struct ProcessEntry {
        size: u32,
        usage: u32,
        pid: u32,
        default_heap: usize,
        module: u32,
        threads: u32,
        parent: u32,
        priority: i32,
        flags: u32,
        exe: [u16; 260],
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> RawHandle;
        fn Process32FirstW(snapshot: RawHandle, entry: *mut ProcessEntry) -> i32;
        fn Process32NextW(snapshot: RawHandle, entry: *mut ProcessEntry) -> i32;
    }

    let mut names = HashMap::new();
    if Instant::now() >= deadline {
        return names;
    }
    // SAFETY: The API returns an owned handle or INVALID_HANDLE_VALUE.
    let snapshot = unsafe {
        HandleOrInvalid::from_raw_handle(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0))
    };
    let Ok(snapshot) = OwnedHandle::try_from(snapshot) else {
        return names;
    };
    // SAFETY: ProcessEntry contains only integers. The initialized buffer is
    // writable for the reported size and the snapshot lives through enumeration.
    let mut entry: ProcessEntry = unsafe { std::mem::zeroed() };
    entry.size = std::mem::size_of::<ProcessEntry>() as u32;
    let mut found = unsafe { Process32FirstW(snapshot.as_raw_handle(), &mut entry) };
    while found != 0 && Instant::now() < deadline {
        let end = entry
            .exe
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(entry.exe.len());
        if end > 0 {
            names.insert(entry.pid, String::from_utf16_lossy(&entry.exe[..end]));
        }
        found = unsafe { Process32NextW(snapshot.as_raw_handle(), &mut entry) };
    }
    names
}

#[cfg(any(windows, test))]
fn listener_name(names: &HashMap<u32, String>, pid: u32) -> &str {
    let fallback = if pid == 4 { "System" } else { "unknown" };
    names.get(&pid).map(String::as_str).unwrap_or(fallback)
}

/// 1. 端口与僵尸进程雷达：扫描当前监听的开发端口
pub fn scan_listening_ports(deadline: Instant) -> Result<String, String> {
    let mut entries = Vec::new();

    #[cfg(not(windows))]
    {
        let output = listening_ports(deadline)?;
        let text = String::from_utf8_lossy(&output.stdout);
        for line in text.lines().skip(1) {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() < 9 {
                continue;
            }
            let command = cols[0];
            let Ok(pid) = cols[1].parse::<u32>() else {
                continue;
            };
            let addr = cols[cols.len() - 2];
            if let Some(port) = addr.rsplit(':').next().and_then(|p| p.parse::<u16>().ok()) {
                entries.push(format!(
                    r#"{{"command":{},"pid":{},"port":{},"address":{}}}"#,
                    escape_json_string(command),
                    pid,
                    port,
                    escape_json_string(addr)
                ));
            }
        }
    }

    #[cfg(windows)]
    {
        use std::collections::HashSet;

        // Always give the required listener query its full budget.
        let output = listening_ports(deadline)?;
        let pid_names = process_names(deadline);
        let text = String::from_utf8_lossy(&output.stdout);
        let mut seen: HashSet<(&str, u32)> = HashSet::new();
        let mut parsed_rows = Vec::new();

        for line in text.lines() {
            if !line.contains("LISTENING") {
                continue;
            }
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() < 5 {
                continue;
            }
            let addr = cols[1];
            let pid_num = match cols[4].parse::<u32>() {
                Ok(n) => n,
                Err(_) => continue,
            };
            let port_num = match addr.rsplit(':').next().and_then(|p| p.parse::<u32>().ok()) {
                Some(n) => n,
                None => continue,
            };
            if !seen.insert((addr, pid_num)) {
                continue;
            }
            parsed_rows.push((port_num, pid_num, addr));
        }

        parsed_rows.sort_by_key(|(port, pid, _)| (*port, *pid));
        for (port_num, pid_num, addr) in parsed_rows {
            entries.push(format!(
                r#"{{"command":{},"pid":{},"port":{},"address":{}}}"#,
                escape_json_string(listener_name(&pid_names, pid_num)),
                pid_num,
                port_num,
                escape_json_string(addr)
            ));
        }
    }

    Ok(format!("[{}]", entries.join(",")))
}

pub fn kill_process_by_pid(pid: u32, deadline: Instant) -> Result<(), String> {
    if pid <= 1
        || pid == std::process::id()
        || (!cfg!(windows) && pid > i32::MAX as u32)
        || (cfg!(windows) && pid == 4)
    {
        return Err(format!("PID {pid} 受保护或无效"));
    }
    #[cfg(not(windows))]
    let status = output(
        Command::new("kill").args(["-TERM", &pid.to_string()]),
        deadline,
    )
    .map(|out| out.status)
    .map_err(|e| format!("终止进程失败: {}", e))?;

    #[cfg(windows)]
    let status = output(
        Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]),
        deadline,
    )
    .map(|out| out.status)
    .map_err(|e| format!("终止进程失败: {}", e))?;

    if status.success() {
        Ok(())
    } else {
        Err(format!("未能终止 PID {}（可能权限不足或进程已退出）", pid))
    }
}

fn command_text(bytes: &[u8]) -> String {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_owned();
    }
    #[cfg(windows)]
    if let Ok(len) = i32::try_from(bytes.len()) {
        // netstat with a redirected pipe uses the system OEM code page.
        #[link(name = "kernel32")]
        extern "system" {
            fn MultiByteToWideChar(
                cp: u32,
                flags: u32,
                src: *const u8,
                len: i32,
                dst: *mut u16,
                cap: i32,
            ) -> i32;
        }
        let mut wide = vec![0u16; bytes.len()];
        // SAFETY: src has len readable bytes, dst has len writable UTF-16 units.
        let count =
            unsafe { MultiByteToWideChar(1, 0, bytes.as_ptr(), len, wide.as_mut_ptr(), len) };
        if count > 0 {
            return String::from_utf16_lossy(&wide[..count as usize]);
        }
    }
    String::from_utf8_lossy(bytes).into_owned()
}

pub fn raw_listening_ports(deadline: Instant) -> Result<String, String> {
    listening_ports(deadline).map(|out| command_text(&out.stdout))
}

fn listening_ports(deadline: Instant) -> Result<Output, String> {
    #[cfg(not(windows))]
    let (tool, result) = (
        "lsof",
        output(
            Command::new("lsof").args(["-nP", "-iTCP", "-sTCP:LISTEN"]),
            deadline,
        ),
    );
    #[cfg(windows)]
    let (tool, result) = {
        use std::os::windows::process::CommandExt;
        (
            "netstat",
            output(
                Command::new("netstat")
                    .args(["-ano", "-p", "TCP"])
                    .creation_flags(0x08000000),
                deadline,
            ),
        )
    };
    let output = result.map_err(|err| format!("{tool} 端口查询失败: {err}"))?;
    let empty = !cfg!(windows)
        && output.status.code() == Some(1)
        && output.stdout.is_empty()
        && output.stderr.is_empty();
    if !output.status.success() && !empty {
        return Err(format!(
            "{tool} 端口查询失败 ({}): {}",
            output.status,
            command_text(&output.stderr).trim()
        ));
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn windows_scan_resolves_listener_owner() {
        use shadow_core::json::parse_json;
        use std::net::TcpListener;
        use std::time::Duration;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let exe = std::env::current_exe().unwrap();
        let ports = scan_listening_ports(Instant::now() + Duration::from_secs(5)).unwrap();
        let parsed = parse_json(&ports).unwrap();
        let row = parsed
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row.get("address").and_then(|v| v.as_str()) == Some(address.as_str()))
            .unwrap();
        assert_eq!(
            row.get("pid").unwrap().as_u64(),
            Some(std::process::id() as u64)
        );
        assert_eq!(
            row.get("command").unwrap().as_str(),
            exe.file_name().unwrap().to_str()
        );
    }

    #[test]
    fn missing_process_metadata_does_not_hide_listeners() {
        #[cfg(windows)]
        assert!(process_names(Instant::now()).is_empty());
        let names = HashMap::new();
        assert_eq!(listener_name(&names, 4), "System");
        assert_eq!(listener_name(&names, 1234), "unknown");
        let names = HashMap::from([(1234, "本地服务.exe".to_string())]);
        assert_eq!(listener_name(&names, 1234), "本地服务.exe");
    }

    #[test]
    fn expired_scan_still_reports_a_timeout() {
        let error = scan_listening_ports(Instant::now()).unwrap_err();
        assert!(error.contains("PLUGIN_TIMEOUT"));
    }

    #[test]
    fn rejects_non_process_and_own_ids_without_signaling() {
        for pid in [0, 1, std::process::id()] {
            assert!(kill_process_by_pid(pid, Instant::now())
                .unwrap_err()
                .contains("受保护或无效"));
        }
    }
}
