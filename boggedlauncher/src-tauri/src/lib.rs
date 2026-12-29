mod auth;
mod commands;
mod config;
mod error;
mod instance;
mod java;
mod launch;
mod loaders;
mod models;
mod modpack;
mod mods;
mod mojang;
mod skin;
mod sync;
mod updater;

use config::AppState;
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

static PANIC_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

#[tauri::command]
async fn open_dev_console(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("devconsole") {
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, "devconsole", WebviewUrl::App("devconsole.html".into()))
        .title("Bogged Dev Console")
        .inner_size(760.0, 460.0)
        .min_inner_size(500.0, 300.0)
        .resizable(true)
        .decorations(true)
        .background_color(tauri::window::Color(5, 6, 8, 255))
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn trigger_restart(app: AppHandle) -> Result<(), String> {
    if cfg!(debug_assertions) {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.eval("window.location.reload()");
        }
        return Ok(());
    }
    app.restart();
}

#[tauri::command]
fn trigger_rust_panic() -> Result<(), String> {
    #[cfg(debug_assertions)]
    {
        let msg = "VFS: Manual Rust kernel panic test triggered from Dev Console";
        if let Some(app) = PANIC_APP_HANDLE.get() {
            let _ = app.emit(
                "kernel-panic",
                serde_json::json!({
                    "code": "ERR_RUST_PANIC",
                    "message": msg,
                    "source": "rust"
                }),
            );
        }
        Ok(())
    }
    #[cfg(not(debug_assertions))]
    {
        Err("Rust panic test is disabled in release builds.".to_string())
    }
}

pub fn run() {
    let state = AppState::new().expect("Failed to initialize Bogged Launcher state");

    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = info.to_string();
        if let Some(app) = PANIC_APP_HANDLE.get() {
            let _ = app.emit(
                "kernel-panic",
                serde_json::json!({
                    "code": "ERR_RUST_PANIC",
                    "message": payload,
                    "source": "panic_hook"
                }),
            );
        }
        prev_hook(info);
    }));

    tauri::Builder::default()
        .manage(state)
        .setup(|app| {
            let _ = PANIC_APP_HANDLE.set(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::win_minimize,
            commands::win_toggle_maximize,
            commands::win_close,
            commands::win_start_drag,
            commands::get_bootstrap,
            commands::save_settings,
            commands::start_ms_login,
            commands::poll_ms_login,
            commands::cancel_ms_login,
            commands::refresh_account,
            commands::select_account,
            commands::remove_account,
            commands::list_mc_versions,
            commands::list_loader_versions,
            commands::delete_cached_version,
            commands::list_java_runtimes,
            commands::install_java_runtime,
            commands::create_instance,
            commands::update_instance,
            commands::duplicate_instance,
            commands::delete_instance,
            commands::set_active_instance,
            commands::launch_instance,
            commands::stop_instance,
            commands::get_instance_logs,
            commands::clear_instance_logs,
            commands::list_installed_mods,
            commands::get_mod_sha1_map,
            commands::toggle_mod,
            commands::delete_mod,
            commands::pick_and_install_local_mod,
            commands::list_worlds,
            commands::delete_world,
            commands::list_packs,
            commands::get_pack_sha1_map,
            commands::list_screenshots,
            commands::list_all_screenshots,
            commands::pick_instance_icon,
            commands::search_modrinth,
            commands::install_modrinth_mod,
            commands::install_modrinth_pack,
            commands::install_modrinth_modpack,
            commands::pick_modpack_file,
            commands::inspect_modpack_file,
            commands::import_modpack_file,
            commands::export_instance_modpack,
            commands::get_sync_status,
            commands::pull_shared_settings,
            commands::push_instance_settings,
            commands::sync_all_instances,
            commands::read_shared_options,
            commands::write_shared_options,
            commands::read_instance_options,
            commands::pick_and_add_skin,
            commands::delete_skin,
            commands::apply_skin,
            commands::pick_and_add_cape,
            commands::delete_cape,
            commands::set_active_cape,
            commands::fetch_texture_data_url,
            commands::check_updates,
            commands::get_release_notes,
            commands::install_update,
            commands::download_update,
            commands::apply_pending_update,
            commands::pick_directory,
            commands::pick_java_executable,
            commands::open_instance_folder,
            commands::open_external_url,
            open_dev_console,
            trigger_restart,
            trigger_rust_panic
        ])
        .run(tauri::generate_context!())
        .expect("error while running Bogged Launcher");
}
