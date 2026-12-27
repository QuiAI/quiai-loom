fn main() {
    println!("cargo:rerun-if-env-changed=LOOM_UPDATER_PUBLIC_KEY");
    let config: serde_json::Value =
        serde_json::from_str(include_str!("tauri.conf.json")).expect("invalid tauri.conf.json");
    let key = config["plugins"]["updater"]["pubkey"]
        .as_str()
        .filter(|key| !key.is_empty() && key.trim() == *key)
        .expect("tauri.conf.json must contain the updater public key");
    // Local builds use the same trust anchor as releases, even without CI variables.
    if let Ok(expected) = std::env::var("LOOM_UPDATER_PUBLIC_KEY") {
        if !expected.trim().is_empty() && expected.trim() != key {
            panic!("LOOM_UPDATER_PUBLIC_KEY does not match the updater key in tauri.conf.json");
        }
    }
    tauri_build::build()
}
