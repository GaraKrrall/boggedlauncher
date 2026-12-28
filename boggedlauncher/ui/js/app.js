import { invoke } from "./api.js";
import { disposeSettingsEvents } from "./settings.js";
import { state, appActions, initModMetaCache } from "./core/state.js";
import { applyAccent, applyDocumentI18n, toast } from "./core/utils.js";
import { initTitlebar, initListeners } from "./core/events.js";
import { renderLoginView, bindLoginEvents } from "./pages/login.js";
import { renderSidebar, bindShellEvents, renderSettingsPage, bindSettingsEvents } from "./pages/shell.js";
import { renderHomeGridPage, bindHomeGridEvents, switchToInstance } from "./pages/home.js";
import { renderInstancePage, bindInstanceEvents, loadActiveInstanceDetails } from "./pages/instance/index.js";
import { renderModrinthPage, bindModrinthEvents } from "./pages/discover/index.js";
import { runModrinthSearch } from "./pages/discover/helpers.js";
import { openProjectDetail, renderProjectDetailPage, bindProjectDetailEvents } from "./pages/discover/detail.js";
import { renderWardrobePage, bindWardrobeEvents, disposeSkinViewer } from "./pages/wardrobe.js";
import { renderVersionsPage, bindVersionsEvents } from "./pages/versions.js";
import { renderScreenshotsPage, bindScreenshotsEvents } from "./pages/screenshots.js";
import {
  openCreateInstanceModal,
  openEditInstanceModal,
  openExportModpackModal,
  startModpackImportFlow
} from "./modals/instances.js";
import { loadReleases, openUpdatePopup, runUpdateCheck } from "./services/updater.js";
import { startHeartbeat } from "./services/heartbeat.js";

function renderActivePage() {
  switch (state.tab) {
    case "home": return renderHomeGridPage();
    case "instance": return renderInstancePage();
    case "discover":
      return state.mr.detailHit ? renderProjectDetailPage() : renderModrinthPage();
    case "wardrobe": return renderWardrobePage();
    case "screenshots": return renderScreenshotsPage();
    case "versions": return renderVersionsPage();
    case "settings": return renderSettingsPage();
    default: return renderHomeGridPage();
  }
}

function bindActivePageEvents() {
  if (state.tab === "home") bindHomeGridEvents();
  if (state.tab === "instance") bindInstanceEvents();
  if (state.tab === "discover") {
    if (state.mr.detailHit) bindProjectDetailEvents();
    else bindModrinthEvents();
  }
  if (state.tab === "wardrobe") bindWardrobeEvents();
  if (state.tab === "screenshots") bindScreenshotsEvents();
  if (state.tab === "versions") bindVersionsEvents();
  if (state.tab === "settings") bindSettingsEvents();
}

let lastSidebarSig = null;
let lastRenderedTab = null;

function computeSidebarSig() {
  const acc = state.store?.accounts?.find((a) => a.id === state.store?.activeAccountId);
  const instSig = (state.store?.instances || [])
    .map((i) => `${i.id}:${i.name}:${i.minecraftVersion}:${i.loader}:${i.customIconPath ? i.customIconPath.slice(-24) : ""}`)
    .join("|");
  return [
    state.tab,
    state.store?.activeInstanceId || "",
    state.settings?.language || "",
    acc?.id || "",
    acc?.username || "",
    acc?.avatarDataUrl ? 1 : 0,
    state.updateInfo?.updateAvailable ? 1 : 0,
    state.updateReadyToApply ? 1 : 0,
    state.updateInfo?.latestVersion || "",
    instSig
  ].join("##");
}

function render() {
  try {
    disposeSkinViewer();
    disposeSettingsEvents();
    applyAccent();
    applyDocumentI18n();
    const root = document.getElementById("app");
    if (!root || !state.settings || !state.store) return;

    if (state.showLogin || state.store.accounts.length === 0) {
      lastSidebarSig = null;
      lastRenderedTab = null;
      root.innerHTML = renderLoginView();
      bindLoginEvents();
      return;
    }

    let shellEl = root.querySelector(":scope > .shell");
    if (!shellEl) {
      root.innerHTML = `
        <div class="shell">
          <div id="sidebar-slot" style="display:contents;"></div>
          <div class="main-area">
            <div id="content-scroll" class="content-scroll"></div>
          </div>
        </div>
      `;
      shellEl = root.querySelector(":scope > .shell");
      lastSidebarSig = null;
    }

    const nextSidebarSig = computeSidebarSig();
    if (nextSidebarSig !== lastSidebarSig) {
      const sbSlot = document.getElementById("sidebar-slot");
      if (sbSlot) {
        sbSlot.innerHTML = renderSidebar();
        bindShellEvents();
      }
      lastSidebarSig = nextSidebarSig;
    }

    const contentEl = document.getElementById("content-scroll");
    if (contentEl) {
      const tabChanged = lastRenderedTab !== state.tab;
      contentEl.innerHTML = renderActivePage();
      if (tabChanged) contentEl.scrollTop = 0;
    }
    lastRenderedTab = state.tab;
    bindActivePageEvents();
  } catch (err) {
    console.error("[render]", err);
    toast(String(err?.message || err || "Render error"), "error");
  }
}

async function ensureTabData(tab) {
  if (tab === "screenshots" && !state.ssLoaded) {
    state.allScreenshots = await invoke("list_all_screenshots").catch(() => []);
    state.ssLoaded = true;
  }
  if (tab === "home") await loadActiveInstanceDetails();
  if (tab === "discover") {
    if (!state.versionsLoaded) {
      state.mcVersions = await invoke("list_mc_versions").catch(() => []);
      state.versionsLoaded = true;
    }
    if (!state.mr.results) {
      await runModrinthSearch(0);
    }
  }
  if (tab === "versions") {
    state.javaRuntimes = await invoke("list_java_runtimes").catch(() => []);
    if (!state.versionsLoaded) {
      state.mcVersions = await invoke("list_mc_versions").catch(() => []);
      state.versionsLoaded = true;
    }
  }
}

async function refreshBootstrap() {
  const data = await invoke("get_bootstrap");
  state.settings = data.settings;
  state.store = data.store;
  state.system = data.system;
  state.running = new Set(data.runningInstances || []);
}

Object.assign(appActions, {
  render,
  refreshBootstrap,
  ensureTabData,
  loadActiveInstanceDetails,
  switchToInstance,
  openProjectDetail,
  runModrinthSearch,
  openCreateInstanceModal,
  openEditInstanceModal,
  openExportModpackModal,
  startModpackImportFlow,
  runUpdateCheck,
  openUpdatePopup,
  loadReleases
});

async function main() {
  try {
    initTitlebar();
    await Promise.all([refreshBootstrap(), initModMetaCache()]);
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
    startHeartbeat();
  } catch (error) {
    console.error("Startup error:", error);
  }
}

main();
