import { invoke } from "./api.js";
import { ICONS } from "./icons.js";

const JVM_PRESETS = [
  {
    id: "g1",
    key: "jvmPresetG1",
    args: "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+DisableExplicitGC"
  },
  {
    id: "aikar",
    key: "jvmPresetAikar",
    args: "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:+AlwaysPreTouch -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 -XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1"
  },
  {
    id: "minimal",
    key: "jvmPresetMinimal",
    args: "-XX:+UseG1GC"
  },
  {
    id: "clear",
    key: "clear",
    args: ""
  }
];

const RES_PRESETS = [
  [854, 480],
  [1280, 720],
  [1600, 900],
  [1920, 1080],
  [2560, 1440]
];

const SYNC_CATS = [
  { key: "video", titleKey: "scVideo", descKey: "scVideoDesc" },
  { key: "audio", titleKey: "scAudio", descKey: "scAudioDesc" },
  { key: "controls", titleKey: "scControls", descKey: "scControlsDesc" },
  { key: "keybinds", titleKey: "scKeybinds", descKey: "scKeybindsDesc" },
  { key: "language", titleKey: "scLanguage", descKey: "scLanguageDesc" },
  { key: "chat", titleKey: "scChat", descKey: "scChatDesc" }
];

const NAV_ITEMS = [
  { id: "general", icon: "palette", labelKey: "setCatGeneral" },
  { id: "performance", icon: "cpu", labelKey: "setCatPerf" },
  { id: "display", icon: "monitor", labelKey: "setCatDisplay" },
  { id: "downloads", icon: "hardDrive", labelKey: "setCatDownloads" },
  { id: "sync", icon: "sync", labelKey: "setCatSync" },
  { id: "accounts", icon: "shield", labelKey: "setCatAccounts" },
  { id: "updates", icon: "info", labelKey: "setCatUpdates" }
];

let baseline = null;
let draft = null;
let activeSection = "general";
let searchQuery = "";
let cleanupFns = [];

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cloneSettings(s) {
  return {
    ...s,
    syncCategories: { ...(s?.syncCategories || {}) }
  };
}

function fmtRam(mb) {
  const num = Number(mb) || 0;
  const gb = num / 1024;
  return `${num} MB (${gb.toFixed(gb % 1 === 0 ? 0 : 1)} GB)`;
}

function fmtRamGbShort(mb) {
  const gb = (Number(mb) || 0) / 1024;
  return `${gb.toFixed(gb >= 10 || gb % 1 === 0 ? 0 : 1)} GB`;
}

function countFlags(args) {
  const trimmed = String(args || "").trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function calcDiffCount() {
  if (!baseline || !draft) return 0;
  let diff = 0;
  const keys = [
    "autoJava", "javaPath", "maxRamMb", "minRamMb",
    "windowWidth", "windowHeight", "jvmArgs",
    "language", "accentTheme", "instancesDir",
    "concurrentDownloads", "closeOnLaunch", "fullscreen",
    "globalSyncEnabled", "msClientId", "githubRepo", "autoCheckUpdates"
  ];
  for (const k of keys) {
    if (String(baseline[k] ?? "") !== String(draft[k] ?? "")) diff++;
  }
  for (const c of SYNC_CATS) {
    if (Boolean(baseline.syncCategories?.[c.key]) !== Boolean(draft.syncCategories?.[c.key])) {
      diff++;
    }
  }
  return diff;
}

function getValidation(t) {
  const errors = {};
  if (Number(draft.minRamMb) > Number(draft.maxRamMb)) {
    errors.ram = t("ramInvalid");
  }
  const w = Number(draft.windowWidth);
  const h = Number(draft.windowHeight);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 320 || h < 240) {
    errors.res = t("resInvalid");
  }
  const repo = String(draft.githubRepo || "").trim();
  if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    errors.repo = t("setGhRepoInvalid");
  }
  return errors;
}

function concMood(val, t) {
  if (val <= 4) return t("concConservative");
  if (val <= 10) return t("concBalanced");
  return t("concFast");
}

function rangePct(val, min, max) {
  if (max <= min) return 0;
  return Math.max(0, Math.min(100, ((Number(val) - min) / (max - min)) * 100));
}

function buildSwitchHtml(id, checked, extraAttrs = "") {
  return `<button type="button" class="switch ${checked ? "on" : ""}" id="${id}" role="switch" aria-checked="${checked ? "true" : "false"}" ${extraAttrs}></button>`;
}

export function resetSettingsDraft(settings) {
  if (!settings) return;
  baseline = cloneSettings(settings);
  draft = cloneSettings(settings);
}

export function hasUnsavedChanges() {
  return calcDiffCount() > 0;
}

export function highlightUnsavedBar() {
  const bar = document.getElementById("set-sticky-bar");
  if (!bar) return;
  bar.classList.remove("is-warn-pulse");
  void bar.offsetWidth;
  bar.classList.add("is-warn-pulse");
}

export function getEffectiveAccent(fallbackSettings) {
  const theme = draft?.accentTheme || fallbackSettings?.accentTheme;
  return theme === "indigo" ? "indigo" : "blue";
}

export function disposeSettingsEvents() {
  for (const fn of cleanupFns) {
    try { fn(); } catch { /* noop */ }
  }
  cleanupFns = [];
}

