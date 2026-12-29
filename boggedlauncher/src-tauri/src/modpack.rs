use crate::config::{safe_rel_join, sha1_hex, validate_single_segment, AppState};
use crate::error::{LResult, LauncherError};
use crate::instance::{create_instance, get_instance};
use crate::models::{
    InstanceConfig, LoaderType, ModOrigin, ModpackManifest, ModpackManifestMod, ModpackPreview,
    ProgressEvent,
};
use crate::mods::download_with_hashes;
use base64::Engine;
use chrono::Utc;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use tauri::{AppHandle, Emitter};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAX_MANIFEST_BYTES: u64 = 4 * 1024 * 1024;
const MAX_ZIP_ENTRIES: usize = 10_000;
const MAX_ZIP_UNCOMPRESSED_BYTES: u64 = 2 * 1024 * 1024 * 1024;

fn is_zip_symlink<R: Read>(entry: &zip::read::ZipFile<'_, R>) -> bool {
    entry
        .unix_mode()
        .map(|m| (m & 0o170000) == 0o120000)
        .unwrap_or(false)
}

fn read_zip_string_limited<R: Read>(entry: &mut zip::read::ZipFile<'_, R>, limit: u64) -> LResult<String> {
    let mut raw = String::new();
    let mut limited = entry.take(limit.saturating_add(1));
    limited.read_to_string(&mut raw)?;
    if raw.len() as u64 > limit {
        return Err(LauncherError::Message("Archive manifest exceeds size limit.".to_string()));
    }
    Ok(raw)
}

fn sanitize_imported_jvm_args(raw: Option<&str>) -> Option<String> {
    let input = raw?.trim();
    if input.is_empty() {
        return None;
    }
    let mut kept = Vec::new();
    for tok in input.split_whitespace() {
        if tok.contains('\0')
            || tok.starts_with('@')
            || tok.starts_with("-javaagent")
            || tok.starts_with("-agentlib")
            || tok.starts_with("-agentpath")
            || tok.starts_with("-Xbootclasspath")
            || tok.starts_with("-D")
        {
            continue;
        }
        let lower = tok.to_ascii_lowercase();
        if lower.contains("onerror") || lower.contains("onoutofmemoryerror") {
            continue;
        }
        let safe_flag = tok.starts_with("-Xms")
            || tok.starts_with("-Xmx")
            || tok.starts_with("-Xmn")
            || tok.starts_with("-Xss")
            || tok.starts_with("-XX:+Use")
            || tok.starts_with("-XX:+Parallel")
            || tok.starts_with("-XX:+UnlockExperimentalVMOptions")
            || tok.starts_with("-XX:+DisableExplicitGC")
            || tok.starts_with("-XX:+AlwaysPreTouch")
            || tok.starts_with("-XX:+PerfDisableSharedMem")
            || tok.starts_with("-XX:G1")
            || tok.starts_with("-XX:MaxGCPauseMillis=")
            || tok.starts_with("-XX:InitiatingHeapOccupancyPercent=")
            || tok.starts_with("-XX:SurvivorRatio=")
            || tok.starts_with("-XX:MaxTenuringThreshold=")
            || tok.starts_with("-XX:ReservedCodeCacheSize=")
            || tok.starts_with("-XX:SoftRefLRUPolicyMSPerMB=");
        if safe_flag && tok.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '+' | ':' | '=' | '.')) {
            kept.push(tok);
        }
    }
    if kept.is_empty() {
        None
    } else {
        Some(kept.join(" "))
    }
}

pub struct ExportOptions {
    pub description: String,
    pub author: String,
    pub bundle_mods: bool,
    pub include_options: bool,
    pub include_configs: bool,
    pub include_resourcepacks: bool,
    pub include_shaderpacks: bool,
    pub include_saves: bool,
}

