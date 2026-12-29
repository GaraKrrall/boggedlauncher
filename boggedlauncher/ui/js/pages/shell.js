import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import {
  renderSettingsPage as renderSettingsView,
  bindSettingsEvents as bindSettingsViewEvents,
  resetSettingsDraft,
  hasUnsavedChanges,
  highlightUnsavedBar
} from "../settings.js";
import { appState, activeAccount, activeInstance, appActions } from "../core/state.js";
import { t, esc, toast, instanceIconHtml, openInstanceFolder, safeImgUrl } from "../core/utils.js";
import { discoverState } from "./discover/state.js";
import { updaterState } from "../services/updater.js";
import { syncHeartbeat } from "../services/heartbeat.js";
import { tasksState, getActiveTasksCount, toggleTasksPopover, closeTasksPopover, syncTasksRailButton } from "../services/tasks.js";

export const shellState = {
  accountMenuOpen: false
};

export function closeAccountMenu() {
  if (!shellState.accountMenuOpen) return;
  shellState.accountMenuOpen = false;
  document.querySelector(".account-dropdown")?.remove();
}

export function getSettingsCtx() {
  return {
    settings: appState.settings,
    system: appState.system,
    store: appState.store,
    updateInfo: updaterState.updateInfo,
    updateProgress: updaterState.updateProgress,
    activeAccount: activeAccount(),
    t,
    toast,
    onSaved: (saved) => {
      appState.settings = saved;
      syncHeartbeat();
      appActions.render();
    },
    onRunUpdateCheck: (showFeedback) => appActions.runUpdateCheck(showFeedback),
    onRedraw: () => appActions.render()
  };
}

export function renderSettingsPage() {
  return renderSettingsView(getSettingsCtx());
}

export function bindSettingsEvents() {
  bindSettingsViewEvents(getSettingsCtx());
}

export function canLeaveSettings() {
  if (appState.tab === "settings" && hasUnsavedChanges()) {
    toast(t("settingsUnsavedLeaveWarn"), "error");
    highlightUnsavedBar();
    return false;
  }
  return true;
}

export function renderSidebar() {
  const active = activeInstance();
  const acc = activeAccount();
  const hasUpd = updaterState.updateInfo?.updateAvailable;
  const readyApply = updaterState.readyToApply;
  const instancesHtml = appState.store.instances.map((inst) => {
    const isActive = active && active.id === inst.id && appState.tab === "instance";
    return `
      <div class="rail-inst ${isActive ? "active" : ""}" data-select-inst="${esc(inst.id)}" data-ctx-inst="${esc(inst.id)}" title="${esc(inst.name)} · ${esc(inst.minecraftVersion)}">
        ${instanceIconHtml(inst)}
      </div>
    `;
  }).join("");

  const safeAvatar = safeImgUrl(acc?.avatarDataUrl);
  const avatarHtml = safeAvatar
    ? `<img src="${esc(safeAvatar)}" alt="${esc(acc.username)}">`
    : ICONS.user;

  return `
    <aside class="sidebar">
      <button type="button" class="rail-play-btn ${appState.tab === "home" ? "active" : ""}" data-nav="home" title="${t("navHomeTooltip")}">${ICONS.playOutline}</button>

      <div class="rail-nav-group">
        <button type="button" class="rail-btn ${appState.tab === "discover" ? "active" : ""}" data-nav="discover" title="${t("navDiscover")}">${ICONS.compass}</button>
        <button type="button" class="rail-btn ${appState.tab === "wardrobe" ? "active" : ""}" data-nav="wardrobe" title="${t("navWardrobe")}">${ICONS.shirt}</button>
        <button type="button" class="rail-btn ${appState.tab === "screenshots" ? "active" : ""}" data-nav="screenshots" title="${t("navScreenshots")}">${ICONS.image}</button>
      </div>

      <div class="rail-sep"></div>

      <div class="rail-instances">${instancesHtml}</div>

      <button type="button" id="btn-rail-account" class="rail-btn rail-account-btn" title="${acc ? `${esc(acc.username)} · ${t("msAccount")}` : esc(t("signInMs"))}">${avatarHtml}</button>

      <div class="rail-sep"></div>

      <button type="button" id="btn-sidebar-new" class="rail-btn" title="${t("newInstance")}">${ICONS.plus}</button>

      <div class="rail-footer account-zone">
        ${readyApply ? `
          <button type="button" id="btn-rail-restart-update" class="rail-btn rail-restart-btn" title="${esc(t("restartToUpdate", { ver: updaterState.updateInfo?.latestVersion || "" }))}">${ICONS.sync}</button>
        ` : ""}
        <button type="button" id="btn-rail-tasks" class="rail-btn rail-tasks-btn ${tasksState.open ? "active" : ""} ${getActiveTasksCount() > 0 ? "tasks-running" : ""}" title="${t("tasksTitle")}">
          <span class="rail-tasks-icon">${ICONS.tasks}</span>
        </button>
        <button type="button" class="rail-btn ${appState.tab === "settings" ? "active" : ""}" data-nav="settings" title="${t("navSettings")}">
          ${ICONS.settings}
          ${(hasUpd && !readyApply) ? `<span class="rail-update-dot"></span>` : ""}
        </button>
      </div>
    </aside>
  `;
}

