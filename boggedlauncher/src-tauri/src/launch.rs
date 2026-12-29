use crate::config::{
    apply_no_window_tokio, safe_rel_join, validate_https_host, validate_java_executable,
    validate_single_segment, AppState, APP_VERSION,
};
use crate::error::{LResult, LauncherError};
use crate::java::{component_for_major, detect_system_java, ensure_java_runtime};
use crate::loaders::resolve_and_install_loader;
use crate::models::{AccountKind, LogEvent, ProgressEvent};
use crate::mojang::{
    current_os_name, download_batch, download_file_verified, extract_native_jar,
    fetch_version_json, maven_coord_to_path, rules_allow, DownloadTask,
};
use crate::sync;
use chrono::{Local, Utc};
use regex::{Captures, Regex};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::Notify;

static VAR_RE: OnceLock<Regex> = OnceLock::new();

fn emit_stage(app: &AppHandle, instance_id: &str, stage: &str, label: &str, percent: f64) {
    let _ = app.emit(
        "launch-progress",
        ProgressEvent {
            instance_id: Some(instance_id.to_string()),
            stage: stage.to_string(),
            label: label.to_string(),
            current: percent.round() as u64,
            total: 100,
            percent,
        },
    );
}

fn scrub_sensitive_log_line(state: &AppState, line: String) -> String {
    let mut scrubbed = line;
    let tokens: Vec<String> = state
        .store
        .lock()
        .accounts
        .iter()
        .filter(|a| a.access_token.len() >= 12)
        .map(|a| a.access_token.clone())
        .collect();
    for tok in tokens {
        if scrubbed.contains(&tok) {
            scrubbed = scrubbed.replace(&tok, "[REDACTED]");
        }
    }
    scrubbed
}

fn emit_log(app: &AppHandle, state: &AppState, instance_id: &str, level: &str, line: String) {
    let safe_line = scrub_sensitive_log_line(state, line);
    let ts = Local::now().format("%H:%M:%S").to_string();
    let formatted = format!("[{ts}] [{level}] {safe_line}");
    state.append_log(instance_id, formatted);
    let _ = app.emit(
        "game-log",
        LogEvent {
            instance_id: instance_id.to_string(),
            level: level.to_string(),
            line: safe_line,
            timestamp: ts,
        },
    );
}

fn detect_log_level(line: &str) -> &'static str {
    if line.contains("/ERROR]") || line.contains("Exception") || line.contains("FATAL") || line.contains("Error:") {
        "ERROR"
    } else if line.contains("/WARN]") || line.contains("Warning") {
        "WARN"
    } else {
        "INFO"
    }
}

fn require_microsoft_account(state: &AppState) -> LResult<crate::models::Account> {
    let store = state.store.lock();
    let active_id = store.active_account_id.clone().ok_or_else(|| {
        LauncherError::Message(
            "Sign in with a valid Microsoft account that owns Minecraft before downloading or playing."
                .to_string(),
        )
    })?;
    let acc = store
        .accounts
        .iter()
        .find(|a| a.id == active_id)
        .cloned()
        .ok_or_else(|| {
            LauncherError::Message(
                "Sign in with a valid Microsoft account that owns Minecraft before downloading or playing."
                    .to_string(),
            )
        })?;
    if acc.kind != AccountKind::Microsoft
        || acc.access_token.trim().is_empty()
        || acc.access_token == "0"
    {
        return Err(LauncherError::Message(
            "Offline/cracked accounts are no longer supported. Sign in with a Microsoft account that owns Minecraft."
                .to_string(),
        ));
    }
    Ok(acc)
}

pub async fn start_instance_launch(app: AppHandle, instance_id: String) -> LResult<()> {
    {
        let state = app.state::<AppState>();
        let _ = require_microsoft_account(&state)?;
        if state.running.lock().contains_key(&instance_id) {
            return Err(LauncherError::Message("This instance is already running.".to_string()));
        }
        state.clear_logs(&instance_id);
        let notify = Arc::new(Notify::new());
        state.running.lock().insert(instance_id.clone(), notify);
    }

    let app_clone = app.clone();
    let inst_id = instance_id.clone();
    tokio::spawn(async move {
        let state = app_clone.state::<AppState>();
        let res = run_launch_pipeline(&app_clone, &state, &inst_id).await;
        if let Err(err) = res {
            emit_log(&app_clone, &state, &inst_id, "ERROR", err.to_string());
            let _ = app_clone.emit(
                "launch-error",
                serde_json::json!({ "instanceId": inst_id, "error": err.to_string() }),
            );
        }
        state.running.lock().remove(&inst_id);
        let _ = app_clone.emit(
            "instance-stopped",
            serde_json::json!({ "instanceId": inst_id }),
        );
    });
    Ok(())
}

