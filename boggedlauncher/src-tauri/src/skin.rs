use crate::config::{is_safe_image_data_url, validate_url_with_hosts, AppState};
use crate::error::{LResult, LauncherError};
use crate::models::{AccountKind, CapeEntry, CapeInfo, SkinEntry};
use base64::Engine;
use chrono::Utc;
use futures_util::StreamExt;
use image::{imageops, DynamicImage, GenericImageView, ImageFormat, RgbaImage};
use reqwest::multipart::{Form, Part};
use std::fs;
use std::io::Cursor;
use std::path::Path;
use uuid::Uuid;

const MAX_TEXTURE_BYTES: usize = 5 * 1024 * 1024;
const ALLOWED_TEXTURE_HOSTS: &[&str] = &["textures.minecraft.net"];

fn png_bytes_to_data_url(bytes: &[u8]) -> String {
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

pub fn normalize_skin_bytes(raw: &[u8]) -> LResult<Vec<u8>> {
    let img = image::load_from_memory(raw)?;
    let (w, h) = img.dimensions();
    let rgba = if w == 64 && h == 64 {
        img.to_rgba8()
    } else if w == 64 && h == 32 {
        convert_legacy_64x32(&img.to_rgba8())
    } else {
        return Err(LauncherError::Message(
            "Invalid skin dimensions. Please upload a 64x64 or 64x32 PNG.".to_string(),
        ));
    };
    encode_png(&DynamicImage::ImageRgba8(rgba))
}

fn convert_legacy_64x32(src: &RgbaImage) -> RgbaImage {
    let mut dst = RgbaImage::new(64, 64);
    imageops::overlay(&mut dst, src, 0, 0);
    copy_region_flipped(src, &mut dst, 4, 16, 4, 4, 20, 48);
    copy_region_flipped(src, &mut dst, 8, 16, 4, 4, 24, 48);
    copy_region_flipped(src, &mut dst, 0, 20, 4, 12, 24, 52);
    copy_region_flipped(src, &mut dst, 4, 20, 4, 12, 20, 52);
    copy_region_flipped(src, &mut dst, 8, 20, 4, 12, 16, 52);
    copy_region_flipped(src, &mut dst, 12, 20, 4, 12, 28, 52);
    copy_region_flipped(src, &mut dst, 44, 16, 4, 4, 36, 48);
    copy_region_flipped(src, &mut dst, 48, 16, 4, 4, 40, 48);
    copy_region_flipped(src, &mut dst, 40, 20, 4, 12, 40, 52);
    copy_region_flipped(src, &mut dst, 44, 20, 4, 12, 36, 52);
    copy_region_flipped(src, &mut dst, 48, 20, 4, 12, 32, 52);
    copy_region_flipped(src, &mut dst, 52, 20, 4, 12, 44, 52);
    dst
}

fn copy_region_flipped(
    src: &RgbaImage,
    dst: &mut RgbaImage,
    sx: u32,
    sy: u32,
    w: u32,
    h: u32,
    dx: u32,
    dy: u32,
) {
    for y in 0..h {
        for x in 0..w {
            let pixel = *src.get_pixel(sx + (w - 1 - x), sy + y);
            dst.put_pixel(dx + x, dy + y, pixel);
        }
    }
}

fn encode_png(img: &DynamicImage) -> LResult<Vec<u8>> {
    let mut buf = Cursor::new(Vec::new());
    img.write_to(&mut buf, ImageFormat::Png)?;
    Ok(buf.into_inner())
}

pub fn generate_avatar_data_url(skin_png: &[u8]) -> LResult<String> {
    let img = image::load_from_memory(skin_png)?.to_rgba8();
    let (w, h) = img.dimensions();
    if w < 16 || h < 16 {
        return Err(LauncherError::Message(
            "Invalid skin image dimensions.".to_string(),
        ));
    }
    let mut head = RgbaImage::new(8, 8);
    for y in 0..8 {
        for x in 0..8 {
            head.put_pixel(x, y, *img.get_pixel(8 + x, 8 + y));
        }
    }
    if w >= 64 && h >= 16 {
        for y in 0..8 {
            for x in 0..8 {
                let top = *img.get_pixel(40 + x, 8 + y);
                if top[3] > 0 {
                    head.put_pixel(x, y, blend_pixel(*head.get_pixel(x, y), top));
                }
            }
        }
    }
    let scaled = imageops::resize(&head, 64, 64, imageops::FilterType::Nearest);
    let bytes = encode_png(&DynamicImage::ImageRgba8(scaled))?;
    Ok(png_bytes_to_data_url(&bytes))
}

fn blend_pixel(dst: image::Rgba<u8>, src: image::Rgba<u8>) -> image::Rgba<u8> {
    let a = src[3] as f32 / 255.0;
    let inv = 1.0 - a;
    image::Rgba([
        (src[0] as f32 * a + dst[0] as f32 * inv).round() as u8,
        (src[1] as f32 * a + dst[1] as f32 * inv).round() as u8,
        (src[2] as f32 * a + dst[2] as f32 * inv).round() as u8,
        255,
    ])
}

fn ensure_microsoft_signed_in(state: &AppState) -> LResult<()> {
    let store = state.store.lock();
    let ok = store
        .active_account_id
        .as_deref()
        .and_then(|id| store.accounts.iter().find(|a| a.id == id))
        .map(|a| {
            a.kind == AccountKind::Microsoft
                && !a.access_token.trim().is_empty()
                && a.access_token != "0"
        })
        .unwrap_or(false);
    if !ok {
        return Err(LauncherError::Message(
            "Sign in with a Microsoft account to customize skins and capes.".to_string(),
        ));
    }
    Ok(())
}

pub fn add_skin_to_library(state: &AppState, name: String, variant: String, file_path: &Path) -> LResult<SkinEntry> {
    ensure_microsoft_signed_in(state)?;
    let meta = fs::metadata(file_path)?;
    if meta.len() as usize > MAX_TEXTURE_BYTES {
        return Err(LauncherError::Message("Skin file is too large (max 5 MB).".to_string()));
    }
    let raw = fs::read(file_path)?;
    let normalized = normalize_skin_bytes(&raw)?;
    let id = Uuid::new_v4().to_string();
    let dir = state.wardrobe_dir().join("skins");
    fs::create_dir_all(&dir)?;
    let dest = dir.join(format!("{id}.png"));
    fs::write(&dest, &normalized)?;
    let avatar = generate_avatar_data_url(&normalized)?;
    let entry = SkinEntry {
        id,
        name: if name.trim().is_empty() {
            "Custom Skin".to_string()
        } else {
            name.trim().to_string()
        },
        variant: if variant == "slim" {
            "slim".to_string()
        } else {
            "classic".to_string()
        },
        file_path: dest.to_string_lossy().to_string(),
        data_url: png_bytes_to_data_url(&normalized),
        avatar_data_url: avatar,
        created_at: Utc::now().timestamp(),
    };
    state.store.lock().skins.push(entry.clone());
    state.save_store()?;
    Ok(entry)
}

pub fn delete_skin_from_library(state: &AppState, skin_id: &str) -> LResult<()> {
    let removed = {
        let mut store = state.store.lock();
        let pos = store.skins.iter().position(|s| s.id == skin_id);
        pos.map(|idx| store.skins.remove(idx))
    };
    if let Some(entry) = removed {
        let _ = fs::remove_file(entry.file_path);
        state.save_store()?;
    }
    Ok(())
}

pub fn add_cape_to_library(state: &AppState, name: String, file_path: &Path) -> LResult<CapeEntry> {
    ensure_microsoft_signed_in(state)?;
    let meta = fs::metadata(file_path)?;
    if meta.len() as usize > MAX_TEXTURE_BYTES {
        return Err(LauncherError::Message("Cape file is too large (max 5 MB).".to_string()));
    }
    let raw = fs::read(file_path)?;
    let img = image::load_from_memory(&raw)?;
    let (w, h) = img.dimensions();
    if w < 16 || h < 16 || w > 2048 || h > 2048 {
        return Err(LauncherError::Message(
            "Invalid cape dimensions. A 64x32 PNG is recommended.".to_string(),
        ));
    }
    let normalized = encode_png(&img)?;
    let id = Uuid::new_v4().to_string();
    let dir = state.wardrobe_dir().join("capes");
    fs::create_dir_all(&dir)?;
    let dest = dir.join(format!("{id}.png"));
    fs::write(&dest, &normalized)?;
    let entry = CapeEntry {
        id,
        name: if name.trim().is_empty() {
            "Custom Cape".to_string()
        } else {
            name.trim().to_string()
        },
        file_path: dest.to_string_lossy().to_string(),
        data_url: png_bytes_to_data_url(&normalized),
        created_at: Utc::now().timestamp(),
    };
    state.store.lock().custom_capes.push(entry.clone());
    state.save_store()?;
    Ok(entry)
}

pub fn delete_cape_from_library(state: &AppState, cape_id: &str) -> LResult<()> {
    let removed = {
        let mut store = state.store.lock();
        let pos = store.custom_capes.iter().position(|c| c.id == cape_id);
        pos.map(|idx| store.custom_capes.remove(idx))
    };
    if let Some(entry) = removed {
        let _ = fs::remove_file(entry.file_path);
        state.save_store()?;
    }
    Ok(())
}

pub async fn apply_skin_for_active(state: &AppState, skin_id: &str, variant: &str) -> LResult<crate::models::Account> {
    let skin = state
        .store
        .lock()
        .skins
        .iter()
        .find(|s| s.id == skin_id)
        .cloned()
        .ok_or_else(|| LauncherError::Message("Skin not found.".to_string()))?;
    let active_id = state
        .store
        .lock()
        .active_account_id
        .clone()
        .ok_or_else(|| LauncherError::Message("No active account selected.".to_string()))?;
    let account = state
        .store
        .lock()
        .accounts
        .iter()
        .find(|a| a.id == active_id)
        .cloned()
        .ok_or_else(|| LauncherError::Message("Account not found.".to_string()))?;

    if account.kind != AccountKind::Microsoft
        || account.access_token.trim().is_empty()
        || account.access_token == "0"
    {
        return Err(LauncherError::Message(
            "Sign in with a Microsoft account to change your Minecraft skin.".to_string(),
        ));
    }

    let v = if variant == "slim" { "slim" } else { "classic" };
    let png_bytes = fs::read(&skin.file_path)?;
    let avatar = generate_avatar_data_url(&png_bytes)?;

    let part = Part::bytes(png_bytes)
        .file_name("skin.png")
        .mime_str("image/png")
        .map_err(|e| LauncherError::Message(e.to_string()))?;
    let form = Form::new().text("variant", v.to_string()).part("file", part);
    let res = state
        .http
        .post("https://api.minecraftservices.com/minecraft/profile/skins")
        .bearer_auth(&account.access_token)
        .multipart(form)
        .send()
        .await?;
    if !res.status().is_success() {
        let status = res.status();
        let text = res.text().await.unwrap_or_default();
        return Err(LauncherError::Message(format!(
            "Mojang skin upload failed ({status}): {text}"
        )));
    }
    let profile: serde_json::Value = res.json().await?;
    let updated = update_account_from_profile(
        state,
        &active_id,
        &profile,
        Some(v.to_string()),
        Some(avatar),
        Some(skin.file_path),
    )?;
    Ok(updated)
}

pub async fn set_active_cape(state: &AppState, cape_id: Option<String>, is_local: bool) -> LResult<crate::models::Account> {
    let active_id = state
        .store
        .lock()
        .active_account_id
        .clone()
        .ok_or_else(|| LauncherError::Message("No active account selected.".to_string()))?;
    let account = state
        .store
        .lock()
        .accounts
        .iter()
        .find(|a| a.id == active_id)
        .cloned()
        .ok_or_else(|| LauncherError::Message("Account not found.".to_string()))?;

    if account.kind != AccountKind::Microsoft
        || account.access_token.trim().is_empty()
        || account.access_token == "0"
    {
        return Err(LauncherError::Message(
            "Sign in with a Microsoft account to change your cape.".to_string(),
        ));
    }

    if is_local {
        let local_path = if let Some(cid) = &cape_id {
            state
                .store
                .lock()
                .custom_capes
                .iter()
                .find(|c| &c.id == cid)
                .map(|c| c.file_path.clone())
        } else {
            None
        };
        let updated = {
            let mut store = state.store.lock();
            let acc = store
                .accounts
                .iter_mut()
                .find(|a| a.id == active_id)
                .ok_or_else(|| LauncherError::Message("Account not found.".to_string()))?;
            acc.local_cape_path = local_path;
            acc.active_cape_id = cape_id;
            acc.clone()
        };
        state.save_store()?;
        return Ok(updated);
    }

    let res = if let Some(cid) = &cape_id {
        state
            .http
            .put("https://api.minecraftservices.com/minecraft/profile/capes/active")
            .bearer_auth(&account.access_token)
            .json(&serde_json::json!({ "capeId": cid }))
            .send()
            .await?
    } else {
        state
            .http
            .delete("https://api.minecraftservices.com/minecraft/profile/capes/active")
            .bearer_auth(&account.access_token)
            .send()
            .await?
    };

    if !res.status().is_success() {
        let status = res.status();
        let text = res.text().await.unwrap_or_default();
        return Err(LauncherError::Message(format!(
            "Cape update failed ({status}): {text}"
        )));
    }
    let profile: serde_json::Value = res.json().await?;
    update_account_from_profile(state, &active_id, &profile, None, None, None)
}

pub fn update_account_from_profile(
    state: &AppState,
    account_id: &str,
    profile: &serde_json::Value,
    variant_override: Option<String>,
    avatar_override: Option<String>,
    local_skin_override: Option<String>,
) -> LResult<crate::models::Account> {
    let mut store = state.store.lock();
    let acc = store
        .accounts
        .iter_mut()
        .find(|a| a.id == account_id)
        .ok_or_else(|| LauncherError::Message("Account not found.".to_string()))?;

    if let Some(name) = profile.get("name").and_then(|v| v.as_str()) {
        acc.username = name.to_string();
    }
    if let Some(skins) = profile.get("skins").and_then(|v| v.as_array()) {
        if let Some(active) = skins
            .iter()
            .find(|s| s.get("state").and_then(|v| v.as_str()) == Some("ACTIVE"))
        {
            acc.skin_url = active.get("url").and_then(|v| v.as_str()).map(|s| s.to_string());
            if let Some(var) = active.get("variant").and_then(|v| v.as_str()) {
                acc.skin_variant = var.to_ascii_lowercase();
            }
        }
    }
    if let Some(capes) = profile.get("capes").and_then(|v| v.as_array()) {
        let mut list = Vec::new();
        let mut active_id = None;
        for c in capes {
            let id = c.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let state_str = c.get("state").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let url = c.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let alias = c.get("alias").and_then(|v| v.as_str()).unwrap_or("Cape").to_string();
            if state_str == "ACTIVE" {
                active_id = Some(id.clone());
            }
            list.push(CapeInfo {
                id,
                state: state_str,
                url,
                alias,
                local: false,
            });
        }
        acc.capes = list;
        acc.active_cape_id = active_id;
    }
    if let Some(v) = variant_override {
        acc.skin_variant = v;
    }
    if let Some(av) = avatar_override {
        acc.avatar_data_url = Some(av);
    }
    if let Some(p) = local_skin_override {
        acc.local_skin_path = Some(p);
    }
    let out = acc.clone();
    drop(store);
    state.save_store()?;
    Ok(out)
}

async fn fetch_remote_texture_bytes(state: &AppState, raw_url: &str) -> LResult<Vec<u8>> {
    // Mojang profile APIs occasionally return http://textures.minecraft.net/...; upgrade to HTTPS.
    let normalized = if let Some(rest) = raw_url.trim().strip_prefix("http://") {
        format!("https://{rest}")
    } else {
        raw_url.trim().to_string()
    };
    let parsed = validate_url_with_hosts(&normalized, ALLOWED_TEXTURE_HOSTS)?;
    let res = state.http.get(parsed).send().await?;
    if !res.status().is_success() {
        return Err(LauncherError::Message(format!(
            "Failed to fetch texture: HTTP {}",
            res.status()
        )));
    }
    if let Some(len) = res.content_length() {
        if len as usize > MAX_TEXTURE_BYTES {
            return Err(LauncherError::Message("Texture image exceeds size limit.".to_string()));
        }
    }
    let mut out = Vec::new();
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk?;
        if out.len().saturating_add(bytes.len()) > MAX_TEXTURE_BYTES {
            return Err(LauncherError::Message("Texture image exceeds size limit.".to_string()));
        }
        out.extend_from_slice(&bytes);
    }
    if image::guess_format(&out).ok() != Some(ImageFormat::Png) {
        return Err(LauncherError::Message("Remote texture is not a valid PNG.".to_string()));
    }
    Ok(out)
}

