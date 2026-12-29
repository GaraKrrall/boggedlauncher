import { invoke } from "../api.js";
import { ICONS, loaderIcon } from "../icons.js";
import { appState, activeAccount, appActions } from "../core/state.js";
import { t, esc, fmtDate, fmtSize, toast, safeImgUrl } from "../core/utils.js";
import { openModalSimple, closeModal } from "../core/modal.js";
import { startTask, completeTask, failTask } from "../services/tasks.js";

export async function openCreateInstanceModal(preselectedVersion = null) {
  if (!appState.versionsLoaded) {
    try {
      appState.mcVersions = await invoke("list_mc_versions");
      appState.versionsLoaded = true;
    } catch (err) {
      toast(String(err), "error");
    }
  }
  const latestRel = appState.mcVersions.find((v) => v.versionType === "release")?.id || "1.21.4";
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
    const filtered = appState.mcVersions.filter((v) => {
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

            <div class="type-card" id="ci-import">
              <span class="ci-import-icon">${ICONS.download}</span>
              <div>
                <div style="font-weight:700;font-size:13px;">${t("importModpack")}</div>
                <div class="card-sub">${t("importModpackSub")}</div>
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
          <div class="card-sub" style="font-family:var(--mono);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(appState.settings.instancesDir)}\\${esc(slugHint)}</div>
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
      const taskId = startTask({
        title: finalName,
        subtitle: t("taskNewInstance"),
        loader,
        kind: "instance"
      });
      try {
        await invoke("create_instance", {
          name: finalName,
          minecraftVersion: mcVer,
          loader,
          loaderVersion: (loader === "vanilla" || loader === "bedrock") ? null : (draft.loaderVersion || null),
          icon: null,
          syncSettings: loader === "bedrock" ? false : draft.syncSettings
        });
        await appActions.refreshBootstrap();
        closeModal();
        appState.tab = "instance";
        appState.subtab = "mods";
        completeTask(taskId, { title: finalName, subtitle: t("taskNewInstance"), loader });
        appActions.render();
      } catch (err) {
        failTask(taskId);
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

export function openEditInstanceModal(inst) {
  let pendingIcon = inst.customIconPath || null;
  openModalSimple(`
    <form id="edit-inst-form" style="padding:22px;">
      <div class="card-head"><span class="card-title">${t("instanceSettings")}</span><button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button></div>
      <div class="edit-icon-row">
        <div class="edit-icon-preview" id="ei-icon-preview">${safeImgUrl(pendingIcon) ? `<img class="inst-custom-img" src="${esc(safeImgUrl(pendingIcon))}" alt="">` : loaderIcon(inst.loader)}</div>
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
        <div class="field" style="flex:1;margin:0;"><label class="field-label">${t("ramMbOverrideLabel")}</label><input id="ei-ram" type="number" class="input" value="${inst.ramMb ?? ""}" placeholder="${appState.settings.maxRamMb}"></div>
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
      const safeUrl = safeImgUrl(dataUrl);
      if (safeUrl) {
        pendingIcon = safeUrl;
        const prev = document.getElementById("ei-icon-preview");
        if (prev) prev.innerHTML = `<img class="inst-custom-img" src="${esc(safeUrl)}" alt="">`;
        await appActions.refreshBootstrap();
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
      await appActions.refreshBootstrap();
      closeModal();
      toast(t("instanceUpdatedToast"), "success");
      appActions.render();
    } catch (err) {
      toast(String(err), "error");
    }
  });
}

export function openExportModpackModal(inst) {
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
    const taskId = startTask({
      title: inst.name,
      subtitle: t("taskModpackExport"),
      iconUrl: inst.customIconPath || null,
      loader: inst.loader,
      kind: "export"
    });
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
      if (res) {
        completeTask(taskId, { title: res.name || inst.name, subtitle: t("taskModpackExport") });
      } else {
        failTask(taskId);
      }
    } catch (err) {
      failTask(taskId);
      toast(String(err), "error");
    }
  });
}

export async function startModpackImportFlow() {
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
      const overrideName = document.getElementById("im-name").value.trim() || prev.name;
      const taskId = startTask({
        title: overrideName,
        subtitle: t("taskModpackImport"),
        loader: prev.loader || null,
        kind: "import"
      });
      try {
        const created = await invoke("import_modpack_file", {
          path,
          overrideName
        });
        await appActions.refreshBootstrap();
        appState.store.activeInstanceId = created.id;
        closeModal();
        appState.tab = "home";
        completeTask(taskId, {
          title: created.name,
          subtitle: t("taskModpackImport"),
          iconUrl: created.customIconPath || null,
          loader: created.loader
        });
        appActions.render();
      } catch (err) {
        failTask(taskId);
        toast(String(err), "error");
        btn.disabled = false;
        btn.textContent = t("importBtn");
      }
    });
  } catch (err) {
    toast(String(err), "error");
  }
}
