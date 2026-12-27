import { invoke, listen } from "./api.js";
import { ICONS, loaderIcon } from "./icons.js";
import { tr } from "./i18n.js";
import { buildHeroSvg } from "./hero.js";
import { SkinViewer3D, createDefaultSkinDataUrl, createBoggedCapeDataUrl } from "./skin3d.js";
import { renderMarkdown } from "./markdown.js";
import {
  renderSettingsPage as renderSettingsView,
  bindSettingsEvents as bindSettingsViewEvents,
  resetSettingsDraft,
  disposeSettingsEvents,
  getEffectiveAccent,
  hasUnsavedChanges,
  highlightUnsavedBar
} from "./settings.js";

const state = {
  settings: null,
  store: null,
  system: null,
  running: new Set(),
  launching: new Set(),
  stopping: new Set(),
  progress: {},
  logs: {},
  tab: "home",
  subtab: "mods",
  homeFilter: { query: "", sort: "name", loader: "all" },
  showLogin: false,
  loginMode: "main",
  deviceCode: null,
  accountMenuOpen: false,
  mcVersions: [],
  versionsLoaded: false,
  versionsFilter: { query: "", snapshots: false, old: false },
  javaRuntimes: [],
  installedMods: [],
  modMetaCache: (() => {
    try { return JSON.parse(localStorage.getItem("bogged_mod_meta_v1") || "{}"); }
    catch { return {}; }
  })(),
  worlds: [],
  packs: [],
  screenshots: [],
  allScreenshots: [],
  ssLoaded: false,
  ssFilter: { query: "", sort: "date", group: "date", collapsed: {} },
  syncStatus: null,
  sharedOptionsText: "",
  instanceOptionsText: "",
  modSearch: { query: "", results: null, offset: 0, index: "relevance", loading: false, targetId: null },
  packSearch: { query: "", results: null, offset: 0, index: "relevance", loading: false },
  mr: {
    projectType: "mod",
    query: "",
    index: "relevance",
    limit: 20,
    offset: 0,
    results: null,
    loading: false,
    targetId: null,
    hideInstalled: false,
    selectedVersion: "",
    selectedLoader: "",
    selectedCategories: [],
    selectedEnvs: [],
    contentQuery: "",
    versionSearch: "",
    versionFilterManual: false,
    loaderFilterManual: false,
    openSections: { version: false, loader: false, category: true, content: true, env: true },
    detail: null,
    detailTab: "description",
    detailLoading: false,
    detailError: null,
    detailVersions: [],
    detailTeam: [],
    detailHit: null
  },
  releases: [],
  updateInfo: null,
  updateProgress: null,
  updateDownloading: false,
  updateReadyToApply: false,
  ic: { query: "", sort: "name", filter: "all", packTab: "all", visibleCount: 100 },
  consoleFilter: { level: "ALL", query: "", autoScroll: true },
  skinViewer: null,
  selectedSkinId: null,
  previewSkinUrl: null,
  previewCapeUrl: null,
  previewSlim: false,
  viewerWalk: true,
  viewerOuter: true
};

function t(key, vars = null) {
  return tr(state.settings?.language || "tr", key, vars);
}

// First-party recommendations stay pinned above Discover search results.
const PINNED_SLUGS = Object.freeze(["structures-mod", "structures-pluss"]);
const PINNED_SLUG_SET = new Set(PINNED_SLUGS);

