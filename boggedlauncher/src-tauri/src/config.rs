use crate::error::{LResult, LauncherError};
use crate::models::{AppSettings, LauncherStore, SyncCategories};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::fs;
use std::net::IpAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, OnceLock};
use tokio::sync::broadcast;

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const DEFAULT_GITHUB_REPO: &str = "GaraKrrall/boggedlauncher";
pub const USER_AGENT: &str = "BoggedStudios/BoggedLauncher/26.1.3";

static FILE_WRITE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

pub fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
                || (v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64)
        }
        IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (v6.segments()[0] & 0xfe00) == 0xfc00
                || (v6.segments()[0] & 0xffc0) == 0xfe80
                || v6.to_ipv4_mapped().map(|v4| is_blocked_ip(IpAddr::V4(v4))).unwrap_or(false)
        }
    }
}

pub fn validate_public_https_url(url: &reqwest::Url) -> LResult<()> {
    if url.scheme() != "https" {
        return Err(LauncherError::Message("Only HTTPS URLs are allowed.".to_string()));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(LauncherError::Message("URLs with embedded credentials are not allowed.".to_string()));
    }
    let host = url
        .host_str()
        .ok_or_else(|| LauncherError::Message("URL is missing a host.".to_string()))?;
    let lower = host.to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") || lower.ends_with(".local") || lower.ends_with(".internal") {
        return Err(LauncherError::Message("Local network hosts are not allowed.".to_string()));
    }
    let stripped = lower.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = stripped.parse::<IpAddr>() {
        if is_blocked_ip(ip) {
            return Err(LauncherError::Message("Private or loopback IP addresses are not allowed.".to_string()));
        }
    }
    Ok(())
}

pub fn validate_https_host(raw: &str, allowed_hosts: &[&str]) -> LResult<reqwest::Url> {
    let url = reqwest::Url::parse(raw.trim())
        .map_err(|_| LauncherError::Message("Invalid URL.".to_string()))?;
    validate_public_https_url(&url)?;
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let ok = allowed_hosts.iter().any(|allowed| {
        let a = allowed.to_ascii_lowercase();
        host == a || host.ends_with(&format!(".{a}"))
    });
    if !ok {
        return Err(LauncherError::Message(format!("Host not allowed: {host}")));
    }
    Ok(url)
}

pub fn validate_single_segment(name: &str) -> LResult<&str> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.len() > 240
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
        || trimmed.chars().any(|c| c.is_control() || matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
    {
        return Err(LauncherError::Message("Invalid path segment.".to_string()));
    }
    Ok(trimmed)
}

pub fn safe_rel_join(base: &Path, rel: &str) -> LResult<PathBuf> {
    let normalized = rel.replace('\\', "/");
    if normalized.is_empty() || normalized.contains('\0') {
        return Err(LauncherError::Message("Invalid relative path.".to_string()));
    }
    let mut out = base.to_path_buf();
    let mut count = 0usize;
    for comp in Path::new(&normalized).components() {
        match comp {
            Component::Normal(part) => {
                let s = part
                    .to_str()
                    .ok_or_else(|| LauncherError::Message("Invalid UTF-8 path segment.".to_string()))?;
                validate_single_segment(s)?;
                out.push(s);
                count += 1;
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(LauncherError::Message("Path traversal is not allowed.".to_string()));
            }
        }
    }
    if count == 0 {
        return Err(LauncherError::Message("Empty relative path.".to_string()));
    }
    Ok(out)
}

pub fn validate_version_id(id: &str) -> LResult<&str> {
    let trimmed = validate_single_segment(id)?;
    if trimmed.len() > 128
        || trimmed.contains("..")
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+' | ' '))
    {
        return Err(LauncherError::Message("Invalid version identifier.".to_string()));
    }
    Ok(trimmed)
}

pub fn validate_github_repo(repo: &str) -> LResult<&str> {
    let trimmed = repo.trim();
    let Some((owner, name)) = trimmed.split_once('/') else {
        return Err(LauncherError::Message("Invalid GitHub repository format.".to_string()));
    };
    if owner.is_empty()
        || name.is_empty()
        || name.contains('/')
        || owner == "."
        || owner == ".."
        || name == "."
        || name == ".."
        || !owner.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        || !name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(LauncherError::Message("Invalid GitHub repository format.".to_string()));
    }
    Ok(trimmed)
}

