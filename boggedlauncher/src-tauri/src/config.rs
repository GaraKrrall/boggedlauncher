use crate::error::{LResult, LauncherError};
use crate::models::{AppSettings, LauncherStore, SyncCategories};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::fs;
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use tokio::sync::broadcast;

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const DEFAULT_GITHUB_REPO: &str = "GaraKrrall/boggedlauncher";
pub const USER_AGENT: &str = "BoggedStudios/BoggedLauncher/26.1.3";

pub struct AppState {
    pub settings: Mutex<AppSettings>,
    pub store: Mutex<LauncherStore>,
    pub save_lock: Mutex<()>,
    pub http: reqwest::Client,
    pub running: Mutex<HashMap<String, Arc<tokio::sync::Notify>>>,
    pub logs: Mutex<HashMap<String, Vec<String>>>,
    pub auth_cancel: broadcast::Sender<()>,
}

/// Returns true if an IP address is loopback, private, link-local, unspecified,
/// CGNAT, multicast, or IPv4-mapped private IPv6 (SSRF defense).
pub fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let oct = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
                || (oct[0] == 100 && (oct[1] & 0b1100_0000) == 64)
                || oct[0] == 0
        }
        IpAddr::V6(v6) => {
            let seg = v6.segments();
            if v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() {
                return true;
            }
            // Unique local (fc00::/7) and link-local unicast (fe80::/10)
            if (seg[0] & 0xfe00) == 0xfc00 || (seg[0] & 0xffc0) == 0xfe80 {
                return true;
            }
            // IPv4-mapped (::ffff:0:0/96) or IPv4-compatible (::/96)
            if seg[0] == 0 && seg[1] == 0 && seg[2] == 0 && seg[3] == 0 && seg[4] == 0 && (seg[5] == 0 || seg[5] == 0xffff) {
                let mapped = Ipv4Addr::new(
                    (seg[6] >> 8) as u8,
                    (seg[6] & 0xff) as u8,
                    (seg[7] >> 8) as u8,
                    (seg[7] & 0xff) as u8,
                );
                return is_disallowed_ip(IpAddr::V4(mapped));
            }
            false
        }
    }
}

pub fn is_disallowed_host(host: &str) -> bool {
    let lower = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if lower.is_empty()
        || lower == "localhost"
        || lower.ends_with(".localhost")
        || lower.ends_with(".local")
        || lower.ends_with(".internal")
    {
        return true;
    }
    let unbracketed = lower.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = unbracketed.parse::<IpAddr>() {
        return is_disallowed_ip(ip);
    }
    false
}

/// Validates a URL is HTTPS and does not target localhost/private/link-local IPs.
pub fn validate_https_url(raw: &str) -> LResult<reqwest::Url> {
    let parsed = reqwest::Url::parse(raw.trim())
        .map_err(|_| LauncherError::Message("Invalid URL.".to_string()))?;
    if parsed.scheme() != "https" {
        return Err(LauncherError::Message(
            "Only HTTPS URLs are allowed.".to_string(),
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(LauncherError::Message(
            "Credentials in URLs are not allowed.".to_string(),
        ));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| LauncherError::Message("URL is missing a host.".to_string()))?;
    if is_disallowed_host(host) {
        return Err(LauncherError::Message(
            "Connections to local or private network hosts are not allowed.".to_string(),
        ));
    }
    Ok(parsed)
}

/// Validates an HTTPS URL whose host matches an explicit allowlist (exact or subdomain).
pub fn validate_url_with_hosts(raw: &str, allowed_hosts: &[&str]) -> LResult<reqwest::Url> {
    let parsed = validate_https_url(raw)?;
    let host = parsed
        .host_str()
        .unwrap_or("")
        .to_ascii_lowercase();
    let ok = allowed_hosts.iter().any(|allowed| {
        let a = allowed.to_ascii_lowercase();
        host == a || host.ends_with(&format!(".{a}"))
    });
    if !ok {
        return Err(LauncherError::Message(format!(
            "Host '{host}' is not on the allowed download host list."
        )));
    }
    Ok(parsed)
}

/// Validates a single path segment (no slashes, backslashes, `..`, `:`, or NUL).
pub fn validate_single_segment<'a>(name: &'a str, label: &str) -> LResult<&'a str> {
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.contains(['/', '\\', ':', '\0'])
        || name.chars().any(|c| c.is_control())
    {
        return Err(LauncherError::Message(format!("Invalid {label}.")));
    }
    let mut comps = Path::new(name).components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => Ok(name),
        _ => Err(LauncherError::Message(format!("Invalid {label}."))),
    }
}