function applyDocumentI18n() {
  const lang = state.settings?.language === "en" ? "en" : "tr";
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
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtSize(bytes) {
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

function fmtDate(input) {
  if (!input) return "-";
  const d = typeof input === "number" ? new Date(input * 1000) : new Date(input);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString(state.settings?.language === "en" ? "en-US" : "tr-TR", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function fmtPlayTime(secs) {
  if (!secs || secs < 60) return t("lessThanMin");
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h === 0) return t("playTimeM", { m });
  return t("playTimeHm", { h, m });
}

function toast(msg, kind = "info") {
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

function activeAccount() {
  const id = state.store?.activeAccountId;
  return state.store?.accounts?.find((a) => a.id === id) || null;
}

function activeInstance() {
  const id = state.store?.activeInstanceId;
  return state.store?.instances?.find((i) => i.id === id) || state.store?.instances?.[0] || null;
}

function disposeSkinViewer() {
  if (state.skinViewer) {
    state.skinViewer.dispose();
    state.skinViewer = null;
  }
}

function initTitlebar() {
  const minBtn = document.getElementById("btn-win-min");
  const maxBtn = document.getElementById("btn-win-max");
  const closeBtn = document.getElementById("btn-win-close");
  minBtn.innerHTML = ICONS.min;
  maxBtn.innerHTML = ICONS.max;
  closeBtn.innerHTML = ICONS.close;
  minBtn.addEventListener("click", () => invoke("win_minimize"));
  maxBtn.addEventListener("click", () => invoke("win_toggle_maximize"));
  closeBtn.addEventListener("click", () => invoke("win_close"));
}

async function initListeners() {
  await listen("launch-progress", (e) => {
    const p = e.payload;
    if (!p?.instanceId) return;
    state.progress[p.instanceId] = p;
    syncSidebarInstanceState(p.instanceId);
    const inst = activeInstance();
    if (inst && inst.id === p.instanceId && state.tab === "instance") {
      updateProgressDom(p);
      syncPlayButtonDom(p.instanceId);
    }
  });

  await listen("game-log", (e) => {
    const ev = e.payload;
    const formatted = `[${ev.timestamp}] [${ev.level}] ${ev.line}`;
    if (!state.logs[ev.instanceId]) state.logs[ev.instanceId] = [];
    state.logs[ev.instanceId].push(formatted);
    if (state.logs[ev.instanceId].length > 2500) {
      state.logs[ev.instanceId].splice(0, 500);
    }
    const inst = activeInstance();
    if (inst && inst.id === ev.instanceId && state.tab === "instance") {
      appendLogLineDom(ev.level, formatted);
    }
  });

  await listen("instance-started", (e) => {
    const id = e.payload?.instanceId;
    if (!id) return;
    state.launching.delete(id);
    state.stopping.delete(id);
    state.running.add(id);
    delete state.progress[id];
    syncSidebarInstanceState(id);
    if (activeInstance()?.id === id && state.tab === "instance") {
      document.getElementById("live-progress-strip")?.classList.add("hidden");
      syncPlayButtonDom(id);
    }
  });

  await listen("instance-stopped", (e) => {
    const id = e.payload?.instanceId;
    if (!id) return;
    state.running.delete(id);
    state.launching.delete(id);
    state.stopping.delete(id);
    delete state.progress[id];
    syncSidebarInstanceState(id);
    if (activeInstance()?.id === id && state.tab === "instance") {
      document.getElementById("live-progress-strip")?.classList.add("hidden");
      syncPlayButtonDom(id);
    }
  });

  await listen("launch-error", (e) => {
    const id = e.payload?.instanceId;
    if (id) {
      state.launching.delete(id);
      state.stopping.delete(id);
      delete state.progress[id];
      syncSidebarInstanceState(id);
      if (activeInstance()?.id === id && state.tab === "instance") {
        document.getElementById("live-progress-strip")?.classList.add("hidden");
        syncPlayButtonDom(id);
      }
    }
    toast(e.payload?.error || t("launchFailed"), "error");
  });

  await listen("update-progress", (e) => {
    state.updateProgress = e.payload;
    const bar = document.getElementById("settings-update-bar");
    const wrap = document.getElementById("settings-update-wrap");
    if (bar && wrap) {
      wrap.classList.remove("hidden");
      bar.style.width = `${Math.round(e.payload?.percent || 0)}%`;
    }
  });

  await listen("kernel-panic", (e) => {
    const p = e.payload || {};
    showKernelPanic(p.code || "ERR_KERNEL_PANIC", p.message || "VFS: Unable to mount root fs on unknown-block(0,0)", p.source || "runtime");
  });

  window.addEventListener("error", (e) => {
    showKernelPanic("ERR_UNCAUGHT_EXCEPTION", e.message || String(e.error || "Unknown script error"), `${e.filename || "ui"}:${e.lineno || 0}`);
  });

  window.addEventListener("unhandledrejection", (e) => {
    const reason = e.reason?.stack || e.reason?.message || String(e.reason || "Unhandled promise rejection");
    showKernelPanic("ERR_UNHANDLED_REJECTION", String(reason).slice(0, 320), "promise");
  });

  window.addEventListener("click", (e) => {
    if (!e.target.closest(".account-zone") && state.accountMenuOpen) {
      state.accountMenuOpen = false;
      document.querySelector(".account-dropdown")?.remove();
    }
    const ctx = document.querySelector(".context-menu");
    if (ctx && !e.target.closest(".context-menu") && !e.target.closest("[data-ctx-btn]")) {
      ctx.remove();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.altKey && e.shiftKey && (e.key.toLowerCase() === "k" || e.key === "F12")) {
      e.preventDefault();
      invoke("open_dev_console").catch(() => { });
      return;
    }
    if (e.key === "Escape") {
      if (!document.getElementById("modal-root")?.classList.contains("hidden")) {
        closeModal();
      } else {
        document.querySelector(".context-menu")?.remove();
        if (state.accountMenuOpen) {
          state.accountMenuOpen = false;
          document.querySelector(".account-dropdown")?.remove();
        }
      }
    }
  });
}

function updateProgressDom(p) {
  const fill = document.getElementById("play-progress-fill");
  const playLabel = document.getElementById("play-btn-label");
  const btn = document.getElementById("btn-play-inst");
  const pct = Math.min(100, Math.max(0, Math.round(p.percent || 0)));
  if (btn) {
    btn.classList.add("is-busy");
    btn.disabled = true;
  }
  if (fill) fill.style.width = `${pct}%`;
  if (playLabel) {
    const labelText = p.label ? p.label : t("preparing");
    playLabel.textContent = pct > 0 ? `${labelText} (${pct}%)` : labelText;
  }
}

function appendLogLineDom(level, text) {
  const boxes = document.querySelectorAll(".js-live-log");
  boxes.forEach((box) => {
    const fLevel = box.dataset.filterLevel || "ALL";
    const fQuery = (box.dataset.filterQuery || "").toLowerCase();
    if (fLevel !== "ALL" && level !== fLevel) return;
    if (fQuery && !text.toLowerCase().includes(fQuery)) return;
    const div = document.createElement("div");
    div.className = `log-line ${level}`;
    div.textContent = text;
    box.appendChild(div);
    if (box.dataset.autoscroll !== "false") {
      box.scrollTop = box.scrollHeight;
    }
  });
  const counter = document.getElementById("log-line-count");
  const inst = activeInstance();
  if (counter && inst) {
    counter.textContent = `${(state.logs[inst.id] || []).length} ${t("lines")}`;
  }
}

function render() {
  disposeSkinViewer();
  disposeSettingsEvents();
  applyAccent();
  applyDocumentI18n();
  const root = document.getElementById("app");
  if (!state.settings || !state.store) return;

  if (state.showLogin || state.store.accounts.length === 0) {
    root.innerHTML = renderLoginView();
    bindLoginEvents();
    return;
  }

  root.innerHTML = `
    <div class="shell">
      ${renderSidebar()}
      <div class="main-area">
        <div id="content-scroll" class="content-scroll">
          ${renderActivePage()}
        </div>
      </div>
    </div>
  `;
  bindShellEvents();
  bindActivePageEvents();
}

function renderLoginView() {
  const hasAccounts = state.store.accounts.length > 0;
  let inner = "";
  if (state.loginMode === "ms-device" && state.deviceCode) {
    inner = `
      <div class="device-code-box">
        <div class="login-eyebrow">${esc(state.deviceCode.verificationUri)}</div>
        <div class="device-code">${esc(state.deviceCode.userCode)}</div>
        <div class="login-actions" style="justify-content:center;">
          <button id="btn-copy-code" class="btn btn-primary">${ICONS.copy}<span>${t("copyCode")}</span></button>
          <button id="btn-open-ms-uri" class="btn">${ICONS.share}<span>${t("openInBrowser")}</span></button>
        </div>
        <div style="margin-top:12px;font-size:12px;color:var(--text-muted);">${t("waitingBrowser")}</div>
      </div>
      <div style="margin-top:16px;text-align:center;">
        <button id="btn-cancel-ms" class="btn-text-muted">${t("cancel")}</button>
      </div>
    `;
  } else if (state.loginMode === "offline") {
    inner = `
      <form id="offline-login-form" class="offline-form">
        <label class="field-label">${t("offlineUserLabel")}</label>
        <input id="offline-username" class="input" maxlength="16" placeholder="${esc(t("offlineUsernamePlaceholder"))}" autocomplete="off" required>
        <div class="login-actions" style="margin-top:6px;">
          <button type="submit" class="btn btn-primary">${t("enterGame")}</button>
          <button type="button" id="btn-login-back" class="btn-text-muted">${t("cancel")}</button>
        </div>
      </form>
    `;
  } else {
    inner = `
      <div class="login-actions">
        <button id="btn-login-ms" class="btn-ms">${ICONS.microsoft}<span>${t("signInMs")}</span></button>
        <button id="btn-login-offline" class="btn-text-muted">${t("signInOffline")}</button>
        ${hasAccounts ? `<button id="btn-login-close" class="btn-text-muted">${t("notNow")}</button>` : ""}
      </div>
    `;
  }

  return `
    <div class="login-screen">
      <div class="login-card">
        <div class="login-brand">
          <img src="assets/bogged-logo-dark.png" alt="Bogged Studios">
        </div>
        <div class="login-eyebrow">Bogged Launcher</div>
        <h1 class="login-title">${t("signInTitle")}</h1>
        <p class="login-desc">${t("signInSub")}</p>
        ${inner}
      </div>
    </div>
  `;
}

function bindLoginEvents() {
  document.getElementById("btn-login-ms")?.addEventListener("click", async () => {
    try {
      const dc = await invoke("start_ms_login");
      state.deviceCode = dc;
      state.loginMode = "ms-device";
      render();
      try {
        const acc = await invoke("poll_ms_login", {
          deviceCode: dc.deviceCode,
          interval: dc.interval,
          expiresIn: dc.expiresIn
        });
        await refreshBootstrap();
        state.showLogin = false;
        state.loginMode = "main";
        state.deviceCode = null;
        toast(t("signedInAs", { name: acc.username }), "success");
        render();
      } catch (pollErr) {
        if (state.loginMode === "ms-device") {
          toast(String(pollErr), "error");
          state.loginMode = "main";
          state.deviceCode = null;
          render();
        }
      }
    } catch (err) {
      toast(String(err), "error");
    }
  });

  document.getElementById("btn-copy-code")?.addEventListener("click", () => {
    if (state.deviceCode) {
      navigator.clipboard.writeText(state.deviceCode.userCode);
      toast(t("codeCopied"), "success");
    }
  });

  document.getElementById("btn-open-ms-uri")?.addEventListener("click", () => {
    if (state.deviceCode) {
      invoke("open_external_url", { url: state.deviceCode.verificationUri });
    }
  });

  document.getElementById("btn-cancel-ms")?.addEventListener("click", () => {
    invoke("cancel_ms_login");
    state.loginMode = "main";
    state.deviceCode = null;
    render();
  });

  document.getElementById("btn-login-offline")?.addEventListener("click", () => {
    state.loginMode = "offline";
    render();
    document.getElementById("offline-username")?.focus();
  });

  document.getElementById("btn-login-back")?.addEventListener("click", () => {
    state.loginMode = "main";
    render();
  });

  document.getElementById("btn-login-close")?.addEventListener("click", () => {
    state.showLogin = false;
    state.loginMode = "main";
    render();
  });

  document.getElementById("offline-login-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const username = document.getElementById("offline-username").value;
    try {
      const acc = await invoke("login_offline", { username });
      await refreshBootstrap();
      state.showLogin = false;
      state.loginMode = "main";
      toast(t("offlineReady", { name: acc.username }), "success");
      render();
    } catch (err) {
      toast(String(err), "error");
    }
  });
}

function instanceIconHtml(inst) {
  if (inst?.customIconPath) {
    return `<img class="inst-custom-img" src="${esc(inst.customIconPath)}" alt="${esc(inst.name || "")}">`;
  }
  return loaderIcon(inst?.loader);
}

function renderSidebar() {
  const active = activeInstance();
  const acc = activeAccount();
  const hasUpd = state.updateInfo?.updateAvailable;
  const readyApply = state.updateReadyToApply;
  const instancesHtml = state.store.instances.map((inst) => {
    const isActive = active && active.id === inst.id && state.tab === "instance";
    return `
      <div class="rail-inst ${isActive ? "active" : ""}" data-select-inst="${esc(inst.id)}" data-ctx-inst="${esc(inst.id)}" title="${esc(inst.name)} · ${esc(inst.minecraftVersion)}">
        ${instanceIconHtml(inst)}
      </div>
    `;
  }).join("");

  const avatarHtml = acc?.avatarDataUrl
    ? `<img src="${esc(acc.avatarDataUrl)}" alt="${esc(acc.username)}">`
    : ICONS.user;

  return `
    <aside class="sidebar">
      <button type="button" class="rail-play-btn ${state.tab === "home" ? "active" : ""}" data-nav="home" title="${t("navHomeTooltip")}">${ICONS.playOutline}</button>

      <div class="rail-nav-group">
        <button type="button" class="rail-btn ${state.tab === "discover" ? "active" : ""}" data-nav="discover" title="${t("navDiscover")}">${ICONS.compass}</button>
        <button type="button" class="rail-btn ${state.tab === "wardrobe" ? "active" : ""}" data-nav="wardrobe" title="${t("navWardrobe")}">${ICONS.shirt}</button>
        <button type="button" class="rail-btn ${state.tab === "screenshots" ? "active" : ""}" data-nav="screenshots" title="${t("navScreenshots")}">${ICONS.image}</button>
      </div>

      <div class="rail-sep"></div>

      <div class="rail-instances">${instancesHtml}</div>

      <button type="button" id="btn-rail-account" class="rail-btn rail-account-btn" title="${esc(acc?.username || "Player")} · ${acc?.kind === "microsoft" ? t("msAccount") : t("offlineAccount")}">${avatarHtml}</button>

      <div class="rail-sep"></div>

      <button type="button" id="btn-sidebar-new" class="rail-btn" title="${t("newInstance")}">${ICONS.plus}</button>

      <div class="rail-footer account-zone">
        ${readyApply ? `
          <button type="button" id="btn-rail-restart-update" class="rail-btn rail-restart-btn" title="${esc(t("restartToUpdate", { ver: state.updateInfo?.latestVersion || "" }))}">${ICONS.sync}</button>
        ` : ""}
        <button type="button" id="btn-sidebar-import" class="rail-btn" title="${t("importModpack")}">${ICONS.download}</button>
        <button type="button" class="rail-btn ${state.tab === "settings" ? "active" : ""}" data-nav="settings" title="${t("navSettings")}">
          ${ICONS.settings}
          ${(hasUpd && !readyApply) ? `<span class="rail-update-dot"></span>` : ""}
        </button>
      </div>
    </aside>
  `;
}

function renderTopbar() {
  const acc = activeAccount();
  const navItems = [
    ["home", t("navHome")],
    ["discover", t("navDiscover")],
    ["wardrobe", t("navWardrobe")],
    ["versions", t("navVersions")],
    ["settings", t("navSettings")]
  ];

  const avatarHtml = acc?.avatarDataUrl
    ? `<img src="${esc(acc.avatarDataUrl)}" alt="">`
    : ICONS.user;

  return `
    <header class="topbar">
      <nav class="nav-pills">
        ${navItems.map(([id, label]) => `
          <button type="button" class="nav-pill ${state.tab === id ? "active" : ""}" data-nav="${id}">${label}</button>
        `).join("")}
      </nav>
      <div class="topbar-right account-zone">
        <button type="button" id="btn-account-pill" class="account-pill">
          <div class="account-avatar">${avatarHtml}</div>
          <div class="account-info">
            <div class="account-name">${esc(acc?.username || "Player")}</div>
            <div class="account-kind">${acc?.kind === "microsoft" ? t("msAccount") : t("offlineAccount")}</div>
          </div>
          ${ICONS.chevronDown}
        </button>
        <button type="button" id="btn-top-settings" class="icon-btn-sm" title="${t("navSettings")}">${ICONS.sliders}</button>
      </div>
    </header>
  `;
}

function renderAccountDropdown() {
  const existing = document.querySelector(".account-dropdown");
  if (existing) {
    existing.remove();
    return;
  }
  const zone = document.querySelector(".account-zone");
  if (!zone) return;
  const active = activeAccount();
  const dd = document.createElement("div");
  dd.className = "dropdown account-dropdown rail-dropdown";
  dd.innerHTML = `
    ${state.store.accounts.map((a) => `
      <button class="dropdown-item" data-switch-acc="${esc(a.id)}">
        <span style="width:8px;height:8px;border-radius:50%;background:${a.id === active?.id ? "var(--green)" : "transparent"};border:1px solid var(--border-strong);"></span>
        <span style="flex:1;font-weight:${a.id === active?.id ? "700" : "500"};">${esc(a.username)}</span>
        <span style="font-size:10px;color:var(--text-muted);">${a.kind === "microsoft" ? "MS" : "OFF"}</span>
      </button>
    `).join("")}
    <div class="dropdown-sep"></div>
    <button class="dropdown-item" id="dd-add-account">${ICONS.plus}<span>${t("addAccount")}</span></button>
    ${active?.kind === "microsoft" ? `<button class="dropdown-item" id="dd-refresh-account">${ICONS.sync}<span>${t("refreshToken")}</span></button>` : ""}
    ${active ? `<button class="dropdown-item danger" id="dd-remove-account">${ICONS.trash}<span>${t("signOut")}</span></button>` : ""}
  `;
  zone.appendChild(dd);

  dd.querySelectorAll("[data-switch-acc]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await invoke("select_account", { accountId: btn.dataset.switchAcc });
        await refreshBootstrap();
        state.accountMenuOpen = false;
        render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  dd.querySelector("#dd-add-account")?.addEventListener("click", () => {
    state.accountMenuOpen = false;
    state.showLogin = true;
    state.loginMode = "main";
    render();
  });

  dd.querySelector("#dd-refresh-account")?.addEventListener("click", async () => {
    try {
      await invoke("refresh_account", { accountId: active.id });
      await refreshBootstrap();
      toast(t("sessionRefreshed"), "success");
      render();
    } catch (err) {
      toast(String(err), "error");
    }
  });

  dd.querySelector("#dd-remove-account")?.addEventListener("click", async () => {
    try {
      await invoke("remove_account", { accountId: active.id });
      await refreshBootstrap();
      state.accountMenuOpen = false;
      render();
    } catch (err) {
      toast(String(err), "error");
    }
  });
}

function renderActivePage() {
  switch (state.tab) {
    case "home": return renderHomeGridPage();
    case "instance": return renderInstancePage();
    case "discover":
    case "mods":
    case "packs":
      return state.mr.detailHit ? renderProjectDetailPage() : renderModrinthPage();
    case "wardrobe": return renderWardrobePage();
    case "screenshots": return renderScreenshotsPage();
    case "versions": return renderVersionsPage();
    case "settings": return renderSettingsPage();
    default: return renderHomeGridPage();
  }
}

function getFilteredHomeInstances() {
  const f = state.homeFilter;
  const q = (f.query || "").trim().toLowerCase();
  const list = (state.store?.instances || []).filter((inst) => {
    if (f.loader !== "all" && inst.loader !== f.loader) return false;
    if (q && !`${inst.name} ${inst.loader} ${inst.minecraftVersion}`.toLowerCase().includes(q)) return false;
    return true;
  });
  if (f.sort === "lastPlayed") list.sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
  else if (f.sort === "playTime") list.sort((a, b) => (b.playTimeSecs || 0) - (a.playTimeSecs || 0));
  else if (f.sort === "version") list.sort((a, b) => String(b.minecraftVersion).localeCompare(String(a.minecraftVersion)));
  else list.sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

function renderHomeInstancesCards(list) {
  if (list.length === 0) {
    return `<div class="empty-state" style="grid-column:1 / -1;padding:48px 16px;">${t("noInstances")}</div>`;
  }
  return list.map((inst) => {
    const loaderLabel = inst.loader === "vanilla" ? "Vanilla" : inst.loader.charAt(0).toUpperCase() + inst.loader.slice(1);
    return `
      <button type="button" class="home-inst-card" data-home-open-inst="${esc(inst.id)}">
        <div class="home-inst-thumb">
          ${instanceIconHtml(inst)}
        </div>
        <div class="home-inst-name">${esc(inst.name)}</div>
        <div class="home-inst-sub">${esc(loaderLabel)} ${esc(inst.minecraftVersion)}</div>
      </button>
    `;
  }).join("");
}

function renderHomeGridPage() {
  const all = state.store?.instances || [];
  if (all.length === 0) {
    return `
      <div class="home-grid-page" style="padding-top:80px;max-width:560px;">
        <h1 class="hero-title" style="font-size:32px;">Bogged Launcher</h1>
        <p class="hero-subtitle">${t("emptyHeroSub")}</p>
        <div class="action-left" style="margin-top:8px;">
          <button id="btn-empty-create" class="btn btn-primary btn-play">${ICONS.plus}<span>${t("newInstance")}</span></button>
          <button id="btn-empty-import" class="btn" style="height:38px;">${ICONS.download}<span>${t("importModpack")}</span></button>
        </div>
      </div>
    `;
  }
  const f = state.homeFilter;
  const filtered = getFilteredHomeInstances();
  return `
    <div class="home-grid-page">
      <div class="home-top-bar">
        <div class="home-search-wrap">
          ${ICONS.search}
          <input id="home-search" class="home-search-input" placeholder="${esc(t("searchNInstances", { n: all.length }))}" value="${esc(f.query)}">
        </div>
        <select id="home-sort" class="select" style="height:40px;">
          <option value="name" ${f.sort === "name" ? "selected" : ""}>${t("sortName")}</option>
          <option value="lastPlayed" ${f.sort === "lastPlayed" ? "selected" : ""}>${t("sortLastPlayed")}</option>
          <option value="playTime" ${f.sort === "playTime" ? "selected" : ""}>${t("sortPlayTime")}</option>
          <option value="version" ${f.sort === "version" ? "selected" : ""}>${t("sortVersion")}</option>
        </select>
        <button type="button" id="btn-home-new" class="btn btn-primary" style="height:40px;">${ICONS.plus}<span>${t("newInstance")}</span></button>
      </div>

      <div class="home-inst-grid" id="home-inst-grid">
        ${renderHomeInstancesCards(filtered)}
      </div>
    </div>
  `;
}

function renderInstancePage() {
  const inst = activeInstance();
  if (!inst) {
    return renderHomeGridPage();
  }

  const isRunning = state.running.has(inst.id);
  const isLaunching = state.launching.has(inst.id);
  const isStopping = state.stopping.has(inst.id);
  const isBusy = isStopping || (isLaunching && !isRunning);
  const prog = state.progress[inst.id];
  const loaderLabel = inst.loader === "vanilla"
    ? "Vanilla"
    : `${inst.loader.charAt(0).toUpperCase() + inst.loader.slice(1)}${inst.loaderVersion ? " " + inst.loaderVersion : ""}`;

  const steps = [
    ["files", t("stepFiles")],
    ["java", t("stepJava")],
    ["sounds", t("stepSounds")],
    ["loader", t("stepLoader")],
    ["prepare", t("stepPrepare")],
    ["play", t("stepPlay")]
  ];
  const curIdx = prog ? steps.findIndex((s) => s[0] === prog.stage) : -1;

  return `
    <div class="hero-shell">
      <div class="hero-inner">
        <div class="inst-header-card">
          <div class="inst-header-left">
            <div class="hero-inst-icon">${instanceIconHtml(inst)}</div>
            <div style="min-width:0;">
              <h1 class="hero-title">${esc(inst.name)}</h1>
              <div class="inst-header-meta">
                <span>${esc(loaderLabel)}</span>
                <span>·</span>
                <span>${esc(inst.minecraftVersion)}</span>
                <span>·</span>
                <span>${fmtPlayTime(inst.playTimeSecs)}</span>
                <span>·</span>
                <span>${t("lastPlayed")}: ${fmtDate(inst.lastPlayed)}</span>
              </div>
            </div>
          </div>

          <div class="inst-header-right">
            <button id="btn-play-inst" type="button" class="btn ${isRunning ? "btn-danger" : "btn-primary"} btn-play ${isBusy ? "is-busy" : ""}" ${isBusy ? "disabled" : ""}>
              <div id="play-progress-fill" class="progress-fill" style="width:${prog && !isRunning ? Math.round(prog.percent || 0) : 0}%"></div>
              <span class="js-play-icon" style="display:inline-flex;">${isBusy ? `<span class="spinner"></span>` : isRunning ? ICONS.stop : ICONS.play}</span>
              <span id="play-btn-label">${isStopping ? t("stopping") : isRunning ? t("stop") : (isLaunching || prog) ? (prog?.label ? `${esc(prog.label)}${Math.round(prog.percent || 0) > 0 ? ` (${Math.round(prog.percent || 0)}%)` : ""}` : t("launching")) : t("play")}</span>
            </button>
            <button id="btn-inst-settings" class="icon-square-btn" style="height:38px;width:38px;" title="${t("instanceSettings")}">${ICONS.sliders}</button>
            <button id="btn-inst-folder" class="icon-square-btn" style="height:38px;width:38px;" title="${t("openFolder")}">${ICONS.folder}</button>
            <button id="btn-inst-export" class="icon-square-btn" style="height:38px;width:38px;" title="${t("exportModpack")}">${ICONS.share}</button>
            <button id="btn-hero-import" class="icon-square-btn" style="height:38px;width:38px;" title="${t("importModpack")}">${ICONS.download}</button>
          </div>
        </div>

        <div class="subtabs">
          <button class="subtab ${state.subtab === "mods" ? "active" : ""}" data-subtab="mods">${ICONS.puzzle}<span>${t("mods")}</span></button>
          <button class="subtab ${state.subtab === "resourcepacks" ? "active" : ""}" data-subtab="resourcepacks">${ICONS.palette}<span>${t("resourcePacks")}</span></button>
          <button class="subtab ${state.subtab === "datapacks" ? "active" : ""}" data-subtab="datapacks">${ICONS.box}<span>${t("tabDatapacks")}</span></button>
          <button class="subtab ${state.subtab === "shaders" ? "active" : ""}" data-subtab="shaders">${ICONS.sparkles}<span>${t("shadersTab")}</span></button>
          <button class="subtab ${state.subtab === "worlds" ? "active" : ""}" data-subtab="worlds">${ICONS.globe}<span>${t("worlds")}</span></button>
          <button class="subtab ${state.subtab === "sync" ? "active" : ""}" data-subtab="sync">${ICONS.sync}<span>${t("sync")}</span></button>
          <button class="subtab ${state.subtab === "console" ? "active" : ""}" data-subtab="console">${ICONS.terminal}<span>${t("console")}</span></button>
        </div>

        <div>${renderHomeSubtab(inst)}</div>
      </div>
    </div>
  `;
}

function renderHomeSubtab(inst) {
  const logLines = state.logs[inst.id] || [];
  if (state.subtab === "overview") {
    return `
      <div class="overview-grid">
        <div style="display:flex;flex-direction:column;gap:16px;">
          <div class="card">
            <div class="card-head">
              <span class="card-title">${t("gameLog")}</span>
              <span id="log-line-count" class="card-sub">${logLines.length} ${t("lines")}</span>
            </div>
            <div class="log-box js-live-log" data-filter-level="ALL" data-filter-query="" data-autoscroll="true">
              ${logLines.slice(-120).map((line) => {
      const lvl = line.includes("[ERROR]") ? "ERROR" : line.includes("[WARN]") ? "WARN" : "INFO";
      return `<div class="log-line ${lvl}">${esc(line)}</div>`;
    }).join("") || `<div class="log-line" style="color:var(--text-muted);">${esc(t("logEmpty"))}</div>`}
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <span class="card-title">${t("screenshots")}</span>
              <button id="btn-open-shots" class="btn" style="padding:5px 10px;font-size:11.5px;">${ICONS.folder}<span>${t("folderShort")}</span></button>
            </div>
            ${state.screenshots.length === 0
        ? `<div class="card-sub">${t("noShots")}</div>`
        : `<div class="screenshots-grid">
                  ${state.screenshots.map((s) => `
                    <div class="shot-thumb" data-shot-idx="${esc(s.filename)}" data-shot-url="${esc(s.dataUrl)}">
                      <img src="${esc(s.dataUrl)}" alt="${esc(s.filename)}">
                    </div>
                  `).join("")}
                </div>`}
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <span class="card-title">${t("patchLog")}</span>
            <button id="btn-refresh-releases" class="icon-btn-sm">${ICONS.sync}</button>
          </div>
          ${state.releases.length === 0
        ? `<div class="card-sub">${esc(t("noReleases"))}</div>`
        : state.releases.map((r) => `
              <div class="patch-item">
                <div class="patch-ver">${esc(r.name || r.tagName)}</div>
                <div class="patch-date">${fmtDate(r.publishedAt)}</div>
                <div class="patch-body patch-md">${r.body ? renderMarkdown(r.body) : `<p class="md-p">-</p>`}</div>
              </div>
            `).join("")}
        </div>
      </div>
    `;
  }

  if (state.subtab === "mods") {
    const ic = state.ic;
    const rows = getFilteredInstalledMods();
    const shown = rows.slice(0, ic.visibleCount);
    const remaining = Math.max(0, rows.length - shown.length);
    return `
      <div class="ic-wrap">
        <div class="ic-controls">
          <div class="ic-search-wrap">
            ${ICONS.search}
            <input id="ic-search" class="ic-search-input" placeholder="${esc(t("searchNMods", { n: state.installedMods.length }))}" value="${esc(ic.query)}">
          </div>
          <select id="ic-sort" class="select" style="height:38px;">
            <option value="name" ${ic.sort === "name" ? "selected" : ""}>${t("sortName")}</option>
            <option value="size" ${ic.sort === "size" ? "selected" : ""}>${t("sortSize")}</option>
            <option value="enabled" ${ic.sort === "enabled" ? "selected" : ""}>${t("sortEnabled")}</option>
          </select>
          <button type="button" id="ic-refresh" class="icon-square-btn" style="height:38px;width:38px;" title="${t("refresh")}">${ICONS.sync}</button>
          <button type="button" id="btn-mod-local" class="btn" style="height:38px;">${ICONS.plus}<span>${t("localJar")}</span></button>
          <button type="button" id="btn-mod-browse" class="btn btn-primary" style="height:38px;">${ICONS.plus}<span>${t("addContent")}</span></button>
          <button type="button" id="btn-mod-folder" class="icon-square-btn" style="height:38px;width:38px;" title="${t("openFolder")}">${ICONS.folder}</button>
        </div>

        <div class="ic-filter-row">
          <button type="button" class="ic-filter-chip ${ic.filter === "enabled" ? "active" : ""}" data-ic-filter="enabled">${t("filterEnabled")}</button>
          <button type="button" class="ic-filter-chip ${ic.filter === "disabled" ? "active" : ""}" data-ic-filter="disabled">${t("filterDisabled")}</button>
        </div>

        <div class="ic-table" id="ic-table-body">
          ${renderInstalledModsRows(shown, remaining)}
        </div>
      </div>
    `;
  }

  if (state.subtab === "worlds") {
    const q = (state.ic.query || "").trim().toLowerCase();
    const rows = (state.worlds || []).filter((w) => !q || w.folder.toLowerCase().includes(q));
    return `
      <div class="worlds-wrap">
        <div class="ic-controls">
          <div class="ic-search-wrap">
            ${ICONS.search}
            <input id="worlds-search" class="ic-search-input" placeholder="${esc(t("searchNWorlds", { n: state.worlds.length }))}" value="${esc(state.ic.query || "")}">
          </div>
          <button type="button" id="btn-worlds-refresh" class="icon-square-btn" style="height:38px;width:38px;" title="${t("refresh")}">${ICONS.sync}</button>
          <button type="button" id="btn-worlds-folder" class="icon-square-btn" style="height:38px;width:38px;" title="${t("openFolder")}">${ICONS.folder}</button>
        </div>

        ${rows.length === 0
        ? `<div class="mr-empty">${t("noWorlds")}</div>`
        : `<div class="worlds-list">
              ${rows.map((w) => {
          const rel = w.lastModified ? fmtRelativeTime(new Date(w.lastModified * 1000).toISOString()) : "-";
          return `
                  <div class="world-row">
                    <div class="world-left">
                      <div class="world-thumb">${w.iconDataUrl ? `<img src="${esc(w.iconDataUrl)}" alt="">` : ICONS.globe}</div>
                      <div style="min-width:0;">
                        <div class="world-title-line">
                          <span class="world-name">${esc(w.folder)}</span>
                          <span class="world-sp">${ICONS.user}<span>${t("singleplayer")}</span></span>
                        </div>
                        <div class="world-time">${esc(rel)}</div>
                      </div>
                    </div>
                    <div class="world-mid">
                      <span>${fmtSize(w.size)}</span>
                    </div>
                    <div class="world-actions">
                      <button type="button" class="world-play-btn" data-world-play="${esc(inst.id)}">${ICONS.playOutline}<span>${t("play")}</span></button>
                      <button type="button" class="icon-btn-sm" data-world-ctx="${esc(w.folder)}" data-ctx-btn="world" title="${t("optionsLabel")}">${ICONS.dots}</button>
                    </div>
                  </div>
                `;
        }).join("")}
            </div>`}
      </div>
    `;
  }

  if (state.subtab === "resourcepacks" || state.subtab === "datapacks" || state.subtab === "shaders" || state.subtab === "packs") {
    const ic = state.ic;
    const kindMap = { resourcepacks: "resourcepack", datapacks: "datapack", shaders: "shaderpack", packs: "all" };
    const discoverMap = { resourcepacks: "resourcepack", datapacks: "datapack", shaders: "shader", packs: "resourcepack" };
    const activeKind = kindMap[state.subtab] || "all";
    const discoverType = discoverMap[state.subtab] || "resourcepack";
    const q = (ic.query || "").trim().toLowerCase();
    const rows = (state.packs || []).filter((p) => {
      if (activeKind !== "all" && p.kind !== activeKind) return false;
      if (q && !p.filename.toLowerCase().includes(q)) return false;
      return true;
    });
    const shown = rows.slice(0, ic.visibleCount);
    const remaining = Math.max(0, rows.length - shown.length);
    return `
      <div class="ic-wrap">
        <div class="ic-controls">
          <div class="ic-search-wrap">
            ${ICONS.search}
            <input id="ic-pack-search" class="ic-search-input" placeholder="${esc(t("searchNPacks", { n: rows.length }))}" value="${esc(ic.query)}">
          </div>
          <button type="button" id="ic-pack-refresh" class="icon-square-btn" style="height:38px;width:38px;" title="${t("refresh")}">${ICONS.sync}</button>
          <button type="button" id="btn-mod-browse" data-browse-type="${discoverType}" class="btn btn-primary" style="height:38px;">${ICONS.plus}<span>${t("addContent")}</span></button>
        </div>

        <div class="ic-table" id="ic-pack-body">
          ${renderPacksRows(shown, remaining)}
        </div>
      </div>
    `;
  }

  if (state.subtab === "sync") {
    const st = state.syncStatus;
    return `
      <div class="card">
        <div class="card-head" style="flex-wrap:wrap;">
          <div>
            <div class="card-title">${t("syncCardTitle")}</div>
            <div class="card-sub">${t("syncCardSub")}</div>
          </div>
          <div class="toolbar">
            <button id="btn-sync-pull" class="btn">${ICONS.download}<span>${t("pullShared")}</span></button>
            <button id="btn-sync-push" class="btn">${ICONS.upload}<span>${t("pushShared")}</span></button>
            <button id="btn-sync-all" class="btn btn-primary">${ICONS.sync}<span>${t("syncAll")}</span></button>
          </div>
        </div>
        <div class="badges-row" style="margin-bottom:14px;">
          <span class="chip">${t("sharedKeys")}: ${st?.sharedKeyCount ?? 0}</span>
          <span class="chip">${t("instanceKeys")}: ${st?.instanceKeyCount ?? 0}</span>
          <span class="chip ${st?.differingKeys > 0 ? "amber" : "green"}">${t("diffKeys")}: ${st?.differingKeys ?? 0}</span>
          <span class="chip">${t("lastSynced")}: ${fmtDate(st?.lastSyncedAt)}</span>
        </div>
        <div class="toggle-row">
          <div>
            <div style="font-weight:600;">${t("syncThisInstTitle")}</div>
            <div class="card-sub">${t("syncThisInstSub")}</div>
          </div>
          <div class="switch ${inst.syncSettings ? "on" : ""}" id="sw-inst-sync"></div>
        </div>
        <div class="toggle-row">
          <div>
            <div style="font-weight:600;">${t("syncServersTitle")}</div>
            <div class="card-sub">${t("syncServersSub")}</div>
          </div>
          <div class="switch ${inst.syncServers ? "on" : ""}" id="sw-inst-servers"></div>
        </div>
        <div class="field" style="margin-top:16px;">
          <div class="field-label">
            <span>${t("sharedOptionsLabel")}</span>
            <button id="btn-save-shared-opts" class="btn" style="padding:5px 10px;font-size:11.5px;">${t("save")}</button>
          </div>
          <textarea id="ta-shared-opts" class="textarea" style="min-height:170px;">${esc(state.sharedOptionsText)}</textarea>
        </div>
      </div>
    `;
  }

  return `
    <div class="card">
      <div class="card-head" style="flex-wrap:wrap;">
        <div class="toolbar">
          ${["ALL", "INFO", "WARN", "ERROR"].map((lvl) => `
            <button class="btn ${state.consoleFilter.level === lvl ? "btn-primary" : ""}" style="padding:5px 11px;font-size:11.5px;" data-log-level="${lvl}">${lvl}</button>
          `).join("")}
          <input id="console-search" class="input" style="padding:6px 10px;width:200px;" placeholder="${esc(t("filterPlaceholder"))}" value="${esc(state.consoleFilter.query)}">
        </div>
        <div class="toolbar">
          <button id="btn-log-copy" class="btn" style="padding:6px 10px;">${ICONS.copy}<span>${t("copy")}</span></button>
          <button id="btn-log-clear" class="btn btn-danger" style="padding:6px 10px;">${ICONS.trash}<span>${t("clear")}</span></button>
        </div>
      </div>
      <div class="log-box tall js-live-log" data-filter-level="${state.consoleFilter.level}" data-filter-query="${esc(state.consoleFilter.query)}" data-autoscroll="${state.consoleFilter.autoScroll}">
        ${logLines.filter((line) => {
    if (state.consoleFilter.level !== "ALL" && !line.includes(`[${state.consoleFilter.level}]`)) return false;
    if (state.consoleFilter.query && !line.toLowerCase().includes(state.consoleFilter.query.toLowerCase())) return false;
    return true;
  }).map((line) => {
    const lvl = line.includes("[ERROR]") ? "ERROR" : line.includes("[WARN]") ? "WARN" : "INFO";
    return `<div class="log-line ${lvl}">${esc(line)}</div>`;
  }).join("") || `<div class="log-line" style="color:var(--text-muted);">${esc(t("logEmpty"))}</div>`}      </div>
    </div>
  `;
}

const MR_LOADERS = [
  { id: "fabric", label: "Fabric" },
  { id: "forge", label: "Forge" },
  { id: "neoforge", label: "NeoForge" },
  { id: "quilt", label: "Quilt" }
];

const MR_CATEGORIES = {
  modpack: [
    ["adventure", "catAdventure", "compass"],
    ["challenging", "catChallenging", "chart"],
    ["combat", "catCombat", "swords"],
    ["kitchen-sink", "catKitchenSink", "coffee"],
    ["lightweight", "catLightweight", "feather"],
    ["magic", "catMagic", "sparkles"],
    ["multiplayer", "catMultiplayer", "users"],
    ["optimization", "catOptimization", "bolt"],
    ["quests", "catQuests", "scroll"],
    ["technology", "catTechnology", "cpu"]
  ],
  mod: [
    ["adventure", "catAdventure", "compass"],
    ["decoration", "catDecoration", "palette"],
    ["equipment", "catEquipment", "swords"],
    ["food", "catFood", "coffee"],
    ["game-mechanics", "catGameMechanics", "wrench"],
    ["library", "catLibrary", "book"],
    ["magic", "catMagic", "sparkles"],
    ["optimization", "catOptimization", "bolt"],
    ["storage", "catStorage", "box"],
    ["technology", "catTechnology", "cpu"],
    ["utility", "catUtility", "sliders"],
    ["worldgen", "catWorldgen", "globe"]
  ],
  resourcepack: [
    ["combat", "catCombat", "swords"],
    ["decoration", "catDecoration", "palette"],
    ["fonts", "catFonts", "book"],
    ["gui", "catGui", "monitor"],
    ["models", "catModels", "box"],
    ["realistic", "catRealistic", "sparkles"],
    ["simplistic", "catSimplistic", "feather"],
    ["themed", "catThemed", "layers"],
    ["tweaks", "catTweaks", "sliders"],
    ["utility", "catUtility", "wrench"],
    ["vanilla-like", "catVanillaLike", "leaf"]
  ],
  datapack: [
    ["adventure", "catAdventure", "compass"],
    ["decoration", "catDecoration", "palette"],
    ["equipment", "catEquipment", "swords"],
    ["game-mechanics", "catGameMechanics", "wrench"],
    ["magic", "catMagic", "sparkles"],
    ["mobs", "catMobs", "users"],
    ["optimization", "catOptimization", "bolt"],
    ["storage", "catStorage", "box"],
    ["utility", "catUtility", "sliders"],
    ["worldgen", "catWorldgen", "globe"]
  ],
  shader: [
    ["atmosphere", "catAtmosphere", "sparkles"],
    ["cartoon", "catCartoon", "palette"],
    ["fantasy", "catFantasy", "sparkles"],
    ["high", "catHigh", "chart"],
    ["low", "catLow", "feather"],
    ["medium", "catMedium", "sliders"],
    ["path-tracing", "catPathTracing", "bolt"],
    ["potato", "catPotato", "cpu"],
    ["realistic", "catRealistic", "monitor"],
    ["shadows", "catShadows", "layers"],
    ["vanilla-like", "catVanillaLike", "leaf"]
  ]
};

const MR_CAT_LABEL_KEYS = {
  adventure: "catAdventure",
  challenging: "catChallenging",
  combat: "catCombat",
  "kitchen-sink": "catKitchenSink",
  lightweight: "catLightweight",
  magic: "catMagic",
  multiplayer: "catMultiplayer",
  optimization: "catOptimization",
  quests: "catQuests",
  technology: "catTechnology",
  utility: "catUtility",
  library: "catLibrary",
  worldgen: "catWorldgen",
  storage: "catStorage",
  decoration: "catDecoration",
  equipment: "catEquipment",
  mobs: "catMobs",
  food: "catFood",
  gui: "catGui",
  atmosphere: "catAtmosphere",
  realistic: "catRealistic",
  "vanilla-like": "catVanillaLike",
  fantasy: "catFantasy",
  shadows: "catShadows",
  curseforge: "catCurseforge",
  "game-mechanics": "catGameMechanics",
  management: "catManagement",
  social: "catSocial",
  economy: "catEconomy",
  minigame: "catMinigame",
  transportation: "catTransportation",
  misc: "catMisc",
  fonts: "catFonts",
  models: "catModels",
  tweaks: "catTweaks",
  themed: "catThemed",
  simplistic: "catSimplistic",
  audio: "catAudio",
  blocks: "catBlocks",
  items: "catItems",
  entities: "catEntities",
  environment: "catEnvironment",
  "path-tracing": "catPathTracing",
  cartoon: "catCartoon",
  low: "catLow",
  medium: "catMedium",
  high: "catHigh",
  potato: "catPotato"
};

function fmtCountCompact(num) {
  const n = Number(num) || 0;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 2 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString(state.settings?.language === "en" ? "en-US" : "tr-TR");
}

function fmtCountInt(num) {
  const n = Number(num) || 0;
  return n.toLocaleString(state.settings?.language === "en" ? "en-US" : "tr-TR");
}

function fmtRelativeTime(iso) {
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

function mrCatLabel(slug) {
  const key = MR_CAT_LABEL_KEYS[slug];
  if (key) return t(key);
  return String(slug || "").replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function mrCatIcon(slug) {
  const loaderNames = { fabric: "fabric", forge: "forge", neoforge: "neoforge", quilt: "quilt" };
  if (loaderNames[slug]) return loaderIcon(slug);
  const all = Object.values(MR_CATEGORIES).flat();
  const found = all.find((x) => x[0] === slug);
  return found && ICONS[found[2]] ? ICONS[found[2]] : ICONS.layers;
}

function mrProjectUrl(hit) {
  if (hit.url) return hit.url;
  const typePath = {
    modpack: "modpack",
    mod: "mod",
    resourcepack: "resourcepack",
    datapack: "datapack",
    shader: "shader"
  }[hit.projectType] || "project";
  return `https://modrinth.com/${typePath}/${encodeURIComponent(hit.slug || hit.projectId)}`;
}

function mrInstalledProjectIds(targetInst) {
  const ids = new Set();
  if (!targetInst?.modOrigins) return ids;
  for (const origin of Object.values(targetInst.modOrigins)) {
    if (origin?.projectId) ids.add(origin.projectId);
  }
  return ids;
}

function mrSearchPlaceholder(type) {
  if (type === "modpack") return t("searchPacks");
  if (type === "resourcepack") return t("searchResourcepacks");
  if (type === "datapack") return t("searchDatapacks");
  if (type === "shader") return t("searchShaders");
  return t("searchMods");
}

function buildMrPagination(offset, limit, total) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const curPage = Math.floor(offset / limit) + 1;
  if (totalPages <= 1) return "";
  const pages = [];
  if (totalPages <= 6) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (curPage > 3) pages.push("...");
    const start = Math.max(2, curPage - 1);
    const end = Math.min(totalPages - 1, curPage + 1);
    for (let i = start; i <= end; i++) pages.push(i);
    if (curPage < totalPages - 2) pages.push("...");
    pages.push(totalPages);
  }
  return `
    <div class="mr-pagination">
      <button class="mr-page-btn" data-mr-page="${curPage - 1}" ${curPage <= 1 ? "disabled" : ""} aria-label="${t("prev")}">${ICONS.chevronLeft}</button>
      ${pages.map((p) => p === "..."
    ? `<span class="mr-page-dots">…</span>`
    : `<button class="mr-page-btn ${p === curPage ? "active" : ""}" data-mr-page="${p}">${p}</button>`
  ).join("")}
      <button class="mr-page-btn" data-mr-page="${curPage + 1}" ${curPage >= totalPages ? "disabled" : ""} aria-label="${t("next")}">${ICONS.chevronRight}</button>
    </div>
  `;
}

function renderSnowyPineSvg(variant = 0) {
  if (variant === 1) {
    return `
      <svg class="mr-winter-pine sm" viewBox="0 0 28 38" xmlns="http://www.w3.org/2000/svg">
        <rect x="12" y="30" width="4" height="8" rx="1" fill="#5b3b22"/>
        <polygon points="14,12 25,31 3,31" fill="#1e5a3e"/>
        <polygon points="14,6 22,22 6,22" fill="#256b49"/>
        <polygon points="14,1 20,13 8,13" fill="#2e7d55"/>
        <path d="M14,1 L19.6,12.2 Q16.5,10.2 14,12 Q11.5,10 8.4,12.2 Z" fill="#f2f7fd"/>
        <path d="M10.2,17.2 L6.5,21.5 Q10.2,19.4 14,21.2 Q17.8,19.4 21.5,21.5 L17.8,17.2 Q14,18.6 10.2,17.2 Z" fill="#e9f2fc"/>
        <path d="M7.5,26.8 L3.6,30.6 Q8.5,28.5 14,30.4 Q19.5,28.5 24.4,30.6 L20.5,26.8 Q14,28.2 7.5,26.8 Z" fill="#e2edf9"/>
      </svg>`;
  }
  return `
    <svg class="mr-winter-pine lg" viewBox="0 0 36 50" xmlns="http://www.w3.org/2000/svg">
      <rect x="15.5" y="40" width="5" height="10" rx="1.2" fill="#54361f"/>
      <polygon points="18,19 33,42 3,42" fill="#194e35"/>
      <polygon points="18,11 29,31 7,31" fill="#216143"/>
      <polygon points="18,3 25.5,20 10.5,20" fill="#297550"/>
      <path d="M18,3 L24.6,17.6 Q21,15 18,17.2 Q15,15 11.4,17.6 Z" fill="#f6faff"/>
      <path d="M12.2,24.8 L7.4,30.5 Q12.8,27.8 18,30.2 Q23.2,27.8 28.6,30.5 L23.8,24.8 Q18,26.8 12.2,24.8 Z" fill="#ecf4fc"/>
      <path d="M8.6,35.6 L3.6,41.6 Q10.8,38.8 18,41.2 Q25.2,38.8 32.4,41.6 L27.4,35.6 Q18,37.8 8.6,35.6 Z" fill="#e3eef9"/>
    </svg>`;
}

function renderWinterSnowmanSvg(scarf, scarfDark) {
  return `
    <svg class="mr-winter-snowman" viewBox="0 0 46 56" xmlns="http://www.w3.org/2000/svg">
      <ellipse cx="23" cy="52" rx="12.5" ry="2.6" fill="rgba(105,135,170,0.28)"/>
      <circle cx="23" cy="42" r="10.8" fill="#f5f9fd" stroke="#c8d8e8" stroke-width="0.9"/>
      <circle cx="23" cy="26.5" r="8" fill="#f8fbff" stroke="#c8d8e8" stroke-width="0.9"/>
      <g class="mr-sm-arm-l">
        <line x1="15.5" y1="25.5" x2="6" y2="18.5" stroke="#624024" stroke-width="2" stroke-linecap="round"/>
        <line x1="9.5" y1="21" x2="7.5" y2="16.5" stroke="#624024" stroke-width="1.5" stroke-linecap="round"/>
      </g>
      <g class="mr-sm-arm-r">
        <line x1="30.5" y1="25.5" x2="40" y2="18" stroke="#624024" stroke-width="2" stroke-linecap="round"/>
        <line x1="36.5" y1="20.5" x2="39" y2="16" stroke="#624024" stroke-width="1.5" stroke-linecap="round"/>
      </g>
      <circle cx="23" cy="23.5" r="1.25" fill="#1d222b"/>
      <circle cx="23" cy="28" r="1.25" fill="#1d222b"/>
      <circle cx="23" cy="14" r="6.3" fill="#ffffff" stroke="#c8d8e8" stroke-width="0.9"/>
      <circle cx="20.8" cy="12.5" r="1.1" fill="#181c24"/>
      <circle cx="25.2" cy="12.5" r="1.1" fill="#181c24"/>
      <circle cx="21.1" cy="12.1" r="0.38" fill="#ffffff"/>
      <circle cx="25.5" cy="12.1" r="0.38" fill="#ffffff"/>
      <path d="M20.3 15.6 Q23 18.4 25.7 15.6" fill="none" stroke="#181c24" stroke-width="1.35" stroke-linecap="round"/>
      <polygon points="23,13.6 30,14.8 23,15.8" fill="#f97316"/>
      <rect x="16.6" y="19" width="12.8" height="3.5" rx="1.75" fill="${scarf}"/>
      <path class="mr-sm-scarf" d="M25.5 21 Q28.2 25.5 27.2 29.5 L30.6 29.5 Q31.2 25.5 28.8 21 Z" fill="${scarfDark}"/>
      <path d="M17.2 9.4 A5.8 5.8 0 0 1 28.8 9.4 Z" fill="${scarf}"/>
      <rect x="16.1" y="8.4" width="13.8" height="2.8" rx="1.4" fill="#f4f8fc"/>
      <circle cx="23" cy="3.1" r="2.2" fill="#ffffff"/>
    </svg>`;
}

function renderWinterCardDecor(idx) {
  const scarf = idx === 0 ? "#1bd96a" : "#3b82f6";
  const scarfDark = idx === 0 ? "#139c4c" : "#2563eb";
  const flakes = [
    [5, 0, 2.2, 3], [14, 0.8, 1.8, 2.5], [24, 1.6, 2.5, 3.5], [36, 0.4, 1.9, 2.5],
    [48, 1.2, 2.4, 3], [60, 0.2, 1.7, 2.5], [73, 1.0, 2.3, 3.5], [84, 1.8, 2.0, 2.5], [93, 0.6, 2.2, 3]
  ].map(([left, delay, dur, sz]) =>
    `<span class="mr-wflake" style="left:${left}%;width:${sz}px;height:${sz}px;animation-delay:${delay}s;animation-duration:${dur + 1.4}s"></span>`
  ).join("");

  const topScene = idx === 0
    ? `
      <div class="mr-winter-trees-left">
        ${renderSnowyPineSvg(1)}
        ${renderSnowyPineSvg(0)}
      </div>
      <div class="mr-winter-trees-right">
        ${renderSnowyPineSvg(1)}
        ${renderWinterSnowmanSvg(scarf, scarfDark)}
      </div>`
    : `
      <div class="mr-winter-trees-left is-alt">
        ${renderWinterSnowmanSvg(scarf, scarfDark)}
        ${renderSnowyPineSvg(1)}
      </div>
      <div class="mr-winter-trees-right is-alt">
        ${renderSnowyPineSvg(0)}
        ${renderSnowyPineSvg(1)}
      </div>`;

  return `
    <div class="mr-winter-top-cap" aria-hidden="true">
      <svg class="mr-winter-cap-svg" viewBox="0 0 1000 30" preserveAspectRatio="none">
        <defs>
          <linearGradient id="mrTopSnow${idx}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="55%" stop-color="#ebf4fc"/>
            <stop offset="100%" stop-color="#c6d7e8"/>
          </linearGradient>
        </defs>
        <path d="M0,18 L0,11 Q45,2 105,8 Q170,13 240,6 Q320,1 405,9 Q495,15 585,6 Q675,1 765,8 Q855,14 935,6 Q978,3 1000,10 L1000,18 Q945,22 895,18 Q835,14 785,20 Q715,28 640,18 Q570,13 505,19 Q435,27 365,17 Q295,13 230,19 Q165,26 105,17 Q45,14 0,18 Z" fill="url(#mrTopSnow${idx})"/>
      </svg>
    </div>
    <svg class="mr-winter-corner mr-wc-bl" viewBox="0 0 64 24" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="mrCornerL${idx}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f6faff"/>
          <stop offset="100%" stop-color="#ceddec"/>
        </linearGradient>
      </defs>
      <path d="M0,24 L0,6 Q14,10 26,17 Q42,21 64,24 Z" fill="url(#mrCornerL${idx})"/>
    </svg>
    <svg class="mr-winter-corner mr-wc-br" viewBox="0 0 64 24" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="mrCornerR${idx}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#f6faff"/>
          <stop offset="100%" stop-color="#ceddec"/>
        </linearGradient>
      </defs>
      <path d="M64,24 L64,5 Q48,10 36,16 Q20,21 0,24 Z" fill="url(#mrCornerR${idx})"/>
    </svg>
    <div class="mr-winter-flakes" aria-hidden="true">${flakes}</div>
    ${topScene}
  `;
}

function renderModrinthPage() {
  const s = state.mr;
  const ptype = s.projectType || "mod";
  const targetInst = state.store.instances.find((i) => i.id === (s.targetId || state.store.activeInstanceId)) || activeInstance();
  const installedIds = mrInstalledProjectIds(targetInst);
  const allHits = s.results?.hits || [];
  const total = s.results?.totalHits || 0;
  const qContent = (s.contentQuery || "").trim().toLowerCase();

  const hits = allHits.filter((h) => {
    if (s.hideInstalled && ptype === "mod" && installedIds.has(h.projectId)) return false;
    if (qContent) {
      const hay = `${h.title} ${h.description} ${h.author} ${(h.categories || []).join(" ")}`.toLowerCase();
      if (!hay.includes(qContent)) return false;
    }
    return true;
  });

  const tabs = [
    ["modpack", t("tabModpacks")],
    ["mod", t("tabMods")],
    ["resourcepack", t("tabResourcepacks")],
    ["datapack", t("tabDatapacks")],
    ["shader", t("tabShaders")]
  ];

  const categories = MR_CATEGORIES[ptype] || MR_CATEGORIES.mod;
  const activeVersion = s.versionFilterManual ? s.selectedVersion : (ptype === "mod" && targetInst ? targetInst.minecraftVersion : s.selectedVersion);
  const activeLoader = s.loaderFilterManual ? s.selectedLoader : (ptype === "mod" && targetInst && targetInst.loader !== "vanilla" ? targetInst.loader : s.selectedLoader);

  const mcReleases = (state.mcVersions || [])
    .filter((v) => v.versionType === "release")
    .map((v) => v.id);
  const defaultVersions = mcReleases.length > 0
    ? mcReleases
    : ["1.21.5", "1.21.4", "1.21.1", "1.21", "1.20.6", "1.20.4", "1.20.1", "1.19.4", "1.19.2", "1.18.2", "1.16.5", "1.12.2", "1.8.9"];
  const vQuery = (s.versionSearch || "").trim().toLowerCase();
  const visibleVersions = defaultVersions.filter((v) => !vQuery || v.toLowerCase().includes(vQuery)).slice(0, 60);

  const hasActiveFilters = Boolean(s.selectedCategories.length || s.selectedEnvs.length || activeVersion || activeLoader || qContent);
  const showPinned = (ptype === "mod" || ptype === "datapack") && s.offset === 0 && !(s.query || "").trim();

  return `
    <div class="mr-layout">
      <div class="mr-main">
        <div class="mr-top-row">
          <div class="mr-tabs">
            ${tabs.map(([id, label]) => `
              <button type="button" class="mr-tab ${ptype === id ? "active" : ""}" data-mr-tab="${id}">${label}</button>
            `).join("")}
          </div>
          <div class="mr-target-wrap">
            ${ptype === "modpack" ? `
              <button type="button" id="btn-page-import-pack" class="btn" style="height:38px;border-radius:11px;">${ICONS.download}<span>${t("importModpack")}</span></button>
            ` : `
              <select id="mr-target" class="select mr-target-select" title="${t("targetInstanceLabel")}">
                ${state.store.instances.length === 0
      ? `<option value="">${t("noInstanceOption")}</option>`
      : state.store.instances.map((i) => `<option value="${esc(i.id)}" ${targetInst?.id === i.id ? "selected" : ""}>${esc(i.name)} (${esc(i.minecraftVersion)})</option>`).join("")}
              </select>
            `}
          </div>
        </div>

        <form id="mr-search-form" class="mr-search-wrap">
          <span class="mr-search-icon">${ICONS.search}</span>
          <input id="mr-query" class="mr-search-input" placeholder="${esc(mrSearchPlaceholder(ptype))}" value="${esc(s.query)}">
        </form>

        <div class="mr-controls-row">
          <div class="mr-controls-left">
            <div class="mr-select-pill">
              <span class="mr-select-label">${t("sortByLabel")}</span>
              <select id="mr-sort" class="select">
                <option value="relevance" ${s.index === "relevance" ? "selected" : ""}>${t("sortRelevance")}</option>
                <option value="downloads" ${s.index === "downloads" ? "selected" : ""}>${t("sortDownloads")}</option>
                <option value="follows" ${s.index === "follows" ? "selected" : ""}>${t("sortFollows")}</option>
                <option value="newest" ${s.index === "newest" ? "selected" : ""}>${t("sortNewest")}</option>
                <option value="updated" ${s.index === "updated" ? "selected" : ""}>${t("sortUpdated")}</option>
              </select>
            </div>
            <div class="mr-select-pill">
              <span class="mr-select-label">${t("viewLabel")}</span>
              <select id="mr-limit" class="select">
                ${[10, 20, 50].map((lim) => `<option value="${lim}" ${Number(s.limit) === lim ? "selected" : ""}>${lim}</option>`).join("")}
              </select>
            </div>
          </div>
          ${buildMrPagination(s.offset, s.limit, total)}
        </div>

        ${s.loading
      ? `<div class="mr-empty">${t("searchingModrinth")}</div>`
      : hits.length === 0
        ? `<div class="mr-empty">${t("noResults")}</div>`
        : `<div class="mr-list">
                ${hits.map((h) => {
          const isInst = ptype === "mod" && installedIds.has(h.projectId);
          const loaderKeys = ["fabric", "forge", "neoforge", "quilt"];
          const cats = h.categories || [];
          const primaryLoader = cats.find((c) => loaderKeys.includes(c));
          const regularCats = cats.filter((c) => !loaderKeys.includes(c));
          const shownCats = regularCats.slice(0, 3);
          const extraCount = Math.max(0, regularCats.length - shownCats.length + cats.filter((c) => loaderKeys.includes(c) && c !== primaryLoader).length);
          const relTime = fmtRelativeTime(h.dateModified);
          const pinnedIdx = showPinned ? PINNED_SLUGS.indexOf(h.slug || "") : -1;
          const isWinter = pinnedIdx >= 0 || (showPinned && PINNED_SLUG_SET.has(h.projectId));

          return `
                    <article class="mr-card${isWinter ? " is-winter-card" : ""}" data-mr-card="${esc(h.projectId)}">
                      ${isWinter ? renderWinterCardDecor(pinnedIdx >= 0 ? pinnedIdx : 0) : ""}
                      <div class="mr-card-icon">
                        ${h.iconUrl ? `<img src="${esc(h.iconUrl)}" alt="${esc(h.title)}" loading="lazy">` : ICONS.puzzle}
                      </div>
                      <div class="mr-card-body">
                        <div class="mr-card-title-row">
                          <span class="mr-card-title">${esc(h.title)}</span>
                          <span class="mr-card-author">${t("byAuthor")} ${esc(h.author)}</span>
                          <button type="button" class="mr-card-ext" data-mr-open="${esc(mrProjectUrl(h))}" title="${t("openOnModrinth")}">${ICONS.externalLink}</button>
                        </div>
                        <div class="mr-card-desc">${esc(h.description)}</div>
                        <div class="mr-tags">
                          ${shownCats.map((c) => `<span class="mr-tag">${mrCatIcon(c)}<span>${esc(mrCatLabel(c))}</span></span>`).join("")}
                          ${primaryLoader ? `<span class="mr-tag loader-${primaryLoader}">${loaderIcon(primaryLoader)}<span>${primaryLoader === "neoforge" ? "NeoForge" : primaryLoader.charAt(0).toUpperCase() + primaryLoader.slice(1)}</span></span>` : ""}
                          ${extraCount > 0 ? `<span class="mr-tag">+${extraCount}</span>` : ""}
                        </div>
                      </div>
                      <div class="mr-card-side">
                        <button type="button" class="mr-install-btn ${isInst ? "installed" : ""}" data-mr-install="${esc(h.projectId)}" data-mr-title="${esc(h.title)}" data-mr-type="${esc(h.projectType || ptype)}" data-mr-url="${esc(mrProjectUrl(h))}" ${isInst ? "disabled" : ""}>
                          ${isInst ? `${ICONS.check}<span>${t("installed")}</span>` : `${ICONS.plus}<span>${t("install")}</span>`}
                        </button>
                        <div class="mr-card-stats">
                          <div class="mr-stat-row">
                            <span class="mr-stat">${ICONS.download}<span>${fmtCountCompact(h.downloads)}</span></span>
                            <span class="mr-stat">${ICONS.heart}<span>${fmtCountInt(h.follows)}</span></span>
                          </div>
                          ${relTime ? `<span class="mr-stat mr-stat-time">${ICONS.clock}<span>${esc(relTime)}</span></span>` : ""}
                        </div>
                      </div>
                    </article>
                  `;
        }).join("")}
              </div>`}

        ${total > s.limit ? `<div style="display:flex;justify-content:flex-end;margin-top:4px;">${buildMrPagination(s.offset, s.limit, total)}</div>` : ""}
      </div>

      <aside class="mr-sidebar">
        <div class="mr-hide-row">
          <span>${t("hideAlreadyInstalled")}</span>
          <div class="switch ${s.hideInstalled ? "on" : ""}" id="mr-hide-installed" role="switch" aria-checked="${s.hideInstalled ? "true" : "false"}"></div>
        </div>

        <div class="mr-acc">
          <button type="button" class="mr-acc-head" data-mr-acc="version">
            <span>${t("filterGameVersion")}${activeVersion ? `<span class="mr-filter-active-count">1</span>` : ""}</span>
            ${s.openSections.version ? ICONS.chevronUp : ICONS.chevronDown}
          </button>
          ${s.openSections.version ? `
            <div class="mr-acc-body">
              <div class="mr-search-wrap">
                <span class="mr-search-icon" style="left:10px;">${ICONS.search}</span>
                <input id="mr-ver-search" class="mr-acc-search" placeholder="${esc(t("filterPlaceholder"))}" value="${esc(s.versionSearch)}">
              </div>
              <div class="mr-ver-list">
                <button type="button" class="mr-filter-item ${!activeVersion ? "active" : ""}" data-mr-ver="">${t("allVersions")}</button>
                ${visibleVersions.map((v) => `
                  <button type="button" class="mr-filter-item ${activeVersion === v ? "active" : ""}" data-mr-ver="${esc(v)}">${esc(v)}</button>
                `).join("")}
              </div>
            </div>
          ` : ""}
        </div>

        ${(ptype === "modpack" || ptype === "mod") ? `
          <div class="mr-acc">
            <button type="button" class="mr-acc-head" data-mr-acc="loader">
              <span>${t("filterLoader")}${activeLoader ? `<span class="mr-filter-active-count">1</span>` : ""}</span>
              ${s.openSections.loader ? ICONS.chevronUp : ICONS.chevronDown}
            </button>
            ${s.openSections.loader ? `
              <div class="mr-acc-body">
                ${MR_LOADERS.map((ld) => `
                  <button type="button" class="mr-filter-item ${activeLoader === ld.id ? "active" : ""}" data-mr-loader="${ld.id}">
                    ${loaderIcon(ld.id)}<span>${ld.label}</span>
                  </button>
                `).join("")}
              </div>
            ` : ""}
          </div>
        ` : ""}

        <div class="mr-acc">
          <button type="button" class="mr-acc-head" data-mr-acc="category">
            <span>${t("filterCategory")}${s.selectedCategories.length ? `<span class="mr-filter-active-count">${s.selectedCategories.length}</span>` : ""}</span>
            ${s.openSections.category ? ICONS.chevronUp : ICONS.chevronDown}
          </button>
          ${s.openSections.category ? `
            <div class="mr-acc-body">
              ${categories.map(([slug, labelKey, iconKey]) => `
                <button type="button" class="mr-filter-item ${s.selectedCategories.includes(slug) ? "active" : ""}" data-mr-cat="${slug}">
                  ${ICONS[iconKey] || ICONS.layers}<span>${t(labelKey)}</span>
                </button>
              `).join("")}
            </div>
          ` : ""}
        </div>

        <div class="mr-acc">
          <button type="button" class="mr-acc-head" data-mr-acc="content">
            <span>${t("filterIncludedContent")}</span>
            ${s.openSections.content ? ICONS.chevronUp : ICONS.chevronDown}
          </button>
          ${s.openSections.content ? `
            <div class="mr-acc-body">
              <div class="mr-search-wrap">
                <span class="mr-search-icon" style="left:10px;">${ICONS.search}</span>
                <input id="mr-content-search" class="mr-acc-search" placeholder="${esc(t("searchContentPlaceholder"))}" value="${esc(s.contentQuery)}">
              </div>
            </div>
          ` : ""}
        </div>

        <div class="mr-acc" style="border-bottom:none;">
          <button type="button" class="mr-acc-head" data-mr-acc="env">
            <span>${t("filterEnvironment")}${s.selectedEnvs.length ? `<span class="mr-filter-active-count">${s.selectedEnvs.length}</span>` : ""}</span>
            ${s.openSections.env ? ICONS.chevronUp : ICONS.chevronDown}
          </button>
          ${s.openSections.env ? `
            <div class="mr-acc-body">
              <button type="button" class="mr-filter-item ${s.selectedEnvs.includes("client") ? "active" : ""}" data-mr-env="client">
                ${ICONS.monitor}<span>${t("envClient")}</span>
              </button>
              <button type="button" class="mr-filter-item ${s.selectedEnvs.includes("server") ? "active" : ""}" data-mr-env="server">
                ${ICONS.server}<span>${t("envServer")}</span>
              </button>
            </div>
          ` : ""}
        </div>

        ${hasActiveFilters ? `<button type="button" id="mr-clear-filters" class="mr-clear-btn">${t("filterClearAll")}</button>` : ""}
      </aside>
    </div>
  `;
}

function renderWardrobePage() {
  const acc = activeAccount();
  const isMs = acc?.kind === "microsoft";
  const allCapes = [
    ...(acc?.capes || []),
    ...(state.store.customCapes || []).map((c) => ({
      id: c.id,
      alias: c.name,
      url: c.dataUrl,
      state: acc?.activeCapeId === c.id ? "ACTIVE" : "INACTIVE",
      local: true
    }))
  ];

  return `
    <div class="page-pad">
      <div class="page-header">
        <div>
          <h1 class="page-title">${t("navWardrobe")}</h1>
          <p class="page-subtitle">${isMs ? t("wardrobeSubMs") : t("wardrobeSubOffline")}</p>
        </div>
        <div class="toolbar">
          <button id="btn-upload-skin" class="btn btn-primary">${ICONS.upload}<span>${t("uploadSkin")}</span></button>
          <button id="btn-upload-cape" class="btn">${ICONS.plus}<span>${t("uploadCape")}</span></button>
        </div>
      </div>

      <div class="wardrobe-grid">
        <div class="card viewer-card">
          <canvas id="skin3d-canvas" class="skin-canvas"></canvas>
          <div class="toolbar" style="justify-content:center;">
            <button id="btn-vw-walk" class="btn ${state.viewerWalk ? "btn-primary" : ""}" style="padding:6px 11px;font-size:11.5px;">${t("viewerWalk")}</button>
            <button id="btn-vw-outer" class="btn ${state.viewerOuter ? "btn-primary" : ""}" style="padding:6px 11px;font-size:11.5px;">${t("viewerOuter")}</button>
            <button id="btn-vw-slim" class="btn ${state.previewSlim ? "btn-primary" : ""}" style="padding:6px 11px;font-size:11.5px;">${state.previewSlim ? "Slim (Alex)" : "Classic (Steve)"}</button>
            <button id="btn-vw-flip" class="btn" style="padding:6px 11px;font-size:11.5px;">${t("viewerFlip")}</button>
          </div>
          ${state.selectedSkinId ? `
            <button id="btn-apply-selected-skin" class="btn btn-primary" style="width:100%;">${ICONS.check}<span>${t("applySkin")}</span></button>
          ` : ""}
        </div>

        <div style="display:flex;flex-direction:column;gap:16px;">
          <div class="card">
            <div class="card-head">
              <span class="card-title">${t("skinLibraryCount", { n: state.store.skins.length })}</span>
            </div>
            ${state.store.skins.length === 0
      ? `<div class="empty-state" style="padding:20px;">${t("noSkinsHint")}</div>`
      : `<div class="skin-grid">
                  ${state.store.skins.map((sk) => `
                    <div class="skin-item ${state.selectedSkinId === sk.id ? "active" : ""}" data-select-skin="${esc(sk.id)}">
                      <img src="${esc(sk.avatarDataUrl)}" class="skin-avatar-lg" alt="">
                      <div style="font-size:12px;font-weight:700;text-align:center;">${esc(sk.name)}</div>
                      <div style="display:flex;gap:6px;align-items:center;">
                        <span class="chip" style="font-size:10px;padding:2px 7px;">${sk.variant}</span>
                        <button class="icon-btn-sm" data-del-skin="${esc(sk.id)}">${ICONS.trash}</button>
                      </div>
                    </div>
                  `).join("")}
                </div>`}
          </div>

          <div class="card">
            <div class="card-head">
              <span class="card-title">${t("capesCount", { n: allCapes.length })}</span>
              <button id="btn-hide-cape" class="btn" style="padding:5px 10px;font-size:11.5px;">${t("hideCape")}</button>
            </div>
            ${allCapes.length === 0
      ? `<div class="card-sub">${t("noCapesHint")}</div>`
      : `<div class="skin-grid">
                  ${allCapes.map((c) => `
                    <div class="skin-item ${c.state === "ACTIVE" ? "active" : ""}" data-select-cape="${esc(c.id)}" data-cape-local="${c.local ? "1" : "0"}" data-cape-url="${esc(c.url)}">
                      <div class="cape-preview"><canvas data-cape-canvas="${esc(c.url)}" width="40" height="64"></canvas></div>
                      <div style="font-size:12px;font-weight:700;text-align:center;">${esc(c.alias)}</div>
                      <span class="chip" style="font-size:10px;padding:2px 7px;">${c.local ? t("localTag") : "Mojang"}</span>
                    </div>
                  `).join("")}
                </div>`}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderVersionsPage() {
  const f = state.versionsFilter;
  const filtered = state.mcVersions.filter((v) => {
    if (v.versionType === "snapshot" && !f.snapshots) return false;
    if ((v.versionType === "old_beta" || v.versionType === "old_alpha") && !f.old) return false;
    if (f.query && !v.id.toLowerCase().includes(f.query.toLowerCase())) return false;
    return true;
  }).slice(0, 120);

  return `
    <div class="page-pad">
      <div class="page-header">
        <div>
          <h1 class="page-title">${t("navVersions")}</h1>
          <p class="page-subtitle">${t("versionsSub")}</p>
        </div>
        <button id="btn-refresh-versions" class="btn">${ICONS.sync}<span>${t("refresh")}</span></button>
      </div>

      <div class="card">
        <div class="card-head">
          <span class="card-title">${t("javaRuntimes")}</span>
        </div>
        <div class="skin-grid" style="grid-template-columns:repeat(auto-fill, minmax(210px, 1fr));">
          ${state.javaRuntimes.map((j) => `
            <div class="row-card" style="flex-direction:column;align-items:flex-start;gap:8px;">
              <div>
                <div class="row-title">Java ${j.majorVersion}</div>
                <div class="row-sub">${esc(j.component)}</div>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;width:100%;">
                <span class="chip ${j.installed ? "green" : ""}">${j.installed ? t("installedBadge") : t("missingBadge")}</span>
                ${!j.installed ? `<button class="btn btn-primary" style="padding:4px 10px;font-size:11px;" data-install-java="${esc(j.component)}" data-java-major="${j.majorVersion}">${t("download")}</button>` : ""}
              </div>
            </div>
          `).join("")}
        </div>
      </div>

      <div class="card">
        <div class="toolbar" style="margin-bottom:12px;">
          <input id="ver-search" class="input grow" placeholder="${esc(t("searchVersionPlaceholder"))}" value="${esc(f.query)}">
          <button id="ver-tog-snap" class="btn ${f.snapshots ? "btn-primary" : ""}">${t("snapshots")}</button>
          <button id="ver-tog-old" class="btn ${f.old ? "btn-primary" : ""}">${t("old")}</button>
        </div>
        <div class="list-stack" style="max-height:420px;overflow-y:auto;">
          ${filtered.map((v) => `
            <div class="row-card">
              <div>
                <div class="row-title">${esc(v.id)} ${v.installed ? `<span class="chip green" style="margin-left:6px;padding:1px 7px;font-size:10px;">${t("downloadedBadge")}</span>` : ""}</div>
                <div class="row-sub">${esc(v.versionType)} · ${fmtDate(v.releaseTime)}</div>
              </div>
              <div class="row-actions">
                <button class="btn" style="padding:5px 10px;font-size:11.5px;" data-quick-create-ver="${esc(v.id)}">${t("createInstanceFromVer")}</button>
                ${v.installed ? `<button class="icon-btn-sm" data-del-ver="${esc(v.id)}">${ICONS.trash}</button>` : ""}
              </div>
            </div>
          `).join("")}
        </div>
      </div>
    </div>
  `;
}

function getSettingsCtx() {
  return {
    settings: state.settings,
    system: state.system,
    store: state.store,
    updateInfo: state.updateInfo,
    updateProgress: state.updateProgress,
    activeAccount: activeAccount(),
    t,
    toast,
    onSaved: (saved) => {
      state.settings = saved;
      render();
    },
    onRunUpdateCheck: (showFeedback) => runUpdateCheck(showFeedback),
    onRedraw: () => render()
  };
}

function canLeaveSettings() {
  if (state.tab === "settings" && hasUnsavedChanges()) {
    toast(t("settingsUnsavedLeaveWarn"), "error");
    highlightUnsavedBar();
    return false;
  }
  return true;
}

function bindShellEvents() {
  document.getElementById("btn-rail-restart-update")?.addEventListener("click", async () => {
    try {
      await invoke("apply_pending_update", { restart: true });
    } catch (err) {
      toast(String(err), "error");
    }
  });
  document.getElementById("btn-sidebar-new")?.addEventListener("click", () => {
    if (!canLeaveSettings()) return;
    openCreateInstanceModal();
  });
  document.getElementById("btn-sidebar-import")?.addEventListener("click", () => {
    if (!canLeaveSettings()) return;
    startModpackImportFlow();
  });
  document.getElementById("btn-sidebar-update")?.addEventListener("click", async () => {
    if (state.updateInfo?.updateAvailable && state.updateInfo.release) {
      try {
        toast(t("updatingToast"), "info");
        await invoke("install_update", { release: state.updateInfo.release });
      } catch (err) {
        toast(String(err), "error");
      }
    } else {
      await runUpdateCheck(true);
    }
  });

  document.querySelectorAll("[data-ext-url]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      const url = el.dataset.extUrl;
      if (url) invoke("open_external_url", { url });
    });
  });

  document.querySelectorAll("[data-select-inst]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-ctx-btn]")) return;
      if (!canLeaveSettings()) return;
      switchToInstance(el.dataset.selectInst);
    });
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openInstanceContextMenu(el, el.dataset.selectInst);
    });
  });

  document.querySelectorAll("[data-ctx-btn]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openInstanceContextMenu(btn, btn.dataset.ctxBtn);
    });
  });

  document.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextTab = btn.dataset.nav;
      if (nextTab === state.tab) return;
      if (!canLeaveSettings()) return;
      if (nextTab === "settings" && state.tab !== "settings") {
        resetSettingsDraft(state.settings);
      }
      if (nextTab === "discover") {
        state.mr.detailHit = null;
        state.mr.detail = null;
      }
      state.tab = nextTab;
      render();
      ensureTabData(nextTab).then(() => {
        if (state.tab === nextTab) render();
      }).catch(() => { });
    });
  });

  document.getElementById("btn-rail-account")?.addEventListener("click", (e) => {
    e.stopPropagation();
    state.accountMenuOpen = !state.accountMenuOpen;
    renderAccountDropdown();
  });

  document.getElementById("btn-top-settings")?.addEventListener("click", async () => {
    if (state.tab !== "settings") {
      resetSettingsDraft(state.settings);
    }
    state.tab = "settings";
    render();
  });

  document.getElementById("btn-account-pill")?.addEventListener("click", (e) => {
    e.stopPropagation();
    state.accountMenuOpen = !state.accountMenuOpen;
    renderAccountDropdown();
  });
}

function renderSettingsPage() {
  return renderSettingsView(getSettingsCtx());
}

function bindSettingsEvents() {
  bindSettingsViewEvents(getSettingsCtx());
}

function openInstanceContextMenu(anchor, instId) {
  document.querySelector(".context-menu")?.remove();
  const rect = anchor.getBoundingClientRect();
  const menu = document.createElement("div");
  menu.className = "context-menu";
  menu.style.left = `${Math.min(window.innerWidth - 200, rect.left)}px`;
  menu.style.top = `${Math.min(window.innerHeight - 220, rect.bottom + 4)}px`;
  menu.innerHTML = `
    <button class="dropdown-item" data-c="edit">${ICONS.sliders}<span>${t("edit")}</span></button>
    <button class="dropdown-item" data-c="folder">${ICONS.folder}<span>${t("openFolder")}</span></button>
    <button class="dropdown-item" data-c="dup">${ICONS.copy}<span>${t("duplicate")}</span></button>
    <button class="dropdown-item" data-c="export">${ICONS.share}<span>${t("exportModpack")}</span></button>
    <div class="dropdown-sep"></div>
    <button class="dropdown-item danger" data-c="del">${ICONS.trash}<span>${t("delete")}</span></button>
  `;
  document.body.appendChild(menu);

  menu.querySelectorAll("[data-c]").forEach((item) => {
    item.addEventListener("click", async () => {
      menu.remove();
      const act = item.dataset.c;
      const inst = state.store.instances.find((i) => i.id === instId);
      if (!inst) return;
      if (act === "edit") openEditInstanceModal(inst);
      if (act === "folder") invoke("open_instance_folder", { instanceId: instId, subfolder: null });
      if (act === "dup") {
        try {
          await invoke("duplicate_instance", { instanceId: instId });
          await refreshBootstrap();
          toast(t("instanceDuplicatedToast"), "success");
          render();
        } catch (err) {
          toast(String(err), "error");
        }
      }
      if (act === "export") openExportModpackModal(inst);
      if (act === "del") {
        try {
          await invoke("delete_instance", { instanceId: instId });
          await refreshBootstrap();
          toast(t("instanceDeletedToast"), "info");
          render();
        } catch (err) {
          toast(String(err), "error");
        }
      }
    });
  });
}

function bindActivePageEvents() {
  if (state.tab === "home") bindHomeGridEvents();
  if (state.tab === "instance") bindHomeEvents();
  if (state.tab === "discover" || state.tab === "mods" || state.tab === "packs") {
    if (state.mr.detailHit) bindProjectDetailEvents();
    else bindModrinthEvents();
  }
  if (state.tab === "wardrobe") bindWardrobeEvents();
  if (state.tab === "screenshots") bindScreenshotsEvents();
  if (state.tab === "versions") bindVersionsEvents();
  if (state.tab === "settings") bindSettingsEvents();
}

function switchToInstance(id) {
  state.store.activeInstanceId = id;
  state.tab = "instance";
  state.subtab = "mods";
  state.ic.query = "";
  state.ic.filter = "all";
  state.ic.visibleCount = 100;
  state.installedMods = [];
  state.worlds = [];
  state.packs = [];
  state.screenshots = [];
  modIconFetchSeq++;
  render();
  invoke("set_active_instance", { instanceId: id }).catch(() => { });
  loadActiveInstanceDetails().then(() => {
    if (state.tab === "instance" && state.store.activeInstanceId === id) render();
  });
}

function bindHomeGridCards() {
  document.querySelectorAll("[data-home-open-inst]").forEach((card) => {
    card.addEventListener("click", () => {
      switchToInstance(card.dataset.homeOpenInst);
    });
    card.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openInstanceContextMenu(card, card.dataset.homeOpenInst);
    });
  });
}

function bindHomeGridEvents() {
  document.getElementById("btn-empty-create")?.addEventListener("click", () => openCreateInstanceModal());
  document.getElementById("btn-empty-import")?.addEventListener("click", () => startModpackImportFlow());
  document.getElementById("btn-home-new")?.addEventListener("click", () => openCreateInstanceModal());

  document.getElementById("home-search")?.addEventListener("input", (e) => {
    state.homeFilter.query = e.target.value;
    const grid = document.getElementById("home-inst-grid");
    if (grid) {
      grid.innerHTML = renderHomeInstancesCards(getFilteredHomeInstances());
      bindHomeGridCards();
    }
  });

  document.getElementById("home-sort")?.addEventListener("change", (e) => {
    state.homeFilter.sort = e.target.value;
    render();
  });

  document.querySelectorAll("[data-home-loader]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ld = btn.dataset.homeLoader;
      state.homeFilter.loader = state.homeFilter.loader === ld ? "all" : ld;
      render();
    });
  });

  bindHomeGridCards();
}

function bindHomeEvents() {
  document.getElementById("btn-empty-create")?.addEventListener("click", () => openCreateInstanceModal());
  document.getElementById("btn-empty-import")?.addEventListener("click", () => startModpackImportFlow());
  const inst = activeInstance();
  if (!inst) return;

  document.getElementById("btn-play-inst")?.addEventListener("click", async () => {
    if (state.running.has(inst.id)) {
      invoke("stop_instance", { instanceId: inst.id });
      return;
    }
    try {
      state.logs[inst.id] = [];
      state.progress[inst.id] = { instanceId: inst.id, stage: "files", label: t("startingLabel"), percent: 2 };
      render();
      await invoke("launch_instance", { instanceId: inst.id });
    } catch (err) {
      delete state.progress[inst.id];
      toast(String(err), "error");
      render();
    }
  });

  document.getElementById("btn-version-manage")?.addEventListener("click", () => openEditInstanceModal(inst));
  document.getElementById("btn-inst-settings")?.addEventListener("click", () => openEditInstanceModal(inst));
  document.getElementById("btn-inst-folder")?.addEventListener("click", () => invoke("open_instance_folder", { instanceId: inst.id, subfolder: null }));
  document.getElementById("btn-inst-export")?.addEventListener("click", () => openExportModpackModal(inst));
  document.getElementById("btn-hero-import")?.addEventListener("click", () => startModpackImportFlow());

  document.querySelectorAll("[data-subtab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.subtab;
      if (state.subtab === next) return;
      state.subtab = next;
      state.ic.query = "";
      state.ic.visibleCount = 100;
      render();
      loadActiveInstanceDetails().then(() => {
        if (state.tab === "instance" && state.subtab === next) render();
      });
    });
  });

  document.getElementById("ic-search")?.addEventListener("input", (e) => {
    state.ic.query = e.target.value;
    state.ic.visibleCount = 100;
    const box = document.getElementById("ic-table-body");
    if (box) {
      const rows = getFilteredInstalledMods();
      const shown = rows.slice(0, state.ic.visibleCount);
      box.innerHTML = renderInstalledModsRows(shown, Math.max(0, rows.length - shown.length));
      bindModRowActions(inst);
    }
  });

  document.getElementById("ic-sort")?.addEventListener("change", (e) => {
    state.ic.sort = e.target.value;
    render();
  });

  document.getElementById("ic-refresh")?.addEventListener("click", () => {
    loadActiveInstanceDetails().then(() => {
      if (state.tab === "instance" && state.subtab === "mods") render();
    });
  });

  document.querySelectorAll("[data-ic-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.icFilter;
      state.ic.filter = state.ic.filter === f ? "all" : f;
      render();
    });
  });

  document.getElementById("ic-pack-search")?.addEventListener("input", (e) => {
    state.ic.query = e.target.value;
    state.ic.visibleCount = 100;
    const box = document.getElementById("ic-pack-body");
    if (box) {
      const rows = getFilteredPacks();
      const shown = rows.slice(0, state.ic.visibleCount);
      box.innerHTML = renderPacksRows(shown, Math.max(0, rows.length - shown.length));
      bindShowMorePack();
    }
  });

  document.querySelectorAll("[data-ic-ptab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = btn.dataset.icPtab;
      state.ic.packTab = state.ic.packTab === p ? "all" : p;
      render();
    });
  });

  bindModRowActions(inst);
  bindShowMorePack();

  document.getElementById("btn-open-shots")?.addEventListener("click", () => invoke("open_instance_folder", { instanceId: inst.id, subfolder: "screenshots" }));
  document.getElementById("btn-refresh-releases")?.addEventListener("click", async () => {
    await loadReleases();
    render();
  });

  document.querySelectorAll("[data-shot-url]").forEach((el) => {
    el.addEventListener("click", () => openModalSimple(`
      <div style="padding:16px;">
        <div class="card-head">
          <span class="card-title">${esc(el.dataset.shotIdx)}</span>
          <button class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button>
        </div>
        <img src="${esc(el.dataset.shotUrl)}" style="width:100%;border-radius:10px;display:block;">
      </div>
    `, 760));
  });

  document.getElementById("btn-mod-local")?.addEventListener("click", async () => {
    try {
      const added = await invoke("pick_and_install_local_mod", { instanceId: inst.id });
      if (added) {
        toast(t("localModAddedToast", { name: added }), "success");
        await loadActiveInstanceDetails();
        render();
      }
    } catch (err) {
      toast(String(err), "error");
    }
  });

  document.getElementById("btn-mod-browse")?.addEventListener("click", (e) => {
    const bType = e.currentTarget.dataset.browseType || "mod";
    state.mr.targetId = inst.id;
    state.mr.projectType = bType;
    state.mr.query = "";
    state.mr.detailHit = null;
    state.mr.selectedCategories = [];
    state.mr.versionFilterManual = false;
    state.mr.loaderFilterManual = false;
    state.mr.offset = 0;
    state.mr.loading = true;
    state.tab = "discover";
    render();
    runModrinthSearch(0).then(() => {
      if (state.tab === "discover") render();
    });
  });

  document.getElementById("ic-pack-refresh")?.addEventListener("click", () => {
    loadActiveInstanceDetails().then(() => {
      if (state.tab === "instance") render();
    });
  });

  document.getElementById("btn-mod-folder")?.addEventListener("click", () => invoke("open_instance_folder", { instanceId: inst.id, subfolder: "mods" }));

  document.getElementById("btn-worlds-folder")?.addEventListener("click", () => invoke("open_instance_folder", { instanceId: inst.id, subfolder: "saves" }));
  document.getElementById("btn-worlds-refresh")?.addEventListener("click", () => {
    loadActiveInstanceDetails().then(() => {
      if (state.tab === "instance" && state.subtab === "worlds") render();
    });
  });
  document.getElementById("worlds-search")?.addEventListener("input", (e) => {
    state.ic.query = e.target.value;
    render();
    const inp = document.getElementById("worlds-search");
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  });
  document.querySelectorAll("[data-world-play]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("btn-play-inst")?.click();
    });
  });
  document.querySelectorAll("[data-world-ctx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const folder = btn.dataset.worldCtx;
      document.querySelector(".context-menu")?.remove();
      const rect = btn.getBoundingClientRect();
      const menu = document.createElement("div");
      menu.className = "context-menu";
      menu.style.left = `${Math.min(window.innerWidth - 190, rect.right - 170)}px`;
      menu.style.top = `${Math.min(window.innerHeight - 110, rect.bottom + 4)}px`;
      menu.innerHTML = `
        <button type="button" class="dropdown-item" data-wc="folder">${ICONS.folder}<span>${t("openFolder")}</span></button>
        <div class="dropdown-sep"></div>
        <button type="button" class="dropdown-item danger" data-wc="del">${ICONS.trash}<span>${t("deleteWorldBtn")}</span></button>
      `;
      document.body.appendChild(menu);

      menu.querySelector('[data-wc="folder"]')?.addEventListener("click", () => {
        menu.remove();
        invoke("open_instance_folder", { instanceId: inst.id, subfolder: `saves/${folder}` });
      });

      menu.querySelector('[data-wc="del"]')?.addEventListener("click", () => {
        menu.remove();
        openModalSimple(`
          <div style="padding:22px;">
            <div class="card-head">
              <span class="card-title">${t("deleteWorldTitle")}</span>
              <button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button>
            </div>
            <p class="card-sub" style="white-space:normal;line-height:1.5;margin-bottom:18px;color:var(--text-soft);">
              <strong style="color:var(--text);">${esc(folder)}</strong> ${esc(t("deleteWorldConfirm"))}
            </p>
            <div class="toolbar" style="justify-content:flex-end;">
              <button type="button" class="btn" id="modal-cancel-btn">${t("cancel")}</button>
              <button type="button" class="btn btn-danger" id="btn-confirm-del-world">${ICONS.trash}<span>${t("delete")}</span></button>
            </div>
          </div>
        `, 440);
        document.getElementById("btn-confirm-del-world")?.addEventListener("click", async () => {
          closeModal();
          try {
            await invoke("delete_world", { instanceId: inst.id, folder });
            toast(t("worldDeletedToast"), "info");
            await loadActiveInstanceDetails();
            render();
          } catch (err) {
            toast(String(err), "error");
          }
        });
      });
    });
  });

  document.getElementById("btn-open-rp")?.addEventListener("click", () => invoke("open_instance_folder", { instanceId: inst.id, subfolder: "resourcepacks" }));
  document.getElementById("btn-open-sp")?.addEventListener("click", () => invoke("open_instance_folder", { instanceId: inst.id, subfolder: "shaderpacks" }));

  document.getElementById("sw-inst-sync")?.addEventListener("click", async () => {
    const updated = { ...inst, syncSettings: !inst.syncSettings };
    await invoke("update_instance", { instance: updated });
    await refreshBootstrap();
    await loadActiveInstanceDetails();
    render();
  });

  document.getElementById("sw-inst-servers")?.addEventListener("click", async () => {
    const updated = { ...inst, syncServers: !inst.syncServers };
    await invoke("update_instance", { instance: updated });
    await refreshBootstrap();
    await loadActiveInstanceDetails();
    render();
  });

  document.getElementById("btn-sync-pull")?.addEventListener("click", async () => {
    const n = await invoke("pull_shared_settings", { instanceId: inst.id });
    toast(t("pulledKeysToast", { n }), "success");
    await loadActiveInstanceDetails();
    render();
  });

  document.getElementById("btn-sync-push")?.addEventListener("click", async () => {
    const n = await invoke("push_instance_settings", { instanceId: inst.id });
    toast(t("pushedKeysToast", { n }), "success");
    await loadActiveInstanceDetails();
    render();
  });

  document.getElementById("btn-sync-all")?.addEventListener("click", async () => {
    const n = await invoke("sync_all_instances");
    toast(t("syncedAllToast", { n }), "success");
    await loadActiveInstanceDetails();
    render();
  });

  document.getElementById("btn-save-shared-opts")?.addEventListener("click", async () => {
    const text = document.getElementById("ta-shared-opts").value;
    await invoke("write_shared_options", { content: text });
    toast(t("saveSharedOptionsOk"), "success");
    await loadActiveInstanceDetails();
    render();
  });

  document.querySelectorAll("[data-log-level]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.consoleFilter.level = btn.dataset.logLevel;
      render();
    });
  });

  document.getElementById("console-search")?.addEventListener("input", (e) => {
    state.consoleFilter.query = e.target.value;
    const box = document.querySelector(".js-live-log");
    if (box) box.dataset.filterQuery = e.target.value;
  });

  document.getElementById("btn-log-copy")?.addEventListener("click", () => {
    navigator.clipboard.writeText((state.logs[inst.id] || []).join("\n"));
    toast(t("logsCopiedToast"), "success");
  });

  document.getElementById("btn-log-clear")?.addEventListener("click", async () => {
    await invoke("clear_instance_logs", { instanceId: inst.id });
    state.logs[inst.id] = [];
    render();
  });

  document.querySelectorAll(".js-live-log").forEach((box) => {
    box.scrollTop = box.scrollHeight;
  });
}

function bindModrinthEvents() {
  const s = state.mr;

  document.getElementById("btn-page-import-pack")?.addEventListener("click", () => startModpackImportFlow());

  document.querySelectorAll("[data-mr-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.mrTab;
      if (next === s.projectType) return;
      s.projectType = next;
      if (mrSearchTimer) { clearTimeout(mrSearchTimer); mrSearchTimer = null; }
      s.selectedCategories = [];
      s.offset = 0;
      s.versionFilterManual = false;
      s.loaderFilterManual = false;
      s.detailHit = null;
      s.loading = true;
      state.tab = "discover";
      render();
      runModrinthSearch(0).then(() => {
        if (state.tab === "discover" && s.projectType === next) render();
      });
    });
  });

  document.querySelectorAll("[data-mr-card]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest(".mr-card-side") || e.target.closest("[data-mr-install]") || e.target.closest("[data-mr-open]")) return;
      const pid = card.dataset.mrCard;
      const hit = (s.results?.hits || []).find((h) => h.projectId === pid);
      if (hit) openProjectDetail(hit);
    });
  });

  document.getElementById("mr-search-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (mrSearchTimer) { clearTimeout(mrSearchTimer); mrSearchTimer = null; }
    s.query = document.getElementById("mr-query")?.value || "";
    await runModrinthSearch(0);
    render();
  });

  document.getElementById("mr-query")?.addEventListener("input", (e) => {
    s.query = e.target.value;
    if (mrSearchTimer) clearTimeout(mrSearchTimer);
    const typedVal = s.query;
    mrSearchTimer = setTimeout(async () => {
      mrSearchTimer = null;
      if (state.tab !== "discover" || s.detailHit) return;
      await runModrinthSearch(0);
      if (state.tab !== "discover" || s.detailHit || s.query !== typedVal) return;
      const activeEl = document.activeElement;
      const wasFocused = activeEl && activeEl.id === "mr-query";
      const selStart = wasFocused ? activeEl.selectionStart : null;
      const selEnd = wasFocused ? activeEl.selectionEnd : null;
      render();
      if (wasFocused) {
        const nextInput = document.getElementById("mr-query");
        if (nextInput) {
          nextInput.focus();
          if (selStart !== null && selEnd !== null) {
            nextInput.setSelectionRange(selStart, selEnd);
          }
        }
      }
    }, 250);
  });

  document.getElementById("mr-target")?.addEventListener("change", async (e) => {
    s.targetId = e.target.value;
    s.versionFilterManual = false;
    s.loaderFilterManual = false;
    await runModrinthSearch(0);
    render();
  });

  document.getElementById("mr-sort")?.addEventListener("change", async (e) => {
    s.index = e.target.value;
    await runModrinthSearch(0);
    render();
  });

  document.getElementById("mr-limit")?.addEventListener("change", async (e) => {
    s.limit = Number(e.target.value) || 20;
    await runModrinthSearch(0);
    render();
  });

  document.querySelectorAll("[data-mr-page]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const page = Number(btn.dataset.mrPage);
      if (!page || page < 1) return;
      await runModrinthSearch((page - 1) * s.limit);
      render();
      const scroller = document.getElementById("content-scroll");
      if (scroller) scroller.scrollTop = 0;
    });
  });

  document.getElementById("mr-hide-installed")?.addEventListener("click", () => {
    s.hideInstalled = !s.hideInstalled;
    render();
  });

  document.querySelectorAll("[data-mr-acc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.mrAcc;
      s.openSections[key] = !s.openSections[key];
      render();
    });
  });

  document.getElementById("mr-ver-search")?.addEventListener("input", (e) => {
    s.versionSearch = e.target.value;
    render();
    const inp = document.getElementById("mr-ver-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });

  document.getElementById("mr-content-search")?.addEventListener("input", (e) => {
    s.contentQuery = e.target.value;
    render();
    const inp = document.getElementById("mr-content-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });

  document.querySelectorAll("[data-mr-ver]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      s.selectedVersion = btn.dataset.mrVer;
      s.versionFilterManual = true;
      await runModrinthSearch(0);
      render();
    });
  });

  document.querySelectorAll("[data-mr-loader]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ld = btn.dataset.mrLoader;
      const cur = s.loaderFilterManual ? s.selectedLoader : "";
      s.selectedLoader = cur === ld ? "" : ld;
      s.loaderFilterManual = true;
      await runModrinthSearch(0);
      render();
    });
  });

  document.querySelectorAll("[data-mr-cat]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cat = btn.dataset.mrCat;
      const idx = s.selectedCategories.indexOf(cat);
      if (idx >= 0) s.selectedCategories.splice(idx, 1);
      else s.selectedCategories.push(cat);
      await runModrinthSearch(0);
      render();
    });
  });

  document.querySelectorAll("[data-mr-env]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const env = btn.dataset.mrEnv;
      const idx = s.selectedEnvs.indexOf(env);
      if (idx >= 0) s.selectedEnvs.splice(idx, 1);
      else s.selectedEnvs.push(env);
      await runModrinthSearch(0);
      render();
    });
  });

  document.getElementById("mr-clear-filters")?.addEventListener("click", async () => {
    s.selectedCategories = [];
    s.selectedEnvs = [];
    s.selectedVersion = "";
    s.selectedLoader = "";
    s.versionFilterManual = true;
    s.loaderFilterManual = true;
    s.contentQuery = "";
    s.versionSearch = "";
    await runModrinthSearch(0);
    render();
  });

  document.querySelectorAll("[data-mr-open]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const url = btn.dataset.mrOpen;
      if (url) invoke("open_external_url", { url });
    });
  });

  document.querySelectorAll("[data-mr-install]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      const pid = btn.dataset.mrInstall;
      const title = btn.dataset.mrTitle;
      const ptype = btn.dataset.mrType || s.projectType;

      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span><span>${t("installing")}</span>`;
      try {
        if (ptype === "modpack") {
          const created = await invoke("install_modrinth_modpack", { projectId: pid });
          await refreshBootstrap();
          state.store.activeInstanceId = created.id;
          state.tab = "instance";
          state.subtab = "mods";
          toast(t("modpackInstalledToast", { name: created.name }), "success");
          render();
        } else if (ptype === "resourcepack" || ptype === "shader" || ptype === "datapack") {
          const targetId = s.targetId || state.store.activeInstanceId;
          if (!targetId) throw new Error(t("needInstanceFirst"));
          const file = await invoke("install_modrinth_pack", {
            instanceId: targetId,
            projectId: pid,
            projectType: ptype
          });
          toast(t("packInstalledToast", { title, file }), "success");
          btn.classList.add("installed");
          btn.innerHTML = `${ICONS.check}<span>${t("installed")}</span>`;
        } else {
          const targetId = s.targetId || state.store.activeInstanceId;
          if (!targetId) throw new Error(t("needInstanceFirst"));
          const installed = await invoke("install_modrinth_mod", {
            instanceId: targetId,
            projectId: pid,
            projectTitle: title
          });
          await refreshBootstrap();
          toast(t("modInstalledToast", { title, n: installed.length }), "success");
          btn.classList.add("installed");
          btn.innerHTML = `${ICONS.check}<span>${t("installed")}</span>`;
        }
      } catch (err) {
        toast(String(err), "error");
        btn.disabled = false;
        btn.innerHTML = `${ICONS.plus}<span>${t("install")}</span>`;
      }
    });
  });
}

async function bindWardrobeEvents() {
  const canvas = document.getElementById("skin3d-canvas");
  const acc = activeAccount();
  if (canvas) {
    state.skinViewer = new SkinViewer3D(canvas);
    state.skinViewer.walk = state.viewerWalk;
    state.skinViewer.outer = state.viewerOuter;
    state.skinViewer.setSlim(state.previewSlim);

    let skinSrc = state.previewSkinUrl;
    if (!skinSrc) {
      if (acc?.localSkinPath) {
        skinSrc = await invoke("fetch_texture_data_url", { target: acc.localSkinPath }).catch(() => null);
      } else if (acc?.skinUrl) {
        skinSrc = await invoke("fetch_texture_data_url", { target: acc.skinUrl }).catch(() => null);
      }
    }
    state.skinViewer?.setSkin(skinSrc || createDefaultSkinDataUrl());

    let capeSrc = state.previewCapeUrl;
    if (!capeSrc && acc?.activeCapeId) {
      const localC = state.store.customCapes.find((c) => c.id === acc.activeCapeId);
      const msC = acc.capes?.find((c) => c.id === acc.activeCapeId);
      if (localC) capeSrc = localC.dataUrl;
      else if (msC?.url) capeSrc = await invoke("fetch_texture_data_url", { target: msC.url }).catch(() => null);
    }
    state.skinViewer?.setCape(capeSrc || (acc?.activeCapeId === null ? null : createBoggedCapeDataUrl()));
  }

  document.querySelectorAll("[data-cape-canvas]").forEach(async (cv) => {
    const target = cv.dataset.capeCanvas;
    const dataUrl = target.startsWith("data:")
      ? target
      : await invoke("fetch_texture_data_url", { target }).catch(() => null);
    if (!dataUrl) return;
    const img = new Image();
    img.onload = () => {
      const ctx = cv.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 1, 1, 10, 16, 0, 0, cv.width, cv.height);
    };
    img.src = dataUrl;
  });

  document.getElementById("btn-vw-walk")?.addEventListener("click", () => {
    state.viewerWalk = !state.viewerWalk;
    if (state.skinViewer) state.skinViewer.walk = state.viewerWalk;
    document.getElementById("btn-vw-walk").classList.toggle("btn-primary", state.viewerWalk);
  });

  document.getElementById("btn-vw-outer")?.addEventListener("click", () => {
    state.viewerOuter = !state.viewerOuter;
    if (state.skinViewer) state.skinViewer.outer = state.viewerOuter;
    document.getElementById("btn-vw-outer").classList.toggle("btn-primary", state.viewerOuter);
  });

  document.getElementById("btn-vw-slim")?.addEventListener("click", () => {
    state.previewSlim = !state.previewSlim;
    state.skinViewer?.setSlim(state.previewSlim);
    document.getElementById("btn-vw-slim").textContent = state.previewSlim ? "Slim (Alex)" : "Classic (Steve)";
    document.getElementById("btn-vw-slim").classList.toggle("btn-primary", state.previewSlim);
  });

  document.getElementById("btn-vw-flip")?.addEventListener("click", () => {
    if (state.skinViewer) {
      state.skinViewer.yaw = state.skinViewer.yaw > 1.5 ? -0.35 : Math.PI - 0.35;
    }
  });

  document.getElementById("btn-upload-skin")?.addEventListener("click", async () => {
    openModalSimple(`
      <form id="skin-upload-form" style="padding:22px;">
        <div class="card-head"><span class="card-title">${t("addSkinTitle")}</span><button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button></div>
        <div class="field"><label class="field-label">${t("skinNameLabel")}</label><input id="sk-name" class="input" placeholder="${esc(t("skinNamePlaceholder"))}"></div>
        <div class="field"><label class="field-label">${t("skinVariantLabel")}</label><select id="sk-var" class="select"><option value="classic">${t("variantClassic")}</option><option value="slim">${t("variantSlim")}</option></select></div>
        <div class="toolbar" style="justify-content:flex-end;margin-top:16px;">
          <button type="button" class="btn" id="modal-cancel-btn">${t("cancel")}</button>
          <button type="submit" class="btn btn-primary">${t("pickPngAdd")}</button>
        </div>
      </form>
    `);
    document.getElementById("skin-upload-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("sk-name").value;
      const variant = document.getElementById("sk-var").value;
      closeModal();
      try {
        const added = await invoke("pick_and_add_skin", { name, variant });
        if (added) {
          await refreshBootstrap();
          state.selectedSkinId = added.id;
          state.previewSkinUrl = added.dataUrl;
          state.previewSlim = added.variant === "slim";
          toast(t("skinAddedToast"), "success");
          render();
        }
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.getElementById("btn-upload-cape")?.addEventListener("click", async () => {
    openModalSimple(`
      <form id="cape-upload-form" style="padding:22px;">
        <div class="card-head"><span class="card-title">${t("addCapeTitle")}</span><button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button></div>
        <div class="field"><label class="field-label">${t("capeNameLabel")}</label><input id="cp-name" class="input" placeholder="${esc(t("capeNamePlaceholder"))}"></div>
        <div class="toolbar" style="justify-content:flex-end;margin-top:16px;">
          <button type="button" class="btn" id="modal-cancel-btn">${t("cancel")}</button>
          <button type="submit" class="btn btn-primary">${t("pickPngAdd")}</button>
        </div>
      </form>
    `);
    document.getElementById("cape-upload-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("cp-name").value;
      closeModal();
      try {
        const added = await invoke("pick_and_add_cape", { name });
        if (added) {
          await refreshBootstrap();
          toast(t("capeAddedToast"), "success");
          render();
        }
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.querySelectorAll("[data-select-skin]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-del-skin]")) return;
      const sk = state.store.skins.find((s) => s.id === el.dataset.selectSkin);
      if (!sk) return;
      state.selectedSkinId = sk.id;
      state.previewSkinUrl = sk.dataUrl;
      state.previewSlim = sk.variant === "slim";
      render();
    });
  });

  document.querySelectorAll("[data-del-skin]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await invoke("delete_skin", { skinId: btn.dataset.delSkin });
      await refreshBootstrap();
      if (state.selectedSkinId === btn.dataset.delSkin) state.selectedSkinId = null;
      render();
    });
  });

  document.getElementById("btn-apply-selected-skin")?.addEventListener("click", async () => {
    try {
      await invoke("apply_skin", {
        skinId: state.selectedSkinId,
        variant: state.previewSlim ? "slim" : "classic"
      });
      await refreshBootstrap();
      toast(t("skinAppliedToast"), "success");
      render();
    } catch (err) {
      toast(String(err), "error");
    }
  });

  document.querySelectorAll("[data-select-cape]").forEach((el) => {
    el.addEventListener("click", async () => {
      const capeId = el.dataset.selectCape;
      const isLocal = el.dataset.capeLocal === "1";
      try {
        await invoke("set_active_cape", { capeId, isLocal });
        state.previewCapeUrl = el.dataset.capeUrl;
        await refreshBootstrap();
        toast(t("capeActivatedToast"), "success");
        render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.getElementById("btn-hide-cape")?.addEventListener("click", async () => {
    try {
      await invoke("set_active_cape", { capeId: null, isLocal: acc?.kind !== "microsoft" });
      state.previewCapeUrl = null;
      await refreshBootstrap();
      toast(t("capeHiddenToast"), "info");
      render();
    } catch (err) {
      toast(String(err), "error");
    }
  });
}

function bindVersionsEvents() {
  document.getElementById("btn-refresh-versions")?.addEventListener("click", async () => {
    state.versionsLoaded = false;
    await ensureTabData("versions");
    render();
  });

  document.getElementById("ver-search")?.addEventListener("input", (e) => {
    state.versionsFilter.query = e.target.value;
    render();
    const inp = document.getElementById("ver-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });

  document.getElementById("ver-tog-snap")?.addEventListener("click", () => {
    state.versionsFilter.snapshots = !state.versionsFilter.snapshots;
    render();
  });

  document.getElementById("ver-tog-old")?.addEventListener("click", () => {
    state.versionsFilter.old = !state.versionsFilter.old;
    render();
  });

  document.querySelectorAll("[data-install-java]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = t("downloading");
      try {
        await invoke("install_java_runtime", {
          component: btn.dataset.installJava,
          majorVersion: Number(btn.dataset.javaMajor)
        });
        state.javaRuntimes = await invoke("list_java_runtimes");
        toast(t("javaInstalledToast"), "success");
        render();
      } catch (err) {
        toast(String(err), "error");
        btn.disabled = false;
        btn.textContent = t("download");
      }
    });
  });

  document.querySelectorAll("[data-quick-create-ver]").forEach((btn) => {
    btn.addEventListener("click", () => openCreateInstanceModal(btn.dataset.quickCreateVer));
  });

  document.querySelectorAll("[data-del-ver]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await invoke("delete_cached_version", { versionId: btn.dataset.delVer });
      state.versionsLoaded = false;
      await ensureTabData("versions");
      render();
    });
  });
}

async function openCreateInstanceModal(preselectedVersion = null) {
  if (!state.versionsLoaded) {
    try {
      state.mcVersions = await invoke("list_mc_versions");
      state.versionsLoaded = true;
    } catch (err) {
      toast(String(err), "error");
    }
  }
  const latestRel = state.mcVersions.find((v) => v.versionType === "release")?.id || "1.21.4";
  const draft = {
    mode: "modded",
    loader: "fabric",
    mcVersion: preselectedVersion || latestRel,
    loaderVersions: [],
    loaderVersion: "",
    name: "",
    search: "",
    snapshots: false,
    old: false,
    syncSettings: true
  };

  const root = document.getElementById("modal-root");
  root.classList.remove("hidden");

  const loadLoaderVers = async () => {
    if (draft.mode === "vanilla" || draft.mode === "bedrock") {
      draft.loaderVersions = [];
      draft.loaderVersion = "";
      return;
    }
    try {
      const list = await invoke("list_loader_versions", {
        loader: draft.loader,
        mcVersion: draft.mcVersion
      });
      draft.loaderVersions = list;
      draft.loaderVersion = list.find((v) => v.stable)?.version || list[0]?.version || "";
    } catch {
      draft.loaderVersions = [];
      draft.loaderVersion = "";
    }
  };

  const draw = () => {
    const activeLoader = draft.mode === "vanilla" ? "vanilla" : draft.mode === "bedrock" ? "bedrock" : draft.loader;
    const autoName = draft.name.trim() || (draft.mode === "bedrock"
      ? "Minecraft Bedrock"
      : `${activeLoader === "vanilla" ? "Minecraft" : activeLoader.charAt(0).toUpperCase() + activeLoader.slice(1)} ${draft.mcVersion}`);
    const filtered = state.mcVersions.filter((v) => {
      if (v.versionType === "snapshot" && !draft.snapshots) return false;
      if ((v.versionType === "old_beta" || v.versionType === "old_alpha") && !draft.old) return false;
      if (draft.search && !v.id.toLowerCase().includes(draft.search.toLowerCase())) return false;
      return true;
    }).slice(0, 80);

    const slugHint = autoName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "instance";

    root.innerHTML = `
      <div class="modal-create">
        <div class="modal-body-split">
          <div class="modal-left">
            <div style="display:flex;align-items:center;gap:12px;">
              <div class="inst-icon" style="width:44px;height:44px;">${loaderIcon(activeLoader)}</div>
              <div style="min-width:0;">
                <div style="font-size:17px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(autoName)}</div>
                <div class="card-sub">${draft.mode === "vanilla" ? t("vanillaDesc") : draft.mode === "bedrock" ? t("bedrockDesc") : t("moddedDesc")}</div>
              </div>
            </div>

            <div class="field" style="margin:0;">
              <label class="field-label">${t("instanceNameLabel")}</label>
              <input id="ci-name" class="input" value="${esc(draft.name)}" placeholder="${esc(autoName)}">
            </div>

            <div class="type-card ${draft.mode === "vanilla" ? "active" : ""}" id="ci-mode-vanilla">
              <img src="assets/loader-vanilla.png" alt="Vanilla">
              <div>
                <div style="font-weight:700;font-size:13px;">Vanilla</div>
                <div class="card-sub">${t("vanillaSub")}</div>
              </div>
            </div>

            <div class="type-card ${draft.mode === "modded" ? "active" : ""}" id="ci-mode-modded">
              <img id="ci-modded-rotator" src="assets/loader-fabric.png" alt="Modded">
              <div>
                <div style="font-weight:700;font-size:13px;">${t("modded")}</div>
                <div class="card-sub">${t("moddedSub")}</div>
              </div>
            </div>

            <div class="ci-mode-sep"></div>

            <div class="type-card ${draft.mode === "bedrock" ? "active" : ""}" id="ci-mode-bedrock">
              <img src="assets/loader-bedrock.png" alt="Bedrock">
              <div>
                <div style="font-weight:700;font-size:13px;">${t("bedrockTitle")}</div>
                <div class="card-sub">${t("bedrockSub")}</div>
              </div>
            </div>

            ${draft.mode !== "bedrock" ? `
              <div class="toggle-row" style="border:none;padding:4px 0;">
                <span style="font-size:12px;color:var(--text-soft);">${t("syncCommonToggle")}</span>
                <div class="switch ${draft.syncSettings ? "on" : ""}" id="ci-sync"></div>
              </div>
            ` : ""}

            <div style="flex:1;"></div>
            <button id="ci-import" class="btn" style="width:100%;font-size:12px;">${ICONS.download}<span>${t("importModpack")}...</span></button>
          </div>

          <div class="modal-right">
            ${draft.mode === "bedrock" ? `
              <div>
                <h2 style="font-size:24px;font-weight:800;letter-spacing:-0.02em;margin-bottom:4px;">${t("bedrockNewTitle")}</h2>
                <p class="card-sub">${t("bedrockNewSub")}</p>
              </div>
              <div class="bedrock-info-card">
                <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
                  <img src="assets/loader-bedrock.png" alt="Bedrock" style="width:36px;height:36px;object-fit:contain;">
                  <strong style="color:var(--text);font-size:14px;">${t("bedrockTitle")}</strong>
                </div>
                <p>${t("bedrockInfoBox")}</p>
              </div>
            ` : `
            <div>
              <h2 style="font-size:24px;font-weight:800;letter-spacing:-0.02em;margin-bottom:4px;">${draft.mode === "vanilla" ? t("newVanillaTitle") : t("newModdedTitle")}</h2>
              <p class="card-sub">${t("newInstanceSub")}</p>
            </div>

            <div class="field" style="margin:0;">
              <div class="field-label">
                <span>${t("mcVersionLabel")}</span>
                <div style="display:flex;gap:6px;">
                  <button class="chip ${draft.snapshots ? "accent" : ""}" id="ci-tog-snap">${t("snapshots")}</button>
                  <button class="chip ${draft.old ? "accent" : ""}" id="ci-tog-old">${t("old")}</button>
                </div>
              </div>
              <input id="ci-ver-search" class="input" placeholder="${esc(t("versionSearchModalPlaceholder"))}" value="${esc(draft.search)}">
            </div>

            <div class="version-list-box">
              ${filtered.map((v) => `
                <div class="version-row ${draft.mcVersion === v.id ? "active" : ""}" data-ci-ver="${esc(v.id)}">
                  <div>
                    <div style="font-weight:600;">${esc(v.id)}</div>
                    <div style="font-size:11px;color:var(--text-muted);">${esc(v.versionType)} · ${fmtDate(v.releaseTime)}</div>
                  </div>
                  ${draft.mcVersion === v.id ? `<span style="color:var(--accent);">${ICONS.check}</span>` : ""}
                </div>
              `).join("")}
            </div>

            ${draft.mode === "modded" ? `
              <div>
                <div class="field-label" style="margin-bottom:8px;">${t("loaderLabel")}</div>
                <div class="loader-grid">
                  ${[
          ["fabric", "Fabric", t("loaderFabricSub")],
          ["quilt", "Quilt", t("loaderQuiltSub")],
          ["neoforge", "NeoForge", t("loaderNeoforgeSub")],
          ["forge", "Forge", t("loaderForgeSub")]
        ].map(([id, title, sub]) => `
                    <button class="loader-card ${draft.loader === id ? "active" : ""}" data-ci-loader="${id}">
                      ${loaderIcon(id)}
                      <div class="loader-card-title">${title}</div>
                      <div class="loader-card-sub">${sub}</div>
                    </button>
                  `).join("")}
                </div>
                <div class="field" style="margin-top:10px;margin-bottom:0;">
                  <label class="field-label">${t("loaderVersionLabel")}</label>
                  <select id="ci-loader-ver" class="select">
                    ${draft.loaderVersions.length === 0
          ? `<option value="">${t("loaderAutoEmpty")}</option>`
          : draft.loaderVersions.slice(0, 40).map((lv) => `<option value="${esc(lv.version)}" ${lv.version === draft.loaderVersion ? "selected" : ""}>${esc(lv.version)}${lv.stable ? ` (${t("stableTag")})` : ""}</option>`).join("")}
                  </select>
                </div>
              </div>
            ` : ""}
            `}
          </div>
        </div>
        <div class="modal-footer">
          <div class="card-sub" style="font-family:var(--mono);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(state.settings.instancesDir)}\\${esc(slugHint)}</div>
          <div style="display:flex;gap:10px;">
            <button id="ci-cancel" class="btn">${t("cancel")}</button>
            <button id="ci-create" class="btn btn-primary">${t("createInstance")}</button>
          </div>
        </div>
      </div>
    `;

    root.querySelector("#ci-name")?.addEventListener("input", (e) => { draft.name = e.target.value; });
    root.querySelector("#ci-ver-search")?.addEventListener("input", (e) => {
      draft.search = e.target.value;
      draw();
      const inp = root.querySelector("#ci-ver-search");
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
    root.querySelector("#ci-mode-vanilla")?.addEventListener("click", () => { draft.mode = "vanilla"; draw(); });
    root.querySelector("#ci-mode-modded")?.addEventListener("click", async () => { draft.mode = "modded"; await loadLoaderVers(); draw(); });
    root.querySelector("#ci-mode-bedrock")?.addEventListener("click", () => { draft.mode = "bedrock"; draw(); });
    root.querySelector("#ci-sync")?.addEventListener("click", () => { draft.syncSettings = !draft.syncSettings; draw(); });
    root.querySelector("#ci-tog-snap")?.addEventListener("click", () => { draft.snapshots = !draft.snapshots; draw(); });
    root.querySelector("#ci-tog-old")?.addEventListener("click", () => { draft.old = !draft.old; draw(); });
    root.querySelector("#ci-import")?.addEventListener("click", () => { closeModal(); startModpackImportFlow(); });
    root.querySelector("#ci-cancel")?.addEventListener("click", closeModal);
    root.querySelector("#ci-loader-ver")?.addEventListener("change", (e) => { draft.loaderVersion = e.target.value; });

    root.querySelectorAll("[data-ci-ver]").forEach((row) => {
      row.addEventListener("click", async () => {
        draft.mcVersion = row.dataset.ciVer;
        await loadLoaderVers();
        draw();
      });
    });

    root.querySelectorAll("[data-ci-loader]").forEach((card) => {
      card.addEventListener("click", async () => {
        draft.loader = card.dataset.ciLoader;
        await loadLoaderVers();
        draw();
      });
    });

    root.querySelector("#ci-create")?.addEventListener("click", async () => {
      const loader = draft.mode === "vanilla" ? "vanilla" : draft.mode === "bedrock" ? "bedrock" : draft.loader;
      const mcVer = loader === "bedrock" ? "Bedrock" : draft.mcVersion;
      const finalName = draft.name.trim() || (loader === "bedrock"
        ? "Minecraft Bedrock"
        : `${loader === "vanilla" ? "Minecraft" : loader.charAt(0).toUpperCase() + loader.slice(1)} ${draft.mcVersion}`);
      try {
        await invoke("create_instance", {
          name: finalName,
          minecraftVersion: mcVer,
          loader,
          loaderVersion: (loader === "vanilla" || loader === "bedrock") ? null : (draft.loaderVersion || null),
          icon: null,
          syncSettings: loader === "bedrock" ? false : draft.syncSettings
        });
        await refreshBootstrap();
        closeModal();
        state.tab = "instance";
        state.subtab = "mods";
        toast(t("instanceCreatedToast", { name: finalName }), "success");
        render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  };

  await loadLoaderVers();
  draw();
  if (window.__ciRotatorTimer) clearInterval(window.__ciRotatorTimer);
  const rotIcons = [
    "assets/loader-fabric.png",
    "assets/loader-forge.png",
    "assets/loader-neoforge.png",
    "assets/loader-quilt.png"
  ];
  let rotIdx = 0;
  window.__ciRotatorTimer = setInterval(() => {
    const img = document.getElementById("ci-modded-rotator");
    if (!img) {
      clearInterval(window.__ciRotatorTimer);
      window.__ciRotatorTimer = null;
      return;
    }
    rotIdx = (rotIdx + 1) % rotIcons.length;
    img.src = rotIcons[rotIdx];
  }, 1000);
}

function openEditInstanceModal(inst) {
  let pendingIcon = inst.customIconPath || null;
  openModalSimple(`
    <form id="edit-inst-form" style="padding:22px;">
      <div class="card-head"><span class="card-title">${t("instanceSettings")}</span><button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button></div>
      <div class="edit-icon-row">
        <div class="edit-icon-preview" id="ei-icon-preview">${pendingIcon ? `<img class="inst-custom-img" src="${esc(pendingIcon)}" alt="">` : loaderIcon(inst.loader)}</div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          <span class="field-label" style="margin:0;">${t("instanceIconLabel")}</span>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn" style="height:32px;padding:0 12px;font-size:12px;" id="ei-pick-icon">${t("pickImage")}</button>
            <button type="button" class="btn" style="height:32px;padding:0 12px;font-size:12px;" id="ei-clear-icon">${t("removeImage")}</button>
          </div>
        </div>
      </div>
      <div class="field"><label class="field-label">${t("instanceNameLabel")}</label><input id="ei-name" class="input" value="${esc(inst.name)}" required></div>
      <div class="field-row" style="margin-bottom:12px;">
        <div class="field" style="flex:1;margin:0;"><label class="field-label">${t("ramMbOverrideLabel")}</label><input id="ei-ram" type="number" class="input" value="${inst.ramMb ?? ""}" placeholder="${state.settings.maxRamMb}"></div>
        <div class="field" style="flex:1;margin:0;"><label class="field-label">${t("loaderVersionLabel")}</label><input id="ei-lver" class="input" value="${esc(inst.loaderVersion || "")}" placeholder="${esc(t("auto"))}"></div>
      </div>
      <div class="field"><label class="field-label">${t("customJavaOverride")}</label><input id="ei-java" class="input" value="${esc(inst.javaPath || "")}" placeholder="${esc(t("useGlobalJava"))}"></div>
      <div class="field"><label class="field-label">${t("customJvmOverride")}</label><textarea id="ei-jvm" class="textarea" style="min-height:70px;" placeholder="${esc(t("useGlobalJvm"))}">${esc(inst.jvmArgs || "")}</textarea></div>
      <div class="toolbar" style="justify-content:flex-end;margin-top:16px;">
        <button type="button" class="btn" id="modal-cancel-btn">${t("cancel")}</button>
        <button type="submit" class="btn btn-primary">${t("save")}</button>
      </div>
    </form>
  `);
  document.getElementById("ei-pick-icon")?.addEventListener("click", async () => {
    try {
      const dataUrl = await invoke("pick_instance_icon", { instanceId: inst.id });
      if (dataUrl) {
        pendingIcon = dataUrl;
        const prev = document.getElementById("ei-icon-preview");
        if (prev) prev.innerHTML = `<img class="inst-custom-img" src="${esc(dataUrl)}" alt="">`;
        await refreshBootstrap();
        toast(t("iconUpdatedToast"), "success");
      }
    } catch (err) {
      toast(String(err), "error");
    }
  });
  document.getElementById("ei-clear-icon")?.addEventListener("click", () => {
    pendingIcon = null;
    const prev = document.getElementById("ei-icon-preview");
    if (prev) prev.innerHTML = loaderIcon(inst.loader);
  });
  document.getElementById("edit-inst-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const ramVal = document.getElementById("ei-ram").value.trim();
    const updated = {
      ...inst,
      name: document.getElementById("ei-name").value.trim(),
      customIconPath: pendingIcon,
      ramMb: ramVal ? Number(ramVal) : null,
      loaderVersion: document.getElementById("ei-lver").value.trim() || null,
      javaPath: document.getElementById("ei-java").value.trim() || null,
      jvmArgs: document.getElementById("ei-jvm").value.trim() || null
    };
    try {
      await invoke("update_instance", { instance: updated });
      await refreshBootstrap();
      closeModal();
      toast(t("instanceUpdatedToast"), "success");
      render();
    } catch (err) {
      toast(String(err), "error");
    }
  });
}

function openExportModpackModal(inst) {
  openModalSimple(`
    <form id="exp-mp-form" style="padding:22px;">
      <div class="card-head"><span class="card-title">${t("exportModpackTitle", { name: esc(inst.name) })}</span><button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button></div>
      <div class="field"><label class="field-label">${t("descriptionLabel")}</label><input id="ep-desc" class="input" placeholder="${esc(t("descriptionPlaceholder"))}"></div>
      <div class="field"><label class="field-label">${t("authorLabel")}</label><input id="ep-author" class="input" value="${esc(activeAccount()?.username || "Bogged")}"></div>
      <div class="toggle-row"><span>${t("exportBundleMods")}</span><div class="switch on" id="ep-mods"></div></div>
      <div class="toggle-row"><span>${t("exportOpts")}</span><div class="switch on" id="ep-opts"></div></div>
      <div class="toggle-row"><span>${t("exportConfigs")}</span><div class="switch on" id="ep-cfg"></div></div>
      <div class="toggle-row"><span>${t("exportRp")}</span><div class="switch on" id="ep-rp"></div></div>
      <div class="toggle-row"><span>${t("exportSp")}</span><div class="switch on" id="ep-sp"></div></div>
      <div class="toggle-row"><span>${t("exportSaves")}</span><div class="switch" id="ep-saves"></div></div>
      <div class="toolbar" style="justify-content:flex-end;margin-top:16px;">
        <button type="button" class="btn" id="modal-cancel-btn">${t("cancel")}</button>
        <button type="submit" class="btn btn-primary">${ICONS.share}<span>${t("exportBtn")}</span></button>
      </div>
    </form>
  `);
  ["ep-mods", "ep-opts", "ep-cfg", "ep-rp", "ep-sp", "ep-saves"].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener("click", () => el.classList.toggle("on"));
  });
  document.getElementById("exp-mp-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const isOn = (id) => document.getElementById(id).classList.contains("on");
    try {
      const res = await invoke("export_instance_modpack", {
        instanceId: inst.id,
        description: document.getElementById("ep-desc").value,
        author: document.getElementById("ep-author").value,
        bundleMods: isOn("ep-mods"),
        includeOptions: isOn("ep-opts"),
        includeConfigs: isOn("ep-cfg"),
        includeResourcepacks: isOn("ep-rp"),
        includeShaderpacks: isOn("ep-sp"),
        includeSaves: isOn("ep-saves")
      });
      closeModal();
      if (res) toast(t("exportOkToast", { name: res.name }), "success");
    } catch (err) {
      toast(String(err), "error");
    }
  });
}

async function startModpackImportFlow() {
  try {
    const path = await invoke("pick_modpack_file");
    if (!path) return;
    const prev = await invoke("inspect_modpack_file", { path });
    openModalSimple(`
      <form id="imp-mp-form" style="padding:22px;">
        <div class="card-head"><span class="card-title">${t("importPreviewTitle")}</span><button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button></div>
        <div class="badges-row" style="margin-bottom:12px;">
          <span class="chip accent">.${esc(prev.format)}</span>
          <span class="chip">MC ${esc(prev.minecraftVersion)}</span>
          <span class="chip">${esc(prev.loader)}</span>
          <span class="chip">${t("modsCountShort", { n: prev.modCount })}</span>
          <span class="chip">${fmtSize(prev.fileSize)}</span>
        </div>
        <div class="field"><label class="field-label">${t("instanceNameCreate")}</label><input id="im-name" class="input" value="${esc(prev.name)}" required></div>
        <p class="card-sub" style="margin-bottom:12px;">${esc(prev.description || t("importReadyDesc"))}</p>
        <div class="toolbar" style="justify-content:flex-end;">
          <button type="button" class="btn" id="modal-cancel-btn">${t("cancel")}</button>
          <button type="submit" id="im-submit" class="btn btn-primary">${ICONS.download}<span>${t("importBtn")}</span></button>
        </div>
      </form>
    `);
    document.getElementById("imp-mp-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = document.getElementById("im-submit");
      btn.disabled = true;
      btn.textContent = t("importing");
      try {
        const created = await invoke("import_modpack_file", {
          path,
          overrideName: document.getElementById("im-name").value.trim()
        });
        await refreshBootstrap();
        state.store.activeInstanceId = created.id;
        closeModal();
        state.tab = "home";
        toast(t("importOkToast", { name: created.name }), "success");
        render();
      } catch (err) {
        toast(String(err), "error");
        btn.disabled = false;
        btn.textContent = t("importBtn");
      }
    });
  } catch (err) {
    toast(String(err), "error");
  }
}

function openModalSimple(innerHtml, maxWidth = 500) {
  const root = document.getElementById("modal-root");
  root.classList.remove("hidden");
  root.innerHTML = `<div class="modal-simple" style="width:${maxWidth}px;">${innerHtml}</div>`;
  root.querySelector("#modal-close-btn")?.addEventListener("click", closeModal);
  root.querySelector("#modal-cancel-btn")?.addEventListener("click", closeModal);
}

function closeModal() {
  if (window.__ciRotatorTimer) {
    clearInterval(window.__ciRotatorTimer);
    window.__ciRotatorTimer = null;
  }
  const root = document.getElementById("modal-root");
  root.classList.add("hidden");
  root.innerHTML = "";
}

function getFilteredInstalledMods() {
  const ic = state.ic;
  const q = (ic.query || "").trim().toLowerCase();
  const rows = state.installedMods.filter((m) => {
    if (ic.filter === "enabled" && !m.enabled) return false;
    if (ic.filter === "disabled" && m.enabled) return false;
    if (q && !`${m.displayName} ${m.filename}`.toLowerCase().includes(q)) return false;
    return true;
  });
  if (ic.sort === "size") rows.sort((a, b) => (b.size || 0) - (a.size || 0));
  else if (ic.sort === "enabled") rows.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.displayName.localeCompare(b.displayName));
  else rows.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return rows;
}

function getFilteredPacks() {
  const ic = state.ic;
  const kindMap = { resourcepacks: "resourcepack", datapacks: "datapack", shaders: "shaderpack" };
  const activeKind = kindMap[state.subtab] || ic.packTab || "all";
  const q = (ic.query || "").trim().toLowerCase();
  return state.packs.filter((p) => {
    if (activeKind !== "all" && p.kind !== activeKind) return false;
    if (q && !p.filename.toLowerCase().includes(q)) return false;
    return true;
  });
}

function renderInstalledModsRows(shown, remaining) {
  if (shown.length === 0) {
    return `<div class="empty-state" style="padding:36px 16px;">${t("noModsHint")}</div>`;
  }
  return `
    <div class="ic-head">
      <span>${t("colProject")}</span>
      <span>${t("colVersion")}</span>
      <span style="text-align:right;">${t("colActions")}</span>
    </div>
    ${shown.map((m) => {
    const curInstId = activeInstance()?.id || "";
    const meta = (m.projectId && state.modMetaCache[m.projectId]) || state.modMetaCache[`${curInstId}:${m.filename}`] || null;
    const iconHtml = meta?.iconUrl
      ? `<img src="${esc(meta.iconUrl)}" alt="" loading="lazy">`
      : ICONS.puzzle;
    const titleText = meta?.title
      ? ((m.projectId && m.displayName === m.projectId) || !m.projectId ? meta.title : m.displayName)
      : m.displayName;
    const subText = (m.projectId || meta?.projectId) ? "Modrinth" : t("localFile");
    const pidResolved = m.projectId || meta?.projectId || "";
    return `
      <div class="ic-row ${m.enabled ? "" : "disabled"} ${pidResolved ? "is-clickable" : ""}" data-open-mod-pid="${esc(pidResolved)}" data-open-mod-name="${esc(titleText)}" data-open-mod-file="${esc(m.filename)}">
        <div class="ic-proj">
          <div class="ic-icon" data-mod-icon="${esc(m.projectId || "")}" data-mod-file="${esc(m.filename)}">${iconHtml}</div>
          <div style="min-width:0;">
            <div class="ic-title" data-mod-title="${esc(m.projectId || "")}" data-mod-file-title="${esc(m.filename)}">${esc(titleText)}</div>
            <div class="ic-sub" data-mod-file-sub="${esc(m.filename)}">${subText}</div>
          </div>
        </div>
        <div class="ic-ver">
          <div class="ic-ver-main">${fmtSize(m.size)}</div>
          <div class="ic-ver-file">${esc(m.filename)}</div>
        </div>
        <div class="ic-actions">
          <div class="switch ${m.enabled ? "on" : ""}" data-toggle-mod="${esc(m.filename)}"></div>
          <button type="button" class="icon-btn-sm" data-delete-mod="${esc(m.filename)}" title="${t("delete")}">${ICONS.trash}</button>
        </div>
      </div>
    `;
  }).join("")}
    ${remaining > 0 ? `<button type="button" class="ic-more-btn" id="ic-more-mods">${t("showMore", { n: remaining })}</button>` : ""}
  `;
}

function renderPacksRows(shown, remaining) {
  if (shown.length === 0) {
    return `<div class="empty-state" style="padding:36px 16px;">${t("noPacks")}</div>`;
  }
  return `
    <div class="ic-head">
      <span>${t("colProject")}</span>
      <span>${t("colVersion")}</span>
      <span style="text-align:right;">${t("colActions")}</span>
    </div>
    ${shown.map((p) => `
      <div class="ic-row">
        <div class="ic-proj">
          <div class="ic-icon">${p.kind === "shaderpack" ? ICONS.sparkles : ICONS.box}</div>
          <div style="min-width:0;">
            <div class="ic-title">${esc(p.filename)}</div>
            <div class="ic-sub">${p.kind === "shaderpack" ? "Shader Pack" : p.kind === "datapack" ? "Datapack" : "Resource Pack"}</div>
          </div>
        </div>
        <div class="ic-ver">
          <div class="ic-ver-main">${fmtSize(p.size)}</div>
          <div class="ic-ver-file">${esc(p.kind)}</div>
        </div>
        <div class="ic-actions"></div>
      </div>
    `).join("")}
    ${remaining > 0 ? `<button type="button" class="ic-more-btn" id="ic-more-packs">${t("showMore", { n: remaining })}</button>` : ""}
  `;
}

function bindModRowActions(inst) {
  document.querySelectorAll("[data-toggle-mod]").forEach((sw) => {
    sw.addEventListener("click", async () => {
      try {
        await invoke("toggle_mod", { instanceId: inst.id, filename: sw.dataset.toggleMod });
        await loadActiveInstanceDetails();
        render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.querySelectorAll("[data-delete-mod]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await invoke("delete_mod", { instanceId: inst.id, filename: btn.dataset.deleteMod });
        await loadActiveInstanceDetails();
        render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.getElementById("ic-more-mods")?.addEventListener("click", () => {
    state.ic.visibleCount += 100;
    const box = document.getElementById("ic-table-body");
    if (box) {
      const rows = getFilteredInstalledMods();
      const shown = rows.slice(0, state.ic.visibleCount);
      box.innerHTML = renderInstalledModsRows(shown, Math.max(0, rows.length - shown.length));
      bindModRowActions(inst);
    }
  });

  document.querySelectorAll("[data-open-mod-pid]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("[data-toggle-mod]") || e.target.closest("[data-delete-mod]")) return;
      const fname = row.dataset.openModFile;
      const instId = inst?.id || activeInstance()?.id || "";
      const pid = row.dataset.openModPid || state.modMetaCache[`${instId}:${fname}`]?.projectId || "";
      if (!pid) return;
      const meta = state.modMetaCache[pid] || {};
      // Project details are rendered by the Discover page.  Previously this
      // request ran while staying on the instance page, so clicking a mod
      // appeared to do nothing even though the network request succeeded.
      state.mr.targetId = instId;
      state.mr.projectType = "mod";
      state.tab = "discover";
      openProjectDetail({
        projectId: pid,
        slug: pid,
        title: meta.title || row.dataset.openModName || pid,
        description: "",
        author: "",
        downloads: 0,
        follows: 0,
        iconUrl: meta.iconUrl || null,
        categories: [],
        versions: [],
        projectType: "mod"
      });
    });
  });

  fetchInstalledModIcons();
}

function saveModMetaCache() {
  try {
    localStorage.setItem("bogged_mod_meta_v1", JSON.stringify(state.modMetaCache));
  } catch { /* ignore quota */ }
}

let modIconFetchSeq = 0;
async function fetchInstalledModIcons() {
  const inst = activeInstance();
  if (!inst || state.installedMods.length === 0) return;
  const instId = inst.id;
  const mySeq = ++modIconFetchSeq;

  const projectIds = [];
  const seenPid = new Set();
  const missingFiles = [];

  for (const m of state.installedMods) {
    if (m.projectId && !state.modMetaCache[m.projectId] && !seenPid.has(m.projectId)) {
      seenPid.add(m.projectId);
      projectIds.push(m.projectId);
    } else if (!m.projectId && !state.modMetaCache[`${instId}:${m.filename}`]) {
      missingFiles.push(m.filename);
    }
  }

  if (projectIds.length === 0 && missingFiles.length === 0) return;
  try {
    const hashToFile = {};
    const fileToPid = {};
    if (missingFiles.length > 0) {
      const shaMap = await invoke("get_mod_sha1_map", { instanceId: instId }).catch((err) => {
        console.warn("get_mod_sha1_map unavailable (rebuild/restart required?):", err);
        return {};
      });
      if (mySeq !== modIconFetchSeq || activeInstance()?.id !== instId) return;
      const hashes = [];
      for (const fname of missingFiles) {
        const h = shaMap[fname];
        if (h) {
          hashToFile[h] = hashToFile[h] || [];
          hashToFile[h].push(fname);
          hashes.push(h);
        }
      }
      const hashPromises = [];
      for (let i = 0; i < hashes.length; i += 100) {
        const chunk = hashes.slice(i, i + 100);
        const p = fetch("https://api.modrinth.com/v2/version_files", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hashes: chunk, algorithm: "sha1" })
        }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
        hashPromises.push(p);
      }
      const maps = await Promise.all(hashPromises);
      if (mySeq !== modIconFetchSeq || activeInstance()?.id !== instId) return;
      for (const map of maps) {
        for (const [hash, ver] of Object.entries(map || {})) {
          const pid = ver?.project_id;
          if (!pid) continue;
          if (!seenPid.has(pid) && !state.modMetaCache[pid]) {
            seenPid.add(pid);
            projectIds.push(pid);
          }
          for (const fname of hashToFile[hash] || []) {
            fileToPid[fname] = pid;
          }
        }
      }
      for (const fname of missingFiles) {
        if (!fileToPid[fname]) {
          state.modMetaCache[`${instId}:${fname}`] = { miss: true };
        }
      }
    }

    const projPromises = [];
    for (let i = 0; i < projectIds.length; i += 100) {
      const chunk = projectIds.slice(i, i + 100);
      const url = `https://api.modrinth.com/v2/projects?ids=${encodeURIComponent(JSON.stringify(chunk))}`;
      projPromises.push(fetch(url).then((r) => (r.ok ? r.json() : [])).catch(() => []));
    }
    const projGroups = await Promise.all(projPromises);
    if (mySeq !== modIconFetchSeq || activeInstance()?.id !== instId) return;
    for (const items of projGroups) {
      if (!Array.isArray(items)) continue;
      for (const proj of items) {
        if (!proj?.id) continue;
        state.modMetaCache[proj.id] = {
          projectId: proj.id,
          iconUrl: proj.icon_url || "",
          title: proj.title || ""
        };
        if (proj.icon_url) {
          document.querySelectorAll(`[data-mod-icon="${CSS.escape(proj.id)}"]`).forEach((el) => {
            el.innerHTML = `<img src="${esc(proj.icon_url)}" alt="" loading="lazy">`;
          });
        }
        if (proj.title) {
          document.querySelectorAll(`[data-mod-title="${CSS.escape(proj.id)}"]`).forEach((el) => {
            if (el.textContent === proj.id) el.textContent = proj.title;
          });
        }
      }
    }

    if (mySeq !== modIconFetchSeq || activeInstance()?.id !== instId) return;
    for (const [fname, pid] of Object.entries(fileToPid)) {
      const meta = state.modMetaCache[pid];
      if (!meta) continue;
      state.modMetaCache[`${instId}:${fname}`] = meta;
      if (meta.iconUrl) {
        document.querySelectorAll(`[data-mod-file="${CSS.escape(fname)}"]`).forEach((el) => {
          el.innerHTML = `<img src="${esc(meta.iconUrl)}" alt="" loading="lazy">`;
        });
      }
      if (meta.title) {
        document.querySelectorAll(`[data-mod-file-title="${CSS.escape(fname)}"]`).forEach((el) => {
          el.textContent = meta.title;
        });
      }
      document.querySelectorAll(`[data-mod-file-sub="${CSS.escape(fname)}"]`).forEach((el) => {
        el.textContent = "Modrinth";
      });
      document.querySelectorAll(`[data-open-mod-file="${CSS.escape(fname)}"]`).forEach((el) => {
        el.dataset.openModPid = pid;
        el.classList.add("is-clickable");
      });
    }
    saveModMetaCache();
  } catch {
    // ignore network errors silently
  }
}

function bindShowMorePack() {
  document.getElementById("ic-more-packs")?.addEventListener("click", () => {
    state.ic.visibleCount += 100;
    const box = document.getElementById("ic-pack-body");
    if (box) {
      const rows = getFilteredPacks();
      const shown = rows.slice(0, state.ic.visibleCount);
      box.innerHTML = renderPacksRows(shown, Math.max(0, rows.length - shown.length));
      bindShowMorePack();
    }
  });
}

async function fetchPinnedModrinthHits() {
  if (Array.isArray(state.mr.pinnedHits) && state.mr.pinnedHits.length > 0) {
    return state.mr.pinnedHits;
  }
  try {
    const url = `https://api.modrinth.com/v2/projects?ids=${encodeURIComponent(JSON.stringify(PINNED_SLUGS))}`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const items = await res.json();
    if (!Array.isArray(items)) return [];

    const teamIds = [...new Set(items.map((p) => p?.team).filter(Boolean))];
    const ownerByTeam = {};
    await Promise.all(teamIds.map(async (tid) => {
      try {
        const tr = await fetch(`https://api.modrinth.com/v2/team/${encodeURIComponent(tid)}/members`);
        if (!tr.ok) return;
        const members = await tr.json();
        const owner = members.find((m) => String(m?.role || "").toLowerCase() === "owner") || members[0];
        if (owner?.user?.username) ownerByTeam[tid] = owner.user.username;
      } catch { /* ignore */ }
    }));

    const ordered = [];
    for (const slug of PINNED_SLUGS) {
      const p = items.find((x) => x?.slug === slug || x?.id === slug);
      if (!p) continue;
      ordered.push({
        projectId: p.id,
        slug: p.slug || slug,
        title: p.title || slug,
        description: p.description || "",
        author: ownerByTeam[p.team] || "Garakrral",
        downloads: p.downloads || 0,
        follows: p.followers || 0,
        iconUrl: p.icon_url || null,
        categories: Array.isArray(p.categories) ? p.categories : [],
        versions: Array.isArray(p.game_versions) ? p.game_versions : [],
        projectType: p.project_type || "datapack",
        dateModified: p.updated || p.published || ""
      });
    }
    state.mr.pinnedHits = ordered;
    return ordered;
  } catch {
    return [];
  }
}

let mrSearchSeq = 0;
let mrSearchTimer = null;

async function runModrinthSearch(offset = 0) {
  const s = state.mr;
  const ptype = s.projectType || "mod";
  const mySeq = ++mrSearchSeq;
  s.loading = true;
  s.offset = offset;
  const target = state.store.instances.find((i) => i.id === (s.targetId || state.store.activeInstanceId)) || activeInstance();
  const mcVer = s.versionFilterManual
    ? (s.selectedVersion || null)
    : (ptype === "mod" && target ? target.minecraftVersion : null);
  const loaderVal = s.loaderFilterManual
    ? (s.selectedLoader || null)
    : (ptype === "mod" && target && target.loader !== "vanilla" ? target.loader : null);
  try {
    const shouldPin = (ptype === "mod" || ptype === "datapack") && offset === 0 && !(s.query || "").trim();
    const [res, pinned] = await Promise.all([
      invoke("search_modrinth", {
        query: s.query,
        projectType: ptype,
        mcVersion: mcVer,
        loader: loaderVal,
        categories: s.selectedCategories.length ? s.selectedCategories : null,
        environments: s.selectedEnvs.length ? s.selectedEnvs : null,
        index: s.index,
        offset,
        limit: Number(s.limit) || 20
      }),
      shouldPin ? fetchPinnedModrinthHits() : Promise.resolve([])
    ]);
    if (mySeq !== mrSearchSeq) return;
    if (shouldPin && pinned.length > 0 && res && Array.isArray(res.hits)) {
      const pinnedIds = new Set(pinned.map((p) => p.projectId));
      const pinnedSlugs = new Set(pinned.map((p) => p.slug));
      const rest = res.hits.filter((h) => !pinnedIds.has(h.projectId) && !pinnedSlugs.has(h.slug));
      res.hits = [...pinned, ...rest];
    }
    s.results = res;
  } catch (err) {
    if (mySeq === mrSearchSeq) toast(String(err), "error");
  } finally {
    if (mySeq === mrSearchSeq) s.loading = false;
  }
}

async function loadActiveInstanceDetails() {
  const inst = activeInstance();
  if (!inst) return;
  const instId = inst.id;
  const sub = state.subtab;
  try {
    const logs = await invoke("get_instance_logs", { instanceId: instId });
    if (activeInstance()?.id !== instId) return;
    state.logs[instId] = logs;
    if (sub === "overview") {
      const shots = await invoke("list_screenshots", { instanceId: instId });
      if (activeInstance()?.id === instId && state.subtab === sub) state.screenshots = shots;
    } else if (sub === "mods") {
      const mods = await invoke("list_installed_mods", { instanceId: instId });
      if (activeInstance()?.id === instId && state.subtab === sub) state.installedMods = mods;
    } else if (sub === "worlds") {
      const worlds = await invoke("list_worlds", { instanceId: instId });
      if (activeInstance()?.id === instId && state.subtab === sub) state.worlds = worlds;
    } else if (sub === "packs" || sub === "resourcepacks" || sub === "datapacks" || sub === "shaders") {
      const packs = await invoke("list_packs", { instanceId: instId });
      if (activeInstance()?.id === instId && state.subtab === sub) state.packs = packs;
    } else if (sub === "sync") {
      const [syncStatus, sharedOptionsText, instanceOptionsText] = await Promise.all([
        invoke("get_sync_status", { instanceId: instId }),
        invoke("read_shared_options"),
        invoke("read_instance_options", { instanceId: instId })
      ]);
      if (activeInstance()?.id === instId && state.subtab === sub) {
        state.syncStatus = syncStatus;
        state.sharedOptionsText = sharedOptionsText;
        state.instanceOptionsText = instanceOptionsText;
      }
    }
  } catch (err) {
    toast(String(err), "error");
  }
}

async function openProjectDetail(hit) {
  const s = state.mr;
  state.tab = "discover";
  s.detailHit = hit;
  s.detail = null;
  s.detailVersions = [];
  s.detailTeam = [];
  s.detailTab = "description";
  s.detailError = null;
  s.detailLoading = true;
  render();
  const scroller = document.getElementById("content-scroll");
  if (scroller) scroller.scrollTop = 0;

  try {
    const pid = encodeURIComponent(hit.projectId);
    const [projRes, verRes] = await Promise.all([
      fetch(`https://api.modrinth.com/v2/project/${pid}`),
      fetch(`https://api.modrinth.com/v2/project/${pid}/version`)
    ]);
    if (!projRes.ok) throw new Error(`HTTP ${projRes.status}`);
    const proj = await projRes.json();
    const vers = verRes.ok ? await verRes.json() : [];
    let team = [];
    if (proj.team) {
      const teamRes = await fetch(`https://api.modrinth.com/v2/team/${encodeURIComponent(proj.team)}/members`).catch(() => null);
      if (teamRes?.ok) team = await teamRes.json();
    }
    if (s.detailHit?.projectId !== hit.projectId) return;
    s.detail = proj;
    s.detailVersions = Array.isArray(vers) ? vers.slice(0, 60) : [];
    s.detailTeam = Array.isArray(team) ? team : [];
  } catch (err) {
    if (s.detailHit?.projectId !== hit.projectId) return;
    s.detailError = t("detailLoadFailed");
  } finally {
    if (s.detailHit?.projectId === hit.projectId) {
      s.detailLoading = false;
      render();
    }
  }
}

function renderProjectDetailPage() {
  const s = state.mr;
  const hit = s.detailHit;
  const proj = s.detail;
  const targetInst = state.store.instances.find((i) => i.id === (s.targetId || state.store.activeInstanceId)) || activeInstance();
  const ptype = proj?.project_type || hit?.projectType || s.projectType || "mod";
  const installedIds = mrInstalledProjectIds(targetInst);
  const isInst = ptype === "mod" && installedIds.has(hit.projectId);

  const title = proj?.title || hit.title;
  const desc = proj?.description || hit.description;
  const iconUrl = proj?.icon_url || hit.iconUrl;
  const downloads = proj?.downloads ?? hit.downloads ?? 0;
  const followers = proj?.followers ?? hit.follows ?? 0;
  const cats = proj?.categories || hit.categories || [];
  const loaders = proj?.loaders || cats.filter((c) => ["fabric", "forge", "neoforge", "quilt"].includes(c));
  const gameVersions = proj?.game_versions || hit.versions || [];
  const gallery = proj?.gallery || [];
  const clientSide = proj?.client_side || "unknown";
  const serverSide = proj?.server_side || "unknown";
  const extUrl = mrProjectUrl(hit);

  const bodyHtml = (() => {
    if (s.detailLoading) return `<div class="mr-empty">${t("loadingProject")}</div>`;
    if (s.detailError) return `<div class="mr-empty">${esc(s.detailError)}</div>`;

    if (s.detailTab === "versions") {
      if (!s.detailVersions.length) return `<div class="mr-empty">${t("noVersionsFound")}</div>`;
      return `
        <div class="mpd-ver-list">
          ${s.detailVersions.map((v) => {
        const vType = v.version_type || "release";
        const typeLabel = vType === "beta" ? t("releaseTypeBeta") : vType === "alpha" ? t("releaseTypeAlpha") : t("releaseTypeRelease");
        const typeClass = vType === "beta" ? "amber" : vType === "alpha" ? "red" : "green";
        return `
              <div class="mpd-ver-row">
                <div style="min-width:0;flex:1;">
                  <div class="mpd-ver-name">${esc(v.name || v.version_number)}</div>
                  <div class="mpd-ver-meta">
                    <span class="chip ${typeClass}" style="padding:1px 7px;font-size:10.5px;">${typeLabel}</span>
                    <span>${esc((v.loaders || []).join(", "))}</span>
                    <span>${esc((v.game_versions || []).slice(0, 4).join(", "))}${(v.game_versions || []).length > 4 ? ` +${v.game_versions.length - 4}` : ""}</span>
                    <span>${fmtDate(v.date_published)}</span>
                    <span>${fmtCountCompact(v.downloads || 0)}</span>
                  </div>
                </div>
                <button type="button" class="btn" style="padding:6px 10px;font-size:11.5px;" data-mr-open="${esc(extUrl)}/version/${encodeURIComponent(v.id)}">${ICONS.externalLink}</button>
              </div>
            `;
      }).join("")}
        </div>
      `;
    }

    if (s.detailTab === "gallery") {
      if (!gallery.length) return `<div class="mr-empty">${t("noGallery")}</div>`;
      return `
        <div class="mpd-gallery-grid">
          ${gallery.map((g) => `
            <div class="mpd-gallery-card" data-mpd-img="${esc(g.url)}" data-mpd-cap="${esc(g.title || "")}">
              <img src="${esc(g.url)}" alt="${esc(g.title || title)}" loading="lazy">
              ${g.title ? `<div class="mpd-gallery-cap">${esc(g.title)}</div>` : ""}
            </div>
          `).join("")}
        </div>
      `;
    }

    return `<div class="mpd-body-card patch-md">${proj?.body ? renderMarkdown(proj.body) : `<p>${esc(desc)}</p>`}</div>`;
  })();

  const compatVersions = [...gameVersions].reverse().slice(0, 12);

  return `
    <div class="mpd-layout">
      <div class="mpd-main">
        <div class="mpd-topbar">
          <button type="button" id="mpd-back" class="mpd-back-btn" title="${t("back")}">${ICONS.arrowLeft}</button>
          ${targetInst ? `
            <div class="mpd-inst-crumb">
              ${loaderIcon(targetInst.loader)}
              <span>${esc(targetInst.name)}</span>
              <span style="color:var(--text-muted);font-weight:500;">· ${esc(targetInst.minecraftVersion)}</span>
            </div>
          ` : ""}
        </div>

        <div class="mpd-header">
          <div class="mpd-header-left">
            <div class="mpd-icon">${iconUrl ? `<img src="${esc(iconUrl)}" alt="${esc(title)}">` : ICONS.puzzle}</div>
            <div style="min-width:0;">
              <h1 class="mpd-title">${esc(title)}</h1>
              <p class="mpd-summary">${esc(desc)}</p>
              <div class="mpd-stats-line">
                <span class="mr-stat">${ICONS.download}<span>${t("downloadsCount", { n: fmtCountCompact(downloads) })}</span></span>
                <span class="mr-stat">${ICONS.heart}<span>${t("followersCount", { n: fmtCountCompact(followers) })}</span></span>
                ${cats.slice(0, 3).map((c) => `<span class="mr-tag">${esc(mrCatLabel(c))}</span>`).join("")}
              </div>
            </div>
          </div>

          <div class="mpd-header-actions">
            <button type="button" class="mr-install-btn ${isInst ? "installed" : ""}" id="mpd-install-btn" ${isInst ? "disabled" : ""}>
              ${isInst ? `${ICONS.check}<span>${t("installed")}</span>` : `${ICONS.plus}<span>${t("install")}</span>`}
            </button>
            <button type="button" class="icon-square-btn" style="height:36px;width:36px;" data-mr-open="${esc(extUrl)}" title="${t("openOnModrinth")}">${ICONS.externalLink}</button>
          </div>
        </div>

        <div class="mpd-tabs">
          <button type="button" class="mpd-tab ${s.detailTab === "description" ? "active" : ""}" data-mpd-tab="description">${t("tabDescription")}</button>
          <button type="button" class="mpd-tab ${s.detailTab === "versions" ? "active" : ""}" data-mpd-tab="versions">${t("tabVersions")}</button>
          <button type="button" class="mpd-tab ${s.detailTab === "gallery" ? "active" : ""}" data-mpd-tab="gallery">${t("tabGallery")}</button>
        </div>

        ${bodyHtml}
      </div>

      <aside class="mpd-sidebar">
        <div class="mpd-side-block">
          <div class="mpd-side-title">${t("compatibility")}</div>
          <div class="mpd-side-sub">Minecraft: Java Edition</div>
          <div class="mpd-chip-row">
            ${compatVersions.map((v) => `<span class="mr-tag" style="font-size:11px;height:22px;">${esc(v)}</span>`).join("")}
          </div>
          ${loaders.length ? `
            <div class="mpd-side-sub" style="margin-top:6px;">${t("platforms")}</div>
            <div class="mpd-chip-row">
              ${loaders.map((ld) => `<span class="mr-tag loader-${ld}" style="font-size:11px;height:22px;">${loaderIcon(ld)}<span>${ld === "neoforge" ? "NeoForge" : ld.charAt(0).toUpperCase() + ld.slice(1)}</span></span>`).join("")}
            </div>
          ` : ""}
          <div class="mpd-side-sub" style="margin-top:6px;">${t("supportedEnvs")}</div>
          <div class="mpd-chip-row">
            ${(clientSide === "required" || clientSide === "optional") ? `<span class="mr-tag">${ICONS.monitor}<span>${t("clientSide")}</span></span>` : ""}
            ${(serverSide === "required" || serverSide === "optional") ? `<span class="mr-tag">${ICONS.server}<span>${t("serverSide")}</span></span>` : ""}
          </div>
        </div>

        <div class="mpd-side-block">
          <div class="mpd-side-title">${t("links")}</div>
          ${proj?.issues_url ? `<button type="button" class="mpd-link-btn" data-mr-open="${esc(proj.issues_url)}">${ICONS.alertCircle}<span>${t("reportIssues")}</span></button>` : ""}
          ${proj?.source_url ? `<button type="button" class="mpd-link-btn" data-mr-open="${esc(proj.source_url)}">${ICONS.code}<span>${t("viewSource")}</span></button>` : ""}
          ${proj?.wiki_url ? `<button type="button" class="mpd-link-btn" data-mr-open="${esc(proj.wiki_url)}">${ICONS.book}<span>${t("visitWiki")}</span></button>` : ""}
          ${proj?.discord_url ? `<button type="button" class="mpd-link-btn" data-mr-open="${esc(proj.discord_url)}">${ICONS.discord}<span>${t("joinDiscord")}</span></button>` : ""}
          ${(proj?.donation_urls || []).slice(0, 2).map((d) => `<button type="button" class="mpd-link-btn" data-mr-open="${esc(d.url)}">${ICONS.heart}<span>${t("donate")}${d.platform ? ` (${esc(d.platform)})` : ""}</span></button>`).join("")}
          <button type="button" class="mpd-link-btn" data-mr-open="${esc(extUrl)}">${ICONS.externalLink}<span>${t("openOnModrinth")}</span></button>
        </div>

        ${cats.length ? `
          <div class="mpd-side-block">
            <div class="mpd-side-title">${t("tags")}</div>
            <div class="mpd-chip-row">
              ${cats.map((c) => `<span class="mr-tag">${esc(mrCatLabel(c))}</span>`).join("")}
            </div>
          </div>
        ` : ""}

        <div class="mpd-side-block">
          <div class="mpd-side-title">${t("creators")}</div>
          ${s.detailTeam.length > 0
      ? s.detailTeam.slice(0, 6).map((m) => `
              <div class="mpd-creator">
                ${m.user?.avatar_url ? `<img src="${esc(m.user.avatar_url)}" alt="">` : `<div style="width:30px;height:30px;border-radius:50%;background:rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:center;">${ICONS.user}</div>`}
                <div>
                  <div class="mpd-creator-name">${esc(m.user?.username || hit.author)}</div>
                  <div class="mpd-creator-role">${esc(m.role || t("ownerRole"))}</div>
                </div>
              </div>
            `).join("")
      : `<div class="mpd-creator"><div class="mpd-creator-name">${esc(hit.author)}</div></div>`}
        </div>
      </aside>
    </div>
  `;
}

function bindProjectDetailEvents() {
  const s = state.mr;
  const hit = s.detailHit;
  if (!hit) return;

  document.getElementById("mpd-back")?.addEventListener("click", () => {
    s.detailHit = null;
    s.detail = null;
    render();
  });

  document.querySelectorAll("[data-mpd-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      s.detailTab = btn.dataset.mpdTab;
      render();
    });
  });

  document.querySelectorAll("[data-mr-open]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const url = btn.dataset.mrOpen;
      if (url) invoke("open_external_url", { url });
    });
  });

  document.querySelectorAll("[data-mpd-img]").forEach((el) => {
    el.addEventListener("click", () => {
      openModalSimple(`
        <div style="padding:16px;">
          <div class="card-head">
            <span class="card-title">${esc(el.dataset.mpdCap || hit.title)}</span>
            <button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button>
          </div>
          <img src="${esc(el.dataset.mpdImg)}" style="width:100%;border-radius:10px;display:block;">
        </div>
      `, 820);
    });
  });

  document.getElementById("mpd-install-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const ptype = s.detail?.project_type || hit.projectType || s.projectType;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span><span>${t("installing")}</span>`;
    try {
      if (ptype === "modpack") {
        const created = await invoke("install_modrinth_modpack", { projectId: hit.projectId });
        await refreshBootstrap();
        state.store.activeInstanceId = created.id;
        s.detailHit = null;
        state.tab = "instance";
        state.subtab = "mods";
        toast(t("modpackInstalledToast", { name: created.name }), "success");
        render();
      } else if (ptype === "resourcepack" || ptype === "shader" || ptype === "datapack") {
        const targetId = s.targetId || state.store.activeInstanceId;
        if (!targetId) throw new Error(t("needInstanceFirst"));
        const file = await invoke("install_modrinth_pack", {
          instanceId: targetId,
          projectId: hit.projectId,
          projectType: ptype
        });
        toast(t("packInstalledToast", { title: hit.title, file }), "success");
        btn.classList.add("installed");
        btn.innerHTML = `${ICONS.check}<span>${t("installed")}</span>`;
      } else {
        const targetId = s.targetId || state.store.activeInstanceId;
        if (!targetId) throw new Error(t("needInstanceFirst"));
        const installed = await invoke("install_modrinth_mod", {
          instanceId: targetId,
          projectId: hit.projectId,
          projectTitle: hit.title
        });
        await refreshBootstrap();
        toast(t("modInstalledToast", { title: hit.title, n: installed.length }), "success");
        btn.classList.add("installed");
        btn.innerHTML = `${ICONS.check}<span>${t("installed")}</span>`;
      }
    } catch (err) {
      toast(String(err), "error");
      btn.disabled = false;
      btn.innerHTML = `${ICONS.plus}<span>${t("install")}</span>`;
    }
  });
}

