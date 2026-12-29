use crate::config::{recommended_ram_mb, total_system_ram_mb, AppState, APP_VERSION};
use crate::error::{LResult, LauncherError};
use crate::models::{
    Account, AppSettings, BootstrapPayload, CapeEntry, DeviceCodeResponse, InstalledMod,
    InstanceConfig, JavaRuntimeStatus, LoaderType, LoaderVersionItem, ModpackManifest,
    ModpackPreview, ModrinthSearchResult, PackItem, ReleaseInfo, ScreenshotItem, SkinEntry,
    SyncStatus, SystemInfoSummary, UpdateCheckResult, VersionSummary, WorldItem,
};
use std::path::PathBuf;
use tauri::{AppHandle, State, Window};

#[tauri::command]
pub fn win_minimize(window: Window) -> LResult<()> {
    window.minimize().map_err(|e| LauncherError::Message(e.to_string()))
}

#[tauri::command]
pub fn win_toggle_maximize(window: Window) -> LResult<bool> {
    let is_max = window.is_maximized().map_err(|e| LauncherError::Message(e.to_string()))?;
    if is_max {
        window.unmaximize().map_err(|e| LauncherError::Message(e.to_string()))?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| LauncherError::Message(e.to_string()))?;
        Ok(true)
    }
}

#[tauri::command]
pub fn win_close(window: Window, state: State<'_, AppState>) -> LResult<()> {
    let _ = crate::updater::apply_pending_update(&state, false);
    window.close().map_err(|e| LauncherError::Message(e.to_string()))
}

#[tauri::command]
pub fn win_start_drag(window: Window) -> LResult<()> {
    window.start_dragging().map_err(|e| LauncherError::Message(e.to_string()))
}

#[tauri::command]
pub fn get_bootstrap(state: State<'_, AppState>) -> BootstrapPayload {
    // Mutex kilitlerini ayrı ayrı al ve hemen kopyala.
    let settings = {
        state.settings.lock().clone()
    };

    let store = {
        state.store.lock().redacted_for_ipc()
    };

    let data_dir = settings.data_dir.clone();

    // Diğer işlemleri kilitler bırakıldıktan sonra yap.
    let total_ram_mb = total_system_ram_mb();

    let running_instances = state.running_ids();

    BootstrapPayload {
        settings,
        store,
        system: SystemInfoSummary {
            total_ram_mb,
            recommended_ram_mb: recommended_ram_mb(total_ram_mb),
            os: std::env::consts::OS.to_string(),
            arch: std::env::consts::ARCH.to_string(),
            app_version: APP_VERSION.to_string(),
            data_dir,
        },
        running_instances,
    }
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, mut settings: AppSettings) -> LResult<AppSettings> {
    // Validate security-sensitive settings before mutating state or persisting to disk.
    settings.github_repo = crate::config::validate_github_repo(&settings.github_repo)?;
    if !settings.java_path.trim().is_empty() {
        crate::config::validate_java_executable(&settings.java_path)?;
    }
    settings.concurrent_downloads = settings.concurrent_downloads.clamp(1, 24);
    let previous = state.settings.lock().clone();
    *state.settings.lock() = settings.clone();
    if let Err(err) = state.save_settings() {
        *state.settings.lock() = previous;
        return Err(err);
    }
    Ok(settings)
}

#[tauri::command]
pub async fn start_ms_login(state: State<'_, AppState>) -> LResult<DeviceCodeResponse> {
    crate::auth::start_microsoft_device_code(&state).await
}

#[tauri::command]
pub async fn poll_ms_login(
    state: State<'_, AppState>,
    device_code: String,
    interval: u64,
    expires_in: u64,
) -> LResult<Account> {
    crate::auth::poll_microsoft_login(&state, &device_code, interval, expires_in)
        .await
        .map(|a| a.redacted())
}

#[tauri::command]
pub fn cancel_ms_login(state: State<'_, AppState>) {
    crate::auth::cancel_microsoft_login(&state);
}

#[tauri::command]
pub async fn refresh_account(state: State<'_, AppState>, account_id: String) -> LResult<Account> {
    crate::auth::refresh_account(&state, &account_id)
        .await
        .map(|a| a.redacted())
}

