use crate::config::{
    validate_https_host, validate_single_segment, write_json_atomic, AppState, APP_VERSION,
    DEFAULT_GITHUB_REPO,
};
use crate::error::{LResult, LauncherError};
use crate::models::{ProgressEvent, ReleaseInfo, UpdateCheckResult};
use futures_util::StreamExt;
use semver::Version;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};

const MAX_UPDATE_BYTES: u64 = 256 * 1024 * 1024;
const ALLOWED_GITHUB_DOWNLOAD_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
];

fn updates_dir(state: &AppState) -> PathBuf {
    state.data_dir().join("updates")
}

fn is_valid_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn strip_verbatim_prefix(path: &Path) -> String {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        s.into_owned()
    }
}

fn hash_file_sha256(path: &Path) -> LResult<String> {
    let mut f = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    let mut total = 0u64;
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total = total.saturating_add(n as u64);
        if total > MAX_UPDATE_BYTES {
            return Err(LauncherError::Message(
                "Staged update file exceeds maximum allowed size.".to_string(),
            ));
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

fn parse_release(val: &serde_json::Value) -> ReleaseInfo {
    let tag_name = val
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("0.0.0")
        .to_string();

    let name = val
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or(&tag_name)
        .to_string();

    let body = val
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let published_at = val
        .get("published_at")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let html_url = val
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let prerelease = val
        .get("prerelease")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let mut asset_name = None;
    let mut asset_url = None;
    let mut asset_size = None;
    let mut asset_sha256 = None;

    if let Some(assets) = val.get("assets").and_then(|v| v.as_array()) {
        let mut best: Option<&serde_json::Value> = None;

        for a in assets {
            let n = a
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();

            if cfg!(windows) {
                if n.ends_with(".exe") {
                    if best.is_none() || (!n.contains("setup") && !n.contains("installer")) {
                        best = Some(a);
                        if !n.contains("setup") && !n.contains("installer") {
                            break;
                        }
                    }
                }
            } else if n.ends_with(".appimage") || n.ends_with(".dmg") {
                best = Some(a);
                break;
            }
        }

        if let Some(chosen) = best {
            asset_name = chosen
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            asset_url = chosen
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            asset_size = chosen.get("size").and_then(|v| v.as_u64());

            asset_sha256 = chosen
                .get("digest")
                .and_then(|v| v.as_str())
                .and_then(|d| d.strip_prefix("sha256:"))
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| is_valid_sha256(s));
        }
    }

    ReleaseInfo {
        tag_name,
        name,
        body,
        published_at,
        html_url,
        prerelease,
        asset_name,
        asset_url,
        asset_size,
        asset_sha256,
    }
}

fn clean_version(raw: &str) -> String {
    raw.trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .to_string()
}

fn validate_release_asset_url(raw_url: &str, repo: &str) -> LResult<reqwest::Url> {
    let parsed = validate_https_host(raw_url, ALLOWED_GITHUB_DOWNLOAD_HOSTS)?;
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    if host == "github.com" {
        let expected_prefix = format!("/{}/releases/download/", repo.to_ascii_lowercase());
        if !parsed.path().to_ascii_lowercase().starts_with(&expected_prefix) {
            return Err(LauncherError::Message(
                "Update download URL does not match the configured GitHub repository.".to_string(),
            ));
        }
    }
    Ok(parsed)
}

async fn resolve_verified_release_asset(
    state: &AppState,
    requested_tag: &str,
) -> LResult<(String, reqwest::Url, u64, String)> {
    let repo = DEFAULT_GITHUB_REPO;
    let tag_clean = validate_single_segment(requested_tag)?.to_string();

    let api_url = format!(
        "https://api.github.com/repos/{repo}/releases/tags/{}",
        urlencoding::encode(&tag_clean)
    );
    let res = state
        .http
        .get(&api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?;
    if !res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Failed to verify release metadata on GitHub: HTTP {}",
            res.status()
        )));
    }
    let val: serde_json::Value = res.json().await?;
    if val.get("draft").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Err(LauncherError::Message("Draft releases cannot be installed.".to_string()));
    }

    let parsed_rel = parse_release(&val);
    let asset_name_raw = parsed_rel.asset_name.ok_or_else(|| {
        LauncherError::Message("No executable update asset found in this release.".to_string())
    })?;
    let asset_name = validate_single_segment(&asset_name_raw)?.to_string();
    let asset_url_raw = parsed_rel.asset_url.ok_or_else(|| {
        LauncherError::Message("No download URL found in this release.".to_string())
    })?;
    let asset_url = validate_release_asset_url(&asset_url_raw, &repo)?;
    let asset_size = parsed_rel.asset_size.unwrap_or(0);
    if asset_size > MAX_UPDATE_BYTES {
        return Err(LauncherError::Message(
            "Update asset exceeds maximum allowed size (256 MB).".to_string(),
        ));
    }

    let mut sha256 = parsed_rel.asset_sha256;

    if sha256.is_none() {
        if let Some(assets) = val.get("assets").and_then(|v| v.as_array()) {
            let sums_asset = assets.iter().find(|a| {
                a.get("name")
                    .and_then(|v| v.as_str())
                    .map(|n| n.eq_ignore_ascii_case("SHA256SUMS.txt"))
                    .unwrap_or(false)
            });
            if let Some(sums_url_raw) = sums_asset
                .and_then(|a| a.get("browser_download_url"))
                .and_then(|v| v.as_str())
            {
                if let Ok(sums_url) = validate_release_asset_url(sums_url_raw, &repo) {
                    if let Ok(sums_res) = state.http.get(sums_url).send().await {
                        if sums_res.status().is_success() {
                            if let Ok(text) = sums_res.text().await {
                                for line in text.lines() {
                                    let parts: Vec<&str> = line.split_whitespace().collect();
                                    if parts.len() >= 2 {
                                        let candidate_hash = parts[0].trim().to_ascii_lowercase();
                                        let candidate_file = parts[1].trim().trim_start_matches('*');
                                        if candidate_file == asset_name && is_valid_sha256(&candidate_hash) {
                                            sha256 = Some(candidate_hash);
                                            break;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let expected_sha256 = sha256.ok_or_else(|| {
        LauncherError::Message(
            "Update refused: GitHub release is missing a verified SHA-256 digest.".to_string(),
        )
    })?;

    Ok((asset_name, asset_url, asset_size, expected_sha256))
}

pub async fn check_for_updates(state: &AppState) -> LResult<UpdateCheckResult> {
    let repo = DEFAULT_GITHUB_REPO;
    let url = format!("https://api.github.com/repos/{repo}/releases?per_page=30");

    let res = state
        .http
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?;

    if !res.status().is_success() {
        return Ok(UpdateCheckResult {
            current_version: APP_VERSION.to_string(),
            latest_version: APP_VERSION.to_string(),
            update_available: false,
            release: None,
        });
    }

    let items: Vec<serde_json::Value> = res.json().await?;
    let current_ver = Version::parse(&clean_version(APP_VERSION))
        .unwrap_or_else(|_| Version::new(1, 0, 0));

    let mut best: Option<(Version, String, ReleaseInfo)> = None;
    for val in items {
        if val.get("draft").and_then(|v| v.as_bool()).unwrap_or(false) {
            continue;
        }
        let rel = parse_release(&val);
        let latest_clean = clean_version(&rel.tag_name);
        if let Ok(ver) = Version::parse(&latest_clean) {
            if best.as_ref().map(|(bv, _, _)| &ver > bv).unwrap_or(true) {
                best = Some((ver, latest_clean, rel));
            }
        }
    }

    if let Some((latest_ver, latest_clean, rel)) = best {
        Ok(UpdateCheckResult {
            current_version: APP_VERSION.to_string(),
            latest_version: latest_clean,
            update_available: latest_ver > current_ver,
            release: Some(rel),
        })
    } else {
        Ok(UpdateCheckResult {
            current_version: APP_VERSION.to_string(),
            latest_version: APP_VERSION.to_string(),
            update_available: false,
            release: None,
        })
    }
}

const BUNDLED_UPDATES_MD: &str = include_str!("../../../updates.md");

fn parse_updates_markdown(md: &str, limit: usize) -> Vec<ReleaseInfo> {
    let mut entries: Vec<ReleaseInfo> = Vec::new();
    let mut cur_title: Option<String> = None;
    let mut cur_lines: Vec<&str> = Vec::new();

    let flush = |title_opt: Option<String>, lines: &mut Vec<&str>, out: &mut Vec<ReleaseInfo>| {
        if let Some(title) = title_opt {
            let tag = title
                .split_whitespace()
                .last()
                .unwrap_or(&title)
                .trim()
                .to_string();
            let body = lines.join("\n").trim().to_string();
            let html_url = format!("https://github.com/{DEFAULT_GITHUB_REPO}/releases");
            out.push(ReleaseInfo {
                tag_name: if tag.starts_with('v') { tag } else { format!("v{tag}") },
                name: title,
                body,
                published_at: String::new(),
                html_url,
                prerelease: false,
                asset_name: None,
                asset_url: None,
                asset_size: None,
                asset_sha256: None,
            });
        }
        lines.clear();
    };

    for line in md.lines() {
        if let Some(heading) = line.strip_prefix("# ") {
            flush(cur_title.take(), &mut cur_lines, &mut entries);
            cur_title = Some(heading.trim().to_string());
        } else if cur_title.is_some() {
            cur_lines.push(line);
        }
    }
    flush(cur_title.take(), &mut cur_lines, &mut entries);
    entries.truncate(limit);
    entries
}

pub async fn fetch_release_list(
    state: &AppState,
    limit: usize,
) -> LResult<Vec<ReleaseInfo>> {
    let repo = DEFAULT_GITHUB_REPO;
    let safe_limit = limit.clamp(1, 50);
    let url = format!("https://api.github.com/repos/{repo}/releases?per_page={safe_limit}");
    let cache_path = state.data_dir().join("cache").join("releases.json");

    if let Ok(res) = state
        .http
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        if res.status().is_success() {
            if let Ok(items) = res.json::<Vec<serde_json::Value>>().await {
                let parsed: Vec<ReleaseInfo> = items
                    .iter()
                    .filter(|v| !v.get("draft").and_then(|d| d.as_bool()).unwrap_or(false))
                    .map(parse_release)
                    .collect();
                if !parsed.is_empty() {
                    let _ = write_json_atomic(&cache_path, &parsed);
                    return Ok(parsed);
                }
            }
        }
    }

    let raw_md_url = format!("https://raw.githubusercontent.com/{repo}/main/updates.md");
    if let Ok(res) = state.http.get(&raw_md_url).send().await {
        if res.status().is_success() {
            if let Ok(md_text) = res.text().await {
                let parsed = parse_updates_markdown(&md_text, safe_limit);
                if !parsed.is_empty() {
                    return Ok(parsed);
                }
            }
        }
    }

    if let Ok(raw) = fs::read_to_string(&cache_path) {
        if let Ok(cached) = serde_json::from_str::<Vec<ReleaseInfo>>(&raw) {
            if !cached.is_empty() {
                return Ok(cached.into_iter().take(safe_limit).collect());
            }
        }
    }

    Ok(parse_updates_markdown(BUNDLED_UPDATES_MD, safe_limit))
}

#[derive(serde::Serialize, serde::Deserialize)]
struct PendingUpdate {
    file_path: String,
    asset_name: String,
    sha256: String,
}

async fn stream_verified_update(
    app: &AppHandle,
    state: &AppState,
    release: ReleaseInfo,
) -> LResult<PendingUpdate> {
    let (asset_name, asset_url, declared_size, expected_sha256) =
        resolve_verified_release_asset(state, &release.tag_name).await?;

    let stage_dir = updates_dir(state);
    fs::create_dir_all(&stage_dir)?;
    let target_file = stage_dir.join(&asset_name);
    let part_file = stage_dir.join(format!(".{asset_name}.{}.part", uuid::Uuid::new_v4()));

    let res = state.http.get(asset_url).send().await?;
    if !res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Failed to download update: HTTP {}",
            res.status()
        )));
    }

    let total = res.content_length().unwrap_or(declared_size);
    if total > MAX_UPDATE_BYTES {
        return Err(LauncherError::Message(
            "Update download exceeds 256 MB limit.".to_string(),
        ));
    }

    let mut downloaded = 0u64;
    let mut hasher = Sha256::new();
    let mut out = fs::File::create(&part_file)?;
    let mut stream = res.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let bytes = match chunk_res {
            Ok(b) => b,
            Err(e) => {
                drop(out);
                let _ = fs::remove_file(&part_file);
                return Err(e.into());
            }
        };
        downloaded = downloaded.saturating_add(bytes.len() as u64);
        if downloaded > MAX_UPDATE_BYTES {
            drop(out);
            let _ = fs::remove_file(&part_file);
            return Err(LauncherError::Message(
                "Update download exceeded 256 MB limit.".to_string(),
            ));
        }
        hasher.update(&bytes);
        if let Err(e) = out.write_all(&bytes) {
            drop(out);
            let _ = fs::remove_file(&part_file);
            return Err(e.into());
        }
        let pct = if total > 0 {
            (downloaded as f64 / total as f64) * 100.0
        } else {
            0.0
        };
        let _ = app.emit(
            "update-progress",
            ProgressEvent {
                instance_id: None,
                stage: "update".to_string(),
                label: format!("{:.1} MB", downloaded as f64 / 1048576.0),
                current: downloaded,
                total,
                percent: pct,
            },
        );
    }

    out.flush()?;
    drop(out);

    let actual_sha256 = hex::encode(hasher.finalize());
    if !actual_sha256.eq_ignore_ascii_case(&expected_sha256) {
        let _ = fs::remove_file(&part_file);
        return Err(LauncherError::Message(
            "Update SHA-256 verification failed.".to_string(),
        ));
    }

    if let Err(e) = fs::rename(&part_file, &target_file).or_else(|_| {
        if target_file.exists() {
            let _ = fs::remove_file(&target_file);
        }
        fs::rename(&part_file, &target_file)
    }) {
        let _ = fs::remove_file(&part_file);
        return Err(e.into());
    }

    let pending = PendingUpdate {
        file_path: target_file.to_string_lossy().to_string(),
        asset_name,
        sha256: expected_sha256,
    };
    let pending_path = stage_dir.join("pending.json");
    write_json_atomic(&pending_path, &pending)?;
    Ok(pending)
}

pub async fn download_update_only(
    app: &AppHandle,
    state: &AppState,
    release: ReleaseInfo,
) -> LResult<String> {
    let pending = stream_verified_update(app, state, release).await?;
    Ok(pending.file_path)
}

#[cfg(windows)]
fn spawn_windows_apply_script(
    stage_dir: &Path,
    target_file: &Path,
    asset_name: &str,
    restart: bool,
) -> LResult<()> {
    let current_exe = std::env::current_exe()?;
    let pid = std::process::id();
    let script_path = stage_dir.join("apply_update.cmd");
    let is_installer = asset_name.to_ascii_lowercase().contains("setup")
        || asset_name.to_ascii_lowercase().contains("installer");

    const STATIC_INSTALLER_SCRIPT: &str = r#"@echo off
setlocal EnableDelayedExpansion
:wait
tasklist /FI "PID eq !BOGGED_UPDATE_PID!" 2>NUL | find "!BOGGED_UPDATE_PID!" >NUL
if not errorlevel 1 (
    timeout /t 1 /nobreak >NUL
    goto wait
)
start "" "!BOGGED_UPDATE_SRC!"
del "%~f0"
"#;

    const STATIC_REPLACE_SCRIPT: &str = r#"@echo off
setlocal EnableDelayedExpansion
:wait
tasklist /FI "PID eq !BOGGED_UPDATE_PID!" 2>NUL | find "!BOGGED_UPDATE_PID!" >NUL
if not errorlevel 1 (
    timeout /t 1 /nobreak >NUL
    goto wait
)
move /Y "!BOGGED_UPDATE_SRC!" "!BOGGED_UPDATE_DST!"
if "!BOGGED_UPDATE_RELAUNCH!"=="1" (
    start "" "!BOGGED_UPDATE_DST!"
)
del "%~f0"
"#;

    let template = if is_installer {
        STATIC_INSTALLER_SCRIPT
    } else {
        STATIC_REPLACE_SCRIPT
    };
    fs::write(&script_path, template)?;

    let src_clean = strip_verbatim_prefix(target_file);
    let dst_clean = strip_verbatim_prefix(&current_exe);
    let script_clean = strip_verbatim_prefix(&script_path);

    let mut cmd = std::process::Command::new(crate::config::windows_system_binary(r"System32\cmd.exe"));
    cmd.args(["/D", "/C", &script_clean])
        .env("BOGGED_UPDATE_SRC", src_clean)
        .env("BOGGED_UPDATE_DST", dst_clean)
        .env("BOGGED_UPDATE_PID", pid.to_string())
        .env("BOGGED_UPDATE_RELAUNCH", if restart { "1" } else { "0" });
    crate::config::apply_no_window(&mut cmd);
    cmd.spawn()?;
    Ok(())
}

pub fn apply_pending_update(state: &AppState, restart: bool) -> LResult<bool> {
    let stage_dir = updates_dir(state);
    let pending_path = stage_dir.join("pending.json");
    if !pending_path.exists() {
        return Ok(false);
    }
    let raw = fs::read_to_string(&pending_path)?;
    let pending: PendingUpdate = serde_json::from_str(&raw)?;
    validate_single_segment(&pending.asset_name)?;
    if !is_valid_sha256(&pending.sha256) {
        let _ = fs::remove_file(&pending_path);
        return Err(LauncherError::Message("Invalid staged update digest.".to_string()));
    }

    let stage_canon = fs::canonicalize(&stage_dir)?;
    let target_file = PathBuf::from(&pending.file_path);
    if !target_file.exists() {
        let _ = fs::remove_file(&pending_path);
        return Ok(false);
    }
    let target_canon = fs::canonicalize(&target_file)?;
    if !target_canon.starts_with(&stage_canon) {
        let _ = fs::remove_file(&pending_path);
        return Err(LauncherError::Message(
            "Staged update path escapes the updates directory.".to_string(),
        ));
    }

    let actual_sha256 = hash_file_sha256(&target_canon)?;
    if !actual_sha256.eq_ignore_ascii_case(&pending.sha256) {
        let _ = fs::remove_file(&pending_path);
        let _ = fs::remove_file(&target_canon);
        return Err(LauncherError::Message(
            "Staged update failed SHA-256 re-verification before apply.".to_string(),
        ));
    }

    let _ = fs::remove_file(&pending_path);

    #[cfg(windows)]
    {
        spawn_windows_apply_script(&stage_canon, &target_canon, &pending.asset_name, restart)?;
        if restart {
            std::process::exit(0);
        }
        Ok(true)
    }

    #[cfg(not(windows))]
    {
        if restart {
            let _ = open::that(&target_canon);
        }
        Ok(true)
    }
}

pub async fn download_and_apply_update(
    app: &AppHandle,
    state: &AppState,
    release: ReleaseInfo,
) -> LResult<()> {
    let _ = stream_verified_update(app, state, release).await?;
    apply_pending_update(state, true)?;
    Ok(())
}