function renderScreenshotsPage() {
  const f = state.ssFilter;
  const q = (f.query || "").trim().toLowerCase();
  const locale = state.settings?.language === "en" ? "en-US" : "tr-TR";
  const all = state.allScreenshots || [];

  const filtered = all.filter((s) => {
    if (!q) return true;
    return `${s.filename} ${s.instanceName}`.toLowerCase().includes(q);
  });

  if (f.sort === "name") filtered.sort((a, b) => a.filename.localeCompare(b.filename));
  else filtered.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  const now = new Date();
  const groups = new Map();
  for (const s of filtered) {
    let label = "";
    if (f.group === "instance") {
      label = s.instanceName || "Unknown";
    } else {
      const d = new Date((s.createdAt || 0) * 1000);
      if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
        label = t("thisMonth");
      } else {
        label = d.toLocaleDateString(locale, { month: "long", year: "numeric" });
      }
    }
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(s);
  }

  return `
    <div class="screenshots-page">
      <div class="ss-header">
        <h1 class="ss-title">${t("screenshotsTitle")}</h1>
        <button type="button" id="ss-refresh" class="icon-square-btn" style="height:36px;width:36px;" title="${t("refresh")}">${ICONS.sync}</button>
      </div>

      <div class="ss-controls">
        <div class="home-search-wrap">
          ${ICONS.search}
          <input id="ss-search" class="home-search-input" placeholder="${esc(t("searchNScreenshots", { n: all.length }))}" value="${esc(f.query)}">
        </div>
        <select id="ss-sort" class="select" style="height:40px;">
          <option value="date" ${f.sort === "date" ? "selected" : ""}>${t("sortDateTaken")}</option>
          <option value="name" ${f.sort === "name" ? "selected" : ""}>${t("sortName")}</option>
        </select>
        <select id="ss-group" class="select" style="height:40px;">
          <option value="date" ${f.group === "date" ? "selected" : ""}>${t("groupByDate")}</option>
          <option value="instance" ${f.group === "instance" ? "selected" : ""}>${t("groupByInstance")}</option>
        </select>
      </div>

      ${!state.ssLoaded
      ? `<div class="mr-empty">${t("loadingProject")}</div>`
      : filtered.length === 0
        ? `<div class="mr-empty">${t("noScreenshotsAll")}</div>`
        : Array.from(groups.entries()).map(([label, items]) => {
          const collapsed = Boolean(f.collapsed[label]);
          return `
                <div class="ss-group">
                  <button type="button" class="ss-group-head" data-ss-toggle="${esc(label)}">
                    ${collapsed ? ICONS.chevronRight : ICONS.chevronUp}
                    <span>${esc(label)}</span>
                    <span class="ss-count">${items.length}</span>
                  </button>
                  ${collapsed ? "" : `
                    <div class="ss-grid">
                      ${items.map((s) => `
                        <button type="button" class="ss-card" data-ss-open="${esc(s.dataUrl)}" data-ss-name="${esc(s.filename)} · ${esc(s.instanceName)}">
                          <img src="${esc(s.dataUrl)}" alt="${esc(s.filename)}" loading="lazy">
                        </button>
                      `).join("")}
                    </div>
                  `}
                </div>
              `;
        }).join("")}
    </div>
  `;
}