#[tauri::command]
pub fn select_account(state: State<'_, AppState>, account_id: String) -> LResult<Account> {
    crate::auth::select_account(&state, &account_id).map(|a| a.redacted())
}

#[tauri::command]
pub fn remove_account(state: State<'_, AppState>, account_id: String) -> LResult<Option<String>> {
    crate::auth::remove_account(&state, &account_id)
}

#[tauri::command]
pub async fn list_mc_versions(state: State<'_, AppState>) -> LResult<Vec<VersionSummary>> {
    crate::mojang::fetch_version_manifest(&state).await
}

#[tauri::command]
pub async fn list_loader_versions(
    state: State<'_, AppState>,
    loader: LoaderType,
    mc_version: String,
) -> LResult<Vec<LoaderVersionItem>> {
    crate::loaders::fetch_loader_versions(&state, &loader, &mc_version).await
}

#[tauri::command]
pub fn delete_cached_version(state: State<'_, AppState>, version_id: String) -> LResult<()> {
    crate::mojang::remove_cached_version(&state, &version_id)
}

#[tauri::command]
pub fn list_java_runtimes(state: State<'_, AppState>) -> Vec<JavaRuntimeStatus> {
    crate::java::list_runtime_statuses(&state)
}

#[tauri::command]
pub async fn install_java_runtime(
    app: AppHandle,
    state: State<'_, AppState>,
    component: String,
    major_version: u32,
) -> LResult<String> {
    let path = crate::java::ensure_java_runtime(&app, &state, &component, major_version, None).await?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn create_instance(
    state: State<'_, AppState>,
    name: String,
    minecraft_version: String,
    loader: LoaderType,
    loader_version: Option<String>,
    icon: Option<String>,
    sync_settings: bool,
) -> LResult<InstanceConfig> {
    crate::instance::create_instance(&state, name, minecraft_version, loader, loader_version, icon, sync_settings)
}

#[tauri::command]
pub fn update_instance(state: State<'_, AppState>, instance: InstanceConfig) -> LResult<InstanceConfig> {
    crate::instance::update_instance(&state, instance)
}

#[tauri::command]
pub fn duplicate_instance(state: State<'_, AppState>, instance_id: String) -> LResult<InstanceConfig> {
    crate::instance::duplicate_instance(&state, &instance_id)
}

#[tauri::command]
pub fn delete_instance(state: State<'_, AppState>, instance_id: String) -> LResult<Option<String>> {
    crate::instance::delete_instance(&state, &instance_id)
}

#[tauri::command]
pub fn set_active_instance(state: State<'_, AppState>, instance_id: String) -> LResult<()> {
    state.store.lock().active_instance_id = Some(instance_id);
    state.save_store()
}

#[tauri::command]
pub async fn launch_instance(app: AppHandle, instance_id: String) -> LResult<()> {
    crate::launch::start_instance_launch(app, instance_id).await
}

#[tauri::command]
pub fn stop_instance(state: State<'_, AppState>, instance_id: String) {
    crate::launch::stop_instance(&state, &instance_id);
}

#[tauri::command]
pub fn get_instance_logs(state: State<'_, AppState>, instance_id: String) -> Vec<String> {
    state.get_logs(&instance_id)
}

#[tauri::command]
pub fn clear_instance_logs(state: State<'_, AppState>, instance_id: String) {
    state.clear_logs(&instance_id);
}

#[tauri::command]
pub fn list_installed_mods(state: State<'_, AppState>, instance_id: String) -> LResult<Vec<InstalledMod>> {
    crate::instance::list_installed_mods(&state, &instance_id)
}

#[tauri::command]
pub async fn get_mod_sha1_map(
    state: State<'_, AppState>,
    instance_id: String,
) -> LResult<std::collections::HashMap<String, String>> {
    let inst = crate::instance::get_instance(&state, &instance_id)?;
    let mods_dir = state.instance_dir(&inst.slug).join("mods");
    tokio::task::spawn_blocking(move || {
        let files: Vec<(String, std::path::PathBuf)> = std::fs::read_dir(&mods_dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| {
                let path = entry.path();
                if !path.is_file() {
                    return None;
                }
                let filename = entry.file_name().to_string_lossy().to_string();
                if filename.ends_with(".jar") || filename.ends_with(".jar.disabled") {
                    Some((filename, path))
                } else {
                    None
                }
            })
            .collect();
        let workers = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .clamp(1, 8);
        let chunk_size = (files.len() + workers - 1) / workers;
        let mut out = std::collections::HashMap::with_capacity(files.len());
        if chunk_size > 0 {
            let parts: Vec<Vec<(String, String)>> = std::thread::scope(|s| {
                let handles: Vec<_> = files
                    .chunks(chunk_size)
                    .map(|chunk| {
                        s.spawn(move || {
                            chunk
                                .iter()
                                .filter_map(|(name, path)| {
                                    let bytes = std::fs::read(path).ok()?;
                                    Some((name.clone(), crate::config::sha1_hex(&bytes)))
                                })
                                .collect::<Vec<_>>()
                        })
                    })
                    .collect();
                handles.into_iter().filter_map(|h| h.join().ok()).collect()
            });
            for part in parts {
                for (k, v) in part {
                    out.insert(k, v);
                }
            }
        }
        Ok(out)
    })
    .await?
}

#[tauri::command]
pub fn toggle_mod(state: State<'_, AppState>, instance_id: String, filename: String) -> LResult<bool> {
    crate::instance::toggle_mod(&state, &instance_id, &filename)
}

#[tauri::command]
pub fn delete_mod(state: State<'_, AppState>, instance_id: String, filename: String) -> LResult<()> {
    crate::instance::delete_mod(&state, &instance_id, &filename)
}

#[tauri::command]
pub async fn pick_and_install_local_mod(state: State<'_, AppState>, instance_id: String) -> LResult<Option<String>> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("Minecraft Mod", &["jar"])
            .pick_file()
    })
    .await?;
    let Some(path) = picked else {
        return Ok(None);
    };
    let name = crate::instance::install_local_mod_jar(&state, &instance_id, &path)?;
    Ok(Some(name))
}