/// Safely joins a relative path under `root`, rejecting traversal, root/prefix components,
/// empty paths, `:`, and NUL bytes.
pub fn safe_rel_join(root: &Path, rel: &str) -> LResult<PathBuf> {
    if rel.is_empty() || rel.contains(['\0', ':']) || rel.chars().any(|c| c.is_control()) {
        return Err(LauncherError::Message(format!("Unsafe relative path: {rel}")));
    }
    let normalized = rel.replace('\\', "/");
    if normalized.starts_with('/') {
        return Err(LauncherError::Message(format!("Unsafe relative path: {rel}")));
    }
    let mut out = root.to_path_buf();
    let mut normal_count = 0usize;
    for comp in Path::new(&normalized).components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                if s.is_empty() || s == "." || s == ".." {
                    return Err(LauncherError::Message(format!("Unsafe relative path: {rel}")));
                }
                out.push(seg);
                normal_count += 1;
            }
            _ => {
                return Err(LauncherError::Message(format!("Unsafe relative path: {rel}")));
            }
        }
    }
    if normal_count == 0 {
        return Err(LauncherError::Message(format!("Unsafe relative path: {rel}")));
    }
    Ok(out)
}

/// Validates a Minecraft or loader version identifier to prevent path and URL traversal.
pub fn validate_version_id<'a>(ver: &'a str) -> LResult<&'a str> {
    let trimmed = ver.trim();
    if trimmed.is_empty()
        || trimmed.len() > 128
        || trimmed.contains("..")
        || trimmed.contains(['/', '\\', ':', '\0', '?', '#', '%'])
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+' | ' '))
    {
        return Err(LauncherError::Message(format!(
            "Invalid version identifier: {ver}"
        )));
    }
    validate_single_segment(trimmed, "version identifier")
}

/// Validates a GitHub `owner/repo` string.
pub fn validate_github_repo(repo: &str) -> LResult<String> {
    let trimmed = repo.trim();
    let Some((owner, name)) = trimmed.split_once('/') else {
        return Err(LauncherError::Message(
            "Invalid GitHub repository format (expected owner/repo).".to_string(),
        ));
    };
    let valid_part = |s: &str| {
        !s.is_empty()
            && s.len() <= 100
            && s != "."
            && s != ".."
            && !s.contains("..")
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    };
    if !valid_part(owner) || !valid_part(name) {
        return Err(LauncherError::Message(
            "Invalid GitHub repository format (expected owner/repo).".to_string(),
        ));
    }
    Ok(format!("{owner}/{name}"))
}

/// Validates that a user-configured Java path points to a real `java`/`javaw` binary
/// rather than an arbitrary OS executable.
pub fn validate_java_executable(raw_path: &str) -> LResult<PathBuf> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') || trimmed.chars().any(|c| c.is_control()) {
        return Err(LauncherError::Message("Invalid Java executable path.".to_string()));
    }
    let path = PathBuf::from(trimmed);
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let allowed_name = if cfg!(windows) {
        matches!(file_name.as_str(), "java.exe" | "javaw.exe" | "java" | "javaw")
    } else {
        matches!(file_name.as_str(), "java" | "javaw")
    };
    if !allowed_name {
        return Err(LauncherError::Message(
            "Java path must point to a java or javaw executable.".to_string(),
        ));
    }
    // Allow bare "java" / "java.exe" resolved from PATH by detect_system_java,
    // otherwise require an existing regular file.
    if path.components().count() > 1 {
        let meta = fs::metadata(&path).map_err(|_| {
            LauncherError::Message(format!("Java executable not found: {trimmed}"))
        })?;
        if !meta.is_file() {
            return Err(LauncherError::Message(
                "Java path must be a regular file.".to_string(),
            ));
        }
    }
    Ok(path)
}

/// Strips the Windows `\\?\` verbatim prefix produced by `fs::canonicalize`
/// so paths remain compatible with `cmd.exe` and `explorer.exe`.
pub fn strip_win_verbatim(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let s = path.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

/// Validates a custom instance icon value (only safe base64 image data URLs are accepted from IPC).
pub fn is_safe_image_data_url(val: &str) -> bool {
    let lower = val.trim().to_ascii_lowercase();
    lower.starts_with("data:image/png;base64,")
        || lower.starts_with("data:image/jpeg;base64,")
        || lower.starts_with("data:image/webp;base64,")
        || lower.starts_with("data:image/gif;base64,")
}

/// Sets owner-only file permissions (0600) on Unix for sensitive local files.
pub fn write_bytes_private(path: &Path, data: &[u8]) -> LResult<()> {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)?;
        f.write_all(data)?;
        f.flush()?;
        return Ok(());
    }
    #[cfg(not(unix))]
    {
        fs::write(path, data)?;
        Ok(())
    }
}

