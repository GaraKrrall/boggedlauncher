use crate::config::{validate_single_segment, validate_url_with_hosts, AppState};
use crate::error::{LResult, LauncherError};
use crate::models::{ModOrigin, ModrinthHit, ModrinthSearchResult};
use futures_util::StreamExt;
use sha1::Digest;
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::Path;

const MODRINTH_API: &str = "https://api.modrinth.com/v2";
const MAX_MOD_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;
const MAX_DEP_PROJECTS: usize = 64;
const ALLOWED_MOD_DOWNLOAD_HOSTS: &[&str] = &[
    "cdn.modrinth.com",
    "github.com",
    "raw.githubusercontent.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
    "gitlab.com",
    "edge.forgecdn.net",
    "mediafilez.forgecdn.net",
];

fn validate_modrinth_id<'a>(project_id: &'a str) -> LResult<&'a str> {
    let trimmed = project_id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
    {
        return Err(LauncherError::Message(format!(
            "Invalid Modrinth project ID: {project_id}"
        )));
    }
    Ok(trimmed)
}

pub async fn search_modrinth(
    state: &AppState,
    query: &str,
    project_type: &str,
    mc_version: Option<&str>,
    loader: Option<&str>,
    categories: Option<&[String]>,
    environments: Option<&[String]>,
    index: &str,
    offset: u64,
    limit: u64,
) -> LResult<ModrinthSearchResult> {
    let mut facets: Vec<Vec<String>> = vec![vec![format!("project_type:{project_type}")]];
    if let Some(ver) = mc_version {
        if !ver.trim().is_empty() {
            facets.push(vec![format!("versions:{ver}")]);
        }
    }
    if let Some(ld) = loader {
        if !ld.trim().is_empty() && ld != "vanilla" {
            facets.push(vec![format!("categories:{ld}")]);
        }
    }
    if let Some(cats) = categories {
        for cat in cats {
            let trimmed = cat.trim();
            if !trimmed.is_empty() {
                facets.push(vec![format!("categories:{trimmed}")]);
            }
        }
    }
    if let Some(envs) = environments {
        let has_client = envs.iter().any(|e| e.eq_ignore_ascii_case("client"));
        let has_server = envs.iter().any(|e| e.eq_ignore_ascii_case("server"));
        if has_client && !has_server {
            facets.push(vec![
                "client_side:required".to_string(),
                "client_side:optional".to_string(),
            ]);
        } else if has_server && !has_client {
            facets.push(vec![
                "server_side:required".to_string(),
                "server_side:optional".to_string(),
            ]);
        } else if has_client && has_server {
            facets.push(vec![
                "client_side:required".to_string(),
                "client_side:optional".to_string(),
            ]);
            facets.push(vec![
                "server_side:required".to_string(),
                "server_side:optional".to_string(),
            ]);
        }
    }
    let facets_json = serde_json::to_string(&facets)?;
    let url = format!(
        "{MODRINTH_API}/search?query={}&facets={}&index={}&offset={offset}&limit={limit}",
        urlencoding::encode(query),
        urlencoding::encode(&facets_json),
        urlencoding::encode(index)
    );
    let res = state.http.get(&url).send().await?;
    if !res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Modrinth search error: HTTP {}",
            res.status()
        )));
    }
    let json: serde_json::Value = res.json().await?;
    let mut hits = Vec::new();
    if let Some(arr) = json.get("hits").and_then(|v| v.as_array()) {
        for h in arr {
            hits.push(ModrinthHit {
                project_id: h.get("project_id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                slug: h.get("slug").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                title: h.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                description: h.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                author: h.get("author").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                downloads: h.get("downloads").and_then(|v| v.as_u64()).unwrap_or(0),
                follows: h.get("follows").and_then(|v| v.as_u64()).unwrap_or(0),
                icon_url: h.get("icon_url").and_then(|v| v.as_str()).map(|s| s.to_string()),
                categories: h
                    .get("categories")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                    .unwrap_or_default(),
                versions: h
                    .get("versions")
                    .and_then(|v| v.as_array())
                    .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                    .unwrap_or_default(),
                project_type: h.get("project_type").and_then(|v| v.as_str()).unwrap_or(project_type).to_string(),
                date_modified: h.get("date_modified").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            });
        }
    }
    Ok(ModrinthSearchResult {
        hits,
        total_hits: json.get("total_hits").and_then(|v| v.as_u64()).unwrap_or(0),
        offset: json.get("offset").and_then(|v| v.as_u64()).unwrap_or(offset),
        limit: json.get("limit").and_then(|v| v.as_u64()).unwrap_or(limit),
    })
}

pub async fn install_modrinth_mod(
    state: &AppState,
    instance_id: &str,
    project_id: &str,
    project_title: &str,
) -> LResult<Vec<String>> {
    let mut visited = HashSet::new();
    let mut installed = Vec::new();
    install_mod_recursive(state, instance_id, project_id, project_title, &mut visited, &mut installed).await?;
    Ok(installed)
}

