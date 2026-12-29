use crate::config::{
    apply_no_window, safe_rel_join, validate_single_segment, validate_url_with_hosts, AppState,
};
use crate::error::{LResult, LauncherError};
use crate::models::{JavaRuntimeStatus, ProgressEvent};
use crate::mojang::{download_batch, DownloadTask};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};

const JAVA_MANIFEST_URL: &str = "https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";
const ALLOWED_MOJANG_HOSTS: &[&str] = &["launchermeta.mojang.com", "piston-meta.mojang.com"];

fn validate_java_component(component: &str) -> LResult<&str> {
    let seg = validate_single_segment(component.trim(), "Java runtime component")?;
    if seg.len() > 48
        || !seg
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err(LauncherError::Message(format!(
            "Unsupported Java runtime component: {component}"
        )));
    }
    Ok(seg)
}

fn platform_key() -> &'static str {
    if cfg!(target_os = "windows") {
        if cfg!(target_arch = "aarch64") {
            "windows-arm64"
        } else {
            "windows-x64"
        }
    } else if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            "mac-os-arm64"
        } else {
            "mac-os"
        }
    } else {
        "linux"
    }
}

pub fn java_executable_in_dir(base: &Path) -> Option<PathBuf> {
    let exe = if cfg!(windows) { "java.exe" } else { "java" };
    let candidates = [
        base.join("bin").join(exe),
        base.join("jre.bundle").join("Contents").join("Home").join("bin").join(exe),
    ];
    candidates.into_iter().find(|p| p.exists())
}

pub fn detect_system_java() -> Option<String> {
    let exe = if cfg!(windows) { "java.exe" } else { "java" };
    let mut cmd = std::process::Command::new(exe);
    cmd.arg("-version");
    apply_no_window(&mut cmd);
    if cmd.output().is_ok() {
        return Some(exe.to_string());
    }
    None
}

pub fn component_for_major(major: u32) -> &'static str {
    if major <= 8 {
        "jre-legacy"
    } else if major <= 16 {
        "java-runtime-alpha"
    } else if major == 17 {
        "java-runtime-gamma"
    } else if major <= 21 {
        "java-runtime-delta"
    } else {
        "java-runtime-epsilon"
    }
}

pub fn list_runtime_statuses(state: &AppState) -> Vec<JavaRuntimeStatus> {
    let specs = [
        ("jre-legacy", 8u32),
        ("java-runtime-alpha", 16),
        ("java-runtime-beta", 17),
        ("java-runtime-gamma", 17),
        ("java-runtime-delta", 21),
        ("java-runtime-epsilon", 25),
    ];
    let root = state.runtimes_dir();
    specs
        .into_iter()
        .map(|(comp, major)| {
            let dir = root.join(comp);
            let found = java_executable_in_dir(&dir);
            JavaRuntimeStatus {
                component: comp.to_string(),
                major_version: major,
                installed: found.is_some(),
                path: found.map(|p| p.to_string_lossy().to_string()),
            }
        })
        .collect()
}

pub async fn ensure_java_runtime(
    app: &AppHandle,
    state: &AppState,
    component: &str,
    major_version: u32,
    instance_id: Option<String>,
) -> LResult<PathBuf> {
    // Validate component strictly as a safe Mojang runtime identifier (blocks path traversal
    // while supporting snapshot and future Mojang runtime components such as java-runtime-gamma-snapshot).
    let safe_component = validate_java_component(component)?;
    let target_dir = state.runtimes_dir().join(safe_component);
    if let Some(existing) = java_executable_in_dir(&target_dir) {
        return Ok(existing);
    }

    let _ = app.emit(
        "launch-progress",
        ProgressEvent {
            instance_id: instance_id.clone(),
            stage: "java".to_string(),
            label: format!("Downloading Java {major_version} ({safe_component})..."),
            current: 0,
            total: 100,
            percent: 5.0,
        },
    );

    let all_json: serde_json::Value = state
        .http
        .get(JAVA_MANIFEST_URL)
        .send()
        .await?
        .json()
        .await?;
    let plat = platform_key();
    let plat_obj = all_json
        .get(plat)
        .ok_or_else(|| LauncherError::Message(format!("No Java manifest found for this platform: {plat}")))?;
    let entry_arr = plat_obj
        .get(safe_component)
        .and_then(|v| v.as_array())
        .or_else(|| plat_obj.get(component_for_major(major_version)).and_then(|v| v.as_array()))
        .ok_or_else(|| LauncherError::Message(format!("Java package not found: {safe_component}")))?;
    let manifest_url = entry_arr
        .first()
        .and_then(|e| e.pointer("/manifest/url"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| LauncherError::Message("Could not get Java download URL.".to_string()))?;
    let parsed_manifest_url = validate_url_with_hosts(manifest_url, ALLOWED_MOJANG_HOSTS)?;

    let files_json: serde_json::Value = state
        .http
        .get(parsed_manifest_url)
        .send()
        .await?
        .json()
        .await?;
    let files_map = files_json
        .get("files")
        .and_then(|v| v.as_object())
        .ok_or_else(|| LauncherError::Message("Java file list is empty.".to_string()))?;

    let mut tasks = Vec::new();
    let mut executables = Vec::new();

    for (rel, info) in files_map {
        let kind = info.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let dest = safe_rel_join(&target_dir, rel)?;
        if kind == "directory" {
            fs::create_dir_all(&dest)?;
        } else if kind == "file" {
            let Some(raw) = info.pointer("/downloads/raw") else {
                continue;
            };
            let url = raw.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let sha1 = raw.get("sha1").and_then(|v| v.as_str()).map(|s| s.to_string());
            let size = raw.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            if info.get("executable").and_then(|v| v.as_bool()).unwrap_or(false) {
                executables.push(dest.clone());
            }
            tasks.push(DownloadTask {
                url,
                path: dest,
                sha1,
                size,
            });
        }
    }

    let concurrency = state.settings.lock().concurrent_downloads;
    download_batch(
        app,
        state.http.clone(),
        tasks,
        concurrency,
        instance_id,
        "java",
        &format!("Downloading Java {major_version}"),
    )
    .await?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        for exe in executables {
            if let Ok(meta) = fs::metadata(&exe) {
                let mut perms = meta.permissions();
                perms.set_mode(0o755);
                let _ = fs::set_permissions(&exe, perms);
            }
        }
    }
    #[cfg(not(unix))]
    let _ = executables;

    java_executable_in_dir(&target_dir)
        .ok_or_else(|| LauncherError::Message("Java downloaded but executable was not found.".to_string()))
}