pub fn stop_instance(state: &AppState, instance_id: &str) {
    if let Some(notify) = state.running.lock().get(instance_id).cloned() {
        notify.notify_waiters();
    }
}

async fn run_launch_pipeline(app: &AppHandle, state: &AppState, instance_id: &str) -> LResult<()> {
    let settings = state.settings.lock().clone();
    let inst = crate::instance::get_instance(state, instance_id)?;
    let mut account = require_microsoft_account(state)?;

    if inst.loader == crate::models::LoaderType::Bedrock {
        #[cfg(windows)]
        {
            emit_stage(app, instance_id, "prepare", "Checking Minecraft Bedrock...", 30.0);
            let sys_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
            let ps_exe = PathBuf::from(sys_root)
                .join("System32")
                .join("WindowsPowerShell")
                .join("v1.0")
                .join("powershell.exe");
            let mut ps_cmd = std::process::Command::new(ps_exe);
            ps_cmd.args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "(Get-AppxPackage -Name 'Microsoft.MinecraftUWP' -ErrorAction SilentlyContinue).PackageFamilyName",
            ]);
            crate::config::apply_no_window(&mut ps_cmd);
            let check = ps_cmd.output();
            let installed = check
                .ok()
                .map(|o| !String::from_utf8_lossy(&o.stdout).trim().is_empty())
                .unwrap_or(false);
            if !installed {
                return Err(LauncherError::Message(
                    "Minecraft Bedrock Edition is not installed on this PC. Install it from the Microsoft Store or Xbox App first."
                        .to_string(),
                ));
            }
            emit_stage(app, instance_id, "play", "Launching Minecraft Bedrock...", 100.0);
            crate::config::open_url_in_os("minecraft://").map_err(|e| {
                LauncherError::Message(format!("Failed to launch Bedrock Edition: {e}"))
            })?;
            {
                let mut store = state.store.lock();
                if let Some(target) = store.instances.iter_mut().find(|i| i.id == instance_id) {
                    target.last_played = Some(Utc::now().timestamp());
                    target.prepared = true;
                }
            }
            let _ = state.save_store();
            let _ = app.emit(
                "instance-started",
                serde_json::json!({ "instanceId": instance_id }),
            );
            return Ok(());
        }
        #[cfg(not(windows))]
        {
            return Err(LauncherError::Message(
                "Minecraft Bedrock Edition launching is only supported on Windows.".to_string(),
            ));
        }
    }
    let inst_dir = state.instance_dir(&inst.slug);
    fs::create_dir_all(&inst_dir)?;

    if let Some(exp) = account.expires_at {
        if Utc::now().timestamp() >= exp {
            emit_log(app, state, instance_id, "INFO", "Refreshing Microsoft session...".to_string());
            account = crate::auth::refresh_account(state, &account.id).await?;
        }
    }

    if settings.global_sync_enabled && inst.sync_settings {
        match sync::pull_shared_into_instance(state, &inst.slug, inst.sync_servers) {
            Ok(n) if n > 0 => emit_log(app, state, instance_id, "INFO", format!("Synced {n} keys from shared settings.")),
            Ok(_) => {}
            Err(e) => emit_log(app, state, instance_id, "WARN", format!("Settings sync skipped: {e}")),
        }
    }

    emit_stage(app, instance_id, "files", "Preparing game version...", 5.0);
    emit_log(app, state, instance_id, "INFO", format!("Preparing Minecraft {} ({})...", inst.minecraft_version, inst.loader.display_name()));

    let vanilla_json = fetch_version_json(state, &inst.minecraft_version).await?;
    let required_java_major = vanilla_json
        .pointer("/javaVersion/majorVersion")
        .and_then(|v| v.as_u64())
        .unwrap_or(8) as u32;
    let required_java_comp = vanilla_json
        .pointer("/javaVersion/component")
        .and_then(|v| v.as_str())
        .unwrap_or_else(|| component_for_major(required_java_major));

    let java_exe: PathBuf = if let Some(custom) = inst.java_path.as_deref().filter(|s| !s.trim().is_empty()) {
        validate_java_executable(custom)?
    } else if !settings.java_path.trim().is_empty() && !settings.auto_java {
        validate_java_executable(settings.java_path.trim())?
    } else if settings.auto_java {
        emit_stage(app, instance_id, "java", &format!("Checking Java {required_java_major}..."), 18.0);
        emit_log(app, state, instance_id, "INFO", format!("Checking Java {required_java_major} ({required_java_comp})..."));
        ensure_java_runtime(app, state, required_java_comp, required_java_major, Some(instance_id.to_string())).await?
    } else {
        let sys_java = detect_system_java().ok_or_else(|| {
            LauncherError::Message("Java not found. Enable automatic Java management in Settings.".to_string())
        })?;
        validate_java_executable(&sys_java)?
    };

    let loader_json = resolve_and_install_loader(
        app,
        state,
        &inst.loader,
        &inst.minecraft_version,
        inst.loader_version.as_deref(),
        &java_exe,
        Some(instance_id.to_string()),
    )
    .await?;

    let mc_root = state.mc_root();
    let client_jar = mc_root
        .join("versions")
        .join(&inst.minecraft_version)
        .join(format!("{}.jar", inst.minecraft_version));
    if let Some(client_dl) = vanilla_json.pointer("/downloads/client") {
        let url = client_dl.get("url").and_then(|v| v.as_str()).unwrap_or("");
        let sha1 = client_dl.get("sha1").and_then(|v| v.as_str());
        download_file_verified(&state.http, url, &client_jar, sha1).await?;
    }

    let libraries_dir = mc_root.join("libraries");
    let natives_dir = mc_root.join("natives").join(&inst.id);
    if natives_dir.exists() {
        let _ = fs::remove_dir_all(&natives_dir);
    }
    fs::create_dir_all(&natives_dir)?;

    let mut all_libs = Vec::new();
    if let Some(arr) = vanilla_json.get("libraries").and_then(|v| v.as_array()) {
        all_libs.extend(arr.iter().cloned());
    }
    if let Some(lj) = &loader_json {
        if let Some(arr) = lj.get("libraries").and_then(|v| v.as_array()) {
            all_libs.extend(arr.iter().cloned());
        }
    }

    let mut download_tasks = Vec::new();
    let mut classpath_entries: Vec<PathBuf> = Vec::new();
    let mut seen_cp: HashSet<String> = HashSet::new();
    let mut native_jars: Vec<PathBuf> = Vec::new();
    let os_name = current_os_name();

    for lib in &all_libs {
        if !rules_allow(lib.get("rules")) {
            continue;
        }
        if let Some(artifact) = lib.pointer("/downloads/artifact") {
            let rel_path = artifact.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let url = artifact.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let sha1 = artifact.get("sha1").and_then(|v| v.as_str()).map(|s| s.to_string());
            let size = artifact.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
            if !rel_path.is_empty() && !url.is_empty() {
                let full_path = safe_rel_join(&libraries_dir, rel_path)?;
                download_tasks.push(DownloadTask {
                    url: url.to_string(),
                    path: full_path.clone(),
                    sha1,
                    size,
                });
                let key = full_path.to_string_lossy().to_string();
                if seen_cp.insert(key) {
                    classpath_entries.push(full_path);
                }
            }
        } else if let Some(name) = lib.get("name").and_then(|v| v.as_str()) {
            if let Some(rel_path) = maven_coord_to_path(name) {
                let base_url = lib
                    .get("url")
                    .and_then(|v| v.as_str())
                    .unwrap_or("https://libraries.minecraft.net/");
                let url = format!("{}{}", base_url.trim_end_matches('/'), format!("/{rel_path}"));
                let full_path = safe_rel_join(&libraries_dir, &rel_path)?;
                let sha1 = lib.get("sha1").and_then(|v| v.as_str()).map(|s| s.to_string());
                if !full_path.exists() {
                    download_tasks.push(DownloadTask {
                        url,
                        path: full_path.clone(),
                        sha1,
                        size: 0,
                    });
                }
                let key = full_path.to_string_lossy().to_string();
                if seen_cp.insert(key) {
                    classpath_entries.push(full_path);
                }
            }
        }

        if let Some(native_key) = lib.pointer(&format!("/natives/{os_name}")).and_then(|v| v.as_str()) {
            let expanded = native_key.replace("${arch}", crate::mojang::current_arch_tag());
            if let Some(cls) = lib.pointer(&format!("/downloads/classifiers/{expanded}")) {
                let rel_path = cls.get("path").and_then(|v| v.as_str()).unwrap_or("");
                let url = cls.get("url").and_then(|v| v.as_str()).unwrap_or("");
                let sha1 = cls.get("sha1").and_then(|v| v.as_str()).map(|s| s.to_string());
                let size = cls.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                if !rel_path.is_empty() && !url.is_empty() {
                    let full_path = safe_rel_join(&libraries_dir, rel_path)?;
                    download_tasks.push(DownloadTask {
                        url: url.to_string(),
                        path: full_path.clone(),
                        sha1,
                        size,
                    });
                    native_jars.push(full_path);
                }
            }
        }
    }

    emit_stage(app, instance_id, "files", "Checking libraries...", 35.0);
    download_batch(
        app,
        state.http.clone(),
        download_tasks,
        settings.concurrent_downloads,
        Some(instance_id.to_string()),
        "files",
        "Downloading libraries",
    )
    .await?;

    for jar in &native_jars {
        if jar.exists() {
            let _ = extract_native_jar(jar, &natives_dir);
        }
    }

    let assets_root = mc_root.join("assets");
    let asset_index_id_raw = vanilla_json
        .pointer("/assetIndex/id")
        .and_then(|v| v.as_str())
        .unwrap_or("legacy");
    let asset_index_id = validate_single_segment(asset_index_id_raw)?;
    if let Some(asset_info) = vanilla_json.get("assetIndex") {
        let idx_url = asset_info.get("url").and_then(|v| v.as_str()).unwrap_or("");
        let idx_sha1 = asset_info.get("sha1").and_then(|v| v.as_str());
        let idx_path = assets_root.join("indexes").join(format!("{asset_index_id}.json"));
        download_file_verified(&state.http, idx_url, &idx_path, idx_sha1).await?;

        let idx_raw = fs::read_to_string(&idx_path)?;
        let idx_json: serde_json::Value = serde_json::from_str(&idx_raw)?;
        let mut asset_tasks = Vec::new();
        if let Some(objs) = idx_json.get("objects").and_then(|v| v.as_object()) {
            for (_name, obj) in objs {
                let hash = obj.get("hash").and_then(|v| v.as_str()).unwrap_or("");
                if hash.len() != 40 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
                    continue;
                }
                let size = obj.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                let prefix = &hash[0..2];
                let dest = assets_root.join("objects").join(prefix).join(hash);
                if !dest.exists() {
                    asset_tasks.push(DownloadTask {
                        url: format!("https://resources.download.minecraft.net/{prefix}/{hash}"),
                        path: dest,
                        sha1: Some(hash.to_string()),
                        size,
                    });
                }
            }
        }
        emit_stage(app, instance_id, "sounds", "Checking assets & sounds...", 60.0);
        download_batch(
            app,
            state.http.clone(),
            asset_tasks,
            settings.concurrent_downloads,
            Some(instance_id.to_string()),
            "sounds",
            "Downloading assets",
        )
        .await?;
    }

    classpath_entries.push(client_jar);
    let cp_sep = if cfg!(windows) { ";" } else { ":" };
    let classpath = classpath_entries
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join(cp_sep);

    let main_class = loader_json
        .as_ref()
        .and_then(|j| j.get("mainClass"))
        .and_then(|v| v.as_str())
        .or_else(|| vanilla_json.get("mainClass").and_then(|v| v.as_str()))
        .unwrap_or("net.minecraft.client.main.Main")
        .to_string();
    if main_class.is_empty()
        || main_class.starts_with('-')
        || !main_class
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '$'))
    {
        return Err(LauncherError::Message("Invalid Minecraft mainClass in version manifest.".to_string()));
    }

    let min_ram = inst.min_ram_mb.unwrap_or(settings.min_ram_mb).min(inst.ram_mb.unwrap_or(settings.max_ram_mb));
    let max_ram = inst.ram_mb.unwrap_or(settings.max_ram_mb);
    let extra_jvm = inst.jvm_args.as_deref().unwrap_or(&settings.jvm_args);
    let res_w = inst.width.unwrap_or(settings.window_width);
    let res_h = inst.height.unwrap_or(settings.window_height);
    let is_fullscreen = inst.fullscreen.unwrap_or(settings.fullscreen);

    let mut vars = HashMap::new();
    vars.insert("auth_player_name", account.username.clone());
    vars.insert("version_name", inst.minecraft_version.clone());
    vars.insert("game_directory", inst_dir.to_string_lossy().to_string());
    vars.insert("assets_root", assets_root.to_string_lossy().to_string());
    vars.insert("assets_index_name", asset_index_id.to_string());
    vars.insert("auth_uuid", account.uuid.replace('-', ""));
    vars.insert("auth_access_token", account.access_token.clone());
    vars.insert("clientid", "bogged-launcher".to_string());
    vars.insert("auth_xuid", account.xuid.clone().unwrap_or_else(|| "0".to_string()));
    vars.insert(
        "user_type",
        if account.kind == AccountKind::Microsoft {
            "msa".to_string()
        } else {
            "legacy".to_string()
        },
    );
    vars.insert(
        "version_type",
        vanilla_json
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("release")
            .to_string(),
    );
    vars.insert("natives_directory", natives_dir.to_string_lossy().to_string());
    vars.insert("launcher_name", "BoggedLauncher".to_string());
    vars.insert("launcher_version", APP_VERSION.to_string());
    vars.insert("classpath", classpath.clone());
    vars.insert("classpath_separator", cp_sep.to_string());
    vars.insert("library_directory", libraries_dir.to_string_lossy().to_string());
    vars.insert("resolution_width", res_w.to_string());
    vars.insert("resolution_height", res_h.to_string());

    let mut jvm_args: Vec<String> = vec![
        format!("-Xms{min_ram}M"),
        format!("-Xmx{max_ram}M"),
    ];
    for token in extra_jvm.split_whitespace() {
        let lower = token.to_ascii_lowercase();
        if lower.contains("onerror") || lower.contains("onoutofmemoryerror") {
            continue;
        }
        jvm_args.push(token.to_string());
    }

    if let Some(arr) = vanilla_json.pointer("/arguments/jvm").and_then(|v| v.as_array()) {
        append_modern_args(&mut jvm_args, arr, &vars);
    } else {
        jvm_args.push(format!("-Djava.library.path={}", natives_dir.to_string_lossy()));
        jvm_args.push("-cp".to_string());
        jvm_args.push(classpath.clone());
    }
    if let Some(lj) = &loader_json {
        if let Some(arr) = lj.pointer("/arguments/jvm").and_then(|v| v.as_array()) {
            append_modern_args(&mut jvm_args, arr, &vars);
        }
    }

    if let Some(log_file) = vanilla_json.pointer("/logging/client/file") {
        let id_raw = log_file.get("id").and_then(|v| v.as_str()).unwrap_or("log4j2.xml");
        let url = log_file.get("url").and_then(|v| v.as_str()).unwrap_or("");
        let sha1 = log_file.get("sha1").and_then(|v| v.as_str());
        if let (Ok(safe_id), Ok(_)) = (
            validate_single_segment(id_raw),
            validate_https_host(url, &["launcher.mojang.com", "piston-data.mojang.com"]),
        ) {
            let dest = mc_root.join("logging").join(safe_id);
            if download_file_verified(&state.http, url, &dest, sha1).await.is_ok() {
                if let Some(arg) = vanilla_json.pointer("/logging/client/argument").and_then(|v| v.as_str()) {
                    if arg.starts_with("-Dlog4j")
                        && arg.contains("${path}")
                        && !arg.chars().any(|c| c.is_whitespace() || c.is_control())
                    {
                        jvm_args.push(arg.replace("${path}", &dest.to_string_lossy()));
                    }
                }
            }
        }
    }

    let mut game_args: Vec<String> = Vec::new();
    if let Some(arr) = vanilla_json.pointer("/arguments/game").and_then(|v| v.as_array()) {
        append_modern_args(&mut game_args, arr, &vars);
    } else if let Some(legacy) = vanilla_json.get("minecraftArguments").and_then(|v| v.as_str()) {
        for part in legacy.split_whitespace() {
            game_args.push(substitute_vars(part, &vars));
        }
    }
    if let Some(lj) = &loader_json {
        if let Some(arr) = lj.pointer("/arguments/game").and_then(|v| v.as_array()) {
            append_modern_args(&mut game_args, arr, &vars);
        }
    }

    if is_fullscreen {
        game_args.push("--fullscreen".to_string());
    } else {
        game_args.push("--width".to_string());
        game_args.push(res_w.to_string());
        game_args.push("--height".to_string());
        game_args.push(res_h.to_string());
    }

    emit_stage(app, instance_id, "prepare", "Launching game...", 95.0);
    emit_log(app, state, instance_id, "INFO", format!("Java: {}", java_exe.to_string_lossy()));
    emit_log(app, state, instance_id, "INFO", format!("Main class: {main_class}"));

    {
        let mut store = state.store.lock();
        if let Some(target) = store.instances.iter_mut().find(|i| i.id == instance_id) {
            target.prepared = true;
            target.last_played = Some(Utc::now().timestamp());
        }
    }
    let _ = state.save_store();

    let mut cmd = tokio::process::Command::new(&java_exe);
    cmd.current_dir(&inst_dir)
        .args(&jvm_args)
        .arg(&main_class)
        .args(&game_args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    apply_no_window_tokio(&mut cmd);

    let mut child = cmd.spawn().map_err(|e| {
        LauncherError::Message(format!("Failed to launch game: {e}"))
    })?;

    emit_stage(app, instance_id, "play", "Running", 100.0);
    let _ = app.emit(
        "instance-started",
        serde_json::json!({ "instanceId": instance_id }),
    );

    if settings.close_on_launch {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.hide();
        }
    }

    if let Some(stdout) = child.stdout.take() {
        let app_c = app.clone();
        let id_c = instance_id.to_string();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let st = app_c.state::<AppState>();
                emit_log(&app_c, &st, &id_c, detect_log_level(&line), line);
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        let app_c = app.clone();
        let id_c = instance_id.to_string();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let st = app_c.state::<AppState>();
                emit_log(&app_c, &st, &id_c, "ERROR", line);
            }
        });
    }

    let started = Utc::now().timestamp();
    let kill_notify = state.running.lock().get(instance_id).cloned();

    let status = if let Some(notify) = kill_notify {
        tokio::select! {
            res = child.wait() => res?,
            _ = notify.notified() => {
                let _ = child.kill().await;
                child.wait().await?
            }
        }
    } else {
        child.wait().await?
    };

    let elapsed = (Utc::now().timestamp() - started).max(0) as u64;
    {
        let mut store = state.store.lock();
        if let Some(target) = store.instances.iter_mut().find(|i| i.id == instance_id) {
            target.play_time_secs += elapsed;
        }
    }
    let _ = state.save_store();

    if settings.close_on_launch {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.show();
            let _ = win.set_focus();
        }
    }

    emit_log(
        app,
        state,
        instance_id,
        "INFO",
        format!("Game exited (code: {:?}, time: {}s)", status.code(), elapsed),
    );

    if settings.global_sync_enabled && inst.sync_settings {
        match sync::push_instance_to_shared(state, &inst.slug, inst.sync_servers) {
            Ok(n) if n > 0 => {
                let _ = sync::sync_all_instances(state);
                emit_log(
                    app,
                    state,
                    instance_id,
                    "INFO",
                    format!("Synced {n} in-game settings to the shared profile and other instances."),
                );
            }
            Ok(_) => {}
            Err(e) => emit_log(app, state, instance_id, "WARN", format!("Exit settings sync error: {e}")),
        }
    }

    Ok(())
}

fn append_modern_args(out: &mut Vec<String>, arr: &[serde_json::Value], vars: &HashMap<&str, String>) {
    for item in arr {
        if let Some(s) = item.as_str() {
            out.push(substitute_vars(s, vars));
        } else if let Some(obj) = item.as_object() {
            if !rules_allow(obj.get("rules")) {
                continue;
            }
            if let Some(val) = obj.get("value") {
                if let Some(s) = val.as_str() {
                    out.push(substitute_vars(s, vars));
                } else if let Some(list) = val.as_array() {
                    for v in list {
                        if let Some(s) = v.as_str() {
                            out.push(substitute_vars(s, vars));
                        }
                    }
                }
            }
        }
    }
}

fn substitute_vars(input: &str, vars: &HashMap<&str, String>) -> String {
    let re = VAR_RE.get_or_init(|| Regex::new(r"\$\{([A-Za-z0-9_]+)\}").expect("valid regex"));
    re.replace_all(input, |caps: &Captures<'_>| {
        let key = &caps[1];
        vars.get(key).cloned().unwrap_or_else(|| caps[0].to_string())
    })
    .into_owned()
}