#[tauri::command]
pub fn list_worlds(state: State<'_, AppState>, instance_id: String) -> LResult<Vec<WorldItem>> {
    crate::instance::list_worlds(&state, &instance_id)
}

#[tauri::command]
pub fn delete_world(state: State<'_, AppState>, instance_id: String, folder: String) -> LResult<()> {
    crate::instance::delete_world(&state, &instance_id, &folder)
}

#[tauri::command]
pub fn list_packs(state: State<'_, AppState>, instance_id: String) -> LResult<Vec<PackItem>> {
    crate::instance::list_packs(&state, &instance_id)
}

#[tauri::command]
pub async fn get_pack_sha1_map(
    state: State<'_, AppState>,
    instance_id: String,
) -> LResult<std::collections::HashMap<String, String>> {
    let inst = crate::instance::get_instance(&state, &instance_id)?;
    let root = state.instance_dir(&inst.slug);
    tokio::task::spawn_blocking(move || {
        let mut files: Vec<(String, std::path::PathBuf)> = Vec::new();
        for (dir_name, kind) in [
            ("resourcepacks", "resourcepack"),
            ("datapacks", "datapack"),
            ("shaderpacks", "shaderpack"),
        ] {
            let dir = root.join(dir_name);
            for entry in std::fs::read_dir(&dir).ok().into_iter().flatten().flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let filename = entry.file_name().to_string_lossy().to_string();
                if filename.ends_with(".txt") {
                    continue;
                }
                files.push((format!("{kind}:{filename}"), path));
            }
        }
        let workers = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .clamp(1, 8);
        let chunk_size = (files.len() + workers - 1) / workers;
        let mut out = std::collections::HashMap::with_capacity(files.len());
        if chunk_size > 0 {
            let parts: Vec<Vec<(String, String)>> = std::thread::scope(|s| {
                let handles: Vec<_> = files
                    .chunks(chunk_size)
                    .map(|chunk| {
                        s.spawn(move || {
                            chunk
                                .iter()
                                .filter_map(|(key, path)| {
                                    let bytes = std::fs::read(path).ok()?;
                                    Some((key.clone(), crate::config::sha1_hex(&bytes)))
                                })
                                .collect::<Vec<_>>()
                        })
                    })
                    .collect();
                handles.into_iter().filter_map(|h| h.join().ok()).collect()
            });
            for part in parts {
                for (k, v) in part {
                    out.insert(k, v);
                }
            }
        }
        Ok(out)
    })
    .await?
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AllScreenshotItem {
    pub instance_id: String,
    pub instance_name: String,
    pub filename: String,
    pub path: String,
    pub data_url: String,
    pub created_at: i64,
}

