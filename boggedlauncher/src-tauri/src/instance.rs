use crate::config::{
    folder_size, unique_slug, validate_java_executable, validate_single_segment,
    validate_version_id, AppState,
};
use crate::error::{LResult, LauncherError};
use crate::models::{
    InstalledMod, InstanceConfig, LoaderType, PackItem, ScreenshotItem, WorldItem,
};
use base64::Engine;
use chrono::Utc;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use uuid::Uuid;

pub fn create_instance(
    state: &AppState,
    name: String,
    minecraft_version: String,
    loader: LoaderType,
    loader_version: Option<String>,
    icon: Option<String>,
    sync_settings: bool,
) -> LResult<InstanceConfig> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(LauncherError::Message("Instance name cannot be empty.".to_string()));
    }
    if loader != LoaderType::Bedrock {
        validate_version_id(&minecraft_version)?;
    }
    if let Some(ref lv) = loader_version {
        if !lv.trim().is_empty() {
            validate_version_id(lv)?;
        }
    }
    let slug = unique_slug(&state.instances_dir(), trimmed);
    let inst_dir = state.instance_dir(&slug);
    for sub in ["mods", "config", "resourcepacks", "shaderpacks", "saves", "screenshots"] {
        fs::create_dir_all(inst_dir.join(sub))?;
    }
    let default_icon = match loader {
        LoaderType::Fabric => "fabric",
        LoaderType::Quilt => "quilt",
        LoaderType::Forge => "forge",
        LoaderType::Neoforge => "neoforge",
        LoaderType::Bedrock => "bedrock",
        LoaderType::Vanilla => "grass",
    };
    let inst = InstanceConfig {
        id: Uuid::new_v4().to_string(),
        slug,
        name: trimmed.to_string(),
        description: String::new(),
        minecraft_version,
        loader,
        loader_version,
        icon: icon.unwrap_or_else(|| default_icon.to_string()),
        custom_icon_path: None,
        created_at: Utc::now().timestamp(),
        last_played: None,
        play_time_secs: 0,
        ram_mb: None,
        min_ram_mb: None,
        jvm_args: None,
        java_path: None,
        width: None,
        height: None,
        fullscreen: None,
        sync_settings,
        sync_servers: false,
        prepared: false,
        mod_origins: HashMap::new(),
    };
    {
        let mut store = state.store.lock();
        store.active_instance_id = Some(inst.id.clone());
        store.instances.push(inst.clone());
    }
    state.save_store()?;
    Ok(inst)
}

pub fn update_instance(state: &AppState, updated: InstanceConfig) -> LResult<InstanceConfig> {
    let name_trimmed = updated.name.trim().to_string();
    if name_trimmed.is_empty() {
        return Err(LauncherError::Message("Instance name cannot be empty.".to_string()));
    }
    if let Some(ref lv) = updated.loader_version {
        if !lv.trim().is_empty() {
            validate_version_id(lv)?;
        }
    }
    if let Some(ref jp) = updated.java_path {
        if !jp.trim().is_empty() {
            validate_java_executable(jp)?;
        }
    }
    if let Some(ref icon_data) = updated.custom_icon_path {
        let ok = icon_data.starts_with("data:image/png;base64,")
            || icon_data.starts_with("data:image/jpeg;base64,")
            || icon_data.starts_with("data:image/webp;base64,");
        if !ok || icon_data.len() > 6 * 1024 * 1024 {
            return Err(LauncherError::Message("Invalid custom icon data.".to_string()));
        }
    }
    let mut store = state.store.lock();
    let idx = store
        .instances
        .iter()
        .position(|i| i.id == updated.id)
        .ok_or_else(|| LauncherError::Message("Instance not found.".to_string()))?;
    let existing = store.instances[idx].clone();
    let merged = InstanceConfig {
        id: existing.id,
        slug: existing.slug,
        name: name_trimmed,
        description: updated.description,
        minecraft_version: existing.minecraft_version,
        loader: existing.loader,
        loader_version: updated.loader_version.filter(|s| !s.trim().is_empty()),
        icon: updated.icon,
        custom_icon_path: updated.custom_icon_path,
        created_at: existing.created_at,
        last_played: existing.last_played,
        play_time_secs: existing.play_time_secs,
        ram_mb: updated.ram_mb.map(|v| v.clamp(512, 131072)),
        min_ram_mb: updated.min_ram_mb.map(|v| v.clamp(256, 131072)),
        jvm_args: updated.jvm_args.filter(|s| !s.trim().is_empty()),
        java_path: updated.java_path.filter(|s| !s.trim().is_empty()),
        width: updated.width.map(|v| v.clamp(320, 7680)),
        height: updated.height.map(|v| v.clamp(240, 4320)),
        fullscreen: updated.fullscreen,
        sync_settings: updated.sync_settings,
        sync_servers: updated.sync_servers,
        prepared: existing.prepared,
        mod_origins: existing.mod_origins,
    };
    store.instances[idx] = merged.clone();
    drop(store);
    state.save_store()?;
    Ok(merged)
}

