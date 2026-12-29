use crate::config::{apply_no_window_tokio, validate_version_id, AppState};
use crate::error::{LResult, LauncherError};
use crate::models::{LoaderType, LoaderVersionItem, ProgressEvent};
use crate::mojang::download_file_verified;
use regex::Regex;
use std::fs;
use std::path::Path;
use tauri::{AppHandle, Emitter};

async fn fetch_maven_sha1_sidecar(client: &reqwest::Client, jar_url: &str) -> LResult<String> {
    let sha_url = format!("{jar_url}.sha1");
    let res = client.get(&sha_url).send().await?;
    if !res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Failed to fetch installer checksum ({sha_url}): HTTP {}",
            res.status()
        )));
    }
    let text = res.text().await?;
    let token = text
        .split_whitespace()
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if token.len() != 40 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(LauncherError::Message(
            "Invalid SHA-1 sidecar returned by Maven repository.".to_string(),
        ));
    }
    Ok(token)
}

pub async fn fetch_loader_versions(
    state: &AppState,
    loader: &LoaderType,
    mc_version: &str,
) -> LResult<Vec<LoaderVersionItem>> {
    if matches!(loader, LoaderType::Vanilla | LoaderType::Bedrock) {
        return Ok(Vec::new());
    }
    let safe_mc = validate_version_id(mc_version)?;
    match loader {
        LoaderType::Vanilla | LoaderType::Bedrock => Ok(Vec::new()),
        LoaderType::Fabric => {
            let url = format!(
                "https://meta.fabricmc.net/v2/versions/loader/{}",
                urlencoding::encode(safe_mc)
            );
            let arr: Vec<serde_json::Value> = state.http.get(&url).send().await?.json().await?;
            Ok(arr
                .into_iter()
                .filter_map(|item| {
                    let l = item.get("loader")?;
                    Some(LoaderVersionItem {
                        version: l.get("version")?.as_str()?.to_string(),
                        stable: l.get("stable").and_then(|v| v.as_bool()).unwrap_or(false),
                    })
                })
                .collect())
        }
        LoaderType::Quilt => {
            let url = format!(
                "https://meta.quiltmc.org/v3/versions/loader/{}",
                urlencoding::encode(safe_mc)
            );
            let arr: Vec<serde_json::Value> = state.http.get(&url).send().await?.json().await?;
            Ok(arr
                .into_iter()
                .filter_map(|item| {
                    let l = item.get("loader")?;
                    let ver = l.get("version")?.as_str()?.to_string();
                    Some(LoaderVersionItem {
                        stable: !ver.contains("beta") && !ver.contains("pre"),
                        version: ver,
                    })
                })
                .collect())
        }
        LoaderType::Neoforge => {
            let url = "https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml";
            let xml = state.http.get(url).send().await?.text().await?;
            let prefix = neoforge_prefix_for_mc(mc_version);
            let mut items = parse_maven_versions(&xml)
                .into_iter()
                .filter(|v| v.starts_with(&prefix))
                .map(|v| LoaderVersionItem {
                    stable: !v.contains("beta") && !v.contains("alpha"),
                    version: v,
                })
                .collect::<Vec<_>>();
            items.reverse();
            Ok(items)
        }
        LoaderType::Forge => {
            let url = "https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml";
            let xml = state.http.get(url).send().await?.text().await?;
            let prefix = format!("{mc_version}-");
            let mut items = parse_maven_versions(&xml)
                .into_iter()
                .filter(|v| v.starts_with(&prefix))
                .map(|v| LoaderVersionItem {
                    stable: true,
                    version: v,
                })
                .collect::<Vec<_>>();
            items.reverse();
            Ok(items)
        }
    }
}

fn neoforge_prefix_for_mc(mc_version: &str) -> String {
    if let Some(rest) = mc_version.strip_prefix("1.") {
        format!("{rest}.")
    } else {
        format!("{mc_version}.")
    }
}

fn parse_maven_versions(xml: &str) -> Vec<String> {
    let Ok(re) = Regex::new(r"<version>([^<]+)</version>") else {
        return Vec::new();
    };
    re.captures_iter(xml)
        .filter_map(|cap| cap.get(1).map(|m| m.as_str().trim().to_string()))
        .collect()
}

