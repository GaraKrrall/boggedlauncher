use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn extract_key_from_dotenv(path: &Path, keys: &[&str]) -> Option<String> {
    let content = fs::read_to_string(path).ok()?;
    for line in content.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim();
            if keys.iter().any(|target| *target == key) {
                let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                if !val.is_empty() {
                    return Some(val);
                }
            }
        }
    }
    None
}

fn resolve_ms_client_id(manifest_dir: &Path) -> Option<String> {
    let keys = ["MS_CLIENT_ID", "BOGGED_MS_CLIENT_ID"];
    for k in keys {
        println!("cargo:rerun-if-env-changed={k}");
        if let Ok(v) = env::var(k) {
            let t = v.trim().trim_matches('"').trim_matches('\'').to_string();
            if !t.is_empty() {
                return Some(t);
            }
        }
    }

    let mut candidates: Vec<PathBuf> = vec![manifest_dir.join(".env")];
    if let Some(p1) = manifest_dir.parent() {
        candidates.push(p1.join(".env"));
        if let Some(p2) = p1.parent() {
            candidates.push(p2.join(".env"));
        }
    }

    for path in &candidates {
        println!("cargo:rerun-if-changed={}", path.display());
    }
    for path in &candidates {
        if let Some(val) = extract_key_from_dotenv(path, &keys) {
            return Some(val);
        }
    }
    None
}

fn format_byte_slice(bytes: &[u8]) -> String {
    let parts: Vec<String> = bytes.iter().map(|b| format!("0x{b:02x}")).collect();
    format!("&[{}]", parts.join(", "))
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap_or_else(|_| ".".into()));
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR not set"));
    let client_id = resolve_ms_client_id(&manifest_dir).unwrap_or_default();

    // Deterministic per-value XOR mask so the Client ID is not stored as plaintext in the binary.
    let raw = client_id.as_bytes();
    let mut seed: u64 = 0x9e37_79b9_7f4a_7c15 ^ (raw.len() as u64).wrapping_mul(0x517c_c1b7_2722_0a95);
    for &b in raw {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(b as u64 ^ 0xa5);
    }

    let mut mask = Vec::with_capacity(raw.len());
    let mut encoded = Vec::with_capacity(raw.len());
    let mut x = seed;
    for (i, &b) in raw.iter().enumerate() {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        let m = ((x >> ((i % 7) * 8)) as u8) ^ 0x5a;
        mask.push(m);
        encoded.push(b ^ m);
    }

    let generated = format!(
        "const EMBEDDED_MS_CID_DATA: &[u8] = {};\n\
         const EMBEDDED_MS_CID_MASK: &[u8] = {};\n\
         pub fn embedded_ms_client_id() -> Option<String> {{\n\
             if EMBEDDED_MS_CID_DATA.is_empty() {{ return None; }}\n\
             let bytes: Vec<u8> = EMBEDDED_MS_CID_DATA\n\
                 .iter()\n\
                 .zip(EMBEDDED_MS_CID_MASK.iter())\n\
                 .map(|(&d, &m)| d ^ m)\n\
                 .collect();\n\
             String::from_utf8(bytes).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())\n\
         }}\n",
        format_byte_slice(&encoded),
        format_byte_slice(&mask),
    );

    fs::write(out_dir.join("embedded_env.rs"), generated).expect("failed to write embedded_env.rs");

    tauri_build::build()
}
