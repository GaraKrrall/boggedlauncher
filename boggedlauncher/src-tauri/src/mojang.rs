use crate::config::{
    safe_rel_join, sha1_hex, validate_https_host, validate_single_segment, validate_version_id,
    AppState,
};
use crate::error::{LResult, LauncherError};
use crate::models::{ProgressEvent, VersionSummary};
use futures_util::StreamExt;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::sync::Semaphore;

const MAX_DOWNLOAD_BYTES: usize = 512 * 1024 * 1024;
const MAX_NATIVE_FILES: usize = 256;
const MAX_NATIVE_UNCOMPRESSED: u64 = 128 * 1024 * 1024;

pub const MANIFEST_URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

pub async fn fetch_version_manifest(state: &AppState) -> LResult<Vec<VersionSummary>> {
    let cache_path = state.data_dir().join("cache").join("version_manifest_v2.json");
    let raw = match state.http.get(MANIFEST_URL).send().await {
        Ok(res) if res.status().is_success() => {
            let text = res.text().await?;
            let _ = fs::write(&cache_path, &text);
            text
        }
        _ if cache_path.exists() => fs::read_to_string(&cache_path)?,
        _ => return Err(LauncherError::Message("Failed to fetch Mojang version list.".to_string())),
    };

    let json: serde_json::Value = serde_json::from_str(&raw)?;
    let versions_dir = state.mc_root().join("versions");
    let arr = json
        .get("versions")
        .and_then(|v| v.as_array())
        .ok_or_else(|| LauncherError::Message("Invalid Mojang version manifest.".to_string()))?;

    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let version_type = item.get("type").and_then(|v| v.as_str()).unwrap_or("release").to_string();
        let url = item.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let release_time = item
            .get("releaseTime")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let installed = versions_dir.join(&id).join(format!("{id}.jar")).exists()
            && versions_dir.join(&id).join(format!("{id}.json")).exists();
        out.push(VersionSummary {
            id,
            version_type,
            url,
            release_time,
            installed,
        });
    }
    Ok(out)
}

pub async fn fetch_version_json(state: &AppState, version_id: &str) -> LResult<serde_json::Value> {
    let safe_id = validate_version_id(version_id)?;
    let local = state
        .mc_root()
        .join("versions")
        .join(safe_id)
        .join(format!("{safe_id}.json"));
    if local.exists() {
        let raw = fs::read_to_string(&local)?;
        return Ok(serde_json::from_str(&raw)?);
    }
    let manifest = fetch_version_manifest(state).await?;
    let entry = manifest
        .into_iter()
        .find(|v| v.id == safe_id)
        .ok_or_else(|| LauncherError::Message(format!("Minecraft version not found: {safe_id}")))?;
    validate_https_host(&entry.url, &["piston-meta.mojang.com", "launchermeta.mojang.com"])?;
    let raw = state.http.get(&entry.url).send().await?.text().await?;
    let parsed: serde_json::Value = serde_json::from_str(&raw)?;
    if let Some(parent) = local.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&local, &raw)?;
    Ok(parsed)
}

pub fn remove_cached_version(state: &AppState, version_id: &str) -> LResult<()> {
    let safe_id = validate_version_id(version_id)?;
    let dir = state.mc_root().join("versions").join(safe_id);
    if dir.exists() {
        if fs::symlink_metadata(&dir).map(|m| m.file_type().is_symlink()).unwrap_or(true) {
            return Err(LauncherError::Message("Refusing to remove symlinked version folder.".to_string()));
        }
        fs::remove_dir_all(dir)?;
    }
    Ok(())
}

pub fn current_os_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "osx"
    } else {
        "linux"
    }
}

pub fn current_arch_tag() -> &'static str {
    if cfg!(target_arch = "x86_64") {
        "64"
    } else if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "32"
    }
}