function bindScreenshotsEvents() {
  document.getElementById("ss-refresh")?.addEventListener("click", () => {
    state.ssLoaded = false;
    render();
    invoke("list_all_screenshots")
      .then((items) => { state.allScreenshots = items || []; state.ssLoaded = true; if (state.tab === "screenshots") render(); })
      .catch(() => { state.ssLoaded = true; if (state.tab === "screenshots") render(); });
  });

  document.getElementById("ss-search")?.addEventListener("input", (e) => {
    state.ssFilter.query = e.target.value;
    render();
    const inp = document.getElementById("ss-search");
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  });

  document.getElementById("ss-sort")?.addEventListener("change", (e) => {
    state.ssFilter.sort = e.target.value;
    render();
  });

  document.getElementById("ss-group")?.addEventListener("change", (e) => {
    state.ssFilter.group = e.target.value;
    render();
  });

  document.querySelectorAll("[data-ss-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lbl = btn.dataset.ssToggle;
      state.ssFilter.collapsed[lbl] = !state.ssFilter.collapsed[lbl];
      render();
    });
  });

  document.querySelectorAll("[data-ss-open]").forEach((el) => {
    el.addEventListener("click", () => {
      openModalSimple(`
        <div style="padding:16px;">
          <div class="card-head">
            <span class="card-title">${esc(el.dataset.ssName)}</span>
            <button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button>
          </div>
          <img src="${esc(el.dataset.ssOpen)}" style="width:100%;border-radius:10px;display:block;">
        </div>
      `, 900);
    });
  });
}

