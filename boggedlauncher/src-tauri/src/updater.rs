use crate::config::{sha256_hex, AppState, APP_VERSION};
use crate::error::{LResult, LauncherError};
use crate::models::{ProgressEvent, ReleaseInfo, UpdateCheckResult};
use futures_util::StreamExt;
use semver::Version;
use std::fs;
use std::io::Write;
use tauri::{AppHandle, Emitter};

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
    let repo = state.settings.lock().github_repo.clone();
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
    let repo = state.settings.lock().github_repo.clone();
    let url = format!("https://api.github.com/repos/{repo}/releases?per_page={limit}");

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
    file_path: String,
    asset_name: String,
}

pub async fn download_update_only(
    app: &AppHandle,
    state: &AppState,
    release: ReleaseInfo,
) -> LResult<String> {
    let asset_url = release.asset_url.ok_or_else(|| {
        LauncherError::Message(
            "No executable update asset found in this release.".to_string(),
        )
    })?;

    let asset_name = release
        .asset_name
        .unwrap_or_else(|| "bogged-launcher-update.exe".to_string());

    let temp_dir = std::env::temp_dir().join("bogged-launcher-update");
    fs::create_dir_all(&temp_dir)?;
    let target_file = temp_dir.join(&asset_name);

    let res = state.http.get(&asset_url).send().await?;
    if !res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Failed to download update: HTTP {}",
            res.status()
        )));
    }

    let total = res.content_length().or(release.asset_size).unwrap_or(0);
    let mut downloaded = 0u64;
    let mut buffer = Vec::new();
    let mut stream = res.bytes_stream();

    while let Some(chunk) = stream.next().await {
        let bytes = chunk?;
        buffer.extend_from_slice(&bytes);
        downloaded += bytes.len() as u64;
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

    if let Some(expected) = release.asset_sha256 {
        let actual = sha256_hex(&buffer);
        if actual != expected {
            return Err(LauncherError::Message(
                "Update SHA-256 verification failed.".to_string(),
            ));
        }
    }

    let mut out = fs::File::create(&target_file)?;
    out.write_all(&buffer)?;
    out.flush()?;
    drop(out);

    let pending = PendingUpdate {
        file_path: target_file.to_string_lossy().to_string(),
        asset_name,
    };
    let pending_path = temp_dir.join("pending.json");
    fs::write(&pending_path, serde_json::to_string(&pending)?)?;
    Ok(pending.file_path)
}

pub fn apply_pending_update(restart: bool) -> LResult<bool> {
    let temp_dir = std::env::temp_dir().join("bogged-launcher-update");
    let pending_path = temp_dir.join("pending.json");
    if !pending_path.exists() {
        return Ok(false);
    }
    let raw = fs::read_to_string(&pending_path)?;
    let pending: PendingUpdate = serde_json::from_str(&raw)?;
    let target_file = std::path::PathBuf::from(&pending.file_path);
    if !target_file.exists() {
        let _ = fs::remove_file(&pending_path);
        return Ok(false);
    }

    #[cfg(windows)]
    {
        let current_exe = std::env::current_exe()?;
        let pid = std::process::id();
        let script_path = temp_dir.join("apply_update.cmd");
        let is_installer = pending.asset_name.to_ascii_lowercase().contains("setup")
            || pending.asset_name.to_ascii_lowercase().contains("installer");
        let relaunch = if restart {
            format!(r#"start "" "{}""#, current_exe.to_string_lossy())
        } else {
            String::new()
        };

        let script = if is_installer {
            format!(
                r#"@echo off
:wait
tasklist /FI "PID eq {pid}" 2>NUL | find "{pid}" >NUL
if not errorlevel 1 (
    timeout /t 1 /nobreak >NUL
    goto wait
)
start "" "{}"
del "%~f0"
"#,
                target_file.to_string_lossy()
            )
        } else {
            format!(
                r#"@echo off
:wait
tasklist /FI "PID eq {pid}" 2>NUL | find "{pid}" >NUL
if not errorlevel 1 (
    timeout /t 1 /nobreak >NUL
    goto wait
)
move /Y "{}" "{}"
{relaunch}
del "%~f0"
"#,
                target_file.to_string_lossy(),
                current_exe.to_string_lossy()
            )
        };

        fs::write(&script_path, script)?;
        let _ = fs::remove_file(&pending_path);
        let mut cmd = std::process::Command::new("cmd.exe");
        cmd.args(["/C", script_path.to_string_lossy().as_ref()]);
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
            let _ = open::that(&target_file);
        }
        Ok(true)
    }
}