impl AppState {
    pub fn new() -> LResult<Self> {
        let settings = load_or_create_settings()?;
        ensure_dirs(&settings)?;
        let store = load_or_create_store(&settings)?;
        // Enforce HTTPS and block SSRF redirects to localhost/private IPs globally.
        let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 10 {
                return attempt.error("Too many HTTP redirects");
            }
            let url = attempt.url();
            if url.scheme() != "https" {
                return attempt.error("Blocked redirect to non-HTTPS URL");
            }
            if let Some(host) = url.host_str() {
                if is_disallowed_host(host) {
                    return attempt.error("Blocked redirect to local or private host");
                }
            } else {
                return attempt.error("Blocked redirect with missing host");
            }
            attempt.follow()
        });
        let http = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .redirect(redirect_policy)
            .timeout(std::time::Duration::from_secs(120))
            .connect_timeout(std::time::Duration::from_secs(20))
            .build()?;
        let (auth_cancel, _) = broadcast::channel(8);
        Ok(Self {
            settings: Mutex::new(settings),
            store: Mutex::new(store),
            save_lock: Mutex::new(()),
            http,
            running: Mutex::new(HashMap::new()),
            logs: Mutex::new(HashMap::new()),
            auth_cancel,
        })
    }

    pub fn data_dir(&self) -> PathBuf {
        PathBuf::from(self.settings.lock().data_dir.clone())
    }

    pub fn instances_dir(&self) -> PathBuf {
        PathBuf::from(self.settings.lock().instances_dir.clone())
    }

    pub fn mc_root(&self) -> PathBuf {
        self.data_dir().join("minecraft")
    }

    pub fn shared_dir(&self) -> PathBuf {
        self.data_dir().join("shared")
    }

    pub fn runtimes_dir(&self) -> PathBuf {
        self.data_dir().join("runtimes")
    }

    pub fn wardrobe_dir(&self) -> PathBuf {
        self.data_dir().join("wardrobe")
    }

    pub fn instance_dir(&self, slug: &str) -> PathBuf {
        let safe = validate_single_segment(slug, "instance slug")
            .map(|s| s.to_string())
            .unwrap_or_else(|_| slugify(slug));
        self.instances_dir().join(safe)
    }

    pub fn save_settings(&self) -> LResult<()> {
        let _guard = self.save_lock.lock();
        let settings = self.settings.lock().clone();
        ensure_dirs(&settings)?;
        save_settings_file(&settings)
    }

    pub fn save_store(&self) -> LResult<()> {
        let _guard = self.save_lock.lock();
        let settings = self.settings.lock().clone();
        let store = self.store.lock().clone();
        let path = PathBuf::from(&settings.data_dir).join("store.json");
        write_json_atomic(&path, &store)
    }

    pub fn append_log(&self, instance_id: &str, line: String) {
        let mut logs = self.logs.lock();
        let entry = logs.entry(instance_id.to_string()).or_default();
        if entry.len() >= 2500 {
            entry.drain(0..500);
        }
        entry.push(line);
    }

    pub fn get_logs(&self, instance_id: &str) -> Vec<String> {
        self.logs
            .lock()
            .get(instance_id)
            .cloned()
            .unwrap_or_default()
    }

    pub fn clear_logs(&self, instance_id: &str) {
        self.logs.lock().remove(instance_id);
    }

    pub fn running_ids(&self) -> Vec<String> {
        self.running.lock().keys().cloned().collect()
    }
}

pub fn default_data_dir() -> PathBuf {
    if let Some(base) = dirs::data_dir() {
        base.join("boggedlauncher")
    } else if let Some(home) = dirs::home_dir() {
        home.join(".boggedlauncher")
    } else {
        PathBuf::from("boggedlauncher_data")
    }
}

pub fn total_system_ram_mb() -> u64 {
    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    sys.total_memory() / (1024 * 1024)
}

pub fn recommended_ram_mb(total_mb: u64) -> u32 {
    if total_mb >= 16384 {
        6144
    } else if total_mb >= 8192 {
        4096
    } else if total_mb >= 4096 {
        2048
    } else {
        1536
    }
}