async function ensureTabData(tab) {
  if (tab === "screenshots" && !state.ssLoaded) {
    state.allScreenshots = await invoke("list_all_screenshots").catch(() => []);
    state.ssLoaded = true;
  }
  if (tab === "home") await loadActiveInstanceDetails();
  if (tab === "discover" || tab === "mods" || tab === "packs") {
    if (!state.versionsLoaded) {
      state.mcVersions = await invoke("list_mc_versions").catch(() => []);
      state.versionsLoaded = true;
    }
    if (!state.mr.results) {
      await runModrinthSearch(0);
    }
  }
  if (tab === "versions") {
    state.javaRuntimes = await invoke("list_java_runtimes");
    if (!state.versionsLoaded) {
      state.mcVersions = await invoke("list_mc_versions").catch(() => []);
      state.versionsLoaded = true;
    }
  }
}

async function loadReleases() {
  try {
    state.releases = await invoke("get_release_notes", { limit: 6 });
  } catch {
    state.releases = [];
  }
}

function openUpdatePopup(info, ready = false) {
  if (!info?.updateAvailable) return;
  const rel = info.release;
  openModalSimple(`
    <div style="padding:22px;">
      <div class="card-head" style="margin-bottom:10px;">
        <span class="card-title" style="font-size:18px;font-weight:800;">${esc(t("updateReady"))}: v${esc(info.latestVersion)}</span>
        <button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button>
      </div>
      <div class="card-sub" style="margin-bottom:12px;">v${esc(info.currentVersion)} -> v${esc(info.latestVersion)}</div>
      ${rel?.body ? `<div class="log-box" style="height:180px;margin-bottom:14px;white-space:normal;font-family:var(--font);">${renderMarkdown(rel.body)}</div>` : ""}
      <div id="upd-popup-status" class="card-sub" style="margin-bottom:14px;">
        ${ready ? esc(t("updateDownloadedToast", { ver: info.latestVersion })) : esc(t("updatingToast"))}
      </div>
      <div class="toolbar" style="justify-content:flex-end;">
        <button type="button" class="btn" id="modal-cancel-btn">${esc(t("notNow"))}</button>
        <button type="button" class="btn btn-primary" id="btn-upd-popup-apply" ${ready ? "" : "disabled"}>
          ${ready ? esc(t("restartToUpdate", { ver: info.latestVersion })) : esc(t("downloading"))}
        </button>
      </div>
    </div>
  `, 520);
  document.getElementById("btn-upd-popup-apply")?.addEventListener("click", async () => {
    try {
      await invoke("apply_pending_update", { restart: true });
    } catch (err) {
      toast(String(err), "error");
    }
  });
}

