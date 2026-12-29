import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import { SkinViewer3D, createDefaultSkinDataUrl, createBoggedCapeDataUrl, renderSkinPreview3D } from "../skin3d.js";
import { state, activeAccount, appActions } from "../core/state.js";
import { t, esc, toast, isMicrosoftSignedIn, requireMicrosoftAccount } from "../core/utils.js";
import { openModalSimple, closeModal } from "../core/modal.js";

export function disposeSkinViewer() {
  if (state.skinViewer) {
    state.skinViewer.dispose();
    state.skinViewer = null;
  }
}

function getAllCapes(acc) {
  return [
    ...(acc?.capes || []),
    ...(state.store.customCapes || []).map((c) => ({
      id: c.id,
      alias: c.name,
      url: c.dataUrl,
      state: acc?.activeCapeId === c.id ? "ACTIVE" : "INACTIVE",
      local: true
    }))
  ];
}

function findAppliedSavedSkin(acc) {
  const skins = state.store?.skins || [];
  if (acc?.localSkinPath) {
    const byPath = skins.find((s) => s.filePath && s.filePath === acc.localSkinPath);
    if (byPath) return byPath;
  }
  if (state.appliedSkinId) {
    const byId = skins.find((s) => s.id === state.appliedSkinId);
    if (byId) return byId;
  }
  return null;
}

function hasPendingSkinApply() {
  if (!state.selectedSkinId) return false;
  const sk = (state.store?.skins || []).find((s) => s.id === state.selectedSkinId);
  if (!sk) return false;
  const acc = activeAccount();
  const applied = findAppliedSavedSkin(acc);
  const currentVariant = acc?.skinVariant === "slim" ? "slim" : "classic";
  const targetVariant = state.previewSlim ? "slim" : "classic";
  if (applied && applied.id === sk.id && currentVariant === targetVariant) {
    return false;
  }
  return true;
}

function syncWardrobeSelectionWithAccount() {
  const acc = activeAccount();
  const applied = findAppliedSavedSkin(acc);
  if (!state.selectedSkinId && applied) {
    state.selectedSkinId = applied.id;
    state.previewSkinUrl = applied.dataUrl;
    state.previewSlim = acc?.skinVariant === "slim" || applied.variant === "slim";
  } else if (!state.selectedSkinId && acc?.skinVariant) {
    state.previewSlim = acc.skinVariant === "slim";
  }
}

function renderWardrobeSectionsHtml() {
  const acc = activeAccount();
  const wf = state.wardrobeFilter || { query: "", collapsed: {} };
  const q = (wf.query || "").trim().toLowerCase();

  const savedSkins = (state.store.skins || []).filter((s) => !q || s.name.toLowerCase().includes(q));
  const allCapes = getAllCapes(acc).filter((c) => !q || (c.alias || "").toLowerCase().includes(q));

  const savedCollapsed = Boolean(wf.collapsed?.saved);
  const capesCollapsed = Boolean(wf.collapsed?.capes);

  return `
    <section class="wd-section">
      <button type="button" class="wd-sec-head" data-wd-toggle="saved">
        ${savedCollapsed ? ICONS.chevronRight : ICONS.chevronUp}
        <span>${t("savedSkins")}</span>
      </button>
      ${savedCollapsed ? "" : (
        savedSkins.length === 0
          ? `<div class="wd-empty-inline">${t("noSkinsHint")}</div>`
          : `<div class="wd-skin-grid">
              ${savedSkins.map((sk) => {
                const active = state.selectedSkinId === sk.id;
                return `
                  <div class="wd-skin-card ${active ? "active" : ""}" data-select-skin="${esc(sk.id)}" title="${esc(sk.name)}">
                    ${active ? `<span class="wd-check-badge">${ICONS.check}</span>` : ""}
                    <button type="button" class="wd-del-btn" data-del-skin="${esc(sk.id)}" title="${t("delete")}">${ICONS.trash}</button>
                    <div class="wd-skin-thumb">
                      <img data-wd-thumb="${esc(sk.id)}" data-wd-slim="${sk.variant === "slim" ? "1" : "0"}" src="${esc(sk.avatarDataUrl || sk.dataUrl)}" alt="${esc(sk.name)}">
                    </div>
                  </div>
                `;
              }).join("")}
            </div>`
      )}
    </section>

    <section class="wd-section">
      <div class="wd-sec-row">
        <button type="button" class="wd-sec-head" data-wd-toggle="capes">
          ${capesCollapsed ? ICONS.chevronRight : ICONS.chevronUp}
          <span>${t("capesSection")}</span>
        </button>
        <div class="wd-sec-actions">
          <button type="button" id="btn-upload-cape" class="btn" style="height:30px;padding:0 11px;font-size:12px;">${ICONS.plus}<span>${t("uploadCape")}</span></button>
          <button type="button" id="btn-hide-cape" class="btn" style="height:30px;padding:0 11px;font-size:12px;">${t("hideCape")}</button>
        </div>
      </div>
      ${capesCollapsed ? "" : (
        allCapes.length === 0
          ? `<div class="wd-empty-inline">${t("noCapesHint")}</div>`
          : `<div class="wd-cape-grid">
              ${allCapes.map((c) => `
                <div class="wd-cape-card ${c.state === "ACTIVE" ? "active" : ""}" data-select-cape="${esc(c.id)}" data-cape-local="${c.local ? "1" : "0"}" data-cape-url="${esc(c.url)}" title="${esc(c.alias)}">
                  ${c.state === "ACTIVE" ? `<span class="wd-check-badge">${ICONS.check}</span>` : ""}
                  <div class="cape-preview"><canvas data-cape-canvas="${esc(c.url)}" width="40" height="64"></canvas></div>
                  <div class="wd-skin-name">${esc(c.alias)}</div>
                </div>
              `).join("")}
            </div>`
      )}
    </section>
  `;
}