#[tauri::command]
pub fn list_screenshots(state: State<'_, AppState>, instance_id: String) -> LResult<Vec<ScreenshotItem>> {
    crate::instance::list_screenshots(&state, &instance_id)
}

#[tauri::command]
pub fn list_all_screenshots(state: State<'_, AppState>) -> LResult<Vec<AllScreenshotItem>> {
    let instances = state.store.lock().instances.clone();
    let mut all = Vec::new();
    for inst in instances {
        if let Ok(items) = crate::instance::list_screenshots(&state, &inst.id) {
            for s in items {
                all.push(AllScreenshotItem {
                    instance_id: inst.id.clone(),
                    instance_name: inst.name.clone(),
                    filename: s.filename,
                    path: s.path,
                    data_url: s.data_url,
                    created_at: s.created_at,
                });
            }
        }
    }
    all.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(all)
}

#[tauri::command]
pub async fn pick_instance_icon(
    state: State<'_, AppState>,
    instance_id: String,
) -> LResult<Option<String>> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("Image", &["png", "jpg", "jpeg", "webp"])
            .pick_file()
    })
    .await?;
    let Some(path) = picked else {
        return Ok(None);
    };
    let bytes = std::fs::read(&path)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_ascii_lowercase();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => "image/png",
    };
    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let data_url = format!("data:{mime};base64,{b64}");

    {
        let mut store = state.store.lock();
        if let Some(inst) = store.instances.iter_mut().find(|i| i.id == instance_id) {
            inst.custom_icon_path = Some(data_url.clone());
        }
    }
    state.save_store()?;
    Ok(Some(data_url))
}

#[tauri::command]
pub async fn search_modrinth(
    state: State<'_, AppState>,
    query: String,
    project_type: String,
    mc_version: Option<String>,
    loader: Option<String>,
    categories: Option<Vec<String>>,
    environments: Option<Vec<String>>,
    index: String,
    offset: u64,
    limit: u64,
) -> LResult<ModrinthSearchResult> {
    crate::mods::search_modrinth(
        &state,
        &query,
        &project_type,
        mc_version.as_deref(),
        loader.as_deref(),
        categories.as_deref(),
        environments.as_deref(),
        &index,
        offset,
        limit,
    )
    .await
}

#[tauri::command]
pub async fn install_modrinth_mod(
    state: State<'_, AppState>,
    instance_id: String,
    project_id: String,
    project_title: String,
) -> LResult<Vec<String>> {
    crate::mods::install_modrinth_mod(&state, &instance_id, &project_id, &project_title).await
}

#[tauri::command]
pub async fn install_modrinth_pack(
    state: State<'_, AppState>,
    instance_id: String,
    project_id: String,
    project_type: String,
) -> LResult<String> {
    crate::mods::install_modrinth_pack(&state, &instance_id, &project_id, &project_type).await
}

#[tauri::command]
pub async fn install_modrinth_modpack(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
) -> LResult<InstanceConfig> {
    let mrpack = crate::mods::download_modrinth_modpack(&state, &project_id).await?;
    crate::modpack::import_modpack(&app, &state, &mrpack, None).await
}