pub fn rules_allow(rules: Option<&serde_json::Value>) -> bool {
    let Some(arr) = rules.and_then(|v| v.as_array()) else {
        return true;
    };
    if arr.is_empty() {
        return true;
    }
    let os_name = current_os_name();
    let arch = std::env::consts::ARCH;
    let mut allowed = false;
    for rule in arr {
        let action = rule.get("action").and_then(|v| v.as_str()).unwrap_or("allow");
        if rule.get("features").is_some() {
            continue;
        }
        let mut matches = true;
        if let Some(os_obj) = rule.get("os") {
            if let Some(name) = os_obj.get("name").and_then(|v| v.as_str()) {
                if name != os_name {
                    matches = false;
                }
            }
            if let Some(rule_arch) = os_obj.get("arch").and_then(|v| v.as_str()) {
                let is_arm = arch == "aarch64";
                if rule_arch == "arm64" && !is_arm {
                    matches = false;
                } else if (rule_arch == "x86" || rule_arch == "x64") && is_arm {
                    matches = false;
                } else if rule_arch == "x86" && arch == "x86_64" {
                    matches = false;
                }
            }
        }
        if matches {
            allowed = action == "allow";
        }
    }
    allowed
}

pub fn maven_coord_to_path(coord: &str) -> Option<String> {
    let (main_part, ext) = match coord.split_once('@') {
        Some((m, e)) => (m, e),
        None => (coord, "jar"),
    };
    if ext.is_empty() || !ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    let parts: Vec<&str> = main_part.split(':').collect();
    if parts.len() < 3 || parts.len() > 4 {
        return None;
    }
    if parts[0].is_empty()
        || parts[0].split('.').any(|seg| validate_single_segment(seg).is_err())
    {
        return None;
    }
    let artifact = validate_single_segment(parts[1]).ok()?;
    let version = validate_single_segment(parts[2]).ok()?;
    let group_path = parts[0].replace('.', "/");
    let filename = if parts.len() >= 4 {
        let classifier = validate_single_segment(parts[3]).ok()?;
        format!("{artifact}-{version}-{classifier}.{ext}")
    } else {
        format!("{artifact}-{version}.{ext}")
    };
    Some(format!("{group_path}/{artifact}/{version}/{filename}"))
}

#[derive(Clone)]
pub struct DownloadTask {
    pub url: String,
    pub path: PathBuf,
    pub sha1: Option<String>,
    pub size: u64,
}

pub async fn download_file_verified(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    expected_sha1: Option<&str>,
) -> LResult<()> {
    if dest.exists() {
        if let Some(expected) = expected_sha1 {
            if let Ok(existing) = fs::read(dest) {
                if sha1_hex(&existing).eq_ignore_ascii_case(expected) {
                    return Ok(());
                }
            }
        } else if fs::metadata(dest).map(|m| m.len() > 0).unwrap_or(false) {
            return Ok(());
        }
    }

    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }

    let parsed_url = reqwest::Url::parse(url.trim())
        .map_err(|_| LauncherError::Message(format!("Invalid download URL: {url}")))?;
    crate::config::validate_public_https_url(&parsed_url)?;

    let mut last_err = String::new();
    for _ in 0..3 {
        match client.get(parsed_url.clone()).send().await {
            Ok(res) if res.status().is_success() => {
                if let Some(len) = res.content_length() {
                    if len as usize > MAX_DOWNLOAD_BYTES {
                        return Err(LauncherError::Message("Download exceeds size limit.".to_string()));
                    }
                }
                let mut data = Vec::new();
                let mut stream = res.bytes_stream();
                let mut read_ok = true;
                while let Some(chunk) = stream.next().await {
                    match chunk {
                        Ok(b) => {
                            if data.len().saturating_add(b.len()) > MAX_DOWNLOAD_BYTES {
                                return Err(LauncherError::Message("Download exceeds size limit.".to_string()));
                            }
                            data.extend_from_slice(&b);
                        }
                        Err(e) => {
                            last_err = e.to_string();
                            read_ok = false;
                            break;
                        }
                    }
                }
                if !read_ok {
                    continue;
                }
                if let Some(expected) = expected_sha1.filter(|s| !s.trim().is_empty()) {
                    let actual = sha1_hex(&data);
                    if !actual.eq_ignore_ascii_case(expected.trim()) {
                        last_err = format!("SHA-1 mismatch: {url}");
                        continue;
                    }
                }
                let fname = dest.file_name().and_then(|n| n.to_str()).unwrap_or("dl");
                let tmp = dest.with_file_name(format!(".{fname}.{}.part", uuid::Uuid::new_v4()));
                fs::write(&tmp, &data)?;
                if let Err(e) = fs::rename(&tmp, dest).or_else(|_| {
                    if dest.exists() {
                        let _ = fs::remove_file(dest);
                    }
                    fs::rename(&tmp, dest)
                }) {
                    let _ = fs::remove_file(&tmp);
                    return Err(e.into());
                }
                return Ok(());
            }
            Ok(res) => last_err = format!("HTTP {} ({url})", res.status()),
            Err(e) => last_err = e.to_string(),
        }
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
    }
    Err(LauncherError::Message(format!("Download failed: {last_err}")))
}