export function renderAccountDropdown() {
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
    ${appState.store.accounts.map((a) => `
      <button class="dropdown-item" data-switch-acc="${esc(a.id)}">
        <span style="width:8px;height:8px;border-radius:50%;background:${a.id === active?.id ? "var(--green)" : "transparent"};border:1px solid var(--border-strong);"></span>
        <span class="acc-dropdown-name" style="flex:1;font-weight:${a.id === active?.id ? "700" : "500"};">${esc(a.username)}</span>
        <span style="font-size:10px;color:var(--text-muted);">MS</span>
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
        await appActions.refreshBootstrap();
        shellState.accountMenuOpen = false;
        appActions.render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  dd.querySelector("#dd-add-account")?.addEventListener("click", () => {
    shellState.accountMenuOpen = false;
    appActions.openLoginScreen();
  });

  dd.querySelector("#dd-refresh-account")?.addEventListener("click", async () => {
    try {
      await invoke("refresh_account", { accountId: active.id });
      await appActions.refreshBootstrap();
      toast(t("sessionRefreshed"), "success");
      appActions.render();
    } catch (err) {
      toast(String(err), "error");
    }
  });

  dd.querySelector("#dd-remove-account")?.addEventListener("click", async () => {
    try {
      await invoke("remove_account", { accountId: active.id });
      await appActions.refreshBootstrap();
      shellState.accountMenuOpen = false;
      appActions.render();
    } catch (err) {
      toast(String(err), "error");
    }
  });
}

export function openInstanceContextMenu(anchor, instId) {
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
      const inst = appState.store.instances.find((i) => i.id === instId);
      if (!inst) return;
      if (act === "edit") appActions.openEditInstanceModal(inst);
      if (act === "folder") openInstanceFolder(instId, null);
      if (act === "dup") {
        try {
          await invoke("duplicate_instance", { instanceId: instId });
          await appActions.refreshBootstrap();
          toast(t("instanceDuplicatedToast"), "success");
          appActions.render();
        } catch (err) {
          toast(String(err), "error");
        }
      }
      if (act === "export") appActions.openExportModpackModal(inst);
      if (act === "del") {
        try {
          await invoke("delete_instance", { instanceId: instId });
          await appActions.refreshBootstrap();
          toast(t("instanceDeletedToast"), "info");
          appActions.render();
        } catch (err) {
          toast(String(err), "error");
        }
      }
    });
  });
}

export function bindShellEvents() {
  document.getElementById("btn-rail-restart-update")?.addEventListener("click", async () => {
    try {
      await invoke("apply_pending_update", { restart: true });
    } catch (err) {
      toast(String(err), "error");
    }
  });
  document.getElementById("btn-sidebar-new")?.addEventListener("click", () => {
    if (!canLeaveSettings()) return;
    closeTasksPopover();
    appActions.openCreateInstanceModal();
  });
  document.getElementById("btn-rail-tasks")?.addEventListener("click", (e) => {
    e.stopPropagation();
    closeAccountMenu();
    toggleTasksPopover();
  });
  syncTasksRailButton(false);

  document.querySelectorAll("[data-select-inst]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-ctx-btn]")) return;
      if (!canLeaveSettings()) return;
      appActions.switchToInstance(el.dataset.selectInst);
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
      if (nextTab === appState.tab) return;
      if (!canLeaveSettings()) return;
      if (nextTab === "settings" && appState.tab !== "settings") {
        resetSettingsDraft(appState.settings);
      }
      if (nextTab === "discover") {
        discoverState.detailHit = null;
        discoverState.detail = null;
      }
      appState.tab = nextTab;
      appActions.render();
      appActions.ensureTabData(nextTab).then(() => {
        if (appState.tab === nextTab) appActions.render();
      }).catch(() => { });
    });
  });

  document.getElementById("btn-rail-account")?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!appState.store?.accounts?.length) {
      shellState.accountMenuOpen = false;
      appActions.openLoginScreen();
      return;
    }
    shellState.accountMenuOpen = !shellState.accountMenuOpen;
    renderAccountDropdown();
  });
}
