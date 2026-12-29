use crate::config::{
    sha1_hex, validate_https_url, validate_url_with_hosts, validate_version_id, AppState,
};
use crate::error::{LResult, LauncherError};
use crate::models::{ProgressEvent, VersionSummary};
use futures_util::StreamExt;
use sha1::Digest;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::sync::Semaphore;

pub const MANIFEST_URL: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const ALLOWED_MOJANG_META_HOSTS: &[&str] = &["piston-meta.mojang.com", "launchermeta.mojang.com"];
const MAX_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;
const MAX_NATIVE_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
const MAX_NATIVE_TOTAL_BYTES: u64 = 512 * 1024 * 1024;
const MAX_NATIVE_ENTRIES: usize = 2000;

fn sha1_file_hex(path: &Path) -> LResult<String> {
    let mut file = fs::File::open(path)?;
    let mut hasher = sha1::Sha1::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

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
    let safe_ver = validate_version_id(version_id)?;
    let versions_root = state.mc_root().join("versions");
    let local = versions_root
        .join(safe_ver)
        .join(format!("{safe_ver}.json"));
    if local.exists() {
        let raw = fs::read_to_string(&local)?;
        return Ok(serde_json::from_str(&raw)?);
    }

    // Fetch raw manifest so we can verify both the Mojang URL host and the version JSON SHA-1.
    let _ = fetch_version_manifest(state).await?;
    let cache_path = state.data_dir().join("cache").join("version_manifest_v2.json");
    let manifest_raw = fs::read_to_string(&cache_path)?;
    let manifest_json: serde_json::Value = serde_json::from_str(&manifest_raw)?;
    let entry = manifest_json
        .get("versions")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|v| v.get("id").and_then(|x| x.as_str()) == Some(safe_ver))
        })
        .ok_or_else(|| LauncherError::Message(format!("Minecraft version not found: {safe_ver}")))?;
    let entry_url = entry
        .get("url")
        .and_then(|v| v.as_str())
        .ok_or_else(|| LauncherError::Message("Version manifest entry missing URL.".to_string()))?;
    let parsed_url = validate_url_with_hosts(entry_url, ALLOWED_MOJANG_META_HOSTS)?;
    let expected_sha1 = entry.get("sha1").and_then(|v| v.as_str());

    let raw_bytes = state.http.get(parsed_url).send().await?.bytes().await?;
    if let Some(expected) = expected_sha1 {
        if !expected.is_empty() && !sha1_hex(&raw_bytes).eq_ignore_ascii_case(expected) {
            return Err(LauncherError::Message(format!(
                "SHA-1 verification failed for version manifest {safe_ver}."
            )));
        }
    }
    let raw = String::from_utf8(raw_bytes.to_vec())
        .map_err(|_| LauncherError::Message("Version JSON is not valid UTF-8.".to_string()))?;
    let parsed: serde_json::Value = serde_json::from_str(&raw)?;
    if let Some(parent) = local.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&local, &raw)?;
    Ok(parsed)
}