pub async fn download_batch(
    app: &AppHandle,
    client: reqwest::Client,
    tasks: Vec<DownloadTask>,
    concurrency: usize,
    instance_id: Option<String>,
    stage: &str,
    prefix: &str,
) -> LResult<()> {
    let total = tasks.len() as u64;
    if total == 0 {
        return Ok(());
    }
    let sem = Arc::new(Semaphore::new(concurrency.clamp(1, 24)));
    let done = Arc::new(AtomicU64::new(0));
    let mut handles = Vec::with_capacity(tasks.len());
    let stage_s = stage.to_string();
    let prefix_s = prefix.to_string();

    for task in tasks {
        let permit = sem.clone().acquire_owned().await.map_err(|e| LauncherError::Message(e.to_string()))?;
        let http = client.clone();
        let app_c = app.clone();
        let done_c = done.clone();
        let inst_c = instance_id.clone();
        let st = stage_s.clone();
        let pf = prefix_s.clone();
        handles.push(tokio::spawn(async move {
            let _ = task.size;
            let res = download_file_verified(&http, &task.url, &task.path, task.sha1.as_deref()).await;
            drop(permit);
            let current = done_c.fetch_add(1, Ordering::Relaxed) + 1;
            if current == 1 || current == total || current % 8 == 0 {
                let pct = (current as f64 / total as f64) * 100.0;
                let _ = app_c.emit(
                    "launch-progress",
                    ProgressEvent {
                        instance_id: inst_c,
                        stage: st,
                        label: format!("{pf}: {current} / {total}"),
                        current,
                        total,
                        percent: pct,
                    },
                );
            }
            res
        }));
    }

    for h in handles {
        h.await??;
    }
    Ok(())
}

pub fn extract_native_jar(jar_path: &Path, natives_dir: &Path) -> LResult<()> {
    let file = fs::File::open(jar_path)?;
    let mut archive = zip::ZipArchive::new(file)?;
    if archive.len() > MAX_NATIVE_FILES {
        return Err(LauncherError::Message("Native archive exceeds entry limit.".to_string()));
    }
    fs::create_dir_all(natives_dir)?;
    let mut total_bytes: u64 = 0;
    for i in 0..archive.len() {
        let entry = archive.by_index(i)?;
        if entry.unix_mode().map(|m| (m & 0o170000) == 0o120000).unwrap_or(false) {
            continue;
        }
        let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let rel_str = rel.to_string_lossy();
        if rel_str.starts_with("META-INF") || entry.is_dir() {
            continue;
        }
        let target = safe_rel_join(natives_dir, &rel_str)?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = fs::File::create(target)?;
        let remaining = MAX_NATIVE_UNCOMPRESSED.saturating_sub(total_bytes);
        let mut limited = entry.take(remaining.saturating_add(1));
        let copied = std::io::copy(&mut limited, &mut out)?;
        total_bytes = total_bytes.saturating_add(copied);
        if total_bytes > MAX_NATIVE_UNCOMPRESSED {
            return Err(LauncherError::Message("Native archive exceeds uncompressed size limit.".to_string()));
        }
    }
    Ok(())
}