pub fn default_settings() -> AppSettings {
    let data = default_data_dir();
    let instances = data.join("instances");
    let total = total_system_ram_mb();
    let rec = recommended_ram_mb(total);
    let client_id = option_env!("BOGGED_MS_CLIENT_ID")
        .unwrap_or("")
        .to_string();
    AppSettings {
        data_dir: data.to_string_lossy().to_string(),
        instances_dir: instances.to_string_lossy().to_string(),
        java_path: String::new(),
        auto_java: true,
        min_ram_mb: 1024,
        max_ram_mb: rec,
        jvm_args: "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 -XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1".to_string(),
        window_width: 1280,
        window_height: 720,
        fullscreen: false,
        close_on_launch: false,
        concurrent_downloads: 8,
        language: "tr".to_string(),
        accent_theme: "indigo".to_string(),
        auto_check_updates: true,
        telemetry_enabled: true,
        github_repo: DEFAULT_GITHUB_REPO.to_string(),
        ms_client_id: client_id,
        global_sync_enabled: true,
        sync_servers_global: false,
        sync_categories: SyncCategories::default(),
    }
}

fn ensure_dirs(settings: &AppSettings) -> LResult<()> {
    let root = PathBuf::from(&settings.data_dir);
    let dirs_to_make = [
        root.clone(),
        PathBuf::from(&settings.instances_dir),
        root.join("minecraft").join("versions"),
        root.join("minecraft").join("libraries"),
        root.join("minecraft").join("assets").join("indexes"),
        root.join("minecraft").join("assets").join("objects"),
        root.join("minecraft").join("logging"),
        root.join("shared"),
        root.join("runtimes"),
        root.join("wardrobe").join("skins"),
        root.join("wardrobe").join("capes"),
        root.join("cache"),
    ];
    for dir in dirs_to_make {
        fs::create_dir_all(dir)?;
    }
    Ok(())
}

fn settings_path() -> PathBuf {
    default_data_dir().join("settings.json")
}

fn load_or_create_settings() -> LResult<AppSettings> {
    let path = settings_path();
    if path.exists() {
        let raw = fs::read_to_string(&path)?;
        if let Ok(parsed) = serde_json::from_str::<AppSettings>(&raw) {
            return Ok(parsed);
        }
    }
    let defaults = default_settings();
    save_settings_file(&defaults)?;
    Ok(defaults)
}

fn save_settings_file(settings: &AppSettings) -> LResult<()> {
    let path = settings_path();
    write_json_atomic(&path, settings)
}

fn infer_loader_from_folder(name: &str, dir: &Path) -> crate::models::LoaderType {
    let lower = name.to_ascii_lowercase();
    if lower.contains("neoforge") {
        return crate::models::LoaderType::Neoforge;
    }
    if lower.contains("quilt") {
        return crate::models::LoaderType::Quilt;
    }
    if lower.contains("fabric") {
        return crate::models::LoaderType::Fabric;
    }
    if lower.contains("forge") {
        return crate::models::LoaderType::Forge;
    }
    if lower.contains("bedrock") {
        return crate::models::LoaderType::Bedrock;
    }
    let mods_dir = dir.join("mods");
    if let Ok(entries) = fs::read_dir(mods_dir) {
        for e in entries.flatten() {
            let f = e.file_name().to_string_lossy().to_ascii_lowercase();
            if f.contains("neoforge") {
                return crate::models::LoaderType::Neoforge;
            }
            if f.contains("fabric") {
                return crate::models::LoaderType::Fabric;
            }
            if f.contains("quilt") {
                return crate::models::LoaderType::Quilt;
            }
            if f.contains("forge") {
                return crate::models::LoaderType::Forge;
            }
        }
    }
    crate::models::LoaderType::Vanilla
}

fn infer_mc_version_from_text(text: &str) -> Option<String> {
    for tok in text.split(|c: char| !c.is_ascii_digit() && c != '.') {
        let t = tok.trim_matches('.');
        let parts: Vec<&str> = t.split('.').collect();
        if (parts.len() == 2 || parts.len() == 3)
            && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
            && (parts[0] == "1" || parts[0].len() == 2)
        {
            return Some(t.to_string());
        }
    }
    None
}