export function renderWardrobePage() {
  syncWardrobeSelectionWithAccount();
  const acc = activeAccount();
  const signedIn = isMicrosoftSignedIn();
  const wf = state.wardrobeFilter || { query: "", collapsed: {} };
  const showApply = signedIn && hasPendingSkinApply();

  return `
    <div class="wd-page">
      <div class="wd-topbar">
        <h1 class="wd-title">${t("navWardrobe")}</h1>
        <div class="wd-topbar-right">
          <div class="wd-search-wrap">
            ${ICONS.search}
            <input id="wd-search" class="wd-search-input" placeholder="${esc(t("searchSkins"))}" value="${esc(wf.query || "")}">
          </div>
          <button type="button" id="btn-upload-skin" class="btn btn-primary" style="height:38px;">${ICONS.plus}<span>${t("addSkinBtn")}</span></button>
        </div>
      </div>

      ${!signedIn ? `
        <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:16px 20px;">
          <div>
            <div class="card-title" style="margin-bottom:4px;">${esc(t("msRequiredTitle"))}</div>
            <div class="card-sub">${esc(t("msRequiredWardrobe"))}</div>
          </div>
          <button type="button" id="btn-wd-signin" class="btn-ms" style="height:38px;padding:0 16px;">${ICONS.microsoft}<span>${esc(t("signInMs"))}</span></button>
        </div>
      ` : ""}

      <div class="wd-layout">
        <aside class="wd-stage">
          <div class="wd-nametag">${esc(acc?.username || t("notSignedIn"))}</div>
          <div class="wd-canvas-wrap">
            <canvas id="skin3d-canvas" class="wd-stage-canvas"></canvas>
            <div class="wd-stage-shadow"></div>
          </div>
          <div class="wd-drag-hint">${ICONS.arrowLeft} ${t("dragToRotate")}</div>

          <div class="wd-stage-controls">
            <button type="button" id="btn-vw-walk" class="wd-ctrl-pill ${state.viewerWalk ? "active" : ""}">${t("viewerWalk")}</button>
            <button type="button" id="btn-vw-outer" class="wd-ctrl-pill ${state.viewerOuter ? "active" : ""}">${t("viewerOuter")}</button>
            <button type="button" id="btn-vw-slim" class="wd-ctrl-pill ${state.previewSlim ? "active" : ""}">${state.previewSlim ? "Slim" : "Classic"}</button>
            <button type="button" id="btn-vw-flip" class="wd-ctrl-pill">${t("viewerFlip")}</button>
          </div>

          <button type="button" id="btn-apply-selected-skin" class="btn btn-primary wd-apply-btn ${showApply ? "" : "hidden"}">${ICONS.check}<span>${t("applySkin")}</span></button>
        </aside>

        <div id="wd-sections-host" class="wd-sections">
          ${renderWardrobeSectionsHtml()}
        </div>
      </div>
    </div>
  `;
}