pub fn duplicate_instance(state: &AppState, instance_id: &str) -> LResult<InstanceConfig> {
    let source = get_instance(state, instance_id)?;
    let new_name = format!("{} Copy", source.name);
    let new_slug = unique_slug(&state.instances_dir(), &new_name);
    let src_dir = state.instance_dir(&source.slug);
    let dst_dir = state.instance_dir(&new_slug);
    copy_dir_all(&src_dir, &dst_dir)?;
    let mut copy = source;
    copy.id = Uuid::new_v4().to_string();
    copy.slug = new_slug;
    copy.name = new_name;
    copy.created_at = Utc::now().timestamp();
    copy.last_played = None;
    copy.play_time_secs = 0;
    {
        let mut store = state.store.lock();
        store.instances.push(copy.clone());
        store.active_instance_id = Some(copy.id.clone());
    }
    state.save_store()?;
    Ok(copy)
}

pub fn delete_instance(state: &AppState, instance_id: &str) -> LResult<Option<String>> {
    let removed = {
        let mut store = state.store.lock();
        let pos = store.instances.iter().position(|i| i.id == instance_id);
        let item = pos.map(|idx| store.instances.remove(idx));
        if store.active_instance_id.as_deref() == Some(instance_id) {
            store.active_instance_id = store.instances.first().map(|i| i.id.clone());
        }
        (item, store.active_instance_id.clone())
    };
    if let Some(inst) = removed.0 {
        if validate_single_segment(&inst.slug).is_ok() {
            let dir = state.instance_dir(&inst.slug);
            if dir.exists() && !fs::symlink_metadata(&dir).map(|m| m.file_type().is_symlink()).unwrap_or(true) {
                let _ = fs::remove_dir_all(dir);
            }
        }
    }
    state.save_store()?;
    Ok(removed.1)
}

pub fn get_instance(state: &AppState, instance_id: &str) -> LResult<InstanceConfig> {
    state
        .store
        .lock()
        .instances
        .iter()
        .find(|i| i.id == instance_id)
        .cloned()
        .ok_or_else(|| LauncherError::Message("Instance not found.".to_string()))
}

pub fn list_installed_mods(state: &AppState, instance_id: &str) -> LResult<Vec<InstalledMod>> {
    let inst = get_instance(state, instance_id)?;
    let mods_dir = state.instance_dir(&inst.slug).join("mods");
    fs::create_dir_all(&mods_dir)?;
    let mut list = Vec::new();
    for entry in fs::read_dir(&mods_dir)?.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let filename = entry.file_name().to_string_lossy().to_string();
        let (enabled, clean_name) = if filename.ends_with(".jar") {
            (true, filename.clone())
        } else if let Some(stripped) = filename.strip_suffix(".disabled") {
            if stripped.ends_with(".jar") {
                (false, stripped.to_string())
            } else {
                continue;
            }
        } else {
            continue;
        };
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        let origin = inst.mod_origins.get(&clean_name);
        let sha1 = origin.map(|o| o.sha1.clone()).unwrap_or_default();
        let display_name = origin
            .map(|o| o.title.clone())
            .unwrap_or_else(|| clean_name.trim_end_matches(".jar").to_string());
        list.push(InstalledMod {
            filename,
            display_name,
            enabled,
            size,
            sha1,
            project_id: origin.map(|o| o.project_id.clone()),
            version_id: origin.map(|o| o.version_id.clone()),
        });
    }
    list.sort_by(|a, b| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()));
    Ok(list)
}

pub fn toggle_mod(state: &AppState, instance_id: &str, filename: &str) -> LResult<bool> {
    let safe_name = validate_single_segment(filename)?;
    if !(safe_name.ends_with(".jar") || safe_name.ends_with(".jar.disabled")) {
        return Err(LauncherError::Message("Invalid mod filename.".to_string()));
    }
    let inst = get_instance(state, instance_id)?;
    let mods_dir = state.instance_dir(&inst.slug).join("mods");
    let src = mods_dir.join(safe_name);
    if !src.exists() || fs::symlink_metadata(&src).map(|m| m.file_type().is_symlink()).unwrap_or(true) {
        return Err(LauncherError::Message("Mod file not found.".to_string()));
    }
    let (dst, now_enabled) = if safe_name.ends_with(".disabled") {
        (mods_dir.join(safe_name.trim_end_matches(".disabled")), true)
    } else {
        (mods_dir.join(format!("{safe_name}.disabled")), false)
    };
    fs::rename(src, dst)?;
    Ok(now_enabled)
}

pub fn delete_mod(state: &AppState, instance_id: &str, filename: &str) -> LResult<()> {
    let safe_name = validate_single_segment(filename)?;
    if !(safe_name.ends_with(".jar") || safe_name.ends_with(".jar.disabled")) {
        return Err(LauncherError::Message("Invalid mod filename.".to_string()));
    }
    let inst = get_instance(state, instance_id)?;
    let mods_dir = state.instance_dir(&inst.slug).join("mods");
    let target = mods_dir.join(safe_name);
    if target.exists() {
        if fs::symlink_metadata(&target).map(|m| m.file_type().is_symlink()).unwrap_or(true) {
            return Err(LauncherError::Message("Refusing to delete symlinked file.".to_string()));
        }
        fs::remove_file(target)?;
    }
    let clean = safe_name.trim_end_matches(".disabled").to_string();
    {
        let mut store = state.store.lock();
        if let Some(i) = store.instances.iter_mut().find(|i| i.id == instance_id) {
            i.mod_origins.remove(&clean);
        }
    }
    state.save_store()?;
    Ok(())
}