fn install_mod_recursive<'a>(
    state: &'a AppState,
    instance_id: &'a str,
    project_id: &'a str,
    project_title: &'a str,
    visited: &'a mut HashSet<String>,
    installed: &'a mut Vec<String>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = LResult<()>> + Send + 'a>> {
    Box::pin(async move {
        let safe_pid = validate_modrinth_id(project_id)?;
        if visited.len() >= MAX_DEP_PROJECTS || !visited.insert(safe_pid.to_string()) {
            return Ok(());
        }
        let inst = crate::instance::get_instance(state, instance_id)?;
        let loaders_param = serde_json::to_string(&vec![inst.loader.as_str()])?;
        let versions_param = serde_json::to_string(&vec![inst.minecraft_version.as_str()])?;
        let url = format!(
            "{MODRINTH_API}/project/{safe_pid}/version?loaders={}&game_versions={}",
            urlencoding::encode(&loaders_param),
            urlencoding::encode(&versions_param)
        );
        let versions: Vec<serde_json::Value> = state.http.get(&url).send().await?.json().await?;
        let chosen = versions
            .first()
            .ok_or_else(|| {
                LauncherError::Message(format!(
                    "No compatible version found for {project_title} ({} / {}).",
                    inst.loader.display_name(),
                    inst.minecraft_version
                ))
            })?;
        let version_id = chosen.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let files = chosen
            .get("files")
            .and_then(|v| v.as_array())
            .ok_or_else(|| LauncherError::Message("No files found in mod version.".to_string()))?;
        let primary = files
            .iter()
            .find(|f| f.get("primary").and_then(|v| v.as_bool()).unwrap_or(false))
            .or_else(|| files.first())
            .ok_or_else(|| LauncherError::Message("Could not select mod file.".to_string()))?;

        let raw_filename = primary.get("filename").and_then(|v| v.as_str()).unwrap_or("mod.jar");
        let filename = validate_single_segment(raw_filename, "mod filename")?.to_string();
        let dl_url = primary.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let size = primary.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
        let sha1 = primary.pointer("/hashes/sha1").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let sha512 = primary.pointer("/hashes/sha512").and_then(|v| v.as_str()).map(|s| s.to_string());

        let mods_dir = state.instance_dir(&inst.slug).join("mods");
        fs::create_dir_all(&mods_dir)?;
        let dest = mods_dir.join(&filename);
        download_with_hashes(&state.http, &dl_url, &dest, Some(&sha1), sha512.as_deref()).await?;

        {
            let mut store = state.store.lock();
            if let Some(target) = store.instances.iter_mut().find(|i| i.id == instance_id) {
                target.mod_origins.insert(
                    filename.clone(),
                    ModOrigin {
                        project_id: project_id.to_string(),
                        version_id,
                        title: project_title.to_string(),
                        download_url: dl_url,
                        sha1,
                        sha512,
                        size,
                    },
                );
            }
        }
        state.save_store()?;
        installed.push(filename);

        if let Some(deps) = chosen.get("dependencies").and_then(|v| v.as_array()) {
            for dep in deps {
                if dep.get("dependency_type").and_then(|v| v.as_str()) != Some("required") {
                    continue;
                }
                if let Some(dep_pid) = dep.get("project_id").and_then(|v| v.as_str()) {
                    let dep_title = dep_pid.to_string();
                    let _ = install_mod_recursive(state, instance_id, dep_pid, &dep_title, visited, installed).await;
                }
            }
        }
        Ok(())
    })
}

pub async fn install_modrinth_pack(
    state: &AppState,
    instance_id: &str,
    project_id: &str,
    project_type: &str,
) -> LResult<String> {
    let safe_pid = validate_modrinth_id(project_id)?;
    let inst = crate::instance::get_instance(state, instance_id)?;
    let subdir = match project_type {
        "shader" | "shaderpack" => "shaderpacks",
        "datapack" => "datapacks",
        _ => "resourcepacks",
    };

    let versions_param = serde_json::to_string(&vec![inst.minecraft_version.as_str()])?;
    let url_ver = format!(
        "{MODRINTH_API}/project/{safe_pid}/version?game_versions={}",
        urlencoding::encode(&versions_param)
    );
    let mut versions: Vec<serde_json::Value> = state
        .http
        .get(&url_ver)
        .send()
        .await?
        .json()
        .await
        .unwrap_or_default();

    if versions.is_empty() {
        let url_all = format!("{MODRINTH_API}/project/{safe_pid}/version");
        versions = state.http.get(&url_all).send().await?.json().await?;
    }

    let chosen = versions
        .first()
        .ok_or_else(|| LauncherError::Message("No compatible version found for this pack.".to_string()))?;

    let primary = chosen
        .get("files")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|f| f.get("primary").and_then(|v| v.as_bool()).unwrap_or(false))
                .or_else(|| arr.first())
        })
        .ok_or_else(|| LauncherError::Message("No downloadable file found in this version.".to_string()))?;

    let raw_filename = primary
        .get("filename")
        .and_then(|v| v.as_str())
        .unwrap_or("pack.zip");
    let filename = validate_single_segment(raw_filename, "pack filename")?.to_string();
    let dl_url = primary.get("url").and_then(|v| v.as_str()).unwrap_or("");
    let sha1 = primary.pointer("/hashes/sha1").and_then(|v| v.as_str());
    let sha512 = primary.pointer("/hashes/sha512").and_then(|v| v.as_str());

    let dest_dir = state.instance_dir(&inst.slug).join(subdir);
    fs::create_dir_all(&dest_dir)?;
    let dest = dest_dir.join(&filename);
    download_with_hashes(&state.http, dl_url, &dest, sha1, sha512).await?;
    Ok(filename)
}