async function runUpdateCheck(showFeedback = false) {
  try {
    state.updateInfo = await invoke("check_updates");
    if (state.updateInfo.updateAvailable && state.updateInfo.release) {
      if (!state.updateReadyToApply) {
        openUpdatePopup(state.updateInfo, false);
      } else {
        openUpdatePopup(state.updateInfo, true);
      }
      if (!state.updateDownloading && !state.updateReadyToApply) {
        state.updateDownloading = true;
        invoke("download_update", { release: state.updateInfo.release })
          .then(() => {
            state.updateDownloading = false;
            state.updateReadyToApply = true;
            const st = document.getElementById("upd-popup-status");
            const btn = document.getElementById("btn-upd-popup-apply");
            if (st) st.textContent = t("updateDownloadedToast", { ver: state.updateInfo.latestVersion });
            if (btn) {
              btn.disabled = false;
              btn.textContent = t("restartToUpdate", { ver: state.updateInfo.latestVersion });
            } else {
              openUpdatePopup(state.updateInfo, true);
            }
            render();
          })
          .catch(() => {
            state.updateDownloading = false;
          });
      }
    } else if (showFeedback) {
      toast(t("upToDateToast"), "info");
    }
    if (state.tab === "settings" || state.tab === "home") render();
  } catch (err) {
    if (showFeedback) toast(String(err), "error");
  }
}