export function renderSettingsPage(ctx) {
  const { settings, system, store, updateInfo, updateProgress, activeAccount, t } = ctx;
  if (!draft || !baseline) {
    resetSettingsDraft(settings);
  }

  const totalSysRam = Math.max(2048, system?.totalRamMb || 16384);
  const recRam = system?.recommendedRamMb || 4096;
  const maxRamCap = Math.max(4096, Math.min(32768, totalSysRam));
  const minRamCap = Math.min(8192, maxRamCap);
  const minRamPct = Math.min(100, (draft.minRamMb / totalSysRam) * 100);
  const maxRamSegPct = Math.max(0, Math.min(100 - minRamPct, ((draft.maxRamMb - draft.minRamMb) / totalSysRam) * 100));
  const osRemainMb = Math.max(0, totalSysRam - draft.maxRamMb);
  const highRamWarn = draft.maxRamMb / totalSysRam > 0.8;

  const ramPresetValues = [2048, 4096, 6144, 8192, 12288, 16384].filter((v) => v <= maxRamCap);
  const flagsCount = countFlags(draft.jvmArgs);
  const diffCount = calcDiffCount();
  const validation = getValidation(t);
  const hasErrors = Object.keys(validation).length > 0;
  const langPending = draft.language !== baseline.language;

  const appVer = system?.appVersion || "1.0.0";
  const updAvailable = Boolean(updateInfo?.updateAvailable);
  const ghRepoClean = String(draft.githubRepo || "").trim();
  const ghBaseUrl = /^[\w.-]+\/[\w.-]+$/.test(ghRepoClean)
    ? `[https://github.com/$](https://github.com/$){ghRepoClean}`
    : "[https://github.com/GaraKrrall/boggedlauncher](https://github.com/GaraKrrall/boggedlauncher)";

  return `
    <div class="settings-shell">
      <div class="set-top-header">
        <div>
          <h1 class="page-title">${esc(t("navSettings"))}</h1>
          <p class="page-subtitle">${esc(t("settingsSubtitle", { total: fmtRam(totalSysRam), rec: fmtRam(recRam) }))}</p>
        </div>
        <div class="set-top-actions">
          <div class="set-search-wrap">
            ${ICONS.search}
            <input id="set-search" type="search" class="input set-search-input" placeholder="${esc(t("settingsSearchPlaceholder"))}" value="${esc(searchQuery)}" autocomplete="off">
          </div>
          <button type="button" id="btn-save-settings" class="btn ${diffCount > 0 ? "btn-primary" : ""}" ${diffCount === 0 || hasErrors ? "disabled" : ""}>
            ${ICONS.check}
            <span>${esc(diffCount > 0 ? t("saveSettings") : t("allSavedBadge"))}</span>
          </button>
        </div>
      </div>

      <div class="set-layout">
        <aside class="set-rail" aria-label="${esc(t("navSettings"))}">
          ${NAV_ITEMS.map((item) => `
            <button type="button" class="set-nav-btn ${activeSection === item.id ? "active" : ""}" data-set-jump="${item.id}">
              ${ICONS[item.icon]}
              <span>${esc(t(item.labelKey))}</span>
            </button>
          `).join("")}
        </aside>

        <div class="set-content" id="set-sections-root">
          <div id="set-search-empty" class="card set-empty-search hidden">
            <div>${esc(t("settingsNoMatch"))}</div>
            <button type="button" id="btn-set-clear-search" class="btn">${esc(t("settingsClearSearch"))}</button>
          </div>

          <!-- 1. GENEL & GÖRÜNÜM -->
          <section class="set-section" id="set-sec-general" data-section="general">
            <div class="set-section-head">
              <div class="set-section-icon">${ICONS.palette}</div>
              <div>
                <h2 class="set-section-title">${esc(t("setCatGeneral"))}</h2>
                <p class="set-section-desc">${esc(t("setCatGeneralDesc"))}</p>
              </div>
            </div>
            <div class="set-group">
              <div class="set-row" data-search="language dil english turkce türkçe interface">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setLangLabel"))}</div>
                  <div class="set-row-desc">${esc(t("setLangDesc"))}</div>
                  <div id="set-lang-hint" class="set-inline-note ${langPending ? "" : "hidden"}">${esc(t("setLangSwitchHint"))}</div>
                </div>
                <div class="set-row-ctrl">
                  <select id="set-lang" class="select set-ctrl-w">
                    <option value="tr" ${draft.language === "tr" ? "selected" : ""}>Türkçe</option>
                    <option value="en" ${draft.language === "en" ? "selected" : ""}>English</option>
                  </select>
                </div>
              </div>

              <div class="set-row set-row-stack" data-search="theme tema accent vurgu renk blue violet indigo color gorunum">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setAccentLabel"))}</div>
                  <div class="set-row-desc">${esc(t("setAccentDesc"))}</div>
                </div>
                <div class="set-theme-grid">
                  <button type="button" class="set-theme-card ${draft.accentTheme === "blue" ? "active" : ""}" data-accent-pick="blue">
                    <span class="set-swatch set-swatch-blue"></span>
                    <span class="set-theme-meta">
                      <strong>${esc(t("accentBlueName"))}</strong>
                      <small>${esc(t("accentBlueDesc"))}</small>
                    </span>
                    <span class="set-theme-check">${ICONS.check}</span>
                  </button>
                  <button type="button" class="set-theme-card ${draft.accentTheme === "indigo" ? "active" : ""}" data-accent-pick="indigo">
                    <span class="set-swatch set-swatch-indigo"></span>
                    <span class="set-theme-meta">
                      <strong>${esc(t("accentIndigoName"))}</strong>
                      <small>${esc(t("accentIndigoDesc"))}</small>
                    </span>
                    <span class="set-theme-check">${ICONS.check}</span>
                  </button>
                </div>
              </div>

              <div class="set-row" data-search="hide close gizle kapat launch acilis oyun launcher">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setCloseLaunchLabel"))}</div>
                  <div class="set-row-desc">${esc(t("setCloseLaunchDesc"))}</div>
                </div>
                <div class="set-row-ctrl">
                  ${buildSwitchHtml("set-close-launch", draft.closeOnLaunch)}
                </div>
              </div>
            </div>
          </section>

          <!-- 2. OYUN & PERFORMANS -->
          <section class="set-section" id="set-sec-performance" data-section="performance">
            <div class="set-section-head">
              <div class="set-section-icon">${ICONS.cpu}</div>
              <div>
                <h2 class="set-section-title">${esc(t("setCatPerf"))}</h2>
                <p class="set-section-desc">${esc(t("setCatPerfDesc"))}</p>
              </div>
            </div>
            <div class="set-group">
              <div class="set-row" data-search="auto java otomatik mojang runtime">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setAutoJavaLabel"))}</div>
                  <div class="set-row-desc">${esc(t("setAutoJavaDesc"))}</div>
                </div>
                <div class="set-row-ctrl">
                  ${buildSwitchHtml("set-auto-java", draft.autoJava)}
                </div>
              </div>

              <div class="set-row set-row-stack" data-search="java path yol exe javaw custom ozel">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setJavaPathLabel"))}</div>
                  <div id="set-java-desc" class="set-row-desc">${esc(draft.autoJava ? t("setJavaPathDescAuto") : t("setJavaPathDescManual"))}</div>
                </div>
                <div class="set-input-group">
                  <input id="set-java-path" class="input set-mono" value="${esc(draft.javaPath)}" placeholder="${esc(t("setJavaPathPlaceholder"))}">
                  <button type="button" id="btn-pick-java" class="btn" title="${esc(t("browse"))}">${ICONS.folder}<span>${esc(t("browse"))}</span></button>
                  <button type="button" id="btn-clear-java" class="btn set-btn-icon ${draft.javaPath ? "" : "hidden"}" title="${esc(t("clear"))}">${ICONS.close}</button>
                </div>
              </div>

              <div class="set-row set-row-stack" data-search="ram memory bellek allocation xmx xms preset slider">
                <div class="set-mem-head">
                  <div>
                    <div class="set-row-label">${esc(t("setMemoryAllocTitle"))}</div>
                    <div class="set-row-desc">${esc(t("setRamPresetsLabel"))}</div>
                  </div>
                  <div class="set-chip-group" id="set-ram-presets">
                    ${ramPresetValues.map((v) => `
                      <button type="button" class="set-pill ${Number(draft.maxRamMb) === v ? "active" : ""}" data-ram-preset="${v}">${fmtRamGbShort(v)}</button>
                    `).join("")}
                    <button type="button" class="set-pill ${Number(draft.maxRamMb) === recRam ? "active" : ""}" data-ram-preset="${recRam}">${esc(t("recommended"))}</button>
                  </div>
                </div>

                <div class="set-mem-bar" aria-hidden="true">
                  <div id="set-mem-seg-min" class="set-mem-seg min" style="width:${minRamPct.toFixed(1)}%"></div>
                  <div id="set-mem-seg-max" class="set-mem-seg max" style="width:${maxRamSegPct.toFixed(1)}%"></div>
                </div>

                <div class="set-mem-legend">
                  <span><i class="dot min"></i>${esc(t("setMemoryMinSeg"))}: <strong id="leg-min-ram">${fmtRamGbShort(draft.minRamMb)}</strong></span>
                  <span><i class="dot max"></i>${esc(t("setMemoryMaxSeg"))}: <strong id="leg-max-ram">${fmtRamGbShort(draft.maxRamMb)}</strong></span>
                  <span><i class="dot os"></i>${esc(t("setMemoryOsSeg"))}: <strong id="leg-os-ram">${fmtRamGbShort(osRemainMb)}</strong></span>
                </div>

                <div class="set-sliders-box">
                  <div class="set-slider-block">
                    <div class="set-slider-top">
                      <label for="set-max-ram">${esc(t("setMaxRamLabel"))}</label>
                      <span id="lbl-max-ram" class="set-val-badge">${esc(fmtRam(draft.maxRamMb))}</span>
                    </div>
                    <p class="set-row-desc">${esc(t("setMaxRamDesc"))}</p>
                    <input id="set-max-ram" class="set-range" type="range" min="1024" max="${maxRamCap}" step="256" value="${draft.maxRamMb}" style="--pct:${rangePct(draft.maxRamMb, 1024, maxRamCap)}%">
                  </div>

                  <div class="set-slider-block">
                    <div class="set-slider-top">
                      <label for="set-min-ram">${esc(t("setMinRamLabel"))}</label>
                      <span id="lbl-min-ram" class="set-val-badge">${esc(fmtRam(draft.minRamMb))}</span>
                    </div>
                    <p class="set-row-desc">${esc(t("setMinRamDesc"))}</p>
                    <input id="set-min-ram" class="set-range" type="range" min="512" max="${minRamCap}" step="256" value="${draft.minRamMb}" style="--pct:${rangePct(draft.minRamMb, 512, minRamCap)}%">
                  </div>
                </div>

                <div id="set-ram-warn" class="set-callout warn ${highRamWarn ? "" : "hidden"}">
                  ${ICONS.alertTriangle}
                  <span>${esc(t("setMemoryWarnHigh"))}</span>
                </div>
                <div id="set-ram-error" class="set-callout err ${validation.ram ? "" : "hidden"}">
                  ${ICONS.alertTriangle}
                  <span>${esc(validation.ram || "")}</span>
                </div>
              </div>

              <div class="set-row set-row-stack" data-search="jvm args flags garbage g1gc aikar arguments arguman">
                <div class="set-mem-head">
                  <div>
                    <div class="set-row-label">
                      ${esc(t("setJvmLabel"))}
                      <span id="lbl-jvm-count" class="chip">${esc(t("setJvmFlagsCount", { n: flagsCount }))}</span>
                    </div>
                    <div class="set-row-desc">${esc(t("setJvmDesc"))}</div>
                  </div>
                </div>
                <div class="set-chip-group">
                  ${JVM_PRESETS.map((p) => `
                    <button type="button" class="set-pill ${String(draft.jvmArgs || "").trim() === p.args ? "active" : ""}" data-jvm-preset="${p.id}">${esc(t(p.key))}</button>
                  `).join("")}
                </div>
                <textarea id="set-jvm" class="textarea set-jvm-editor" spellcheck="false" placeholder="${esc(t("setJvmPlaceholder"))}">${esc(draft.jvmArgs)}</textarea>
              </div>
            </div>
          </section>

          <!-- 3. EKRAN & PENCERE -->
          <section class="set-section" id="set-sec-display" data-section="display">
            <div class="set-section-head">
              <div class="set-section-icon">${ICONS.monitor}</div>
              <div>
                <h2 class="set-section-title">${esc(t("setCatDisplay"))}</h2>
                <p class="set-section-desc">${esc(t("setCatDisplayDesc"))}</p>
              </div>
            </div>
            <div class="set-group">
              <div class="set-row" data-search="fullscreen tam ekran display ekran">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setFullscreenLabel"))}</div>
                  <div class="set-row-desc">${esc(t("setFullscreenDesc"))}</div>
                </div>
                <div class="set-row-ctrl">
                  ${buildSwitchHtml("set-fullscreen", draft.fullscreen)}
                </div>
              </div>

              <div class="set-row set-row-stack ${draft.fullscreen ? "is-muted" : ""}" id="set-res-row" data-search="resolution cozunurluk width height genislik yukseklik 1080p 720p window pencere">
                <div class="set-mem-head">
                  <div>
                    <div class="set-row-label">${esc(t("setResolutionLabel"))}</div>
                    <div id="set-res-desc" class="set-row-desc">${esc(draft.fullscreen ? t("setResolutionDisabledHint") : t("setResolutionDesc"))}</div>
                  </div>
                  <div class="set-chip-group" id="set-res-presets">
                    ${RES_PRESETS.map(([w, h]) => `
                      <button type="button" class="set-pill ${Number(draft.windowWidth) === w && Number(draft.windowHeight) === h ? "active" : ""}" data-res-preset="${w}x${h}">${w}×${h}</button>
                    `).join("")}
                  </div>
                </div>
                <div class="set-res-inputs">
                  <div class="set-inline-field">
                    <label for="set-res-w">${esc(t("setWidthLabel"))}</label>
                    <input id="set-res-w" type="number" min="320" max="7680" class="input" value="${esc(draft.windowWidth)}">
                  </div>
                  <span class="set-res-x" aria-hidden="true">×</span>
                  <div class="set-inline-field">
                    <label for="set-res-h">${esc(t("setHeightLabel"))}</label>
                    <input id="set-res-h" type="number" min="240" max="4320" class="input" value="${esc(draft.windowHeight)}">
                  </div>
                </div>
                <div id="set-res-error" class="set-callout err ${validation.res ? "" : "hidden"}">
                  ${ICONS.alertTriangle}
                  <span>${esc(validation.res || "")}</span>
                </div>
              </div>
            </div>
          </section>

          <!-- 4. DEPOLAMA & İNDİRMELER -->
          <section class="set-section" id="set-sec-downloads" data-section="downloads">
            <div class="set-section-head">
              <div class="set-section-icon">${ICONS.hardDrive}</div>
              <div>
                <h2 class="set-section-title">${esc(t("setCatDownloads"))}</h2>
                <p class="set-section-desc">${esc(t("setCatDownloadsDesc"))}</p>
              </div>
            </div>
            <div class="set-group">
              <div class="set-row set-row-stack" data-search="folder directory path klasor ornekler instances storage depolama">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setInstDirLabel"))}</div>
                  <div class="set-row-desc">${esc(t("setInstDirDesc"))}</div>
                </div>
                <div class="set-input-group">
                  <input id="set-inst-dir" class="input set-mono" value="${esc(draft.instancesDir)}">
                  <button type="button" id="btn-copy-inst-dir" class="btn set-btn-icon" title="${esc(t("copy"))}">${ICONS.copy}</button>
                  <button type="button" id="btn-pick-inst-dir" class="btn">${ICONS.folder}<span>${esc(t("browse"))}</span></button>
                </div>
              </div>

              <div class="set-row set-row-stack" data-search="concurrent parallel download eszamanli indirme speed hiz">
                <div class="set-slider-top">
                  <div>
                    <div class="set-row-label">${esc(t("setConcLabel"))}</div>
                    <div class="set-row-desc">${esc(t("setConcDesc"))}</div>
                  </div>
                  <span id="lbl-conc" class="set-val-badge">${esc(draft.concurrentDownloads)} · ${esc(concMood(draft.concurrentDownloads, t))}</span>
                </div>
                <input id="set-conc" class="set-range" type="range" min="1" max="16" step="1" value="${draft.concurrentDownloads}" style="--pct:${rangePct(draft.concurrentDownloads, 1, 16)}%">
              </div>
            </div>
          </section>

          <!-- 5. ORTAK SENKRONİZASYON -->
          <section class="set-section" id="set-sec-sync" data-section="sync">
            <div class="set-section-head">
              <div class="set-section-icon">${ICONS.sync}</div>
              <div>
                <h2 class="set-section-title">${esc(t("setCatSync"))}</h2>
                <p class="set-section-desc">${esc(t("setCatSyncDesc"))}</p>
              </div>
            </div>
            <div class="set-group">
              <div class="set-row" data-search="global sync senkronizasyon options.txt ortak">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setSyncGlobalLabel"))}</div>
                  <div class="set-row-desc">${esc(t("setSyncGlobalDesc"))}</div>
                </div>
                <div class="set-row-ctrl">
                  ${buildSwitchHtml("set-sync-global", draft.globalSyncEnabled)}
                </div>
              </div>

              <div class="set-row set-row-stack" id="set-sync-cats-wrap" data-search="sync video audio ses controls fare mouse keybinds tus language dil chat sohbet">
                <div class="set-mem-head">
                  <div>
                    <div class="set-row-label">${esc(t("setSyncCategoriesTitle"))}</div>
                    <div id="set-sync-disabled-note" class="set-row-desc ${draft.globalSyncEnabled ? "hidden" : ""}">${esc(t("setSyncCategoriesDisabled"))}</div>
                  </div>
                  <div class="set-chip-group">
                    <button type="button" id="btn-sc-all" class="set-pill" ${draft.globalSyncEnabled ? "" : "disabled"}>${esc(t("syncEnableAll"))}</button>
                    <button type="button" id="btn-sc-none" class="set-pill" ${draft.globalSyncEnabled ? "" : "disabled"}>${esc(t("syncDisableAll"))}</button>
                  </div>
                </div>
                <div class="set-sync-grid ${draft.globalSyncEnabled ? "" : "is-muted"}">
                  ${SYNC_CATS.map((c) => `
                    <div class="set-sync-card" data-sync-card="${c.key}">
                      <div class="set-sync-card-text">
                        <strong>${esc(t(c.titleKey))}</strong>
                        <small>${esc(t(c.descKey))}</small>
                      </div>
                      ${buildSwitchHtml(`sc-${c.key}`, Boolean(draft.syncCategories?.[c.key]), draft.globalSyncEnabled ? "" : "disabled")}
                    </div>
                  `).join("")}
                </div>
              </div>
            </div>
          </section>

          <!-- 6. HESAPLAR & KİMLİK -->
          <section class="set-section" id="set-sec-accounts" data-section="accounts">
            <div class="set-section-head">
              <div class="set-section-icon">${ICONS.shield}</div>
              <div>
                <h2 class="set-section-title">${esc(t("setCatAccounts"))}</h2>
                <p class="set-section-desc">${esc(t("setCatAccountsDesc"))}</p>
              </div>
            </div>
            <div class="set-group">
              ${activeAccount ? `
                <div class="set-row" data-search="account hesap active aktif user microsoft offline">
                  <div class="set-row-info">
                    <div class="set-row-label">${esc(t("setActiveAccountLabel"))}</div>
                    <div class="set-acc-summary">
                      <div class="set-acc-avatar">${activeAccount.avatarDataUrl ? `<img src="${esc(activeAccount.avatarDataUrl)}" alt="">` : ICONS.user}</div>
                      <div>
                        <div class="set-acc-name">${esc(activeAccount.username)}</div>
                        <div class="set-row-desc">${esc(activeAccount.kind === "microsoft" ? t("msAccount") : t("offlineAccount"))}</div>
                      </div>
                    </div>
                  </div>
                  <div class="set-row-ctrl">
                    <span class="chip ${activeAccount.kind === "microsoft" ? "green" : ""}">${activeAccount.kind === "microsoft" ? "Microsoft" : "Offline"}</span>
                  </div>
                </div>
              ` : ""}
            </div>
          </section>

          <!-- 7. GÜNCELLEMELER & HAKKINDA -->
          <section class="set-section" id="set-sec-updates" data-section="updates">
            <div class="set-section-head">
              <div class="set-section-icon">${ICONS.info}</div>
              <div>
                <h2 class="set-section-title">${esc(t("setCatUpdates"))}</h2>
                <p class="set-section-desc">${esc(t("setCatUpdatesDesc"))}</p>
              </div>
            </div>
            <div class="set-group">
              <div class="set-row set-row-stack" data-search="update guncelleme version surum check download">
                <div class="set-update-banner">
                  <div class="set-update-left">
                    <img src="assets/bogged-mark.png" alt="Bogged" class="set-update-logo">
                    <div>
                      <div class="set-update-title">${esc(t("setCurrentVersion", { ver: appVer }))}</div>
                      <div class="set-row-desc">
                        ${esc(updAvailable
                          ? t("setUpdateStatusAvailable", { ver: updateInfo.latestVersion })
                          : t("setUpdateStatusUpToDate"))}
                      </div>
                    </div>
                  </div>
                  <div class="toolbar">
                    <button type="button" id="btn-set-check-upd" class="btn">${ICONS.sync}<span>${esc(t("checkUpdate"))}</span></button>
                    ${updAvailable && updateInfo.release ? `
                      <button type="button" id="btn-set-install-upd" class="btn btn-primary">${ICONS.download}<span>${esc(t("installUpdate"))}</span></button>
                    ` : ""}
                  </div>
                </div>
                <div id="settings-update-wrap" class="set-upd-progress ${updateProgress ? "" : "hidden"}">
                  <div class="progress-track" style="margin:0;">
                    <div id="settings-update-bar" class="progress-bar" style="width:${Math.round(updateProgress?.percent || 0)}%"></div>
                  </div>
                </div>
              </div>

              <div class="set-row" data-search="auto update otomatik kontrol acilis startup">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setAutoUpdLabel"))}</div>
                  <div class="set-row-desc">${esc(t("setAutoUpdDesc"))}</div>
                </div>
                <div class="set-row-ctrl">
                  ${buildSwitchHtml("set-auto-upd", draft.autoCheckUpdates)}
                </div>
              </div>

              <div class="set-row" data-search="telemetry telemetri active aktif ping gizlilik privacy analytics">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setTelemetryLabel"))}</div>
                  <div class="set-row-desc">${esc(t("setTelemetryDesc"))}</div>
                </div>
                <div class="set-row-ctrl">
                  ${buildSwitchHtml("set-telemetry", draft.telemetryEnabled !== false)}
                </div>
              </div>

              <div class="set-row set-row-stack" data-search="github repo repository release patch log">
                <div class="set-row-info">
                  <div class="set-row-label">${esc(t("setGhRepoLabel"))}</div>
                  <div class="set-row-desc">${esc(t("setGhRepoDesc"))}</div>
                </div>
                <div class="set-input-group">
                  <input id="set-gh-repo" class="input set-mono" value="${esc(draft.githubRepo)}" placeholder="GaraKrrall/boggedlauncher" spellcheck="false">
                  <button type="button" id="btn-set-open-gh" class="btn" data-ext-url="${esc(ghBaseUrl)}">${ICONS.github}<span>${esc(t("setOpenGithub"))}</span></button>
                  <button type="button" id="btn-set-open-rel" class="btn" data-ext-url="${esc(ghBaseUrl + "/releases")}">${ICONS.externalLink}<span>${esc(t("setOpenReleases"))}</span></button>
                </div>
                <div id="set-repo-error" class="set-callout err ${validation.repo ? "" : "hidden"}">
                  ${ICONS.alertTriangle}
                  <span>${esc(validation.repo || "")}</span>
                </div>
              </div>

              <div class="set-row set-row-stack" data-search="system info sistem tani diagnostics ram version">
                <div class="set-mem-head">
                  <div class="set-row-label">${esc(t("setSysInfoTitle"))}</div>
                  <button type="button" id="btn-copy-diag" class="btn">${ICONS.copy}<span>${esc(t("setCopyDiag"))}</span></button>
                </div>
                <div class="set-sys-grid">
                  <div class="set-sys-card">
                    <span>${esc(t("setSysInfoVersion"))}</span>
                    <strong>v${esc(appVer)}</strong>
                  </div>
                  <div class="set-sys-card">
                    <span>${esc(t("setSysInfoRam"))}</span>
                    <strong>${esc(fmtRam(totalSysRam))}</strong>
                  </div>
                  <div class="set-sys-card">
                    <span>${esc(t("setSysInfoRec"))}</span>
                    <strong>${esc(fmtRam(recRam))}</strong>
                  </div>
                  <div class="set-sys-card">
                    <span>${esc(t("setSysInfoInstances"))}</span>
                    <strong>${store?.instances?.length ?? 0}</strong>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <!-- Kaydedilmemiş Değişiklikler Sticky Bar -->
      <div id="set-dirty-bar" class="set-dirty-bar ${diffCount > 0 ? "visible" : ""}" role="region" aria-live="polite">
        <div class="set-dirty-info">
          <span class="set-dirty-dot"></span>
          <span id="set-dirty-text">${esc(diffCount === 1 ? t("unsavedSingle") : t("unsavedMulti", { n: diffCount }))}</span>
          <kbd class="set-kbd">${esc(t("shortcutSaveHint"))}</kbd>
        </div>
        <div class="set-dirty-actions">
          <button type="button" id="btn-set-discard" class="btn">${ICONS.rotateCcw}<span>${esc(t("discardChanges"))}</span></button>
          <button type="button" id="btn-save-settings-bar" class="btn btn-primary" ${hasErrors ? "disabled" : ""}>${ICONS.check}<span>${esc(t("saveSettings"))}</span></button>
        </div>
      </div>
    </div>
  `;
}