pub async fn fetch_texture_data_url(state: &AppState, target: &str) -> LResult<String> {
    let trimmed = target.trim();
    if trimmed.starts_with("data:") {
        if !is_safe_image_data_url(trimmed) {
            return Err(LauncherError::Message("Unsupported texture data URL.".to_string()));
        }
        return Ok(trimmed.to_string());
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        let bytes = fetch_remote_texture_bytes(state, trimmed).await?;
        return Ok(png_bytes_to_data_url(&bytes));
    }
    // Restrict local texture reads strictly to canonicalized PNG files inside wardrobe_dir.
    let wardrobe_root = fs::canonicalize(state.wardrobe_dir())
        .map_err(|_| LauncherError::Message("Wardrobe directory not found.".to_string()))?;
    let path = Path::new(trimmed);
    let canon = fs::canonicalize(path)
        .map_err(|_| LauncherError::Message("Texture file not found.".to_string()))?;
    if !canon.starts_with(&wardrobe_root) || !canon.is_file() {
        return Err(LauncherError::Message("Access denied for texture path.".to_string()));
    }
    let meta = fs::metadata(&canon)?;
    if meta.len() as usize > MAX_TEXTURE_BYTES {
        return Err(LauncherError::Message("Texture file exceeds size limit.".to_string()));
    }
    let bytes = fs::read(&canon)?;
    if image::guess_format(&bytes).ok() != Some(ImageFormat::Png) {
        return Err(LauncherError::Message("Texture file is not a valid PNG.".to_string()));
    }
    Ok(png_bytes_to_data_url(&bytes))
}

pub async fn refresh_remote_avatar(state: &AppState, url: &str) -> LResult<String> {
    let bytes = fetch_remote_texture_bytes(state, url).await?;
    generate_avatar_data_url(&bytes)
}
