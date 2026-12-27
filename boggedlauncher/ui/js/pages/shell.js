import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import {
  renderSettingsPage as renderSettingsView,
  bindSettingsEvents as bindSettingsViewEvents,
  resetSettingsDraft,
  hasUnsavedChanges,
  highlightUnsavedBar
} from "../settings.js";
import { state, activeAccount, activeInstance, appActions } from "../core/state.js";
import { t, esc, toast, instanceIconHtml } from "../core/utils.js";

export function getSettingsCtx() {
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
  if (state.tab === "settings" && hasUnsavedChanges()) {
    toast(t("settingsUnsavedLeaveWarn"), "error");
    highlightUnsavedBar();
    return false;
  }
  return true;
}

export function renderSidebar() {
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
        await appActions.refreshBootstrap();
        state.accountMenuOpen = false;
        appActions.render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  dd.querySelector("#dd-add-account")?.addEventListener("click", () => {
    state.accountMenuOpen = false;
    state.showLogin = true;
    state.loginMode = "main";
    appActions.render();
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
      state.accountMenuOpen = false;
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
      const inst = state.store.instances.find((i) => i.id === instId);
      if (!inst) return;
      if (act === "edit") appActions.openEditInstanceModal(inst);
      if (act === "folder") invoke("open_instance_folder", { instanceId: instId, subfolder: null });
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
    appActions.openCreateInstanceModal();
  });
  document.getElementById("btn-sidebar-import")?.addEventListener("click", () => {
    if (!canLeaveSettings()) return;
    appActions.startModpackImportFlow();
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
      await appActions.runUpdateCheck(true);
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
      appActions.render();
      appActions.ensureTabData(nextTab).then(() => {
        if (state.tab === nextTab) appActions.render();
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
    appActions.render();
  });

  document.getElementById("btn-account-pill")?.addEventListener("click", (e) => {
    e.stopPropagation();
    state.accountMenuOpen = !state.accountMenuOpen;
    renderAccountDropdown();
  });
}