function hydrateWardrobeThumbnails() {
  const skinLookup = new Map();
  for (const sk of state.store.skins || []) skinLookup.set(sk.id, sk);

  document.querySelectorAll("[data-wd-thumb]").forEach((img) => {
    const id = img.dataset.wdThumb;
    const sk = skinLookup.get(id);
    if (!sk?.dataUrl) return;
    renderSkinPreview3D(sk.dataUrl, sk.variant === "slim").then((previewUrl) => {
      if (img.isConnected && previewUrl) img.src = previewUrl;
    });
  });

  document.querySelectorAll("[data-cape-canvas]").forEach(async (cv) => {
    const target = cv.dataset.capeCanvas;
    const dataUrl = target.startsWith("data:")
      ? target
      : await invoke("fetch_texture_data_url", { target }).catch(() => null);
    if (!dataUrl || !cv.isConnected) return;
    const img = new Image();
    img.onload = () => {
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 1, 1, 10, 16, 0, 0, cv.width, cv.height);
    };
    img.src = dataUrl;
  });
}

function syncApplyButton() {
  const btn = document.getElementById("btn-apply-selected-skin");
  if (!btn) return;
  btn.classList.toggle("hidden", !isMicrosoftSignedIn() || !hasPendingSkinApply());
}

function redrawSections() {
  const host = document.getElementById("wd-sections-host");
  if (!host) return;
  host.innerHTML = renderWardrobeSectionsHtml();
  bindWardrobeSectionEvents();
  hydrateWardrobeThumbnails();
}