pub fn export_instance_modpack(
    state: &AppState,
    instance_id: &str,
    dest_path: &Path,
    opts: ExportOptions,
) -> LResult<ModpackManifest> {
    let inst = get_instance(state, instance_id)?;
    let inst_dir = state.instance_dir(&inst.slug);
    let final_path = if dest_path.extension().and_then(|e| e.to_str()) == Some("modpack") {
        dest_path.to_path_buf()
    } else {
        dest_path.with_extension("modpack")
    };
    if let Some(parent) = final_path.parent() {
        fs::create_dir_all(parent)?;
    }

    let file = File::create(&final_path)?;
    let mut zip = ZipWriter::new(file);
    let zopt = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut manifest_mods = Vec::new();
    let mods_dir = inst_dir.join("mods");
    if mods_dir.exists() {
        for entry in fs::read_dir(&mods_dir)?.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_symlink() || !ft.is_file() {
                continue;
            }
            let p = entry.path();
            let fname = entry.file_name().to_string_lossy().to_string();
            let (enabled, clean_name) = if fname.ends_with(".jar") {
                (true, fname.clone())
            } else if let Some(s) = fname.strip_suffix(".disabled") {
                if s.ends_with(".jar") {
                    (false, s.to_string())
                } else {
                    continue;
                }
            } else {
                continue;
            };
            let bytes = fs::read(&p)?;
            let sha1 = sha1_hex(&bytes);
            let size = bytes.len() as u64;
            let origin = inst.mod_origins.get(&clean_name);
            let embedded = opts.bundle_mods || origin.is_none();
            if embedded {
                zip.start_file(format!("mods/{fname}"), zopt)?;
                zip.write_all(&bytes)?;
            }
            manifest_mods.push(ModpackManifestMod {
                filename: fname,
                sha1,
                sha512: origin.and_then(|o| o.sha512.clone()),
                size,
                enabled,
                embedded,
                source_url: origin.map(|o| o.download_url.clone()),
                project_id: origin.map(|o| o.project_id.clone()),
                version_id: origin.map(|o| o.version_id.clone()),
                title: origin.map(|o| o.title.clone()),
            });
        }
    }

    let options_path = inst_dir.join("options.txt");
    let has_options = opts.include_options && options_path.exists();
    if has_options {
        let bytes = fs::read(&options_path)?;
        zip.start_file("options.txt", zopt)?;
        zip.write_all(&bytes)?;
    }

    let servers_path = inst_dir.join("servers.dat");
    if opts.include_options && servers_path.exists() {
        let bytes = fs::read(&servers_path)?;
        zip.start_file("servers.dat", zopt)?;
        zip.write_all(&bytes)?;
    }

    if let Some(icon_data) = &inst.custom_icon_path {
        if let Some(b64) = icon_data.strip_prefix("data:image/png;base64,") {
            if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) {
                if bytes.len() <= 4 * 1024 * 1024 {
                    zip.start_file("icon.png", zopt)?;
                    zip.write_all(&bytes)?;
                }
            }
        }
    }

    let has_configs = opts.include_configs && add_dir_to_zip(&mut zip, &inst_dir.join("config"), "config", zopt)?;
    let _ = opts.include_configs && add_dir_to_zip(&mut zip, &inst_dir.join("defaultconfigs"), "defaultconfigs", zopt)?;
    let has_rp = opts.include_resourcepacks
        && add_dir_to_zip(&mut zip, &inst_dir.join("resourcepacks"), "resourcepacks", zopt)?;
    let has_sp = opts.include_shaderpacks
        && add_dir_to_zip(&mut zip, &inst_dir.join("shaderpacks"), "shaderpacks", zopt)?;
    let has_saves = opts.include_saves && add_dir_to_zip(&mut zip, &inst_dir.join("saves"), "saves", zopt)?;

    let manifest = ModpackManifest {
        format_version: 1,
        app: "Bogged Launcher".to_string(),
        name: inst.name,
        description: opts.description,
        author: opts.author,
        created_at: Utc::now().timestamp(),
        minecraft_version: inst.minecraft_version,
        loader: inst.loader,
        loader_version: inst.loader_version,
        recommended_ram_mb: inst.ram_mb,
        jvm_args: inst.jvm_args,
        sync_settings: inst.sync_settings,
        includes_options: has_options,
        includes_configs: has_configs,
        includes_resourcepacks: has_rp,
        includes_shaderpacks: has_sp,
        includes_saves: has_saves,
        mods: manifest_mods,
    };

    let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
    zip.start_file("bogged.manifest.json", zopt)?;
    zip.write_all(&manifest_bytes)?;
    zip.finish()?;
    Ok(manifest)
}

