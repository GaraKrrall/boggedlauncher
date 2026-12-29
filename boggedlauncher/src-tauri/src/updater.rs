use crate::config::{
    validate_github_repo, validate_single_segment, validate_url_with_hosts, AppState, APP_VERSION,
};
use crate::error::{LResult, LauncherError};
use crate::models::{ProgressEvent, ReleaseInfo, UpdateCheckResult};
use futures_util::StreamExt;
use semver::Version;
use sha2::Digest;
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

fn validate_update_asset_name(name: &str) -> LResult<String> {
    let seg = validate_single_segment(name.trim(), "update asset name")?;
    if seg.len() > 160
        || !seg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err(LauncherError::Message(
            "Invalid characters in update asset filename.".to_string(),
        ));
    }
    let lower = seg.to_ascii_lowercase();
    let valid_ext = if cfg!(windows) {
        lower.ends_with(".exe")
    } else {
        lower.ends_with(".appimage") || lower.ends_with(".dmg")
    };
    if !valid_ext {
        return Err(LauncherError::Message(
            "Unsupported update asset file type.".to_string(),
        ));
    }
    Ok(seg.to_string())
}

fn validate_sha256_hex(digest: &str) -> LResult<String> {
    let trimmed = digest.trim().to_ascii_lowercase();
    if trimmed.len() != 64 || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(LauncherError::Message(
            "Invalid SHA-256 digest format for update asset.".to_string(),
        ));
    }
    Ok(trimmed)
}

