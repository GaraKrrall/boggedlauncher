import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import { state, appActions } from "../core/state.js";
import { t, esc, instanceIconHtml } from "../core/utils.js";
import { openInstanceContextMenu } from "./shell.js";
import { cancelIconFetches } from "./instance/content.js";

export function switchToInstance(id) {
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
  cancelIconFetches();
  appActions.render();
  invoke("set_active_instance", { instanceId: id }).catch(() => { });
  appActions.loadActiveInstanceDetails().then(() => {
    if (state.tab === "instance" && state.store.activeInstanceId === id) appActions.render();
  });
}

export function getFilteredHomeInstances() {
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

export function renderHomeInstancesCards(list) {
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

export function renderHomeGridPage() {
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

export function bindHomeGridEvents() {
  document.getElementById("btn-empty-create")?.addEventListener("click", () => appActions.openCreateInstanceModal());
  document.getElementById("btn-empty-import")?.addEventListener("click", () => appActions.startModpackImportFlow());
  document.getElementById("btn-home-new")?.addEventListener("click", () => appActions.openCreateInstanceModal());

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
    appActions.render();
  });

  document.querySelectorAll("[data-home-loader]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ld = btn.dataset.homeLoader;
      state.homeFilter.loader = state.homeFilter.loader === ld ? "all" : ld;
      appActions.render();
    });
  });

  bindHomeGridCards();
}