fn add_dir_to_zip(
    zip: &mut ZipWriter<File>,
    src_dir: &Path,
    prefix: &str,
    zopt: SimpleFileOptions,
) -> LResult<bool> {
    if !src_dir.exists() {
        return Ok(false);
    }
    let mut added = false;
    let mut stack = vec![src_dir.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir)?.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_symlink() {
                continue;
            }
            let p = entry.path();
            if ft.is_dir() {
                stack.push(p);
            } else if ft.is_file() {
                if let Ok(rel) = p.strip_prefix(src_dir) {
                    let arc_name = format!("{prefix}/{}", rel.to_string_lossy().replace('\\', "/"));
                    let bytes = fs::read(&p)?;
                    zip.start_file(arc_name, zopt)?;
                    zip.write_all(&bytes)?;
                    added = true;
                }
            }
        }
    }
    Ok(added)
}

pub fn inspect_modpack(path: &Path) -> LResult<ModpackPreview> {
    if !path.exists() {
        return Err(LauncherError::Message("File not found.".to_string()));
    }
    let file_size = fs::metadata(path)?.len();
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)?;

    if let Ok(mut entry) = archive.by_name("bogged.manifest.json") {
        let raw = read_zip_string_limited(&mut entry, MAX_MANIFEST_BYTES)?;
        let m: ModpackManifest = serde_json::from_str(&raw)?;
        return Ok(ModpackPreview {
            path: path.to_string_lossy().to_string(),
            format: "modpack".to_string(),
            name: m.name,
            description: m.description,
            author: m.author,
            minecraft_version: m.minecraft_version,
            loader: m.loader,
            loader_version: m.loader_version,
            mod_count: m.mods.len(),
            includes_options: m.includes_options,
            includes_configs: m.includes_configs,
            includes_saves: m.includes_saves,
            file_size,
        });
    }

    if let Ok(mut entry) = archive.by_name("modrinth.index.json") {
        let raw = read_zip_string_limited(&mut entry, MAX_MANIFEST_BYTES)?;
        let idx: serde_json::Value = serde_json::from_str(&raw)?;
        let (mc_ver, loader, loader_ver) = parse_mrpack_deps(&idx);
        let mod_count = idx
            .get("files")
            .and_then(|v| v.as_array())
            .map(|a| a.len())
            .unwrap_or(0);
        return Ok(ModpackPreview {
            path: path.to_string_lossy().to_string(),
            format: "mrpack".to_string(),
            name: idx.get("name").and_then(|v| v.as_str()).unwrap_or("Modpack").to_string(),
            description: idx.get("summary").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            author: "Modrinth".to_string(),
            minecraft_version: mc_ver,
            loader,
            loader_version: loader_ver,
            mod_count,
            includes_options: false,
            includes_configs: true,
            includes_saves: false,
            file_size,
        });
    }

    Err(LauncherError::Message(
        "Invalid modpack archive. Neither bogged.manifest.json nor modrinth.index.json was found.".to_string(),
    ))
}

fn parse_mrpack_deps(idx: &serde_json::Value) -> (String, LoaderType, Option<String>) {
    let deps = idx.get("dependencies").and_then(|v| v.as_object());
    let mc = deps
        .and_then(|d| d.get("minecraft"))
        .and_then(|v| v.as_str())
        .unwrap_or("1.21.1")
        .to_string();
    if let Some(v) = deps.and_then(|d| d.get("fabric-loader")).and_then(|v| v.as_str()) {
        return (mc, LoaderType::Fabric, Some(v.to_string()));
    }
    if let Some(v) = deps.and_then(|d| d.get("quilt-loader")).and_then(|v| v.as_str()) {
        return (mc, LoaderType::Quilt, Some(v.to_string()));
    }
    if let Some(v) = deps.and_then(|d| d.get("neoforge")).and_then(|v| v.as_str()) {
        return (mc, LoaderType::Neoforge, Some(v.to_string()));
    }
    if let Some(v) = deps.and_then(|d| d.get("forge")).and_then(|v| v.as_str()) {
        return (mc, LoaderType::Forge, Some(v.to_string()));
    }
    (mc, LoaderType::Vanilla, None)
}