function bindWardrobeSectionEvents() {
  const acc = activeAccount();

  document.querySelectorAll("[data-wd-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.wdToggle;
      state.wardrobeFilter.collapsed[key] = !state.wardrobeFilter.collapsed[key];
      redrawSections();
    });
  });

  document.querySelectorAll("[data-select-skin]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-del-skin]")) return;
      const id = el.dataset.selectSkin;
      const sk = (state.store.skins || []).find((s) => s.id === id);
      if (!sk) return;

      state.selectedSkinId = sk.id;
      state.previewSkinUrl = sk.dataUrl;
      state.previewSlim = sk.variant === "slim";

      state.skinViewer?.setSlim(state.previewSlim);
      state.skinViewer?.setSkin(sk.dataUrl);
      const slimBtn = document.getElementById("btn-vw-slim");
      if (slimBtn) {
        slimBtn.textContent = state.previewSlim ? "Slim" : "Classic";
        slimBtn.classList.toggle("active", state.previewSlim);
      }
      document.querySelectorAll("[data-select-skin]").forEach((card) => {
        const isMe = card.dataset.selectSkin === sk.id;
        card.classList.toggle("active", isMe);
        card.querySelector(".wd-check-badge")?.remove();
        if (isMe) {
          card.insertAdjacentHTML("afterbegin", `<span class="wd-check-badge">${ICONS.check}</span>`);
        }
      });
      syncApplyButton();
    });
  });

  document.querySelectorAll("[data-del-skin]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!requireMicrosoftAccount(t("msRequiredWardrobe"))) return;
      try {
        await invoke("delete_skin", { skinId: btn.dataset.delSkin });
        await appActions.refreshBootstrap();
        if (state.selectedSkinId === btn.dataset.delSkin) state.selectedSkinId = null;
        if (state.appliedSkinId === btn.dataset.delSkin) state.appliedSkinId = null;
        redrawSections();
        syncApplyButton();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.getElementById("btn-upload-cape")?.addEventListener("click", () => {
    if (!requireMicrosoftAccount(t("msRequiredWardrobe"))) return;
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
          await appActions.refreshBootstrap();
          toast(t("capeAddedToast"), "success");
          redrawSections();
        }
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.querySelectorAll("[data-select-cape]").forEach((el) => {
    el.addEventListener("click", async () => {
      if (!requireMicrosoftAccount(t("msRequiredWardrobe"))) return;
      const capeId = el.dataset.selectCape;
      const isLocal = el.dataset.capeLocal === "1";
      try {
        await invoke("set_active_cape", { capeId, isLocal });
        const capeUrl = el.dataset.capeUrl;
        state.previewCapeUrl = capeUrl;
        const resolved = capeUrl.startsWith("data:")
          ? capeUrl
          : await invoke("fetch_texture_data_url", { target: capeUrl }).catch(() => null);
        state.skinViewer?.setCape(resolved || null);
        await appActions.refreshBootstrap();
        toast(t("capeActivatedToast"), "success");
        redrawSections();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.getElementById("btn-hide-cape")?.addEventListener("click", async () => {
    if (!requireMicrosoftAccount(t("msRequiredWardrobe"))) return;
    try {
      await invoke("set_active_cape", { capeId: null, isLocal: acc?.kind !== "microsoft" });
      state.previewCapeUrl = null;
      state.skinViewer?.setCape(null);
      await appActions.refreshBootstrap();
      toast(t("capeHiddenToast"), "info");
      redrawSections();
    } catch (err) {
      toast(String(err), "error");
    }
  });
}

export function bindWardrobeEvents() {
  const canvas = document.getElementById("skin3d-canvas");
  const acc = activeAccount();

  if (canvas) {
    state.skinViewer = new SkinViewer3D(canvas, {
      walk: state.viewerWalk,
      outer: state.viewerOuter,
      slim: state.previewSlim,
      zoom: 78
    });
  }

  hydrateWardrobeThumbnails();
  bindWardrobeSectionEvents();

  document.getElementById("wd-search")?.addEventListener("input", (e) => {
    state.wardrobeFilter.query = e.target.value;
    redrawSections();
  });

  document.getElementById("btn-vw-walk")?.addEventListener("click", (e) => {
    state.viewerWalk = !state.viewerWalk;
    if (state.skinViewer) state.skinViewer.walk = state.viewerWalk;
    e.currentTarget.classList.toggle("active", state.viewerWalk);
  });

  document.getElementById("btn-vw-outer")?.addEventListener("click", (e) => {
    state.viewerOuter = !state.viewerOuter;
    if (state.skinViewer) state.skinViewer.outer = state.viewerOuter;
    e.currentTarget.classList.toggle("active", state.viewerOuter);
  });

  document.getElementById("btn-vw-slim")?.addEventListener("click", (e) => {
    state.previewSlim = !state.previewSlim;
    state.skinViewer?.setSlim(state.previewSlim);
    e.currentTarget.textContent = state.previewSlim ? "Slim" : "Classic";
    e.currentTarget.classList.toggle("active", state.previewSlim);
    syncApplyButton();
  });

  document.getElementById("btn-vw-flip")?.addEventListener("click", () => {
    state.skinViewer?.flipView();
  });

  document.getElementById("btn-wd-signin")?.addEventListener("click", () => {
    state.showLogin = true;
    state.loginMode = "main";
    appActions.render();
  });

  document.getElementById("btn-upload-skin")?.addEventListener("click", () => {
    if (!requireMicrosoftAccount(t("msRequiredWardrobe"))) return;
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
          await appActions.refreshBootstrap();
          state.selectedSkinId = added.id;
          state.previewSkinUrl = added.dataUrl;
          state.previewSlim = added.variant === "slim";
          state.skinViewer?.setSlim(state.previewSlim);
          state.skinViewer?.setSkin(added.dataUrl);
          const slimBtn = document.getElementById("btn-vw-slim");
          if (slimBtn) {
            slimBtn.textContent = state.previewSlim ? "Slim" : "Classic";
            slimBtn.classList.toggle("active", state.previewSlim);
          }
          toast(t("skinAddedToast"), "success");
          redrawSections();
          syncApplyButton();
        }
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.getElementById("btn-apply-selected-skin")?.addEventListener("click", async (e) => {
    if (!requireMicrosoftAccount(t("msRequiredWardrobe"))) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const appliedId = state.selectedSkinId;
      await invoke("apply_skin", {
        skinId: appliedId,
        variant: state.previewSlim ? "slim" : "classic"
      });
      state.appliedSkinId = appliedId;
      await appActions.refreshBootstrap();
      toast(t("skinAppliedToast"), "success");
      syncApplyButton();
    } catch (err) {
      toast(String(err), "error");
    } finally {
      btn.disabled = false;
    }
  });

  const viewer = state.skinViewer;
  if (viewer) {
    (async () => {
      let skinSrc = state.previewSkinUrl;
      if (!skinSrc) {
        if (acc?.localSkinPath) {
          skinSrc = await invoke("fetch_texture_data_url", { target: acc.localSkinPath }).catch(() => null);
        } else if (acc?.skinUrl) {
          skinSrc = await invoke("fetch_texture_data_url", { target: acc.skinUrl }).catch(() => null);
        }
      }
      if (!viewer.disposed) {
        viewer.setSkin(skinSrc || createDefaultSkinDataUrl());
      }

      let capeSrc = state.previewCapeUrl;
      if (!capeSrc && acc?.activeCapeId) {
        const localC = (state.store?.customCapes || []).find((c) => c.id === acc.activeCapeId);
        const msC = acc.capes?.find((c) => c.id === acc.activeCapeId);
        if (localC) capeSrc = localC.dataUrl;
        else if (msC?.url) capeSrc = await invoke("fetch_texture_data_url", { target: msC.url }).catch(() => null);
      }
      if (!viewer.disposed) {
        viewer.setCape(capeSrc || (acc?.activeCapeId === null ? null : createBoggedCapeDataUrl()));
      }
    })();
  }
}