fn sha256_file_hex(path: &Path) -> LResult<String> {
    let mut file = fs::File::open(path)?;
    let mut hasher = sha2::Sha256::new();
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

fn updates_dir(state: &AppState) -> PathBuf {
    state.data_dir().join("updates")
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
                .map(|s| s.to_ascii_lowercase());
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

pub async fn check_for_updates(state: &AppState) -> LResult<UpdateCheckResult> {
    let raw_repo = state.settings.lock().github_repo.clone();
    let repo = validate_github_repo(&raw_repo)?;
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

pub async fn fetch_release_list(
    state: &AppState,
    limit: usize,
) -> LResult<Vec<ReleaseInfo>> {
    let raw_repo = state.settings.lock().github_repo.clone();
    let repo = validate_github_repo(&raw_repo)?;
    let clamped_limit = limit.clamp(1, 50);
    let url = format!("https://api.github.com/repos/{repo}/releases?per_page={clamped_limit}");

    let res = state
        .http
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?;

    if !res.status().is_success() {
        return Ok(Vec::new());
    }

    let items: Vec<serde_json::Value> = res.json().await?;

    Ok(items.iter().map(parse_release).collect())
}

#[derive(serde::Serialize, serde::Deserialize)]
struct PendingUpdate {
    asset_name: String,
    asset_sha256: String,
}

async fn resolve_verified_release(
    state: &AppState,
    requested: &ReleaseInfo,
) -> LResult<(String, reqwest::Url, Option<u64>, String)> {
    let raw_repo = state.settings.lock().github_repo.clone();
    let repo = validate_github_repo(&raw_repo)?;

    // Never trust asset_url/asset_sha256 supplied from WebView IPC: re-fetch from GitHub API.
    let releases = fetch_release_list(state, 30).await?;
    let verified = releases
        .into_iter()
        .find(|r| r.tag_name == requested.tag_name)
        .ok_or_else(|| {
            LauncherError::Message(format!(
                "Release '{}' was not found in repository '{repo}'.",
                requested.tag_name
            ))
        })?;

    let raw_url = verified.asset_url.ok_or_else(|| {
        LauncherError::Message("No executable update asset found in this release.".to_string())
    })?;
    let parsed_url = validate_url_with_hosts(&raw_url, ALLOWED_GITHUB_DOWNLOAD_HOSTS)?;
    let expected_prefix = format!("/{}/releases/download/", repo.to_ascii_lowercase());
    if parsed_url.host_str().unwrap_or("").eq_ignore_ascii_case("github.com")
        && !parsed_url
            .path()
            .to_ascii_lowercase()
            .starts_with(&expected_prefix)
    {
        return Err(LauncherError::Message(
            "Update asset URL does not belong to the configured GitHub repository.".to_string(),
        ));
    }

    let raw_name = verified.asset_name.ok_or_else(|| {
        LauncherError::Message("Release asset is missing a filename.".to_string())
    })?;
    let asset_name = validate_update_asset_name(&raw_name)?;

    let expected_sha256 = verified
        .asset_sha256
        .as_deref()
        .ok_or_else(|| {
            LauncherError::Message(
                "Release asset is missing a SHA-256 digest; refusing unverified update."
                    .to_string(),
            )
        })
        .and_then(validate_sha256_hex)?;

    Ok((asset_name, parsed_url, verified.asset_size, expected_sha256))
}

pub async fn download_update_only(
    app: &AppHandle,
    state: &AppState,
    release: ReleaseInfo,
) -> LResult<String> {
    let (asset_name, asset_url, asset_size, expected_sha256) =
        resolve_verified_release(state, &release).await?;

    // Store updates in a user-private directory under data_dir instead of shared %TEMP%.
    let upd_dir = updates_dir(state);
    fs::create_dir_all(&upd_dir)?;
    let target_file = upd_dir.join(&asset_name);
    let part_file = upd_dir.join(format!("{asset_name}.{}.part", uuid::Uuid::new_v4()));

    let res = state.http.get(asset_url).send().await?;
    if !res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Failed to download update: HTTP {}",
            res.status()
        )));
    }

    if let Some(len) = res.content_length() {
        if len > MAX_UPDATE_BYTES {
            return Err(LauncherError::Message(
                "Update asset exceeds maximum allowed size.".to_string(),
            ));
        }
    }

    let total = res.content_length().or(asset_size).unwrap_or(0);
    let mut downloaded = 0u64;
    let mut hasher = sha2::Sha256::new();
    let mut stream = res.bytes_stream();
    let mut out = fs::File::create(&part_file)?;

    let download_result: LResult<()> = async {
        while let Some(chunk) = stream.next().await {
            let bytes = chunk?;
            downloaded = downloaded.saturating_add(bytes.len() as u64);
            if downloaded > MAX_UPDATE_BYTES {
                return Err(LauncherError::Message(
                    "Update asset exceeds maximum allowed size.".to_string(),
                ));
            }
            hasher.update(&bytes);
            out.write_all(&bytes)?;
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
        Ok(())
    }
    .await;

    drop(out);
    if let Err(e) = download_result {
        let _ = fs::remove_file(&part_file);
        return Err(e);
    }

    let actual = hex::encode(hasher.finalize());
    if !actual.eq_ignore_ascii_case(&expected_sha256) {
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
        asset_name,
        asset_sha256: expected_sha256,
    };
    let pending_path = upd_dir.join("pending.json");
    crate::config::write_json_atomic(&pending_path, &pending)?;
    Ok(target_file.to_string_lossy().to_string())
}