fn recover_missing_instances(settings: &AppSettings, store: &mut LauncherStore) -> bool {
    let inst_root = PathBuf::from(&settings.instances_dir);
    let Ok(entries) = fs::read_dir(&inst_root) else {
        return false;
    };
    let mut existing_slugs: std::collections::HashSet<String> = store
        .instances
        .iter()
        .map(|i| i.slug.to_ascii_lowercase())
        .collect();
    let mut changed = false;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let slug = entry.file_name().to_string_lossy().to_string();
        if slug.is_empty() || slug.starts_with('.') || existing_slugs.contains(&slug.to_ascii_lowercase()) {
            continue;
        }
        let meta_file = path.join("instance.json");
        if meta_file.is_file() {
            if let Ok(raw) = fs::read_to_string(&meta_file) {
                if let Ok(mut inst) = serde_json::from_str::<crate::models::InstanceConfig>(&raw) {
                    // Never trust execution-critical or path-traversal fields from discovered instance.json
                    if uuid::Uuid::parse_str(&inst.id).is_err()
                        || store.instances.iter().any(|existing| existing.id == inst.id)
                    {
                        inst.id = uuid::Uuid::new_v4().to_string();
                    }
                    inst.slug = slug.clone();
                    inst.java_path = None;
                    inst.jvm_args = None;
                    inst.mod_origins.clear();
                    if let Some(ref icon_p) = inst.custom_icon_path {
                        if !is_safe_image_data_url(icon_p) {
                            inst.custom_icon_path = None;
                        }
                    }
                    if validate_version_id(&inst.minecraft_version).is_err() {
                        inst.minecraft_version =
                            infer_mc_version_from_text(&slug).unwrap_or_else(|| "1.21.1".to_string());
                    }
                    if let Some(ref lv) = inst.loader_version {
                        if validate_version_id(lv).is_err() {
                            inst.loader_version = None;
                        }
                    }
                    existing_slugs.insert(inst.slug.to_ascii_lowercase());
                    store.instances.push(inst);
                    changed = true;
                    continue;
                }
            }
        }
        let looks_like_instance = ["mods", "saves", "config", "resourcepacks", "shaderpacks", "options.txt"]
            .iter()
            .any(|name| path.join(name).exists());
        if !looks_like_instance {
            continue;
        }
        let loader = infer_loader_from_folder(&slug, &path);
        let mc_ver = infer_mc_version_from_text(&slug).unwrap_or_else(|| "1.21.1".to_string());
        let nice_name = slug
            .replace(['-', '_'], " ")
            .split_whitespace()
            .map(|w| {
                let mut ch = w.chars();
                match ch.next() {
                    Some(first) => format!("{}{}", first.to_uppercase(), ch.as_str()),
                    None => String::new(),
                }
            })
            .collect::<Vec<_>>()
            .join(" ");
        let icon = match loader {
            crate::models::LoaderType::Fabric => "fabric",
            crate::models::LoaderType::Quilt => "quilt",
            crate::models::LoaderType::Forge => "forge",
            crate::models::LoaderType::Neoforge => "neoforge",
            crate::models::LoaderType::Bedrock => "bedrock",
            crate::models::LoaderType::Vanilla => "grass",
        }
        .to_string();
        let inst = crate::models::InstanceConfig {
            id: uuid::Uuid::new_v4().to_string(),
            slug: slug.clone(),
            name: if nice_name.is_empty() { slug.clone() } else { nice_name },
            description: String::new(),
            minecraft_version: mc_ver,
            loader,
            loader_version: None,
            icon,
            custom_icon_path: None,
            created_at: chrono::Utc::now().timestamp(),
            last_played: None,
            play_time_secs: 0,
            ram_mb: None,
            min_ram_mb: None,
            jvm_args: None,
            java_path: None,
            width: None,
            height: None,
            fullscreen: None,
            sync_settings: true,
            sync_servers: false,
            prepared: false,
            mod_origins: HashMap::new(),
        };
        existing_slugs.insert(slug.to_ascii_lowercase());
        store.instances.push(inst);
        changed = true;
    }
    if changed && store.active_instance_id.is_none() {
        store.active_instance_id = store.instances.first().map(|i| i.id.clone());
    }
    changed
}

