use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AccountKind {
    Microsoft,
    Offline,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapeInfo {
    pub id: String,
    pub state: String,
    pub url: String,
    pub alias: String,
    #[serde(default)]
    pub local: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub kind: AccountKind,
    pub username: String,
    pub uuid: String,
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub xuid: Option<String>,
    #[serde(default)]
    pub expires_at: Option<i64>,
    #[serde(default)]
    pub skin_url: Option<String>,
    #[serde(default)]
    pub skin_variant: String,
    #[serde(default)]
    pub local_skin_path: Option<String>,
    #[serde(default)]
    pub local_cape_path: Option<String>,
    #[serde(default)]
    pub active_cape_id: Option<String>,
    #[serde(default)]
    pub capes: Vec<CapeInfo>,
    #[serde(default)]
    pub avatar_data_url: Option<String>,
}

impl Account {
    /// Returns a copy safe to send over IPC to the WebView without exposing
    /// bearer access tokens or OAuth refresh tokens to frontend JS memory.
    pub fn redacted(&self) -> Self {
        let mut copy = self.clone();
        copy.access_token.clear();
        copy.refresh_token = None;
        copy
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LoaderType {
    Vanilla,
    Fabric,
    Quilt,
    Forge,
    Neoforge,
    Bedrock,
}

impl LoaderType {
    pub fn as_str(&self) -> &'static str {
        match self {
            LoaderType::Vanilla => "vanilla",
            LoaderType::Fabric => "fabric",
            LoaderType::Quilt => "quilt",
            LoaderType::Forge => "forge",
            LoaderType::Neoforge => "neoforge",
            LoaderType::Bedrock => "bedrock",
        }
    }

    pub fn display_name(&self) -> &'static str {
        match self {
            LoaderType::Vanilla => "Vanilla",
            LoaderType::Fabric => "Fabric",
            LoaderType::Quilt => "Quilt",
            LoaderType::Forge => "Forge",
            LoaderType::Neoforge => "NeoForge",
            LoaderType::Bedrock => "Bedrock",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceConfig {
    pub id: String,
    pub slug: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub minecraft_version: String,
    pub loader: LoaderType,
    #[serde(default)]
    pub loader_version: Option<String>,
    pub icon: String,
    #[serde(default)]
    pub custom_icon_path: Option<String>,
    pub created_at: i64,
    #[serde(default)]
    pub last_played: Option<i64>,
    #[serde(default)]
    pub play_time_secs: u64,
    #[serde(default)]
    pub ram_mb: Option<u32>,
    #[serde(default)]
    pub min_ram_mb: Option<u32>,
    #[serde(default)]
    pub jvm_args: Option<String>,
    #[serde(default)]
    pub java_path: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub fullscreen: Option<bool>,
    #[serde(default = "default_true")]
    pub sync_settings: bool,
    #[serde(default)]
    pub sync_servers: bool,
    #[serde(default)]
    pub prepared: bool,
    #[serde(default)]
    pub mod_origins: HashMap<String, ModOrigin>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModOrigin {
    pub project_id: String,
    pub version_id: String,
    pub title: String,
    pub download_url: String,
    pub sha1: String,
    pub sha512: Option<String>,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncCategories {
    pub video: bool,
    pub audio: bool,
    pub controls: bool,
    pub keybinds: bool,
    pub language: bool,
    pub chat: bool,
}

impl Default for SyncCategories {
    fn default() -> Self {
        Self {
            video: true,
            audio: true,
            controls: true,
            keybinds: true,
            language: true,
            chat: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub data_dir: String,
    pub instances_dir: String,
    pub java_path: String,
    pub auto_java: bool,
    pub min_ram_mb: u32,
    pub max_ram_mb: u32,
    pub jvm_args: String,
    pub window_width: u32,
    pub window_height: u32,
    pub fullscreen: bool,
    pub close_on_launch: bool,
    pub concurrent_downloads: usize,
    pub language: String,
    pub accent_theme: String,
    pub auto_check_updates: bool,
    #[serde(default = "default_true")]
    pub telemetry_enabled: bool,
    pub github_repo: String,
    pub ms_client_id: String,
    pub global_sync_enabled: bool,
    pub sync_servers_global: bool,
    pub sync_categories: SyncCategories,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkinEntry {
    pub id: String,
    pub name: String,
    pub variant: String,
    pub file_path: String,
    pub data_url: String,
    pub avatar_data_url: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapeEntry {
    pub id: String,
    pub name: String,
    pub file_path: String,
    pub data_url: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LauncherStore {
    pub accounts: Vec<Account>,
    pub active_account_id: Option<String>,
    pub instances: Vec<InstanceConfig>,
    pub active_instance_id: Option<String>,
    pub skins: Vec<SkinEntry>,
    pub custom_capes: Vec<CapeEntry>,
}

impl LauncherStore {
    /// Returns a copy with all account tokens stripped for WebView IPC.
    pub fn redacted_for_ipc(&self) -> Self {
        let mut copy = self.clone();
        copy.accounts = copy.accounts.iter().map(Account::redacted).collect();
        copy
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionSummary {
    pub id: String,
    pub version_type: String,
    pub url: String,
    pub release_time: String,
    pub installed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoaderVersionItem {
    pub version: String,
    pub stable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledMod {
    pub filename: String,
    pub display_name: String,
    pub enabled: bool,
    pub size: u64,
    pub sha1: String,
    pub project_id: Option<String>,
    pub version_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldItem {
    pub folder: String,
    pub size: u64,
    pub last_modified: i64,
    #[serde(default)]
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackItem {
    pub filename: String,
    pub kind: String,
    pub size: u64,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotItem {
    pub filename: String,
    pub path: String,
    pub data_url: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthHit {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub author: String,
    pub downloads: u64,
    pub follows: u64,
    pub icon_url: Option<String>,
    pub categories: Vec<String>,
    pub versions: Vec<String>,
    pub project_type: String,
    pub date_modified: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModrinthSearchResult {
    pub hits: Vec<ModrinthHit>,
    pub total_hits: u64,
    pub offset: u64,
    pub limit: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackManifestMod {
    pub filename: String,
    pub sha1: String,
    #[serde(default)]
    pub sha512: Option<String>,
    pub size: u64,
    pub enabled: bool,
    pub embedded: bool,
    #[serde(default)]
    pub source_url: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub version_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackManifest {
    pub format_version: u32,
    pub app: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    pub created_at: i64,
    pub minecraft_version: String,
    pub loader: LoaderType,
    #[serde(default)]
    pub loader_version: Option<String>,
    #[serde(default)]
    pub recommended_ram_mb: Option<u32>,
    #[serde(default)]
    pub jvm_args: Option<String>,
    #[serde(default = "default_true")]
    pub sync_settings: bool,
    #[serde(default)]
    pub includes_options: bool,
    #[serde(default)]
    pub includes_configs: bool,
    #[serde(default)]
    pub includes_resourcepacks: bool,
    #[serde(default)]
    pub includes_shaderpacks: bool,
    #[serde(default)]
    pub includes_saves: bool,
    #[serde(default)]
    pub mods: Vec<ModpackManifestMod>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackPreview {
    pub path: String,
    pub format: String,
    pub name: String,
    pub description: String,
    pub author: String,
    pub minecraft_version: String,
    pub loader: LoaderType,
    pub loader_version: Option<String>,
    pub mod_count: usize,
    pub includes_options: bool,
    pub includes_configs: bool,
    pub includes_saves: bool,
    pub file_size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub global_enabled: bool,
    pub instance_enabled: bool,
    pub shared_exists: bool,
    pub instance_exists: bool,
    pub shared_key_count: usize,
    pub instance_key_count: usize,
    pub differing_keys: usize,
    pub last_synced_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseInfo {
    pub tag_name: String,
    pub name: String,
    pub body: String,
    pub published_at: String,
    pub html_url: String,
    pub prerelease: bool,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub asset_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release: Option<ReleaseInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressEvent {
    pub instance_id: Option<String>,
    pub stage: String,
    pub label: String,
    pub current: u64,
    pub total: u64,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEvent {
    pub instance_id: String,
    pub level: String,
    pub line: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfoSummary {
    pub total_ram_mb: u64,
    pub recommended_ram_mb: u32,
    pub os: String,
    pub arch: String,
    pub app_version: String,
    pub data_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeResponse {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaRuntimeStatus {
    pub component: String,
    pub major_version: u32,
    pub installed: bool,
    pub path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    pub settings: AppSettings,
    pub store: LauncherStore,
    pub system: SystemInfoSummary,
    pub running_instances: Vec<String>,
}