pub fn apply_pending_update(state: &AppState, restart: bool) -> LResult<bool> {
    let upd_dir = updates_dir(state);
    let pending_path = upd_dir.join("pending.json");
    if !pending_path.exists() {
        return Ok(false);
    }
    let raw = fs::read_to_string(&pending_path)?;
    let pending: PendingUpdate = serde_json::from_str(&raw)?;
    let asset_name = validate_update_asset_name(&pending.asset_name)?;
    let expected_sha256 = validate_sha256_hex(&pending.asset_sha256)?;

    let canon_upd_dir = fs::canonicalize(&upd_dir)?;
    let target_file = upd_dir.join(&asset_name);
    if !target_file.exists() {
        let _ = fs::remove_file(&pending_path);
        return Ok(false);
    }
    let canon_target = fs::canonicalize(&target_file)?;
    if !canon_target.starts_with(&canon_upd_dir) || !canon_target.is_file() {
        let _ = fs::remove_file(&pending_path);
        return Err(LauncherError::Message(
            "Pending update file is outside the update staging directory.".to_string(),
        ));
    }

    // Re-verify SHA-256 right before execution to eliminate TOCTOU tampering.
    let actual_sha256 = sha256_file_hex(&canon_target)?;
    if !actual_sha256.eq_ignore_ascii_case(&expected_sha256) {
        let _ = fs::remove_file(&pending_path);
        let _ = fs::remove_file(&canon_target);
        return Err(LauncherError::Message(
            "Pending update SHA-256 re-verification failed.".to_string(),
        ));
    }

    #[cfg(windows)]
    {
        let clean_upd_dir = crate::config::strip_win_verbatim(&canon_upd_dir);
        let clean_target = crate::config::strip_win_verbatim(&canon_target);
        let current_exe = crate::config::strip_win_verbatim(&fs::canonicalize(std::env::current_exe()?)?);
        let src_str = clean_target.to_string_lossy().to_string();
        let dst_str = current_exe.to_string_lossy().to_string();
        if src_str.contains(['\r', '\n', '\0', '"']) || dst_str.contains(['\r', '\n', '\0', '"']) {
            return Err(LauncherError::Message(
                "Unsafe characters in update path.".to_string(),
            ));
        }

        let pid = std::process::id();
        let script_path = clean_upd_dir.join("apply_update.cmd");
        let script_str = script_path.to_string_lossy().to_string();
        if script_str.contains(['\r', '\n', '\0', '"', '%']) {
            return Err(LauncherError::Message(
                "Unsafe characters in update script path.".to_string(),
            ));
        }
        let is_installer = asset_name.to_ascii_lowercase().contains("setup")
            || asset_name.to_ascii_lowercase().contains("installer");

        // Use a static batch template with EnableDelayedExpansion so paths passed via
        // environment variables are never parsed as cmd.exe metacharacters.
        let script = if is_installer {
            format!(
                "@echo off\r\nsetlocal EnableDelayedExpansion\r\n:wait\r\ntasklist /FI \"PID eq {pid}\" 2>NUL | find \"{pid}\" >NUL\r\nif not errorlevel 1 (\r\n    timeout /t 1 /nobreak >NUL\r\n    goto wait\r\n)\r\nstart \"\" \"!BOGGED_UPDATE_SRC!\"\r\ndel \"%~f0\"\r\n"
            )
        } else if restart {
            format!(
                "@echo off\r\nsetlocal EnableDelayedExpansion\r\n:wait\r\ntasklist /FI \"PID eq {pid}\" 2>NUL | find \"{pid}\" >NUL\r\nif not errorlevel 1 (\r\n    timeout /t 1 /nobreak >NUL\r\n    goto wait\r\n)\r\nmove /Y \"!BOGGED_UPDATE_SRC!\" \"!BOGGED_UPDATE_DST!\"\r\nstart \"\" \"!BOGGED_UPDATE_DST!\"\r\ndel \"%~f0\"\r\n"
            )
        } else {
            format!(
                "@echo off\r\nsetlocal EnableDelayedExpansion\r\n:wait\r\ntasklist /FI \"PID eq {pid}\" 2>NUL | find \"{pid}\" >NUL\r\nif not errorlevel 1 (\r\n    timeout /t 1 /nobreak >NUL\r\n    goto wait\r\n)\r\nmove /Y \"!BOGGED_UPDATE_SRC!\" \"!BOGGED_UPDATE_DST!\"\r\ndel \"%~f0\"\r\n"
            )
        };

        fs::write(&script_path, script)?;
        let _ = fs::remove_file(&pending_path);
        let mut cmd = std::process::Command::new("cmd.exe");
        // /D disables cmd.exe AutoRun registry execution.
        cmd.args(["/D", "/C", script_str.as_str()])
            .env("BOGGED_UPDATE_SRC", &clean_target)
            .env("BOGGED_UPDATE_DST", &current_exe);
        crate::config::apply_no_window(&mut cmd);
        cmd.spawn()?;
        if restart {
            std::process::exit(0);
        }
        Ok(true)
    }

    #[cfg(not(windows))]
    {
        let _ = fs::remove_file(&pending_path);
        if restart {
            let _ = open::that(&canon_target);
        }
        Ok(true)
    }
}

pub async fn download_and_apply_update(
    app: &AppHandle,
    state: &AppState,
    release: ReleaseInfo,
) -> LResult<()> {
    download_update_only(app, state, release).await?;
    apply_pending_update(state, true)?;
    Ok(())
}