fn load_or_create_store(settings: &AppSettings) -> LResult<LauncherStore> {
    let path = PathBuf::from(&settings.data_dir).join("store.json");
    let mut store = if path.exists() {
        let raw = fs::read_to_string(&path)?;
        match serde_json::from_str::<LauncherStore>(&raw) {
            Ok(parsed) => parsed,
            Err(_) => {
                let bak = PathBuf::from(&settings.data_dir).join("store.json.bak");
                if let Ok(bytes) = fs::read(&path) {
                    let _ = write_bytes_private(&bak, &bytes);
                }
                LauncherStore::default()
            }
        }
    } else {
        LauncherStore::default()
    };
    let before_accounts = store.accounts.len();
    store
        .accounts
        .retain(|a| a.kind == crate::models::AccountKind::Microsoft && !a.access_token.trim().is_empty() && a.access_token != "0");
    let mut purged_offline = store.accounts.len() != before_accounts;
    if let Some(active_id) = &store.active_account_id {
        if !store.accounts.iter().any(|a| &a.id == active_id) {
            store.active_account_id = store.accounts.first().map(|a| a.id.clone());
            purged_offline = true;
        }
    }
    let recovered = recover_missing_instances(settings, &mut store);
    if recovered || purged_offline || !path.exists() {
        write_json_atomic(&path, &store)?;
    }
    Ok(store)
}

pub fn write_json_atomic<T: serde::Serialize>(path: &Path, value: &T) -> LResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let fname = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");
    let tmp = path.with_file_name(format!("{fname}.{}.tmp", uuid::Uuid::new_v4()));
    let data = serde_json::to_vec_pretty(value)?;
    write_bytes_private(&tmp, &data)?;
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

pub fn slugify(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut last_dash = false;
    for ch in input.trim().chars() {
        let mapped = match ch {
            'ç' | 'Ç' => Some('c'),
            'ğ' | 'Ğ' => Some('g'),
            'ı' | 'İ' => Some('i'),
            'ö' | 'Ö' => Some('o'),
            'ş' | 'Ş' => Some('s'),
            'ü' | 'Ü' => Some('u'),
            c if c.is_ascii_alphanumeric() => Some(c.to_ascii_lowercase()),
            '-' | '_' | ' ' | '.' => None,
            _ => None,
        };
        if let Some(c) = mapped {
            out.push(c);
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        format!("instance-{}", &uuid::Uuid::new_v4().to_string()[..8])
    } else {
        trimmed
    }
}

pub fn unique_slug(instances_dir: &Path, desired: &str) -> String {
    let base = slugify(desired);
    if !instances_dir.join(&base).exists() {
        return base;
    }
    for i in 2..1000 {
        let candidate = format!("{base}-{i}");
        if !instances_dir.join(&candidate).exists() {
            return candidate;
        }
    }
    format!("{base}-{}", &uuid::Uuid::new_v4().to_string()[..6])
}

pub fn folder_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let p = entry.path();
        if ft.is_dir() {
            total = total.saturating_add(folder_size(&p));
        } else if let Ok(meta) = entry.metadata() {
            total = total.saturating_add(meta.len());
        }
    }
    total
}

pub fn sha1_hex(bytes: &[u8]) -> String {
    use sha1::Digest;
    hex::encode(sha1::Sha1::digest(bytes))
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::Digest;
    hex::encode(sha2::Sha256::digest(bytes))
}

pub fn sha512_hex(bytes: &[u8]) -> String {
    use sha2::Digest;
    hex::encode(sha2::Sha512::digest(bytes))
}

pub fn apply_no_window(cmd: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let _ = cmd;
}

pub fn apply_no_window_tokio(cmd: &mut tokio::process::Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(0x08000000);
    }
    let _ = cmd;
}

pub fn open_path_in_os(path: &Path) -> LResult<()> {
    #[cfg(windows)]
    {
        let clean = strip_win_verbatim(path);
        let mut cmd = std::process::Command::new("explorer.exe");
        cmd.arg(&clean);
        cmd.spawn()?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        open::that(path).map_err(|e| crate::error::LauncherError::Message(e.to_string()))
    }
}

pub fn open_url_in_os(url: &str) -> LResult<()> {
    let trimmed = url.trim();
    if trimmed.is_empty()
        || trimmed.chars().any(|c| c.is_control() || c.is_whitespace() || matches!(c, '"' | '\'' | '`'))
    {
        return Err(LauncherError::Message("Invalid URL.".to_string()));
    }
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| LauncherError::Message("Invalid URL.".to_string()))?;
    if !matches!(parsed.scheme(), "https" | "http" | "minecraft") {
        return Err(LauncherError::Message(
            "Unsupported URL scheme.".to_string(),
        ));
    }
    let safe_url = parsed.as_str();
    #[cfg(windows)]
    {
        let mut cmd = std::process::Command::new("rundll32.exe");
        cmd.args(["url.dll,FileProtocolHandler", safe_url]);
        apply_no_window(&mut cmd);
        cmd.spawn()?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        open::that(safe_url).map_err(|e| LauncherError::Message(e.to_string()))
    }
}
