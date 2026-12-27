use crate::config::AppState;
use crate::error::{LResult, LauncherError};
use crate::models::{Account, AccountKind, CapeInfo, DeviceCodeResponse};
use crate::skin;
use chrono::Utc;
use md5::{Digest, Md5};
use regex::Regex;
use uuid::Uuid;

pub fn offline_uuid(username: &str) -> String {
    let mut hasher = Md5::new();
    hasher.update(format!("OfflinePlayer:{username}").as_bytes());
    let mut bytes: [u8; 16] = hasher.finalize().into();
    bytes[6] = (bytes[6] & 0x0f) | 0x30;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes).to_string()
}

pub fn validate_offline_username(username: &str) -> LResult<String> {
    let trimmed = username.trim();
    let re = Regex::new(r"^[A-Za-z0-9_]{3,16}$").map_err(|e| LauncherError::Message(e.to_string()))?;
    if !re.is_match(trimmed) {
        return Err(LauncherError::Message(
            "Kullanici adi 3-16 karakter olmali ve sadece harf, rakam veya alt cizgi icermelidir.".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

pub fn login_offline(state: &AppState, username: &str) -> LResult<Account> {
    let name = validate_offline_username(username)?;
    let uuid = offline_uuid(&name);
    let existing_id = state
        .store
        .lock()
        .accounts
        .iter()
        .find(|a| a.kind == AccountKind::Offline && a.username.eq_ignore_ascii_case(&name))
        .map(|a| a.id.clone());

    if let Some(id) = existing_id {
        let acc = {
            let mut store = state.store.lock();
            store.active_account_id = Some(id.clone());
            store
                .accounts
                .iter()
                .find(|a| a.id == id)
                .cloned()
                .ok_or_else(|| LauncherError::Message("Account not found.".to_string()))?
        };
        state.save_store()?;
        return Ok(acc);
    }

    let account = Account {
        id: Uuid::new_v4().to_string(),
        kind: AccountKind::Offline,
        username: name,
        uuid,
        access_token: "0".to_string(),
        refresh_token: None,
        xuid: None,
        expires_at: None,
        skin_url: None,
        skin_variant: "classic".to_string(),
        local_skin_path: None,
        local_cape_path: None,
        active_cape_id: None,
        capes: Vec::new(),
        avatar_data_url: None,
    };
    {
        let mut store = state.store.lock();
        store.active_account_id = Some(account.id.clone());
        store.accounts.push(account.clone());
    }
    state.save_store()?;
    Ok(account)
}

fn read_dotenv_client_id() -> Option<String> {
    if let Ok(v) = std::env::var("MS_CLIENT_ID").or_else(|_| std::env::var("BOGGED_MS_CLIENT_ID")) {
        let t = v.trim().trim_matches('"').trim_matches('\'').to_string();
        if !t.is_empty() {
            return Some(t);
        }
    }
    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join(".env"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join(".env"));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(".env"));
        }
    }
    for path in candidates {
        if let Ok(content) = std::fs::read_to_string(path) {
            for line in content.lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                if let Some((k, v)) = line.split_once('=') {
                    let key = k.trim();
                    if key == "MS_CLIENT_ID" || key == "BOGGED_MS_CLIENT_ID" {
                        let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                        if !val.is_empty() {
                            return Some(val);
                        }
                    }
                }
            }
        }
    }
    option_env!("BOGGED_MS_CLIENT_ID")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn require_client_id(state: &AppState) -> LResult<String> {
    if let Some(cid) = read_dotenv_client_id() {
        return Ok(cid);
    }
    let cid = state.settings.lock().ms_client_id.trim().to_string();
    if cid.is_empty() {
        return Err(LauncherError::Message(
            "Microsoft Client ID is not configured. Add MS_CLIENT_ID=<uuid> to your .env file.".to_string(),
        ));
    }
    Ok(cid)
}

pub async fn start_microsoft_device_code(state: &AppState) -> LResult<DeviceCodeResponse> {
    let client_id = require_client_id(state)?;
    let params = [
        ("client_id", client_id.as_str()),
        ("scope", "XboxLive.signin offline_access"),
    ];
    let res = state
        .http
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode")
        .form(&params)
        .send()
        .await?;
    let val: serde_json::Value = res.json().await?;
    if let Some(err) = val.get("error_description").and_then(|v| v.as_str()) {
        return Err(LauncherError::Message(err.to_string()));
    }
    Ok(DeviceCodeResponse {
        device_code: val.get("device_code").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        user_code: val.get("user_code").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        verification_uri: val
            .get("verification_uri")
            .and_then(|v| v.as_str())
            .unwrap_or("https://www.microsoft.com/link")
            .to_string(),
        expires_in: val.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(900),
        interval: val.get("interval").and_then(|v| v.as_u64()).unwrap_or(5),
        message: val.get("message").and_then(|v| v.as_str()).unwrap_or("").to_string(),
    })
}

pub fn cancel_microsoft_login(state: &AppState) {
    let _ = state.auth_cancel.send(());
}

pub async fn poll_microsoft_login(
    state: &AppState,
    device_code: &str,
    interval: u64,
    expires_in: u64,
) -> LResult<Account> {
    let client_id = require_client_id(state)?;
    let mut rx = state.auth_cancel.subscribe();
    let deadline = Utc::now().timestamp() + expires_in as i64;
    let wait_secs = interval.clamp(3, 15);

    loop {
        if Utc::now().timestamp() >= deadline {
            return Err(LauncherError::Message("Sign-in timed out. Please try again.".to_string()));
        }
        tokio::select! {
            _ = rx.recv() => {
                return Err(LauncherError::Message("Microsoft sign-in canceled.".to_string()));
            }
            _ = tokio::time::sleep(std::time::Duration::from_secs(wait_secs)) => {}
        }

        let params = [
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ("client_id", client_id.as_str()),
            ("device_code", device_code),
        ];
        let res = state
            .http
            .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
            .form(&params)
            .send()
            .await?;
        let val: serde_json::Value = res.json().await?;
        if let Some(err) = val.get("error").and_then(|v| v.as_str()) {
            if err == "authorization_pending" || err == "slow_down" {
                continue;
            }
            let desc = val
                .get("error_description")
                .and_then(|v| v.as_str())
                .unwrap_or(err);
            return Err(LauncherError::Message(desc.to_string()));
        }

        let ms_access = val
            .get("access_token")
            .and_then(|v| v.as_str())
            .ok_or_else(|| LauncherError::Message("Failed to obtain Microsoft access token.".to_string()))?
            .to_string();
        let ms_refresh = val
            .get("refresh_token")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        let account = exchange_ms_token_for_minecraft(state, &ms_access, ms_refresh).await?;
        return Ok(account);
    }
}

pub async fn refresh_account(state: &AppState, account_id: &str) -> LResult<Account> {
    let acc = state
        .store
        .lock()
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .cloned()
        .ok_or_else(|| LauncherError::Message("Account not found".to_string()))?;
    if acc.kind == AccountKind::Offline {
        return Ok(acc);
    }
    let refresh_token = acc
        .refresh_token
        .ok_or_else(|| LauncherError::Message("No refresh token available. Please sign in again.".to_string()))?;
    let client_id = require_client_id(state)?;
    let params = [
        ("grant_type", "refresh_token"),
        ("client_id", client_id.as_str()),
        ("refresh_token", refresh_token.as_str()),
        ("scope", "XboxLive.signin offline_access"),
    ];
    let res = state
        .http
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
        .form(&params)
        .send()
        .await?;
    let val: serde_json::Value = res.json().await?;
    let ms_access = val
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| LauncherError::Message("Failed to refresh session. Please sign in again.".to_string()))?
        .to_string();
    let new_refresh = val
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or(Some(refresh_token));
    exchange_ms_token_for_minecraft(state, &ms_access, new_refresh).await
}