pub async fn download_modrinth_modpack(
    state: &AppState,
    project_id: &str,
) -> LResult<std::path::PathBuf> {
    let safe_pid = validate_modrinth_id(project_id)?;
    let url = format!("{MODRINTH_API}/project/{safe_pid}/version");
    let versions: Vec<serde_json::Value> = state.http.get(&url).send().await?.json().await?;
    let chosen = versions
        .first()
        .ok_or_else(|| LauncherError::Message("Modpack version not found.".to_string()))?;
    let primary = chosen
        .get("files")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .find(|f| f.get("primary").and_then(|v| v.as_bool()).unwrap_or(false))
                .or_else(|| arr.first())
        })
        .ok_or_else(|| LauncherError::Message("Modpack file not found.".to_string()))?;
    let raw_filename = primary
        .get("filename")
        .and_then(|v| v.as_str())
        .unwrap_or("pack.mrpack");
    let filename = validate_single_segment(raw_filename, "modpack filename")?;
    let dl_url = primary.get("url").and_then(|v| v.as_str()).unwrap_or("");
    let sha1 = primary.pointer("/hashes/sha1").and_then(|v| v.as_str());
    let sha512 = primary.pointer("/hashes/sha512").and_then(|v| v.as_str());
    let dest = state.data_dir().join("cache").join(filename);
    download_with_hashes(&state.http, dl_url, &dest, sha1, sha512).await?;
    Ok(dest)
}

pub async fn download_with_hashes(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    sha1: Option<&str>,
    sha512: Option<&str>,
) -> LResult<()> {
    // Enforce HTTPS + Modrinth/modpack host allowlist (blocks SSRF and arbitrary untrusted origins).
    let parsed_url = validate_url_with_hosts(url, ALLOWED_MOD_DOWNLOAD_HOSTS)?;

    // Normalize both hashes and require at least one valid digest (prevents empty-string bypass).
    let expected_sha512 = sha512.map(|s| s.trim()).filter(|s| !s.is_empty());
    let expected_sha1 = sha1.map(|s| s.trim()).filter(|s| !s.is_empty());
    if expected_sha512.is_none() && expected_sha1.is_none() {
        return Err(LauncherError::Message(
            "Refusing to download file without SHA-1 or SHA-512 integrity hash.".to_string(),
        ));
    }

    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }

    let res = client.get(parsed_url).send().await?;
    if !res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Failed to download file ({url}): HTTP {}",
            res.status()
        )));
    }
    if let Some(len) = res.content_length() {
        if len > MAX_MOD_DOWNLOAD_BYTES {
            return Err(LauncherError::Message(
                "Downloaded file exceeds maximum allowed size.".to_string(),
            ));
        }
    }

    let fname = dest
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("mod");
    let tmp = dest.with_file_name(format!("{fname}.{}.part", uuid::Uuid::new_v4()));
    let mut out = fs::File::create(&tmp)?;
    let mut h1 = sha1::Sha1::new();
    let mut h512 = sha2::Sha512::new();
    let mut written = 0u64;
    let mut stream = res.bytes_stream();

    let dl_res: LResult<()> = async {
        while let Some(chunk) = stream.next().await {
            let bytes = chunk?;
            written = written.saturating_add(bytes.len() as u64);
            if written > MAX_MOD_DOWNLOAD_BYTES {
                return Err(LauncherError::Message(
                    "Downloaded file exceeds maximum allowed size.".to_string(),
                ));
            }
            if expected_sha1.is_some() {
                h1.update(&bytes);
            }
            if expected_sha512.is_some() {
                h512.update(&bytes);
            }
            out.write_all(&bytes)?;
        }
        out.flush()?;
        Ok(())
    }
    .await;

    drop(out);
    if let Err(err) = dl_res {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }

    if let Some(expected) = expected_sha512 {
        let actual = hex::encode(h512.finalize());
        if !actual.eq_ignore_ascii_case(expected) {
            let _ = fs::remove_file(&tmp);
            return Err(LauncherError::Message(
                "SHA-512 verification failed for downloaded file.".to_string(),
            ));
        }
    }
    if let Some(expected) = expected_sha1 {
        let actual = hex::encode(h1.finalize());
        if !actual.eq_ignore_ascii_case(expected) {
            let _ = fs::remove_file(&tmp);
            return Err(LauncherError::Message(
                "SHA-1 verification failed for downloaded file.".to_string(),
            ));
        }
    }

    if let Err(err) = fs::rename(&tmp, dest).or_else(|_| {
        if dest.exists() {
            let _ = fs::remove_file(dest);
        }
        fs::rename(&tmp, dest)
    }) {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    Ok(())
}
