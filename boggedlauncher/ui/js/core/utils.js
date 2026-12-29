import { invoke } from "../api.js";
import { tr } from "../i18n.js";
import { ICONS, loaderIcon } from "../icons.js";
import { getEffectiveAccent } from "../settings.js";
import { appState, activeAccount, appActions } from "./state.js";
import { openModalSimple, closeModal } from "./modal.js";

export function t(key, vars = null) {
  return tr(appState.settings?.language || "tr", key, vars);
}

export function applyDocumentI18n() {
  const lang = appState.settings?.language === "en" ? "en" : "tr";
  document.documentElement.lang = lang;
  const setTitle = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    const val = t(key);
    el.title = val;
    el.setAttribute("aria-label", val);
  };
  setTitle("btn-win-min", "winMin");
  setTitle("btn-win-max", "winMax");
  setTitle("btn-win-close", "winClose");
  setTitle("btn-win-changelog", "changelogBtn");
  const clLbl = document.querySelector("#btn-win-changelog .titlebar-action-lbl");
  if (clLbl) clLbl.textContent = t("changelogBtn");
}

export function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isSafeExternalUrl(raw) {
  const s = String(raw ?? "").trim();
  if (!s || /[\s"'<>\\\u0000-\u001f]/.test(s)) return false;
  try {
    const u = new URL(s);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function safeImgUrl(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(s)) {
    return s;
  }
  if (/^assets\/[A-Za-z0-9._/-]+\.(?:png|jpe?g|webp|svg)$/i.test(s) && !s.includes("..")) {
    return s;
  }
  if (/[\s"'<>\\\u0000-\u001f]/.test(s)) return "";
  try {
    const u = new URL(s);
    if (u.protocol === "https:" && !u.username && !u.password) {
      return u.href;
    }
  } catch {
    return "";
  }
  return "";
}

export function fmtSize(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function fmtDate(input) {
  if (!input) return "-";
  const d = typeof input === "number" ? new Date(input * 1000) : new Date(input);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString(appState.settings?.language === "en" ? "en-US" : "tr-TR", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

export function fmtPlayTime(secs) {
  if (!secs || secs < 60) return t("lessThanMin");
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h === 0) return t("playTimeM", { m });
  return t("playTimeHm", { h, m });
}

export function fmtCountCompact(num) {
  const n = Number(num) || 0;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 2 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString(appState.settings?.language === "en" ? "en-US" : "tr-TR");
}

export function fmtCountInt(num) {
  const n = Number(num) || 0;
  return n.toLocaleString(appState.settings?.language === "en" ? "en-US" : "tr-TR");
}

export function fmtRelativeTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return t("timeJustNow");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t("timeMinutesAgo", { n: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return t("timeHoursAgo", { n: diffHr });
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return t("timeDaysAgo", { n: diffDay });
  const diffWk = Math.floor(diffDay / 7);
  if (diffWk < 10) return t("timeWeeksAgo", { n: diffWk });
  const diffMo = Math.floor(diffDay / 30);
  if (diffMo < 24) return t("timeMonthsAgo", { n: diffMo });
  return t("timeYearsAgo", { n: Math.floor(diffDay / 365) });
}

export function toast(msg, kind = "info") {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

export async function safeCopy(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg, "success");
  } catch {
    toast(t("clipboardFailed"), "error");
  }
}

export function applyAccent() {
  const theme = appState.tab === "settings"
    ? getEffectiveAccent(appState.settings)
    : (appState.settings?.accentTheme === "indigo" ? "indigo" : "blue");
  document.body.setAttribute("data-accent", theme);
}

export function instanceIconHtml(inst) {
  const safeIcon = safeImgUrl(inst?.customIconPath);
  if (safeIcon) {
    return `<img class="inst-custom-img" src="${esc(safeIcon)}" alt="${esc(inst.name)}">`;
  }
  return loaderIcon(inst?.loader);
}

export async function openExternalUrl(url) {
  if (!isSafeExternalUrl(url)) return;
  try {
    await invoke("open_external_url", { url: String(url).trim() });
  } catch (err) {
    console.error("[openExternalUrl]", err);
    toast(String(err), "error");
  }
}

export async function openInstanceFolder(instanceId, subfolder = null) {
  if (!instanceId) return;
  try {
    await invoke("open_instance_folder", { instanceId, subfolder });
  } catch (err) {
    console.error("[openInstanceFolder]", err);
    toast(String(err), "error");
  }
}

export function isMicrosoftSignedIn() {
  const acc = activeAccount();
  return Boolean(acc && acc.kind === "microsoft");
}

export function requireMicrosoftAccount(reasonText) {
  if (isMicrosoftSignedIn()) return true;
  openModalSimple(`
    <div style="padding:22px;">
      <div class="card-head" style="margin-bottom:10px;">
        <span class="card-title" style="font-size:17px;font-weight:800;">${esc(t("msRequiredTitle"))}</span>
        <button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button>
      </div>
      <p class="card-sub" style="white-space:normal;line-height:1.55;margin-bottom:18px;color:var(--text-soft);">
        ${esc(reasonText || t("msRequiredPlay"))}
      </p>
      <div class="toolbar" style="justify-content:flex-end;">
        <button type="button" class="btn" id="modal-cancel-btn">${esc(t("notNow"))}</button>
        <button type="button" class="btn-ms" id="btn-ms-guard-login" style="height:36px;padding:0 16px;">${ICONS.microsoft}<span>${esc(t("signInMs"))}</span></button>
      </div>
    </div>
  `, 460);
  document.getElementById("btn-ms-guard-login")?.addEventListener("click", () => {
    closeModal();
    appActions.openLoginScreen();
  });
  return false;
}