pub fn validate_java_executable(path_str: &str) -> LResult<PathBuf> {
    let trimmed = path_str.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(LauncherError::Message("Invalid Java executable path.".to_string()));
    }
    if trimmed.eq_ignore_ascii_case("java") || trimmed.eq_ignore_ascii_case("java.exe") {
        return Ok(PathBuf::from(trimmed));
    }
    let path = PathBuf::from(trimmed);
    let meta = fs::metadata(&path)
        .map_err(|_| LauncherError::Message("Java executable does not exist.".to_string()))?;
    if !meta.is_file() {
        return Err(LauncherError::Message("Java path must point to a file.".to_string()));
    }
    let fname = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(fname.as_str(), "java" | "java.exe" | "javaw" | "javaw.exe") {
        return Err(LauncherError::Message(
            "Selected executable must be java, javaw, java.exe, or javaw.exe.".to_string(),
        ));
    }
    Ok(path)
}

pub struct AppState {
    pub settings: Mutex<AppSettings>,
    pub store: Mutex<LauncherStore>,
    pub http: reqwest::Client,
    pub running: Mutex<HashMap<String, Arc<tokio::sync::Notify>>>,
    pub logs: Mutex<HashMap<String, Vec<String>>>,
    pub auth_cancel: broadcast::Sender<()>,
    pub allowed_modpack_paths: Mutex<std::collections::HashSet<PathBuf>>,
}

impl AppState {
    pub fn new() -> LResult<Self> {
        let settings = load_or_create_settings()?;
        ensure_dirs(&settings)?;
        let store = load_or_create_store(&settings)?;
        let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                return attempt.error("too many redirects");
            }
            if let Err(e) = validate_public_https_url(attempt.url()) {
                return attempt.error(e.to_string());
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
            http,
            running: Mutex::new(HashMap::new()),
            logs: Mutex::new(HashMap::new()),
            auth_cancel,
            allowed_modpack_paths: Mutex::new(std::collections::HashSet::new()),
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
        self.instances_dir().join(slug)
    }

    pub fn save_settings(&self) -> LResult<()> {
        let settings = self.settings.lock().clone();
        ensure_dirs(&settings)?;
        save_settings_file(&settings)
    }

    pub fn save_store(&self) -> LResult<()> {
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
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() || !ft.is_dir() {
            continue;
        }
        let path = entry.path();
        let slug = entry.file_name().to_string_lossy().to_string();
        if slug.is_empty() || slug.starts_with('.') || validate_single_segment(&slug).is_err() || existing_slugs.contains(&slug.to_ascii_lowercase()) {
            continue;
        }
        let meta_file = path.join("instance.json");
        if meta_file.is_file() {
            if let Ok(raw) = fs::read_to_string(&meta_file) {
                if let Ok(mut inst) = serde_json::from_str::<crate::models::InstanceConfig>(&raw) {
                    inst.slug = slug.clone();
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
                let _ = fs::copy(&path, bak);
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
    let _guard = FILE_WRITE_LOCK.get_or_init(|| Mutex::new(())).lock();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data");
    let tmp = path.with_file_name(format!(".{file_name}.{}.tmp", uuid::Uuid::new_v4()));
    let data = serde_json::to_vec_pretty(value)?;
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)?;
        f.write_all(&data)?;
        f.sync_all()?;
    }
    #[cfg(not(unix))]
    {
        fs::write(&tmp, data)?;
    }
    if let Err(e) = fs::rename(&tmp, path).or_else(|_| {
        if path.exists() {
            let _ = fs::remove_file(path);
        }
        fs::rename(&tmp, path)
    }) {
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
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
        if ft.is_dir() {
            total = total.saturating_add(folder_size(&entry.path()));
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

#[cfg(windows)]
pub fn windows_system_binary(rel_from_sysroot: &str) -> PathBuf {
    let sys_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
    PathBuf::from(sys_root).join(rel_from_sysroot)
}

pub fn open_path_in_os(path: &Path) -> LResult<()> {
    #[cfg(windows)]
    {
        let clean = path.to_string_lossy();
        let stripped = clean.strip_prefix(r"\\?\").unwrap_or(&clean);
        let mut cmd = std::process::Command::new(windows_system_binary("explorer.exe"));
        cmd.arg(stripped);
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
        || trimmed.chars().any(|c| c.is_control() || matches!(c, '"' | '\'' | '`' | '\n' | '\r'))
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
        let mut cmd = std::process::Command::new(windows_system_binary(r"System32\rundll32.exe"));
        cmd.args(["url.dll,FileProtocolHandler", safe_url]);
        apply_no_window(&mut cmd);
        cmd.spawn()?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        open::that(safe_url).map_err(|e| crate::error::LauncherError::Message(e.to_string()))
    }
}