async function refreshBootstrap() {
  const data = await invoke("get_bootstrap");
  state.settings = data.settings;
  state.store = data.store;
  state.system = data.system;
  state.running = new Set(data.runningInstances || []);
}


function fmtDownloads(num) {
  const n = Number(num) || 0;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

async function safeCopy(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg, "success");
  } catch {
    toast(t("clipboardFailed"), "error");
  }
}

function applyAccent() {
  const theme = state.tab === "settings"
    ? getEffectiveAccent(state.settings)
    : (state.settings?.accentTheme === "indigo" ? "indigo" : "blue");
  document.body.setAttribute("data-accent", theme);
}

function syncSidebarInstanceState(instId) {
  const row = document.querySelector(`[data-select-inst="${CSS.escape(instId)}"]`);
  if (!row) return;
  const inst = state.store?.instances?.find((i) => i.id === instId);
  if (!inst) return;
  const isRunning = state.running.has(instId);
  const isPrep = state.launching.has(instId) || (Boolean(state.progress[instId]) && !isRunning);
  const isStop = state.stopping.has(instId);
  const dot = row.querySelector(".status-dot");
  const txt = row.querySelector(".inst-status span:last-child");
  if (dot) dot.className = `status-dot ${isRunning ? "running" : isPrep || isStop ? "preparing" : inst.prepared ? "ready" : ""}`;
  if (txt) txt.textContent = isStop ? t("stopping") : isRunning ? t("running") : isPrep ? t("preparing") : inst.prepared ? t("ready") : t("needsPrepare");
}

