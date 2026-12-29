use crate::config::AppState;
use crate::error::{LResult, LauncherError};
use crate::models::{SyncCategories, SyncStatus};
use chrono::Utc;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

fn shared_options_path(state: &AppState) -> PathBuf {
    state.shared_dir().join("options.txt")
}

fn shared_servers_path(state: &AppState) -> PathBuf {
    state.shared_dir().join("servers.dat")
}

fn shared_meta_path(state: &AppState) -> PathBuf {
    state.shared_dir().join("sync_meta.json")
}

pub fn parse_options(content: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            map.insert(k.to_string(), v.to_string());
        }
    }
    map
}

pub fn serialize_options(map: &BTreeMap<String, String>) -> String {
    let mut out = String::new();
    for (k, v) in map {
        out.push_str(k);
        out.push(':');
        out.push_str(v);
        out.push('\n');
    }
    out
}

pub fn classify_key(key: &str) -> &'static str {
    if key.starts_with("soundCategory_") {
        return "audio";
    }
    if key.starts_with("key_") {
        return "keybinds";
    }
    match key {
        "fov"
        | "gamma"
        | "renderDistance"
        | "simulationDistance"
        | "guiScale"
        | "fullscreen"
        | "maxFps"
        | "enableVsync"
        | "bobView"
        | "ao"
        | "graphicsMode"
        | "fancyGraphics"
        | "biomeBlendRadius"
        | "entityDistanceScaling"
        | "entityShadows"
        | "particles"
        | "clouds"
        | "renderClouds"
        | "mipmapLevels"
        | "darknessEffectScale"
        | "fovEffectScale"
        | "screenEffectScale"
        | "glintSpeed"
        | "glintStrength"
        | "prioritizeChunkUpdates"
        | "chunkBuilder"
        | "autoJump"
        | "menuBackgroundBlurriness"
        | "highContrast"
        | "highContrastBlockOutline"
        | "mipmapLevel" => "video",
        "mouseSensitivity"
        | "invertYMouse"
        | "rawMouseInput"
        | "mouseWheelSensitivity"
        | "discrete_mouse_scroll"
        | "touchscreen"
        | "operatorItemsTab"
        | "toggleCrouch"
        | "toggleSprint"
        | "autoSuggestions"
        | "directionalAudio" => "controls",
        "lang" | "forceUnicodeFont" | "japaneseGlyphVariants" => "language",
        "chatVisibility"
        | "chatColors"
        | "chatLinks"
        | "chatLinksPrompt"
        | "chatOpacity"
        | "chatScale"
        | "chatLineSpacing"
        | "chatWidth"
        | "chatHeightFocused"
        | "chatHeightUnfocused"
        | "chatDelay"
        | "textBackgroundOpacity"
        | "backgroundForChatOnly"
        | "narrator"
        | "reducedDebugInfo"
        | "showSubtitles"
        | "hideMatchedNames"
        | "onlyShowSecureChat" => "chat",
        _ => "other",
    }
}

fn category_enabled(cat: &str, cfg: &SyncCategories) -> bool {
    match cat {
        "video" => cfg.video,
        "audio" => cfg.audio,
        "controls" => cfg.controls,
        "keybinds" => cfg.keybinds,
        "language" => cfg.language,
        "chat" => cfg.chat,
        _ => false,
    }
}

fn reject_symlink(path: &Path) -> LResult<()> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err(LauncherError::Message(
                "Refusing to operate on symbolic link in synced profile files.".to_string(),
            ));
        }
    }
    Ok(())
}