async fn exchange_ms_token_for_minecraft(
    state: &AppState,
    ms_access_token: &str,
    ms_refresh_token: Option<String>,
) -> LResult<Account> {
    let xbl_body = serde_json::json!({
        "Properties": {
            "AuthMethod": "RPS",
            "SiteName": "user.auth.xboxlive.com",
            "RpsTicket": format!("d={ms_access_token}")
        },
        "RelyingParty": "http://auth.xboxlive.com",
        "TokenType": "JWT"
    });
    let xbl_res = state
        .http
        .post("https://user.auth.xboxlive.com/user/authenticate")
        .header("Accept", "application/json")
        .json(&xbl_body)
        .send()
        .await?;
    if !xbl_res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Xbox Live sign-in failed: HTTP {}",
            xbl_res.status()
        )));
    }
    let xbl_json: serde_json::Value = xbl_res.json().await?;
    let xbl_token = xbl_json
        .get("Token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| LauncherError::Message("Failed to obtain Xbox Live token.".to_string()))?;
    let uhs = xbl_json
        .pointer("/DisplayClaims/xui/0/uhs")
        .and_then(|v| v.as_str())
        .ok_or_else(|| LauncherError::Message("Failed to obtain Xbox Live user hash.".to_string()))?;

    let xsts_body = serde_json::json!({
        "Properties": {
            "SandboxId": "RETAIL",
            "UserTokens": [xbl_token]
        },
        "RelyingParty": "rp://api.minecraftservices.com/",
        "TokenType": "JWT"
    });
    let xsts_res = state
        .http
        .post("https://xsts.auth.xboxlive.com/xsts/authorize")
        .header("Accept", "application/json")
        .json(&xsts_body)
        .send()
        .await?;
    let xsts_json: serde_json::Value = xsts_res.json().await?;
    if let Some(xerr) = xsts_json.get("XErr").and_then(|v| v.as_u64()) {
        let msg = match xerr {
            2148916233 => "This Microsoft account does not have an Xbox profile.",
            2148916235 => "Xbox Live is not available in your region.",
            2148916238 => "Child account detected. Family group approval is required.",
            _ => "XSTS authorization failed.",
        };
        return Err(LauncherError::Message(msg.to_string()));
    }
    let xsts_token = xsts_json
        .get("Token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| LauncherError::Message("Failed to obtain XSTS token.".to_string()))?;
    let xuid = xsts_json
        .pointer("/DisplayClaims/xui/0/xid")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let mc_login_body = serde_json::json!({
        "identityToken": format!("XBL3.0 x={uhs};{xsts_token}")
    });
    let mc_res = state
        .http
        .post("https://api.minecraftservices.com/authentication/login_with_xbox")
        .json(&mc_login_body)
        .send()
        .await?;
    if !mc_res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Minecraft sign-in failed: HTTP {}",
            mc_res.status()
        )));
    }
    let mc_json: serde_json::Value = mc_res.json().await?;
    let mc_token = mc_json
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| LauncherError::Message("Failed to obtain Minecraft access token.".to_string()))?
        .to_string();
    let expires_in = mc_json.get("expires_in").and_then(|v| v.as_i64()).unwrap_or(86400);

    let ent_res = state
        .http
        .get("https://api.minecraftservices.com/entitlements/mcstore")
        .bearer_auth(&mc_token)
        .send()
        .await?;
    let ent_json: serde_json::Value = ent_res.json().await?;
    let owns_mc = ent_json
        .get("items")
        .and_then(|v| v.as_array())
        .map(|items| {
            items.iter().any(|i| {
                matches!(
                    i.get("name").and_then(|v| v.as_str()),
                    Some("product_minecraft") | Some("game_minecraft")
                )
            })
        })
        .unwrap_or(false);
    if !owns_mc {
        return Err(LauncherError::Message(
            "No Minecraft: Java Edition license found on this Microsoft account.".to_string(),
        ));
    }

    let prof_res = state
        .http
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(&mc_token)
        .send()
        .await?;
    if !prof_res.status().is_success() {
        return Err(LauncherError::Message(
            "Minecraft profili alinamadi. Hesabinizda oyun ici isim secili olmali.".to_string(),
        ));
    }
    let profile: serde_json::Value = prof_res.json().await?;
    let raw_id = profile
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| LauncherError::Message("Failed to obtain Minecraft UUID.".to_string()))?;
    let formatted_uuid = if raw_id.len() == 32 {
        format!(
            "{}-{}-{}-{}-{}",
            &raw_id[0..8],
            &raw_id[8..12],
            &raw_id[12..16],
            &raw_id[16..20],
            &raw_id[20..32]
        )
    } else {
        raw_id.to_string()
    };
    let username = profile
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("Player")
        .to_string();

    let mut skin_url = None;
    let mut skin_variant = "classic".to_string();
    if let Some(skins) = profile.get("skins").and_then(|v| v.as_array()) {
        if let Some(active) = skins
            .iter()
            .find(|s| s.get("state").and_then(|v| v.as_str()) == Some("ACTIVE"))
        {
            skin_url = active.get("url").and_then(|v| v.as_str()).map(|s| s.to_string());
            if let Some(v) = active.get("variant").and_then(|v| v.as_str()) {
                skin_variant = v.to_ascii_lowercase();
            }
        }
    }

    let mut capes = Vec::new();
    let mut active_cape_id = None;
    if let Some(cape_arr) = profile.get("capes").and_then(|v| v.as_array()) {
        for c in cape_arr {
            let cid = c.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let cstate = c.get("state").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let curl = c.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let calias = c.get("alias").and_then(|v| v.as_str()).unwrap_or("Cape").to_string();
            if cstate == "ACTIVE" {
                active_cape_id = Some(cid.clone());
            }
            capes.push(CapeInfo {
                id: cid,
                state: cstate,
                url: curl,
                alias: calias,
                local: false,
            });
        }
    }

    let avatar_data_url = match &skin_url {
        Some(url) => skin::refresh_remote_avatar(state, url).await.ok(),
        None => None,
    };

    let mut store = state.store.lock();
    let existing_pos = store
        .accounts
        .iter()
        .position(|a| a.kind == AccountKind::Microsoft && a.uuid == formatted_uuid);
    let account = Account {
        id: existing_pos
            .map(|p| store.accounts[p].id.clone())
            .unwrap_or_else(|| Uuid::new_v4().to_string()),
        kind: AccountKind::Microsoft,
        username,
        uuid: formatted_uuid,
        access_token: mc_token,
        refresh_token: ms_refresh_token,
        xuid,
        expires_at: Some(Utc::now().timestamp() + expires_in - 120),
        skin_url,
        skin_variant,
        local_skin_path: None,
        local_cape_path: None,
        active_cape_id,
        capes,
        avatar_data_url,
    };

    if let Some(pos) = existing_pos {
        store.accounts[pos] = account.clone();
    } else {
        store.accounts.push(account.clone());
    }
    store.active_account_id = Some(account.id.clone());
    drop(store);
    state.save_store()?;
    Ok(account)
}

pub fn select_account(state: &AppState, account_id: &str) -> LResult<Account> {
    let mut store = state.store.lock();
    let acc = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .cloned()
        .ok_or_else(|| LauncherError::Message("Account not found".to_string()))?;
    store.active_account_id = Some(acc.id.clone());
    drop(store);
    state.save_store()?;
    Ok(acc)
}

pub fn remove_account(state: &AppState, account_id: &str) -> LResult<Option<String>> {
    let mut store = state.store.lock();
    store.accounts.retain(|a| a.id != account_id);
    if store.active_account_id.as_deref() == Some(account_id) {
        store.active_account_id = store.accounts.first().map(|a| a.id.clone());
    }
    let next = store.active_account_id.clone();
    drop(store);
    state.save_store()?;
    Ok(next)
}
