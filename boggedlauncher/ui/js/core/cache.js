const DB_NAME = "bogged_launcher_cache";
const DB_VERSION = 1;
const STORE_NAME = "kv";
const META_KEY = "mod_meta_v2";
const LEGACY_LS_KEY = "bogged_mod_meta_v1";
const MAX_ENTRIES = 4000;
const MISS_TTL_MS = 1000 * 60 * 60 * 24 * 7;

let dbPromise = null;
let flushTimer = null;

function openDb() {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key, val) {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(val, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function pruneCacheInPlace(cache) {
  const now = Date.now();
  const keys = Object.keys(cache);
  for (const k of keys) {
    const v = cache[k];
    if (!v || typeof v !== "object") {
      delete cache[k];
      continue;
    }
    if (!v.ts) v.ts = now;
    if (v.miss && now - v.ts > MISS_TTL_MS) {
      delete cache[k];
    }
  }
  const remaining = Object.keys(cache);
  if (remaining.length <= MAX_ENTRIES) return;
  remaining.sort((a, b) => {
    const am = cache[a]?.miss ? 0 : 1;
    const bm = cache[b]?.miss ? 0 : 1;
    if (am !== bm) return am - bm;
    return (cache[a]?.ts || 0) - (cache[b]?.ts || 0);
  });
  const dropCount = remaining.length - Math.floor(MAX_ENTRIES * 0.85);
  for (let i = 0; i < dropCount; i++) {
    delete cache[remaining[i]];
  }
}

function saveToLocalStorageWithEviction(cache) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      localStorage.setItem(LEGACY_LS_KEY, JSON.stringify(cache));
      return;
    } catch {
      const keys = Object.keys(cache).sort((a, b) => (cache[a]?.ts || 0) - (cache[b]?.ts || 0));
      const drop = Math.max(50, Math.floor(keys.length * 0.35));
      for (let i = 0; i < drop && i < keys.length; i++) {
        delete cache[keys[i]];
      }
      if (keys.length === 0) return;
    }
  }
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function copySafeEntries(target, source) {
  for (const [k, v] of Object.entries(source)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    if (v && typeof v === "object") {
      target[k] = v;
    }
  }
}

function toPlainCache(cache) {
  const plain = {};
  for (const k of Object.keys(cache)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    plain[k] = cache[k];
  }
  return plain;
}

export async function loadModMetaCache(targetCache) {
  const stored = await idbGet(META_KEY);
  if (stored && typeof stored === "object") {
    copySafeEntries(targetCache, stored);
    pruneCacheInPlace(targetCache);
    return;
  }
  try {
    const raw = localStorage.getItem(LEGACY_LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        copySafeEntries(targetCache, parsed);
        pruneCacheInPlace(targetCache);
        const migrated = await idbSet(META_KEY, toPlainCache(targetCache));
        if (migrated) localStorage.removeItem(LEGACY_LS_KEY);
      }
    }
  } catch { /* ignore corrupt legacy storage */ }
}

export function scheduleSaveModMetaCache(cache) {
  const now = Date.now();
  for (const v of Object.values(cache)) {
    if (v && typeof v === "object" && !v.ts) v.ts = now;
  }
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(async () => {
    flushTimer = null;
    pruneCacheInPlace(cache);
    const plain = toPlainCache(cache);
    const ok = await idbSet(META_KEY, plain);
    if (!ok) {
      saveToLocalStorageWithEviction(cache);
    }
  }, 300);
}
