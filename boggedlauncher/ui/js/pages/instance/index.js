import { invoke } from "../../api.js";
import { ICONS } from "../../icons.js";
import { renderMarkdown } from "../../markdown.js";
import { state, activeInstance, appActions } from "../../core/state.js";
import { t, esc, fmtSize, fmtDate, fmtPlayTime, fmtRelativeTime, toast, instanceIconHtml } from "../../core/utils.js";
import { openModalSimple, closeModal } from "../../core/modal.js";
import { renderHomeGridPage } from "../home.js";
import {
  getFilteredInstalledMods,
  getFilteredPacks,
  renderInstalledModsRows,
  renderPacksRows,
  bindModRowActions,
  bindPackRowActions
} from "./content.js";

export async function loadActiveInstanceDetails() {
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
    console.warn("loadActiveInstanceDetails:", err);
  }
}

export function renderInstancePage() {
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

        <div>${renderInstanceSubtab(inst)}</div>
      </div>
    </div>
  `;
}

function renderInstanceSubtab(inst) {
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
    const discoverMap = { resourcepacks: "resourcepack", datapacks: "datapack", shaders: "shader", packs: "resourcepack" };
    const discoverType = discoverMap[state.subtab] || "resourcepack";
    const rows = getFilteredPacks();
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

export function bindInstanceEvents() {
  document.getElementById("btn-empty-create")?.addEventListener("click", () => appActions.openCreateInstanceModal());
  document.getElementById("btn-empty-import")?.addEventListener("click", () => appActions.startModpackImportFlow());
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
      appActions.render();
      await invoke("launch_instance", { instanceId: inst.id });
    } catch (err) {
      delete state.progress[inst.id];
      toast(String(err), "error");
      appActions.render();
    }
  });

  document.getElementById("btn-version-manage")?.addEventListener("click", () => appActions.openEditInstanceModal(inst));
  document.getElementById("btn-inst-settings")?.addEventListener("click", () => appActions.openEditInstanceModal(inst));
  document.getElementById("btn-inst-folder")?.addEventListener("click", () => invoke("open_instance_folder", { instanceId: inst.id, subfolder: null }));
  document.getElementById("btn-inst-export")?.addEventListener("click", () => appActions.openExportModpackModal(inst));
  document.getElementById("btn-hero-import")?.addEventListener("click", () => appActions.startModpackImportFlow());

  document.querySelectorAll("[data-subtab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.subtab;
      if (state.subtab === next) return;
      state.subtab = next;
      state.ic.query = "";
      state.ic.visibleCount = 100;
      appActions.render();
      loadActiveInstanceDetails().then(() => {
        if (state.tab === "instance" && state.subtab === next) appActions.render();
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
    appActions.render();
  });

  document.getElementById("ic-refresh")?.addEventListener("click", () => {
    loadActiveInstanceDetails().then(() => {
      if (state.tab === "instance" && state.subtab === "mods") appActions.render();
    });
  });

  document.querySelectorAll("[data-ic-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.icFilter;
      state.ic.filter = state.ic.filter === f ? "all" : f;
      appActions.render();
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
      bindPackRowActions(inst);
    }
  });

  document.querySelectorAll("[data-ic-ptab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = btn.dataset.icPtab;
      state.ic.packTab = state.ic.packTab === p ? "all" : p;
      appActions.render();
    });
  });

  bindModRowActions(inst);
  bindPackRowActions(inst);

  document.getElementById("btn-open-shots")?.addEventListener("click", () => invoke("open_instance_folder", { instanceId: inst.id, subfolder: "screenshots" }));
  document.getElementById("btn-refresh-releases")?.addEventListener("click", async () => {
    await appActions.loadReleases();
    appActions.render();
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
        appActions.render();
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
    appActions.render();
    appActions.runModrinthSearch(0).then(() => {
      if (state.tab === "discover") appActions.render();
    });
  });

  document.getElementById("ic-pack-refresh")?.addEventListener("click", () => {
    loadActiveInstanceDetails().then(() => {
      if (state.tab === "instance") appActions.render();
    });
  });

  document.getElementById("btn-mod-folder")?.addEventListener("click", () => invoke("open_instance_folder", { instanceId: inst.id, subfolder: "mods" }));

  document.getElementById("btn-worlds-folder")?.addEventListener("click", () => invoke("open_instance_folder", { instanceId: inst.id, subfolder: "saves" }));
  document.getElementById("btn-worlds-refresh")?.addEventListener("click", () => {
    loadActiveInstanceDetails().then(() => {
      if (state.tab === "instance" && state.subtab === "worlds") appActions.render();
    });
  });
  document.getElementById("worlds-search")?.addEventListener("input", (e) => {
    state.ic.query = e.target.value;
    appActions.render();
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
            appActions.render();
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
    await appActions.refreshBootstrap();
    await loadActiveInstanceDetails();
    appActions.render();
  });

  document.getElementById("sw-inst-servers")?.addEventListener("click", async () => {
    const updated = { ...inst, syncServers: !inst.syncServers };
    await invoke("update_instance", { instance: updated });
    await appActions.refreshBootstrap();
    await loadActiveInstanceDetails();
    appActions.render();
  });

  document.getElementById("btn-sync-pull")?.addEventListener("click", async () => {
    const n = await invoke("pull_shared_settings", { instanceId: inst.id });
    toast(t("pulledKeysToast", { n }), "success");
    await loadActiveInstanceDetails();
    appActions.render();
  });

  document.getElementById("btn-sync-push")?.addEventListener("click", async () => {
    const n = await invoke("push_instance_settings", { instanceId: inst.id });
    toast(t("pushedKeysToast", { n }), "success");
    await loadActiveInstanceDetails();
    appActions.render();
  });

  document.getElementById("btn-sync-all")?.addEventListener("click", async () => {
    const n = await invoke("sync_all_instances");
    toast(t("syncedAllToast", { n }), "success");
    await loadActiveInstanceDetails();
    appActions.render();
  });

  document.getElementById("btn-save-shared-opts")?.addEventListener("click", async () => {
    const text = document.getElementById("ta-shared-opts").value;
    await invoke("write_shared_options", { content: text });
    toast(t("saveSharedOptionsOk"), "success");
    await loadActiveInstanceDetails();
    appActions.render();
  });

  document.querySelectorAll("[data-log-level]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.consoleFilter.level = btn.dataset.logLevel;
      appActions.render();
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
    appActions.render();
  });

  document.querySelectorAll(".js-live-log").forEach((box) => {
    box.scrollTop = box.scrollHeight;
  });
}