pub async fn import_modpack(
    app: &AppHandle,
    state: &AppState,
    path: &Path,
    override_name: Option<String>,
) -> LResult<InstanceConfig> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)?;
    let has_bogged = archive.by_name("bogged.manifest.json").is_ok();
    drop(archive);

    if has_bogged {
        import_bogged_modpack(app, state, path, override_name).await
    } else {
        import_mrpack(app, state, path, override_name).await
    }
}

async fn import_bogged_modpack(
    app: &AppHandle,
    state: &AppState,
    path: &Path,
    override_name: Option<String>,
) -> LResult<InstanceConfig> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(LauncherError::Message("Modpack archive exceeds maximum file count.".to_string()));
    }
    let manifest: ModpackManifest = {
        let mut entry = archive.by_name("bogged.manifest.json")?;
        let raw = read_zip_string_limited(&mut entry, MAX_MANIFEST_BYTES)?;
        serde_json::from_str(&raw)?
    };
    let name = override_name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| manifest.name.clone());

    let mut inst = create_instance(
        state,
        name,
        manifest.minecraft_version.clone(),
        manifest.loader.clone(),
        manifest.loader_version.clone(),
        None,
        manifest.sync_settings,
    )?;
    inst.description = manifest.description.clone();
    inst.ram_mb = manifest.recommended_ram_mb.map(|v| v.clamp(512, 131072));
    inst.jvm_args = sanitize_imported_jvm_args(manifest.jvm_args.as_deref());
    let inst_dir = state.instance_dir(&inst.slug);

    let mut total_uncompressed: u64 = 0;
    for i in 0..archive.len() {
        let entry = archive.by_index(i)?;
        if is_zip_symlink(&entry) || entry.is_dir() {
            continue;
        }
        let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if rel_str == "bogged.manifest.json" || rel_str.eq_ignore_ascii_case("instance.json") {
            continue;
        }
        let target = safe_rel_join(&inst_dir, &rel_str)?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = File::create(&target)?;
        let remaining = MAX_ZIP_UNCOMPRESSED_BYTES.saturating_sub(total_uncompressed);
        let mut limited = entry.take(remaining.saturating_add(1));
        let copied = std::io::copy(&mut limited, &mut out)?;
        total_uncompressed = total_uncompressed.saturating_add(copied);
        if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES {
            return Err(LauncherError::Message("Modpack archive exceeds uncompressed size limit.".to_string()));
        }
        if rel_str == "icon.png" && copied <= 4 * 1024 * 1024 {
            if let Ok(icon_bytes) = fs::read(&target) {
                if image::guess_format(&icon_bytes).ok() == Some(image::ImageFormat::Png) {
                    let b64 = base64::engine::general_purpose::STANDARD.encode(&icon_bytes);
                    inst.custom_icon_path = Some(format!("data:image/png;base64,{b64}"));
                }
            }
        }
    }
    drop(archive);

    let total_mods = manifest.mods.len() as u64;
    for (idx, m) in manifest.mods.iter().enumerate() {
        let safe_fname = validate_single_segment(&m.filename)?.to_string();
        if !(safe_fname.ends_with(".jar") || safe_fname.ends_with(".jar.disabled")) {
            return Err(LauncherError::Message(format!("Invalid mod filename in manifest: {safe_fname}")));
        }
        let clean = safe_fname.trim_end_matches(".disabled").to_string();
        if let (Some(pid), Some(vid), Some(url)) = (&m.project_id, &m.version_id, &m.source_url) {
            inst.mod_origins.insert(
                clean,
                ModOrigin {
                    project_id: pid.clone(),
                    version_id: vid.clone(),
                    title: m.title.clone().unwrap_or_else(|| safe_fname.clone()),
                    download_url: url.clone(),
                    sha1: m.sha1.clone(),
                    sha512: m.sha512.clone(),
                    size: m.size,
                },
            );
        }
        if !m.embedded {
            if let Some(url) = &m.source_url {
                let dest = inst_dir.join("mods").join(&safe_fname);
                download_with_hashes(&state.http, url, &dest, Some(&m.sha1), m.sha512.as_deref()).await?;
            }
        }
        let _ = app.emit(
            "launch-progress",
            ProgressEvent {
                instance_id: Some(inst.id.clone()),
                stage: "modpack".to_string(),
                label: format!("Importing modpack: {} / {}", idx + 1, total_mods),
                current: (idx + 1) as u64,
                total: total_mods.max(1),
                percent: ((idx + 1) as f64 / total_mods.max(1) as f64) * 100.0,
            },
        );
    }

    {
        let mut store = state.store.lock();
        if let Some(target) = store.instances.iter_mut().find(|i| i.id == inst.id) {
            target.description = inst.description.clone();
            target.ram_mb = inst.ram_mb;
            target.jvm_args = inst.jvm_args.clone();
            target.custom_icon_path = inst.custom_icon_path.clone();
            target.mod_origins = inst.mod_origins.clone();
        }
    }
    state.save_store()?;
    Ok(inst)
}

