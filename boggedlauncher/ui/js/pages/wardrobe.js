import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import { SkinViewer3D, createDefaultSkinDataUrl, createBoggedCapeDataUrl } from "../skin3d.js";
import { state, activeAccount, appActions } from "../core/state.js";
import { t, esc, toast } from "../core/utils.js";
import { openModalSimple, closeModal } from "../core/modal.js";

export function disposeSkinViewer() {
  if (state.skinViewer) {
    state.skinViewer.dispose();
    state.skinViewer = null;
  }
}

export function renderWardrobePage() {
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

export async function bindWardrobeEvents() {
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
          await appActions.refreshBootstrap();
          state.selectedSkinId = added.id;
          state.previewSkinUrl = added.dataUrl;
          state.previewSlim = added.variant === "slim";
          toast(t("skinAddedToast"), "success");
          appActions.render();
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
          await appActions.refreshBootstrap();
          toast(t("capeAddedToast"), "success");
          appActions.render();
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
      appActions.render();
    });
  });

  document.querySelectorAll("[data-del-skin]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        await invoke("delete_skin", { skinId: btn.dataset.delSkin });
        await appActions.refreshBootstrap();
        if (state.selectedSkinId === btn.dataset.delSkin) state.selectedSkinId = null;
        appActions.render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.getElementById("btn-apply-selected-skin")?.addEventListener("click", async () => {
    try {
      await invoke("apply_skin", {
        skinId: state.selectedSkinId,
        variant: state.previewSlim ? "slim" : "classic"
      });
      await appActions.refreshBootstrap();
      toast(t("skinAppliedToast"), "success");
      appActions.render();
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
        await appActions.refreshBootstrap();
        toast(t("capeActivatedToast"), "success");
        appActions.render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.getElementById("btn-hide-cape")?.addEventListener("click", async () => {
    try {
      await invoke("set_active_cape", { capeId: null, isLocal: acc?.kind !== "microsoft" });
      state.previewCapeUrl = null;
      await appActions.refreshBootstrap();
      toast(t("capeHiddenToast"), "info");
      appActions.render();
    } catch (err) {
      toast(String(err), "error");
    }
  });
}