pub async fn resolve_and_install_loader(
    app: &AppHandle,
    state: &AppState,
    loader: &LoaderType,
    mc_version: &str,
    loader_version: Option<&str>,
    java_exe: &Path,
    instance_id: Option<String>,
) -> LResult<Option<serde_json::Value>> {
    if *loader == LoaderType::Vanilla || *loader == LoaderType::Bedrock {
        return Ok(None);
    }
    let mc_version = validate_version_id(mc_version)?;

    let chosen_ver_raw = match loader_version {
        Some(v) if !v.trim().is_empty() => v.to_string(),
        _ => {
            let list = fetch_loader_versions(state, loader, mc_version).await?;
            list.iter()
                .find(|v| v.stable)
                .or_else(|| list.first())
                .map(|v| v.version.clone())
                .ok_or_else(|| {
                    LauncherError::Message(format!(
                        "No {} version found for Minecraft {}.",
                        loader.display_name(),
                        mc_version
                    ))
                })?
        }
    };
    let chosen_ver = validate_version_id(&chosen_ver_raw)?.to_string();

    let _ = app.emit(
        "launch-progress",
        ProgressEvent {
            instance_id: instance_id.clone(),
            stage: "loader".to_string(),
            label: format!("Preparing {} {}...", loader.display_name(), chosen_ver),
            current: 0,
            total: 100,
            percent: 10.0,
        },
    );

    match loader {
        LoaderType::Fabric => {
            let cache_path = state
                .mc_root()
                .join("versions")
                .join(format!("fabric-loader-{chosen_ver}-{mc_version}"))
                .join(format!("fabric-loader-{chosen_ver}-{mc_version}.json"));
            if cache_path.exists() {
                let raw = fs::read_to_string(&cache_path)?;
                return Ok(Some(serde_json::from_str(&raw)?));
            }
            let url = format!(
                "https://meta.fabricmc.net/v2/versions/loader/{mc_version}/{chosen_ver}/profile/json"
            );
            let raw = state.http.get(&url).send().await?.text().await?;
            let parsed: serde_json::Value = serde_json::from_str(&raw)?;
            if let Some(parent) = cache_path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(&cache_path, &raw)?;
            Ok(Some(parsed))
        }
        LoaderType::Quilt => {
            let cache_path = state
                .mc_root()
                .join("versions")
                .join(format!("quilt-loader-{chosen_ver}-{mc_version}"))
                .join(format!("quilt-loader-{chosen_ver}-{mc_version}.json"));
            if cache_path.exists() {
                let raw = fs::read_to_string(&cache_path)?;
                return Ok(Some(serde_json::from_str(&raw)?));
            }
            let url = format!(
                "https://meta.quiltmc.org/v3/versions/loader/{mc_version}/{chosen_ver}/profile/json"
            );
            let raw = state.http.get(&url).send().await?.text().await?;
            let parsed: serde_json::Value = serde_json::from_str(&raw)?;
            if let Some(parent) = cache_path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(&cache_path, &raw)?;
            Ok(Some(parsed))
        }
        LoaderType::Neoforge => {
            let version_id = format!("neoforge-{chosen_ver}");
            let profile_path = state
                .mc_root()
                .join("versions")
                .join(&version_id)
                .join(format!("{version_id}.json"));
            if profile_path.exists() {
                let raw = fs::read_to_string(&profile_path)?;
                return Ok(Some(serde_json::from_str(&raw)?));
            }
            let installer_url = format!(
                "https://maven.neoforged.net/releases/net/neoforged/neoforge/{chosen_ver}/neoforge-{chosen_ver}-installer.jar"
            );
            let installer_path = state
                .data_dir()
                .join("cache")
                .join(format!("neoforge-{chosen_ver}-installer.jar"));
            let expected_sha1 = fetch_maven_sha1_sidecar(&state.http, &installer_url).await?;
            download_file_verified(&state.http, &installer_url, &installer_path, Some(&expected_sha1)).await?;
            run_java_installer(java_exe, &installer_path, &state.mc_root()).await?;
            let raw = fs::read_to_string(&profile_path).map_err(|_| {
                LauncherError::Message(
                    "NeoForge installation completed but the profile file was not created.".to_string(),
                )
            })?;
            Ok(Some(serde_json::from_str(&raw)?))
        }
        LoaderType::Forge => {
            let full_ver = if chosen_ver.contains('-') {
                chosen_ver.clone()
            } else {
                format!("{mc_version}-{chosen_ver}")
            };
            let parts: Vec<&str> = full_ver.split('-').collect();
            let short_forge = parts.get(1).copied().unwrap_or(&chosen_ver);
            let candidate_id = format!("{mc_version}-forge-{short_forge}");
            let versions_root = state.mc_root().join("versions");
            if let Some(existing) = find_forge_profile(&versions_root, mc_version, short_forge) {
                let raw = fs::read_to_string(existing)?;
                return Ok(Some(serde_json::from_str(&raw)?));
            }
            let installer_url = format!(
                "https://maven.minecraftforge.net/net/minecraftforge/forge/{full_ver}/forge-{full_ver}-installer.jar"
            );
            let installer_path = state
                .data_dir()
                .join("cache")
                .join(format!("forge-{full_ver}-installer.jar"));
            let expected_sha1 = fetch_maven_sha1_sidecar(&state.http, &installer_url).await?;
            download_file_verified(&state.http, &installer_url, &installer_path, Some(&expected_sha1)).await?;
            run_java_installer(java_exe, &installer_path, &state.mc_root()).await?;
            let found = find_forge_profile(&versions_root, mc_version, short_forge)
                .or_else(|| {
                    let p = versions_root.join(&candidate_id).join(format!("{candidate_id}.json"));
                    p.exists().then_some(p)
                })
                .ok_or_else(|| {
                    LauncherError::Message(
                        "Forge installation completed but the profile file was not found.".to_string(),
                    )
                })?;
            let raw = fs::read_to_string(&found)?;
            Ok(Some(serde_json::from_str(&raw)?))
        }
        LoaderType::Vanilla | LoaderType::Bedrock => Ok(None),
    }
}

fn find_forge_profile(versions_root: &Path, mc_version: &str, forge_part: &str) -> Option<std::path::PathBuf> {
    let entries = fs::read_dir(versions_root).ok()?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.contains(mc_version) && name.contains("forge") && name.contains(forge_part) {
            let json_path = entry.path().join(format!("{name}.json"));
            if json_path.exists() {
                return Some(json_path);
            }
        }
    }
    None
}

async fn run_java_installer(java_exe: &Path, installer_jar: &Path, mc_root: &Path) -> LResult<()> {
    let lp = mc_root.join("launcher_profiles.json");
    if !lp.exists() {
        fs::write(&lp, r#"{"profiles":{},"selectedProfile":"","clientToken":"bogged"}"#)?;
    }
    let mut cmd = tokio::process::Command::new(java_exe);
    cmd.arg("-jar")
        .arg(installer_jar)
        .arg("--installClient")
        .arg(mc_root);
    apply_no_window_tokio(&mut cmd);
    let output = cmd.output().await?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        return Err(LauncherError::Message(format!(
            "Loader installation failed: {} {}",
            stderr.trim(),
            stdout.lines().last().unwrap_or("")
        )));
    }
    Ok(())
}