#[tauri::command]
pub async fn pick_modpack_file() -> LResult<Option<String>> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("Modpack", &["modpack", "mrpack"])
            .pick_file()
    })
    .await?;
    Ok(picked.map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn inspect_modpack_file(path: String) -> LResult<ModpackPreview> {
    crate::modpack::inspect_modpack(&PathBuf::from(path))
}

#[tauri::command]
pub async fn import_modpack_file(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
    override_name: Option<String>,
) -> LResult<InstanceConfig> {
    crate::modpack::import_modpack(&app, &state, &PathBuf::from(path), override_name).await
}

#[tauri::command]
pub async fn export_instance_modpack(
    state: State<'_, AppState>,
    instance_id: String,
    description: String,
    author: String,
    bundle_mods: bool,
    include_options: bool,
    include_configs: bool,
    include_resourcepacks: bool,
    include_shaderpacks: bool,
    include_saves: bool,
) -> LResult<Option<ModpackManifest>> {
    let inst = crate::instance::get_instance(&state, &instance_id)?;
    let default_name = format!("{}.modpack", inst.slug);
    let picked = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_file_name(&default_name)
            .add_filter("Bogged Modpack", &["modpack"])
            .save_file()
    })
    .await?;
    let Some(dest) = picked else {
        return Ok(None);
    };
    let manifest = crate::modpack::export_instance_modpack(
        &state,
        &instance_id,
        &dest,
        crate::modpack::ExportOptions {
            description,
            author,
            bundle_mods,
            include_options,
            include_configs,
            include_resourcepacks,
            include_shaderpacks,
            include_saves,
        },
    )?;
    Ok(Some(manifest))
}

#[tauri::command]
pub fn get_sync_status(state: State<'_, AppState>, instance_id: String) -> LResult<SyncStatus> {
    crate::sync::get_sync_status(&state, &instance_id)
}

#[tauri::command]
pub fn pull_shared_settings(state: State<'_, AppState>, instance_id: String) -> LResult<usize> {
    let inst = crate::instance::get_instance(&state, &instance_id)?;
    crate::sync::pull_shared_into_instance(&state, &inst.slug, inst.sync_servers)
}

#[tauri::command]
pub fn push_instance_settings(state: State<'_, AppState>, instance_id: String) -> LResult<usize> {
    let inst = crate::instance::get_instance(&state, &instance_id)?;
    crate::sync::push_instance_to_shared(&state, &inst.slug, inst.sync_servers)
}

#[tauri::command]
pub fn sync_all_instances(state: State<'_, AppState>) -> LResult<usize> {
    crate::sync::sync_all_instances(&state)
}

#[tauri::command]
pub fn read_shared_options(state: State<'_, AppState>) -> LResult<String> {
    crate::sync::read_shared_options_text(&state)
}

#[tauri::command]
pub fn write_shared_options(state: State<'_, AppState>, content: String) -> LResult<()> {
    crate::sync::write_shared_options_text(&state, &content)
}

#[tauri::command]
pub fn read_instance_options(state: State<'_, AppState>, instance_id: String) -> LResult<String> {
    let inst = crate::instance::get_instance(&state, &instance_id)?;
    crate::sync::read_instance_options_text(&state, &inst.slug)
}

#[tauri::command]
pub async fn pick_and_add_skin(
    state: State<'_, AppState>,
    name: String,
    variant: String,
) -> LResult<Option<SkinEntry>> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("PNG Skin", &["png"])
            .pick_file()
    })
    .await?;
    let Some(path) = picked else {
        return Ok(None);
    };
    let entry = crate::skin::add_skin_to_library(&state, name, variant, &path)?;
    Ok(Some(entry))
}

#[tauri::command]
pub fn delete_skin(state: State<'_, AppState>, skin_id: String) -> LResult<()> {
    crate::skin::delete_skin_from_library(&state, &skin_id)
}

#[tauri::command]
pub async fn apply_skin(state: State<'_, AppState>, skin_id: String, variant: String) -> LResult<Account> {
    crate::skin::apply_skin_for_active(&state, &skin_id, &variant)
        .await
        .map(|a| a.redacted())
}

#[tauri::command]
pub async fn pick_and_add_cape(state: State<'_, AppState>, name: String) -> LResult<Option<CapeEntry>> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("PNG Cape", &["png"])
            .pick_file()
    })
    .await?;
    let Some(path) = picked else {
        return Ok(None);
    };
    let entry = crate::skin::add_cape_to_library(&state, name, &path)?;
    Ok(Some(entry))
}