pub fn install_local_mod_jar(state: &AppState, instance_id: &str, src_path: &Path) -> LResult<String> {
    let inst = get_instance(state, instance_id)?;
    let file_name = src_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| LauncherError::Message("Invalid file name.".to_string()))?;
    if !file_name.ends_with(".jar") {
        return Err(LauncherError::Message("Only .jar files can be added as mods.".to_string()));
    }
    let mods_dir = state.instance_dir(&inst.slug).join("mods");
    fs::create_dir_all(&mods_dir)?;
    fs::copy(src_path, mods_dir.join(file_name))?;
    Ok(file_name.to_string())
}

pub fn list_worlds(state: &AppState, instance_id: &str) -> LResult<Vec<WorldItem>> {
    let inst = get_instance(state, instance_id)?;
    let saves = state.instance_dir(&inst.slug).join("saves");
    if !saves.exists() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in fs::read_dir(saves)?.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let folder = entry.file_name().to_string_lossy().to_string();
        let last_modified = entry
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let icon_path = p.join("icon.png");
        let icon_data_url = if icon_path.is_file()
            && !fs::symlink_metadata(&icon_path).map(|m| m.file_type().is_symlink()).unwrap_or(true)
            && fs::metadata(&icon_path).map(|m| m.len() <= 2 * 1024 * 1024).unwrap_or(false)
        {
            fs::read(&icon_path)
                .ok()
                .filter(|bytes| image::guess_format(bytes).ok() == Some(image::ImageFormat::Png))
                .map(|bytes| {
                    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                    format!("data:image/png;base64,{b64}")
                })
        } else {
            None
        };
        out.push(WorldItem {
            folder,
            size: folder_size(&p),
            last_modified,
            icon_data_url,
        });
    }
    out.sort_by(|a, b| b.last_modified.cmp(&a.last_modified));
    Ok(out)
}

pub fn delete_world(state: &AppState, instance_id: &str, folder: &str) -> LResult<()> {
    let safe_folder = validate_single_segment(folder)?;
    let inst = get_instance(state, instance_id)?;
    let target = state.instance_dir(&inst.slug).join("saves").join(safe_folder);
    if target.exists() {
        let meta = fs::symlink_metadata(&target)?;
        if meta.file_type().is_symlink() {
            return Err(LauncherError::Message("Refusing to delete symlinked world folder.".to_string()));
        }
        if meta.is_dir() {
            fs::remove_dir_all(target)?;
        }
    }
    Ok(())
}

pub fn list_packs(state: &AppState, instance_id: &str) -> LResult<Vec<PackItem>> {
    let inst = get_instance(state, instance_id)?;
    let root = state.instance_dir(&inst.slug);
    let mut out = Vec::new();
    for (dir_name, kind) in [
        ("resourcepacks", "resourcepack"),
        ("datapacks", "datapack"),
        ("shaderpacks", "shaderpack"),
    ] {
        let dir = root.join(dir_name);
        if !dir.exists() {
            continue;
        }
        for entry in fs::read_dir(dir)?.flatten() {
            let p = entry.path();
            let filename = entry.file_name().to_string_lossy().to_string();
            let enabled = !filename.ends_with(".disabled");
            let size = if p.is_dir() {
                folder_size(&p)
            } else {
                entry.metadata().map(|m| m.len()).unwrap_or(0)
            };
            out.push(PackItem {
                filename,
                kind: kind.to_string(),
                size,
                enabled,
            });
        }
    }
    Ok(out)
}

pub fn list_screenshots(state: &AppState, instance_id: &str) -> LResult<Vec<ScreenshotItem>> {
    let inst = get_instance(state, instance_id)?;
    let dir = state.instance_dir(&inst.slug).join("screenshots");
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in fs::read_dir(dir)?.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.to_ascii_lowercase().ends_with(".png") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.len() == 0 || meta.len() > 15 * 1024 * 1024 {
            continue;
        }
        let bytes = fs::read(&p).unwrap_or_default();
        if bytes.is_empty() {
            continue;
        }
        let created_at = entry
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        out.push(ScreenshotItem {
            filename: name,
            path: p.to_string_lossy().to_string(),
            data_url: format!(
                "data:image/png;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(&bytes)
            ),
            created_at,
        });
    }
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    out.truncate(24);
    Ok(out)
}

pub fn copy_dir_all(src: &Path, dst: &Path) -> LResult<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)?.flatten() {
        let ty = entry.file_type()?;
        if ty.is_symlink() {
            continue;
        }
        let target = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else if ty.is_file() {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}