pub fn remove_cached_version(state: &AppState, version_id: &str) -> LResult<()> {
    let safe_ver = validate_version_id(version_id)?;
    let versions_root = state.mc_root().join("versions");
    let dir = versions_root.join(safe_ver);
    if dir.exists() {
        let canon_root = fs::canonicalize(&versions_root)?;
        let canon_dir = fs::canonicalize(&dir)?;
        if !canon_dir.starts_with(&canon_root) || canon_dir == canon_root {
            return Err(LauncherError::Message("Invalid cached version path.".to_string()));
        }
        fs::remove_dir_all(canon_dir)?;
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
    let valid_part = |s: &str| {
        !s.is_empty()
            && s != "."
            && s != ".."
            && !s.contains("..")
            && !s.contains(['/', '\\', ':', '\0'])
            && !s.chars().any(|c| c.is_control())
    };
    if !valid_part(ext) {
        return None;
    }
    let parts: Vec<&str> = main_part.split(':').collect();
    if parts.len() < 3 || parts.len() > 4 {
        return None;
    }
    if parts[0].is_empty() || parts[0].split('.').any(|seg| !valid_part(seg)) {
        return None;
    }
    let group_path = parts[0].replace('.', "/");
    let artifact = parts[1];
    let version = parts[2];
    if !valid_part(artifact) || !valid_part(version) {
        return None;
    }
    let filename = if parts.len() >= 4 {
        let classifier = parts[3];
        if !valid_part(classifier) {
            return None;
        }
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
    let parsed_url = validate_https_url(url)?;
    let expected_sha1 = expected_sha1.map(|s| s.trim()).filter(|s| !s.is_empty());

    if dest.exists() {
        if let Some(expected) = expected_sha1 {
            if let Ok(actual) = sha1_file_hex(dest) {
                if actual.eq_ignore_ascii_case(expected) {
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

    let fname = dest
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("download");
    let mut last_err = String::new();
    for _ in 0..3 {
        match client.get(parsed_url.clone()).send().await {
            Ok(res) if res.status().is_success() => {
                if let Some(len) = res.content_length() {
                    if len > MAX_DOWNLOAD_BYTES {
                        return Err(LauncherError::Message(format!(
                            "Remote file exceeds size limit: {url}"
                        )));
                    }
                }
                let tmp = dest.with_file_name(format!("{fname}.{}.part", uuid::Uuid::new_v4()));
                let mut out = fs::File::create(&tmp)?;
                let mut hasher = sha1::Sha1::new();
                let mut written = 0u64;
                let mut stream = res.bytes_stream();
                let mut read_ok = true;
                while let Some(chunk) = stream.next().await {
                    match chunk {
                        Ok(b) => {
                            written = written.saturating_add(b.len() as u64);
                            if written > MAX_DOWNLOAD_BYTES {
                                last_err = format!("Remote file exceeds size limit: {url}");
                                read_ok = false;
                                break;
                            }
                            hasher.update(&b);
                            if let Err(e) = out.write_all(&b) {
                                last_err = e.to_string();
                                read_ok = false;
                                break;
                            }
                        }
                        Err(e) => {
                            last_err = e.to_string();
                            read_ok = false;
                            break;
                        }
                    }
                }
                let flush_ok = read_ok && out.flush().is_ok();
                drop(out);
                if !flush_ok {
                    let _ = fs::remove_file(&tmp);
                    continue;
                }
                if let Some(expected) = expected_sha1 {
                    let actual = hex::encode(hasher.finalize());
                    if !actual.eq_ignore_ascii_case(expected) {
                        let _ = fs::remove_file(&tmp);
                        last_err = format!("SHA-1 uyusmazligi: {url}");
                        continue;
                    }
                }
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
    if archive.len() > MAX_NATIVE_ENTRIES {
        return Err(LauncherError::Message(
            "Native archive contains too many entries.".to_string(),
        ));
    }
    fs::create_dir_all(natives_dir)?;
    let mut total_written = 0u64;
    for i in 0..archive.len() {
        let entry = archive.by_index(i)?;
        if entry.is_dir() || entry.is_symlink() {
            continue;
        }
        let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let rel_str = rel.to_string_lossy();
        if rel_str.starts_with("META-INF") {
            continue;
        }
        let target = natives_dir.join(rel);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = fs::File::create(&target)?;
        let mut limited = entry.take(MAX_NATIVE_ENTRY_BYTES.saturating_add(1));
        let written = std::io::copy(&mut limited, &mut out)?;
        drop(out);
        if written > MAX_NATIVE_ENTRY_BYTES {
            let _ = fs::remove_file(&target);
            return Err(LauncherError::Message(
                "Native archive entry exceeds maximum size.".to_string(),
            ));
        }
        total_written = total_written.saturating_add(written);
        if total_written > MAX_NATIVE_TOTAL_BYTES {
            let _ = fs::remove_file(&target);
            return Err(LauncherError::Message(
                "Native archive exceeds maximum extracted size.".to_string(),
            ));
        }
    }
    Ok(())
}