#[tauri::command]
pub fn delete_cape(state: State<'_, AppState>, cape_id: String) -> LResult<()> {
    crate::skin::delete_cape_from_library(&state, &cape_id)
}

#[tauri::command]
pub async fn set_active_cape(
    state: State<'_, AppState>,
    cape_id: Option<String>,
    is_local: bool,
) -> LResult<Account> {
    crate::skin::set_active_cape(&state, cape_id, is_local)
        .await
        .map(|a| a.redacted())
}

#[tauri::command]
pub async fn fetch_texture_data_url(state: State<'_, AppState>, target: String) -> LResult<String> {
    crate::skin::fetch_texture_data_url(&state, &target).await
}

#[tauri::command]
pub async fn check_updates(state: State<'_, AppState>) -> LResult<UpdateCheckResult> {
    crate::updater::check_for_updates(&state).await
}

#[tauri::command]
pub async fn get_release_notes(state: State<'_, AppState>, limit: usize) -> LResult<Vec<ReleaseInfo>> {
    crate::updater::fetch_release_list(&state, limit).await
}

#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    state: State<'_, AppState>,
    release: ReleaseInfo,
) -> LResult<String> {
    crate::updater::download_update_only(&app, &state, release).await
}

#[tauri::command]
pub fn apply_pending_update(state: State<'_, AppState>, restart: bool) -> LResult<bool> {
    crate::updater::apply_pending_update(&state, restart)
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, AppState>,
    release: ReleaseInfo,
) -> LResult<()> {
    crate::updater::download_and_apply_update(&app, &state, release).await
}

#[tauri::command]
pub async fn pick_directory() -> LResult<Option<String>> {
    let picked = tokio::task::spawn_blocking(|| rfd::FileDialog::new().pick_folder()).await?;
    Ok(picked.map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn pick_java_executable() -> LResult<Option<String>> {
    let picked = tokio::task::spawn_blocking(|| {
        rfd::FileDialog::new()
            .add_filter("Java Executable", if cfg!(windows) { &["exe"][..] } else { &["*"][..] })
            .pick_file()
    })
    .await?;
    Ok(picked.map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn open_instance_folder(state: State<'_, AppState>, instance_id: String, subfolder: Option<String>) -> LResult<()> {
    let inst = crate::instance::get_instance(&state, &instance_id)?;
    let slug = crate::config::validate_single_segment(&inst.slug, "instance slug")?;
    let instances_root = state.instances_dir();
    std::fs::create_dir_all(&instances_root)?;
    let canon_root = std::fs::canonicalize(&instances_root)?;
    let base = instances_root.join(slug);
    if let Ok(meta) = std::fs::symlink_metadata(&base) {
        if meta.file_type().is_symlink() {
            return Err(LauncherError::Message("Access denied for symlinked instance path.".to_string()));
        }
    }
    std::fs::create_dir_all(&base)?;
    let canon_base = std::fs::canonicalize(&base)?;
    if !canon_base.starts_with(&canon_root) {
        return Err(LauncherError::Message("Access denied for instance path.".to_string()));
    }
    let path = if let Some(sub) = subfolder {
        let trimmed = sub.trim();
        if trimmed.is_empty() {
            canon_base.clone()
        } else {
            crate::config::safe_rel_join(&canon_base, trimmed)?
        }
    } else {
        canon_base.clone()
    };
    if let Ok(meta) = std::fs::symlink_metadata(&path) {
        if meta.file_type().is_symlink() {
            return Err(LauncherError::Message("Access denied for symlinked subfolder.".to_string()));
        }
    }
    std::fs::create_dir_all(&path)?;
    let canon_path = std::fs::canonicalize(&path)?;
    if !canon_path.starts_with(&canon_base) {
        return Err(LauncherError::Message("Access denied for instance path.".to_string()));
    }
    crate::config::open_path_in_os(&canon_path)
}

#[tauri::command]
pub fn open_external_url(url: String) -> LResult<()> {
    let trimmed = url.trim();
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| LauncherError::Message("Invalid external URL.".to_string()))?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err(LauncherError::Message("Only http and https URLs are allowed.".to_string()));
    }
    crate::config::open_url_in_os(parsed.as_str())
}
