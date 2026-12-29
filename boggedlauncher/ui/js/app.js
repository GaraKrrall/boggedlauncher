import { invoke } from "./api.js";
import { disposeSettingsEvents } from "./settings.js";
import { appState, runtimeState, appActions, initModMetaCache } from "./core/state.js";
import { applyAccent, applyDocumentI18n, toast } from "./core/utils.js";
import { initTitlebar, initListeners, initResponsiveScale, syncTitlebarRunningPill } from "./core/events.js";
import { authState, openLoginScreen, renderLoginView, bindLoginEvents } from "./pages/login.js";
import { renderSidebar, bindShellEvents, closeAccountMenu, renderSettingsPage, bindSettingsEvents } from "./pages/shell.js";
import { renderHomeGridPage, bindHomeGridEvents, switchToInstance } from "./pages/home.js";
import { renderInstancePage, bindInstanceEvents, loadActiveInstanceDetails } from "./pages/instance/index.js";
import { discoverState } from "./pages/discover/state.js";
import { renderModrinthPage, bindModrinthEvents } from "./pages/discover/index.js";
import { runModrinthSearch } from "./pages/discover/helpers.js";
import { openProjectDetail, renderProjectDetailPage, bindProjectDetailEvents } from "./pages/discover/detail.js";
import { renderWardrobePage, bindWardrobeEvents, disposeSkinViewer } from "./pages/wardrobe.js";
import { renderVersionsPage, bindVersionsEvents } from "./pages/versions.js";
import { ensureScreenshotsLoaded, renderScreenshotsPage, bindScreenshotsEvents } from "./pages/screenshots.js";
import {
  openCreateInstanceModal,
  openEditInstanceModal,
  openExportModpackModal,
  startModpackImportFlow
} from "./modals/instances.js";
import { updaterState, loadReleases, openUpdatePopup, runUpdateCheck } from "./services/updater.js";
import { startHeartbeat } from "./services/heartbeat.js";

function renderActivePage() {
  switch (appState.tab) {
    case "home": return renderHomeGridPage();
    case "instance": return renderInstancePage();
    case "discover":
      return discoverState.detailHit ? renderProjectDetailPage() : renderModrinthPage();
    case "wardrobe": return renderWardrobePage();
    case "screenshots": return renderScreenshotsPage();
    case "versions": return renderVersionsPage();
    case "settings": return renderSettingsPage();
    default: return renderHomeGridPage();
  }
}

function bindActivePageEvents() {
  if (appState.tab === "home") bindHomeGridEvents();
  if (appState.tab === "instance") bindInstanceEvents();
  if (appState.tab === "discover") {
    if (discoverState.detailHit) bindProjectDetailEvents();
    else bindModrinthEvents();
  }
  if (appState.tab === "wardrobe") bindWardrobeEvents();
  if (appState.tab === "screenshots") bindScreenshotsEvents();
  if (appState.tab === "versions") bindVersionsEvents();
  if (appState.tab === "settings") bindSettingsEvents();
}

let lastSidebarSig = null;
let lastRenderedTab = null;

function computeSidebarSig() {
  const acc = appState.store?.accounts?.find((a) => a.id === appState.store?.activeAccountId);
  const instSig = (appState.store?.instances || [])
    .map((i) => `${i.id}:${i.name}:${i.minecraftVersion}:${i.loader}:${i.customIconPath ? i.customIconPath.slice(-24) : ""}`)
    .join("|");
  return [
    appState.tab,
    appState.store?.activeInstanceId || "",
    appState.settings?.language || "",
    acc?.id || "",
    acc?.username || "",
    acc?.avatarDataUrl ? 1 : 0,
    updaterState.updateInfo?.updateAvailable ? 1 : 0,
    updaterState.readyToApply ? 1 : 0,
    updaterState.updateInfo?.latestVersion || "",
    instSig
  ].join("##");
}

function render() {
  try {
    disposeSkinViewer();
    disposeSettingsEvents();
    applyAccent();
    applyDocumentI18n();
    syncTitlebarRunningPill();
    const root = document.getElementById("app");
    if (!root || !appState.settings || !appState.store) return;

    if (authState.showLogin) {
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
      const tabChanged = lastRenderedTab !== appState.tab;
      contentEl.innerHTML = renderActivePage();
      if (tabChanged) contentEl.scrollTop = 0;
    }
    lastRenderedTab = appState.tab;
    bindActivePageEvents();
  } catch (err) {
    console.error("[render]", err);
    toast(String(err?.message || err || "Render error"), "error");
  }
}

async function ensureTabData(tab) {
  if (tab === "screenshots") {
    await ensureScreenshotsLoaded();
  }
  if (tab === "home") await loadActiveInstanceDetails();
  if (tab === "discover") {
    if (!appState.versionsLoaded) {
      appState.mcVersions = await invoke("list_mc_versions").catch(() => []);
      appState.versionsLoaded = true;
    }
    if (!discoverState.results) {
      await runModrinthSearch(0);
    }
  }
  if (tab === "versions") {
    appState.javaRuntimes = await invoke("list_java_runtimes").catch(() => []);
    if (!appState.versionsLoaded) {
      appState.mcVersions = await invoke("list_mc_versions").catch(() => []);
      appState.versionsLoaded = true;
    }
  }
}

async function refreshBootstrap() {
  const data = await invoke("get_bootstrap");
  appState.settings = data.settings;
  appState.store = data.store;
  appState.system = data.system;
  runtimeState.running = new Set(data.runningInstances || []);
}

Object.assign(appActions, {
  render,
  refreshBootstrap,
  ensureTabData,
  loadActiveInstanceDetails,
  switchToInstance,
  openLoginScreen,
  closeAccountMenu,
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
    initResponsiveScale();
    initTitlebar();
    await Promise.all([refreshBootstrap(), initModMetaCache()]);
    render();
    await initListeners();

    loadActiveInstanceDetails().then(() => {
      if (appState.tab === "home") render();
    }).catch(console.error);

    loadReleases().then(() => {
      if (appState.tab === "home") render();
    }).catch(console.error);

    if (appState.settings.autoCheckUpdates) {
      runUpdateCheck(false);
    }
    startHeartbeat();
  } catch (error) {
    console.error("Startup error:", error);
  }
}

main();