export function bindSettingsEvents(ctx) {
  disposeSettingsEvents();
  const { system, store, t, toast, onSaved, onRunUpdateCheck, onRedraw } = ctx;
  const totalSysRam = Math.max(2048, system?.totalRamMb || 16384);
  const maxRamCap = Math.max(4096, Math.min(32768, totalSysRam));
  const minRamCap = Math.min(8192, maxRamCap);

  document.body.setAttribute("data-accent", draft.accentTheme === "indigo" ? "indigo" : "blue");

  const setSwitchUi = (id, on, disabled = null) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle("on", Boolean(on));
    el.setAttribute("aria-checked", on ? "true" : "false");
    if (disabled !== null) el.disabled = disabled;
  };

  const refreshDirtyAndValidation = () => {
    const diff = calcDiffCount();
    const errs = getValidation(t);
    const hasErr = Object.keys(errs).length > 0;

    const topBtn = document.getElementById("btn-save-settings");
    if (topBtn) {
      topBtn.disabled = diff === 0 || hasErr;
      topBtn.classList.toggle("btn-primary", diff > 0);
      const span = topBtn.querySelector("span");
      if (span) span.textContent = diff > 0 ? t("saveSettings") : t("allSavedBadge");
    }

    const bar = document.getElementById("set-dirty-bar");
    const txt = document.getElementById("set-dirty-text");
    const barSave = document.getElementById("btn-save-settings-bar");
    if (bar) bar.classList.toggle("visible", diff > 0);
    if (txt) txt.textContent = diff === 1 ? t("unsavedSingle") : t("unsavedMulti", { n: diff });
    if (barSave) barSave.disabled = hasErr;

    const ramErr = document.getElementById("set-ram-error");
    if (ramErr) {
      ramErr.classList.toggle("hidden", !errs.ram);
      const sp = ramErr.querySelector("span");
      if (sp) sp.textContent = errs.ram || "";
    }
    const resErr = document.getElementById("set-res-error");
    if (resErr) {
      resErr.classList.toggle("hidden", !errs.res);
      const sp = resErr.querySelector("span");
      if (sp) sp.textContent = errs.res || "";
    }
    const repoErr = document.getElementById("set-repo-error");
    if (repoErr) {
      repoErr.classList.toggle("hidden", !errs.repo);
      const sp = repoErr.querySelector("span");
      if (sp) sp.textContent = errs.repo || "";
    }
  };

  const refreshMemoryUi = () => {
    const minEl = document.getElementById("set-min-ram");
    const maxEl = document.getElementById("set-max-ram");
    if (minEl) {
      minEl.value = draft.minRamMb;
      minEl.style.setProperty("--pct", `${rangePct(draft.minRamMb, 512, minRamCap)}%`);
    }
    if (maxEl) {
      maxEl.value = draft.maxRamMb;
      maxEl.style.setProperty("--pct", `${rangePct(draft.maxRamMb, 1024, maxRamCap)}%`);
    }
    const lblMax = document.getElementById("lbl-max-ram");
    const lblMin = document.getElementById("lbl-min-ram");
    if (lblMax) lblMax.textContent = fmtRam(draft.maxRamMb);
    if (lblMin) lblMin.textContent = fmtRam(draft.minRamMb);

    const minPct = Math.min(100, (draft.minRamMb / totalSysRam) * 100);
    const maxSegPct = Math.max(0, Math.min(100 - minPct, ((draft.maxRamMb - draft.minRamMb) / totalSysRam) * 100));
    const segMin = document.getElementById("set-mem-seg-min");
    const segMax = document.getElementById("set-mem-seg-max");
    if (segMin) segMin.style.width = `${minPct.toFixed(1)}%`;
    if (segMax) segMax.style.width = `${maxSegPct.toFixed(1)}%`;

    const legMin = document.getElementById("leg-min-ram");
    const legMax = document.getElementById("leg-max-ram");
    const legOs = document.getElementById("leg-os-ram");
    if (legMin) legMin.textContent = fmtRamGbShort(draft.minRamMb);
    if (legMax) legMax.textContent = fmtRamGbShort(draft.maxRamMb);
    if (legOs) legOs.textContent = fmtRamGbShort(Math.max(0, totalSysRam - draft.maxRamMb));

    document.getElementById("set-ram-warn")?.classList.toggle("hidden", draft.maxRamMb / totalSysRam <= 0.8);
    document.querySelectorAll("[data-ram-preset]").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.ramPreset) === Number(draft.maxRamMb));
    });
  };

  const applySearchFilter = () => {
    const q = searchQuery.trim().toLowerCase();
    let totalVisible = 0;
    document.querySelectorAll(".set-section").forEach((sec) => {
      let secVisible = 0;
      sec.querySelectorAll(".set-row").forEach((row) => {
        const hay = `${row.dataset.search || ""} ${row.textContent || ""}`.toLowerCase();
        const show = !q || hay.includes(q);
        row.classList.toggle("hidden", !show);
        if (show) secVisible++;
      });
      sec.classList.toggle("hidden", secVisible === 0);
      const navBtn = document.querySelector(`[data-set-jump="${sec.dataset.section}"]`);
      if (navBtn) navBtn.classList.toggle("dimmed", secVisible === 0);
      totalVisible += secVisible;
    });
    document.getElementById("set-search-empty")?.classList.toggle("hidden", totalVisible > 0);
  };

  const doSave = async () => {
    const errs = getValidation(t);
    if (Object.keys(errs).length > 0) {
      toast(Object.values(errs)[0], "error");
      return;
    }
    const payload = {
      ...draft,
      javaPath: String(draft.javaPath || "").trim(),
      jvmArgs: String(draft.jvmArgs || "").trim(),
      instancesDir: String(draft.instancesDir || "").trim(),
      msClientId: String(draft.msClientId || "").trim(),
      githubRepo: String(draft.githubRepo || "").trim(),
      maxRamMb: Number(draft.maxRamMb),
      minRamMb: Number(draft.minRamMb),
      windowWidth: Number(draft.windowWidth) || 1280,
      windowHeight: Number(draft.windowHeight) || 720,
      concurrentDownloads: Number(draft.concurrentDownloads) || 8
    };
    try {
      const saved = await invoke("save_settings", { settings: payload });
      resetSettingsDraft(saved);
      toast(t("settingsSaved"), "success");
      onSaved(saved);
    } catch (err) {
      toast(String(err), "error");
    }
  };

  const doDiscard = () => {
    draft = cloneSettings(baseline);
    document.body.setAttribute("data-accent", baseline.accentTheme === "indigo" ? "indigo" : "blue");
    onRedraw();
  };

  const searchEl = document.getElementById("set-search");
  if (searchEl) {
    searchEl.addEventListener("input", (e) => {
      searchQuery = e.target.value;
      applySearchFilter();
    });
    if (searchQuery) applySearchFilter();
  }
  document.getElementById("btn-set-clear-search")?.addEventListener("click", () => {
    searchQuery = "";
    if (searchEl) searchEl.value = "";
    applySearchFilter();
    searchEl?.focus();
  });

  const scrollRoot = document.getElementById("content-scroll");
  const setActiveNav = (id) => {
    activeSection = id;
    document.querySelectorAll("[data-set-jump]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.setJump === id);
    });
  };
  document.querySelectorAll("[data-set-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.setJump;
      const target = document.getElementById(`set-sec-${id}`);
      if (target) {
        setActiveNav(id);
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });

  if (scrollRoot) {
    const onScroll = () => {
      const rootTop = scrollRoot.getBoundingClientRect().top;
      let current = activeSection;
      for (const item of NAV_ITEMS) {
        const el = document.getElementById(`set-sec-${item.id}`);
        if (!el || el.classList.contains("hidden")) continue;
        if (el.getBoundingClientRect().top - rootTop <= 130) {
          current = item.id;
        }
      }
      if (current !== activeSection) setActiveNav(current);
    };
    scrollRoot.addEventListener("scroll", onScroll, { passive: true });
    cleanupFns.push(() => scrollRoot.removeEventListener("scroll", onScroll));
  }

  const onKeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (calcDiffCount() > 0 && Object.keys(getValidation(t)).length === 0) {
        doSave();
      }
    }
  };
  window.addEventListener("keydown", onKeydown);
  cleanupFns.push(() => window.removeEventListener("keydown", onKeydown));

  document.getElementById("btn-save-settings")?.addEventListener("click", doSave);
  document.getElementById("btn-save-settings-bar")?.addEventListener("click", doSave);
  document.getElementById("btn-set-discard")?.addEventListener("click", doDiscard);

  document.getElementById("set-lang")?.addEventListener("change", (e) => {
    draft.language = e.target.value;
    document.getElementById("set-lang-hint")?.classList.toggle("hidden", draft.language === baseline.language);
    refreshDirtyAndValidation();
  });

  document.querySelectorAll("[data-accent-pick]").forEach((card) => {
    card.addEventListener("click", () => {
      draft.accentTheme = card.dataset.accentPick;
      document.body.setAttribute("data-accent", draft.accentTheme === "indigo" ? "indigo" : "blue");
      document.querySelectorAll("[data-accent-pick]").forEach((c) => {
        c.classList.toggle("active", c.dataset.accentPick === draft.accentTheme);
      });
      refreshDirtyAndValidation();
    });
  });

  document.getElementById("set-close-launch")?.addEventListener("click", () => {
    draft.closeOnLaunch = !draft.closeOnLaunch;
    setSwitchUi("set-close-launch", draft.closeOnLaunch);
    refreshDirtyAndValidation();
  });

  document.getElementById("set-auto-java")?.addEventListener("click", () => {
    draft.autoJava = !draft.autoJava;
    setSwitchUi("set-auto-java", draft.autoJava);
    const desc = document.getElementById("set-java-desc");
    if (desc) desc.textContent = draft.autoJava ? t("setJavaPathDescAuto") : t("setJavaPathDescManual");
    refreshDirtyAndValidation();
  });

  const javaPathEl = document.getElementById("set-java-path");
  javaPathEl?.addEventListener("input", (e) => {
    draft.javaPath = e.target.value;
    document.getElementById("btn-clear-java")?.classList.toggle("hidden", !draft.javaPath);
    refreshDirtyAndValidation();
  });

  document.getElementById("btn-pick-java")?.addEventListener("click", async () => {
    try {
      const p = await invoke("pick_java_executable");
      if (p) {
        draft.javaPath = p;
        if (javaPathEl) javaPathEl.value = p;
        document.getElementById("btn-clear-java")?.classList.remove("hidden");
        refreshDirtyAndValidation();
      }
    } catch (err) {
      toast(String(err), "error");
    }
  });

  document.getElementById("btn-clear-java")?.addEventListener("click", () => {
    draft.javaPath = "";
    if (javaPathEl) javaPathEl.value = "";
    document.getElementById("btn-clear-java")?.classList.add("hidden");
    refreshDirtyAndValidation();
  });

  document.getElementById("set-max-ram")?.addEventListener("input", (e) => {
    draft.maxRamMb = Number(e.target.value);
    refreshMemoryUi();
    refreshDirtyAndValidation();
  });

  document.getElementById("set-min-ram")?.addEventListener("input", (e) => {
    draft.minRamMb = Number(e.target.value);
    refreshMemoryUi();
    refreshDirtyAndValidation();
  });

  document.querySelectorAll("[data-ram-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = Number(btn.dataset.ramPreset);
      draft.maxRamMb = val;
      if (draft.minRamMb > val) {
        draft.minRamMb = Math.max(512, Math.min(val, 1024));
      }
      refreshMemoryUi();
      refreshDirtyAndValidation();
    });
  });

  const jvmEl = document.getElementById("set-jvm");
  const refreshJvmUi = () => {
    const trimmed = String(draft.jvmArgs || "").trim();
    const badge = document.getElementById("lbl-jvm-count");
    if (badge) badge.textContent = t("setJvmFlagsCount", { n: countFlags(trimmed) });
    document.querySelectorAll("[data-jvm-preset]").forEach((btn) => {
      const p = JVM_PRESETS.find((x) => x.id === btn.dataset.jvmPreset);
      btn.classList.toggle("active", Boolean(p) && p.args === trimmed);
    });
  };
  jvmEl?.addEventListener("input", (e) => {
    draft.jvmArgs = e.target.value;
    refreshJvmUi();
    refreshDirtyAndValidation();
  });
  document.querySelectorAll("[data-jvm-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = JVM_PRESETS.find((x) => x.id === btn.dataset.jvmPreset);
      if (!p) return;
      draft.jvmArgs = p.args;
      if (jvmEl) jvmEl.value = p.args;
      refreshJvmUi();
      refreshDirtyAndValidation();
    });
  });

  const refreshResPresets = () => {
    const cur = `${Number(draft.windowWidth)}x${Number(draft.windowHeight)}`;
    document.querySelectorAll("[data-res-preset]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.resPreset === cur);
    });
  };
  document.getElementById("set-fullscreen")?.addEventListener("click", () => {
    draft.fullscreen = !draft.fullscreen;
    setSwitchUi("set-fullscreen", draft.fullscreen);
    document.getElementById("set-res-row")?.classList.toggle("is-muted", draft.fullscreen);
    const desc = document.getElementById("set-res-desc");
    if (desc) desc.textContent = draft.fullscreen ? t("setResolutionDisabledHint") : t("setResolutionDesc");
    refreshDirtyAndValidation();
  });
  document.getElementById("set-res-w")?.addEventListener("input", (e) => {
    draft.windowWidth = e.target.value === "" ? 0 : Number(e.target.value);
    refreshResPresets();
    refreshDirtyAndValidation();
  });
  document.getElementById("set-res-h")?.addEventListener("input", (e) => {
    draft.windowHeight = e.target.value === "" ? 0 : Number(e.target.value);
    refreshResPresets();
    refreshDirtyAndValidation();
  });
  document.querySelectorAll("[data-res-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [w, h] = btn.dataset.resPreset.split("x").map(Number);
      draft.windowWidth = w;
      draft.windowHeight = h;
      const iw = document.getElementById("set-res-w");
      const ih = document.getElementById("set-res-h");
      if (iw) iw.value = w;
      if (ih) ih.value = h;
      refreshResPresets();
      refreshDirtyAndValidation();
    });
  });

  const instDirEl = document.getElementById("set-inst-dir");
  instDirEl?.addEventListener("input", (e) => {
    draft.instancesDir = e.target.value;
    refreshDirtyAndValidation();
  });
  document.getElementById("btn-pick-inst-dir")?.addEventListener("click", async () => {
    try {
      const p = await invoke("pick_directory");
      if (p) {
        draft.instancesDir = p;
        if (instDirEl) instDirEl.value = p;
        refreshDirtyAndValidation();
      }
    } catch (err) {
      toast(String(err), "error");
    }
  });
  document.getElementById("btn-copy-inst-dir")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(draft.instancesDir || "");
      toast(t("clipboardCopied"), "success");
    } catch {
      toast(t("clipboardFailed"), "error");
    }
  });
  document.getElementById("set-conc")?.addEventListener("input", (e) => {
    draft.concurrentDownloads = Number(e.target.value);
    e.target.style.setProperty("--pct", `${rangePct(draft.concurrentDownloads, 1, 16)}%`);
    const lbl = document.getElementById("lbl-conc");
    if (lbl) lbl.textContent = `${draft.concurrentDownloads} · ${concMood(draft.concurrentDownloads, t)}`;
    refreshDirtyAndValidation();
  });

  const refreshSyncUi = () => {
    const on = Boolean(draft.globalSyncEnabled);
    setSwitchUi("set-sync-global", on);
    document.getElementById("set-sync-disabled-note")?.classList.toggle("hidden", on);
    document.querySelector(".set-sync-grid")?.classList.toggle("is-muted", !on);
    const btnAll = document.getElementById("btn-sc-all");
    const btnNone = document.getElementById("btn-sc-none");
    if (btnAll) btnAll.disabled = !on;
    if (btnNone) btnNone.disabled = !on;
    for (const c of SYNC_CATS) {
      setSwitchUi(`sc-${c.key}`, Boolean(draft.syncCategories?.[c.key]), !on);
    }
  };
  document.getElementById("set-sync-global")?.addEventListener("click", () => {
    draft.globalSyncEnabled = !draft.globalSyncEnabled;
    refreshSyncUi();
    refreshDirtyAndValidation();
  });
  document.getElementById("btn-sc-all")?.addEventListener("click", () => {
    for (const c of SYNC_CATS) draft.syncCategories[c.key] = true;
    refreshSyncUi();
    refreshDirtyAndValidation();
  });
  document.getElementById("btn-sc-none")?.addEventListener("click", () => {
    for (const c of SYNC_CATS) draft.syncCategories[c.key] = false;
    refreshSyncUi();
    refreshDirtyAndValidation();
  });
  for (const c of SYNC_CATS) {
    document.getElementById(`sc-${c.key}`)?.addEventListener("click", () => {
      if (!draft.globalSyncEnabled) return;
      draft.syncCategories[c.key] = !draft.syncCategories[c.key];
      setSwitchUi(`sc-${c.key}`, draft.syncCategories[c.key]);
      refreshDirtyAndValidation();
    });
  }

  const msEl = document.getElementById("set-ms-client");
  const refreshMsStatus = () => {
    const has = Boolean(String(draft.msClientId || "").trim());
    const st = document.getElementById("set-ms-status");
    if (st) {
      st.textContent = has ? t("setMsClientConfigured") : t("setMsClientEmpty");
      st.classList.toggle("green", has);
    }
    document.getElementById("btn-clear-ms-client")?.classList.toggle("hidden", !draft.msClientId);
  };
  msEl?.addEventListener("input", (e) => {
    draft.msClientId = e.target.value;
    refreshMsStatus();
    refreshDirtyAndValidation();
  });
  document.getElementById("btn-clear-ms-client")?.addEventListener("click", () => {
    draft.msClientId = "";
    if (msEl) msEl.value = "";
    refreshMsStatus();
    refreshDirtyAndValidation();
  });

  document.getElementById("set-auto-upd")?.addEventListener("click", () => {
    draft.autoCheckUpdates = !draft.autoCheckUpdates;
    setSwitchUi("set-auto-upd", draft.autoCheckUpdates);
    refreshDirtyAndValidation();
  });

  document.getElementById("set-telemetry")?.addEventListener("click", () => {
    draft.telemetryEnabled = !(draft.telemetryEnabled !== false);
    setSwitchUi("set-telemetry", draft.telemetryEnabled);
    refreshDirtyAndValidation();
  });

  document.getElementById("set-gh-repo")?.addEventListener("input", (e) => {
    draft.githubRepo = e.target.value;
    const clean = draft.githubRepo.trim();
    const url = /^[\w.-]+\/[\w.-]+$/.test(clean)
      ? `[https://github.com/$](https://github.com/$){clean}`
      : "[https://github.com/GaraKrrall/boggedlauncher](https://github.com/GaraKrrall/boggedlauncher)";
    const ghBtn = document.getElementById("btn-set-open-gh");
    const relBtn = document.getElementById("btn-set-open-rel");
    if (ghBtn) ghBtn.dataset.extUrl = url;
    if (relBtn) relBtn.dataset.extUrl = `${url}/releases`;
    refreshDirtyAndValidation();
  });

  document.getElementById("btn-set-check-upd")?.addEventListener("click", () => onRunUpdateCheck(true));
  document.getElementById("btn-set-install-upd")?.addEventListener("click", async () => {
    if (ctx.updateInfo?.release) {
      try {
        toast(t("updatingToast"), "info");
        await invoke("install_update", { release: ctx.updateInfo.release });
      } catch (err) {
        toast(String(err), "error");
      }
    }
  });

  document.getElementById("btn-copy-diag")?.addEventListener("click", async () => {
    const diag = [
      `Bogged Launcher v${system?.appVersion || "1.0.0"}`,
      `System RAM: ${system?.totalRamMb || 0} MB (Rec: ${system?.recommendedRamMb || 4096} MB)`,
      `Memory Setting: ${draft.minRamMb} MB - ${draft.maxRamMb} MB`,
      `Auto Java: ${draft.autoJava}`,
      `Language: ${draft.language}`,
      `Theme: ${draft.accentTheme}`,
      `Instances: ${store?.instances?.length ?? 0}`,
      `Repo: ${draft.githubRepo}`
    ].join("\n");
    try {
      await navigator.clipboard.writeText(diag);
      toast(t("setDiagCopied"), "success");
    } catch {
      toast(t("clipboardFailed"), "error");
    }
  });
}