pub async fn download_and_apply_update(
    app: &AppHandle,
    state: &AppState,
    release: ReleaseInfo,
) -> LResult<()> {
    let asset_url = release
        .asset_url
        .ok_or_else(|| {
            LauncherError::Message(
                "No executable update file found in this release.".to_string(),
            )
        })?;

    let asset_name = release
        .asset_name
        .unwrap_or_else(|| "bogged-launcher-update.exe".to_string());

    let temp_dir = std::env::temp_dir().join("bogged-launcher-update");
    fs::create_dir_all(&temp_dir)?;

    let target_file = temp_dir.join(&asset_name);

    let res = state.http.get(&asset_url).send().await?;

    if !res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Failed to download update: HTTP {}",
            res.status()
        )));
    }

    let total = res.content_length().or(release.asset_size).unwrap_or(0);

    let mut downloaded = 0u64;
    let mut buffer = Vec::new();
    let mut stream = res.bytes_stream();

    while let Some(chunk) = stream.next().await {
        let bytes = chunk?;

        buffer.extend_from_slice(&bytes);
        downloaded += bytes.len() as u64;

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
                label: format!(
                    "Downloading update: {:.1} MB",
                    downloaded as f64 / 1048576.0
                ),
                current: downloaded,
                total,
                percent: pct,
            },
        );
    }

    if let Some(expected) = release.asset_sha256 {
        let actual = sha256_hex(&buffer);

        if actual != expected {
            return Err(LauncherError::Message(
                "SHA-256 verification failed for the downloaded update.".to_string(),
            ));
        }
    }

    let mut out = fs::File::create(&target_file)?;
    out.write_all(&buffer)?;
    out.flush()?;
    drop(out);

    #[cfg(windows)]
    {
        let current_exe = std::env::current_exe()?;
        let pid = std::process::id();

        let script_path = temp_dir.join("apply_update.cmd");

        let is_installer = asset_name.to_ascii_lowercase().contains("setup")
            || asset_name.to_ascii_lowercase().contains("installer");

        let script = if is_installer {
            format!(
                r#"@echo off
:wait
tasklist /FI "PID eq {pid}" 2>NUL | find "{pid}" >NUL
if not errorlevel 1 (
    timeout /t 1 /nobreak >NUL
    goto wait
)
start "" "{}"
del "%~f0"
"#,
                target_file.to_string_lossy()
            )
        } else {
            format!(
                r#"@echo off
:wait
tasklist /FI "PID eq {pid}" 2>NUL | find "{pid}" >NUL
if not errorlevel 1 (
    timeout /t 1 /nobreak >NUL
    goto wait
)
move /Y "{}" "{}"
start "" "{}"
del "%~f0"
"#,
                target_file.to_string_lossy(),
                current_exe.to_string_lossy(),
                current_exe.to_string_lossy()
            )
        };

        fs::write(&script_path, script)?;

        let mut cmd = std::process::Command::new("cmd.exe");
        cmd.args(["/C", script_path.to_string_lossy().as_ref()]);

        crate::config::apply_no_window(&mut cmd);

        cmd.spawn()?;
        std::process::exit(0);
    }

    #[cfg(not(windows))]
    {
        let _ = open::that(&target_file);
        Ok(())
    }
}