fn write_bytes_atomic_safe(path: &Path, bytes: &[u8]) -> LResult<()> {
    reject_symlink(path)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let fname = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("sync.dat");
    let tmp = path.with_file_name(format!("{fname}.{}.tmp", uuid::Uuid::new_v4()));
    fs::write(&tmp, bytes)?;
    if let Err(err) = fs::rename(&tmp, path).or_else(|_| {
        if path.exists() {
            let _ = fs::remove_file(path);
        }
        fs::rename(&tmp, path)
    }) {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    Ok(())
}

fn read_options_file(path: &Path) -> BTreeMap<String, String> {
    if reject_symlink(path).is_err() {
        return BTreeMap::new();
    }
    fs::read_to_string(path)
        .map(|s| parse_options(&s))
        .unwrap_or_default()
}

fn record_sync_timestamp(state: &AppState) {
    let payload = serde_json::json!({ "lastSyncedAt": Utc::now().timestamp() });
    let _ = fs::create_dir_all(state.shared_dir());
    let _ = fs::write(shared_meta_path(state), payload.to_string());
}

fn read_sync_timestamp(state: &AppState) -> Option<i64> {
    let raw = fs::read_to_string(shared_meta_path(state)).ok()?;
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    val.get("lastSyncedAt").and_then(|v| v.as_i64())
}

pub fn pull_shared_into_instance(state: &AppState, instance_slug: &str, sync_servers: bool) -> LResult<usize> {
    let settings = state.settings.lock().clone();
    if !settings.global_sync_enabled {
        return Ok(0);
    }
    let shared_path = shared_options_path(state);
    let inst_dir = state.instance_dir(instance_slug);
    fs::create_dir_all(&inst_dir)?;
    let inst_path = inst_dir.join("options.txt");
    let mut updated = 0usize;

    if shared_path.exists() {
        let shared = read_options_file(&shared_path);
        let mut target = read_options_file(&inst_path);
        for (k, v) in shared {
            if category_enabled(classify_key(&k), &settings.sync_categories) {
                if target.get(&k) != Some(&v) {
                    target.insert(k, v);
                    updated += 1;
                }
            }
        }
        if updated > 0 || !inst_path.exists() {
            write_bytes_atomic_safe(&inst_path, serialize_options(&target).as_bytes())?;
        }
    }

    if (settings.sync_servers_global || sync_servers) && shared_servers_path(state).exists() {
        let src = shared_servers_path(state);
        reject_symlink(&src)?;
        let dest = inst_dir.join("servers.dat");
        let bytes = fs::read(&src)?;
        write_bytes_atomic_safe(&dest, &bytes)?;
    }

    if updated > 0 {
        record_sync_timestamp(state);
    }
    Ok(updated)
}

pub fn push_instance_to_shared(state: &AppState, instance_slug: &str, sync_servers: bool) -> LResult<usize> {
    let settings = state.settings.lock().clone();
    let inst_dir = state.instance_dir(instance_slug);
    let inst_path = inst_dir.join("options.txt");
    if !inst_path.exists() {
        return Ok(0);
    }
    fs::create_dir_all(state.shared_dir())?;
    let shared_path = shared_options_path(state);
    let source = read_options_file(&inst_path);
    let mut shared = read_options_file(&shared_path);
    let mut updated = 0usize;
    for (k, v) in source {
        if category_enabled(classify_key(&k), &settings.sync_categories) {
            if shared.get(&k) != Some(&v) {
                shared.insert(k, v);
                updated += 1;
            }
        }
    }
    if updated > 0 || !shared_path.exists() {
        write_bytes_atomic_safe(&shared_path, serialize_options(&shared).as_bytes())?;
        record_sync_timestamp(state);
    }

    if (settings.sync_servers_global || sync_servers) && inst_dir.join("servers.dat").exists() {
        let src = inst_dir.join("servers.dat");
        reject_symlink(&src)?;
        let bytes = fs::read(&src)?;
        write_bytes_atomic_safe(&shared_servers_path(state), &bytes)?;
    }
    Ok(updated)
}

pub fn sync_all_instances(state: &AppState) -> LResult<usize> {
    let instances = state.store.lock().instances.clone();
    let mut total = 0usize;
    for inst in instances {
        if inst.sync_settings {
            total += pull_shared_into_instance(state, &inst.slug, inst.sync_servers)?;
        }
    }
    record_sync_timestamp(state);
    Ok(total)
}

pub fn get_sync_status(state: &AppState, instance_id: &str) -> LResult<SyncStatus> {
    let settings = state.settings.lock().clone();
    let inst = state
        .store
        .lock()
        .instances
        .iter()
        .find(|i| i.id == instance_id)
        .cloned()
        .ok_or_else(|| LauncherError::Message("Instance not found".to_string()))?;

    let shared_path = shared_options_path(state);
    let inst_path = state.instance_dir(&inst.slug).join("options.txt");
    let shared = read_options_file(&shared_path);
    let local = read_options_file(&inst_path);
    let mut diff = 0usize;
    for (k, v) in &shared {
        if category_enabled(classify_key(k), &settings.sync_categories) && local.get(k) != Some(v) {
            diff += 1;
        }
    }
    Ok(SyncStatus {
        global_enabled: settings.global_sync_enabled,
        instance_enabled: inst.sync_settings,
        shared_exists: shared_path.exists(),
        instance_exists: inst_path.exists(),
        shared_key_count: shared.len(),
        instance_key_count: local.len(),
        differing_keys: diff,
        last_synced_at: read_sync_timestamp(state),
    })
}

pub fn read_shared_options_text(state: &AppState) -> LResult<String> {
    let path = shared_options_path(state);
    if path.exists() {
        reject_symlink(&path)?;
        Ok(fs::read_to_string(path)?)
    } else {
        Ok(String::new())
    }
}

pub fn write_shared_options_text(state: &AppState, content: &str) -> LResult<()> {
    fs::create_dir_all(state.shared_dir())?;
    write_bytes_atomic_safe(&shared_options_path(state), content.as_bytes())?;
    record_sync_timestamp(state);
    Ok(())
}

pub fn read_instance_options_text(state: &AppState, instance_slug: &str) -> LResult<String> {
    let path = state.instance_dir(instance_slug).join("options.txt");
    if path.exists() {
        reject_symlink(&path)?;
        Ok(fs::read_to_string(path)?)
    } else {
        Ok(String::new())
    }
}