function syncPlayButtonDom(instId) {
  const inst = activeInstance();
  if (!inst || inst.id !== instId) return;
  const btn = document.getElementById("btn-play-inst");
  const label = document.getElementById("play-btn-label");
  const fill = document.getElementById("play-progress-fill");
  const icon = btn?.querySelector(".js-play-icon");
  if (!btn || !label) return;

  const isRunning = state.running.has(instId);
  const isStopping = state.stopping.has(instId);
  const isLaunching = state.launching.has(instId);
  const prog = state.progress[instId];

  btn.disabled = isStopping || (isLaunching && !isRunning);
  btn.classList.toggle("btn-danger", isRunning);
  btn.classList.toggle("btn-primary", !isRunning);
  btn.classList.toggle("is-busy", isLaunching || isStopping);

  if (isStopping) {
    label.textContent = t("stopping");
    if (icon) icon.innerHTML = `<span class="spinner"></span>`;
  } else if (isRunning) {
    label.textContent = t("stop");
    if (fill) fill.style.width = "0%";
    if (icon) icon.innerHTML = ICONS.stop;
  } else if (isLaunching || prog) {
    const pct = Math.min(100, Math.max(0, Math.round(prog?.percent || 0)));
    const labelText = prog?.label ? prog.label : t("launching");
    label.textContent = pct > 0 ? `${labelText} (${pct}%)` : labelText;
    if (fill) fill.style.width = `${pct}%`;
    if (icon) icon.innerHTML = `<span class="spinner"></span>`;
  } else {
    label.textContent = t("play");
    if (fill) fill.style.width = "0%";
    if (icon) icon.innerHTML = ICONS.play;
  }
}

const GECKO_ASCII = [
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⣀⡀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣠⣤⣤⣾⣿⣿⣿⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣾⣦⣠⣄⠀⠀⠀⢻⣿⣿⣿⣿⣿⡏⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣴⣿⣿⣟⠉⠀⠀⠀⠸⣿⣿⣿⣿⣿⡧⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠘⢿⣷⣄⠀⣠⣾⣿⣿⠛⠋⠉⠁⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠙⢿⣿⣿⣿⣿⣿⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣰⣿⣿⣿⣿⣿⣿⠀⠀⢠⡀⠀⠀⠀",
  "⠀⠀⠀⠀⡀⠀⠀⣀⠀⠀⢀⣠⣤⣄⡀⣰⣿⣿⣿⣿⣿⣿⣿⣦⣀⣸⣿⣿⠗⠀",
  "⠀⠀⣰⡏⠀⠀⠀⣻⣷⣾⠿⠿⠿⢿⣿⣿⣿⣿⣿⣿⣿⡟⠈⠙⠛⠋⠻⡧⠀⠀",
  "⠀⢰⣿⡇⠀⠀⠘⠛⠻⠿⠄⠀⠀⠀⣿⣿⣿⣿⣿⣿⣿⠁⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⢸⣿⡇⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⣿⣿⣿⣿⣿⣿⣿⣷⣄⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠈⣿⣷⡀⠀⠀⠀⠀⠀⠀⠀⣰⣿⣿⣿⣿⡿⠋⠀⠈⢻⣿⡆⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠹⣿⣿⣦⣀⠀⠀⣀⣴⣾⣿⣿⣿⣿⠟⠀⠀⠀⠀⢀⣻⣷⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠘⠿⣿⣿⣿⣿⣿⣿⣿⡿⠟⠉⠀⠀⠀⠀⠀⠈⠛⣿⣿⠛⠓⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠈⠉⠉⠉⠉⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠘⠃⠀⠀⠀⠀⠀⠀"
].join("\n");

function showKernelPanic(code, message, source = "unknown") {
  if (document.getElementById("kpanic-screen")) return;
  const ver = state.system?.appVersion || "1.0.0";
  const ts = new Date().toISOString();
  const report = `[${ts}] v${ver} | ${code} | ${source}\n${message}`;
  const overlay = document.createElement("div");
  overlay.id = "kpanic-screen";
  overlay.className = "kpanic-overlay";
  overlay.innerHTML = `
    <pre class="kpanic-art">${GECKO_ASCII}</pre>
    <div class="kpanic-title">${t("panicTitle")}</div>
    <div class="kpanic-sub">${t("panicSub")}</div>
    <div class="kpanic-err">${esc(message)}</div>
    <div class="kpanic-code">CODE: ${esc(code)} · SRC: ${esc(source)} · v${esc(ver)} · ${esc(ts)}</div>
    <div class="kpanic-actions">
      <button type="button" class="kpanic-btn" id="kp-reboot">${t("panicReboot")}</button>
      <button type="button" class="kpanic-btn" id="kp-copy">${t("panicCopy")}</button>
      <button type="button" class="kpanic-btn" id="kp-dismiss">${t("panicDismiss")}</button>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector("#kp-reboot")?.addEventListener("click", () => {
    invoke("trigger_restart").catch(() => window.location.reload());
  });
  overlay.querySelector("#kp-copy")?.addEventListener("click", () => {
    navigator.clipboard.writeText(report).catch(() => { });
  });
  overlay.querySelector("#kp-dismiss")?.addEventListener("click", () => {
    overlay.remove();
  });
}

async function main() {
  try {
    initTitlebar();

    await refreshBootstrap();

    render();

    await initListeners();

    loadActiveInstanceDetails().then(() => {
      if (state.tab === "home") render();
    }).catch(console.error);

    loadReleases().then(() => {
      if (state.tab === "home") render();
    }).catch(console.error);

    if (state.settings.autoCheckUpdates) {
      runUpdateCheck(false);
    }

  } catch (error) {
    console.error("Starup error:", error);
  }
}

main();