async fn import_mrpack(
    app: &AppHandle,
    state: &AppState,
    path: &Path,
    override_name: Option<String>,
) -> LResult<InstanceConfig> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(LauncherError::Message("Modpack archive exceeds maximum file count.".to_string()));
    }
    let idx: serde_json::Value = {
        let mut entry = archive.by_name("modrinth.index.json")?;
        let raw = read_zip_string_limited(&mut entry, MAX_MANIFEST_BYTES)?;
        serde_json::from_str(&raw)?
    };
    let (mc_ver, loader, loader_ver) = parse_mrpack_deps(&idx);
    let name = override_name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| idx.get("name").and_then(|v| v.as_str()).unwrap_or("Modpack").to_string());
    let mut inst = create_instance(state, name, mc_ver, loader, loader_ver, None, true)?;
    inst.description = idx.get("summary").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let inst_dir = state.instance_dir(&inst.slug);

    let mut total_uncompressed: u64 = 0;
    for i in 0..archive.len() {
        let entry = archive.by_index(i)?;
        if is_zip_symlink(&entry) || entry.is_dir() {
            continue;
        }
        let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let stripped = if let Some(s) = rel_str.strip_prefix("overrides/") {
            Some(s)
        } else {
            rel_str.strip_prefix("client-overrides/")
        };
        let Some(dest_rel) = stripped else {
            continue;
        };
        if dest_rel.eq_ignore_ascii_case("instance.json") {
            continue;
        }
        let target = safe_rel_join(&inst_dir, dest_rel)?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut out = File::create(target)?;
        let remaining = MAX_ZIP_UNCOMPRESSED_BYTES.saturating_sub(total_uncompressed);
        let mut limited = entry.take(remaining.saturating_add(1));
        let copied = std::io::copy(&mut limited, &mut out)?;
        total_uncompressed = total_uncompressed.saturating_add(copied);
        if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES {
            return Err(LauncherError::Message("Modpack archive exceeds uncompressed size limit.".to_string()));
        }
    }
    drop(archive);

    if let Some(files) = idx.get("files").and_then(|v| v.as_array()) {
        let total = files.len() as u64;
        for (i, item) in files.iter().enumerate() {
            if let Some(client_env) = item.pointer("/env/client").and_then(|v| v.as_str()) {
                if client_env == "unsupported" {
                    continue;
                }
            }
            let rel_path = item.get("path").and_then(|v| v.as_str()).unwrap_or("");
            if rel_path.eq_ignore_ascii_case("instance.json") {
                continue;
            }
            let Some(url) = item
                .get("downloads")
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
                .and_then(|v| v.as_str())
            else {
                continue;
            };
            let sha1 = item.pointer("/hashes/sha1").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty());
            let sha512 = item.pointer("/hashes/sha512").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty());
            if sha1.is_none() && sha512.is_none() {
                return Err(LauncherError::Message(format!("Modpack entry is missing integrity hash: {rel_path}")));
            }
            let dest = safe_rel_join(&inst_dir, rel_path)?;
            download_with_hashes(&state.http, url, &dest, sha1, sha512).await?;
            let _ = app.emit(
                "launch-progress",
                ProgressEvent {
                    instance_id: Some(inst.id.clone()),
                    stage: "modpack".to_string(),
                    label: format!("Downloading modpack: {} / {}", i + 1, total),
                    current: (i + 1) as u64,
                    total: total.max(1),
                    percent: ((i + 1) as f64 / total.max(1) as f64) * 100.0,
                },
            );
        }
    }

    crate::instance::update_instance(state, inst)
}
