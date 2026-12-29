import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import { appState, appActions } from "../core/state.js";
import { t, esc, fmtDate, toast } from "../core/utils.js";

const versionsFilter = { query: "", snapshots: false, old: false };

export function renderVersionsPage() {
  const f = versionsFilter;
  const filtered = appState.mcVersions.filter((v) => {
    if (v.versionType === "snapshot" && !f.snapshots) return false;
    if ((v.versionType === "old_beta" || v.versionType === "old_alpha") && !f.old) return false;
    if (f.query && !v.id.toLowerCase().includes(f.query.toLowerCase())) return false;
    return true;
  }).slice(0, 120);

  return `
    <div class="page-pad">
      <div class="page-header">
        <div>
          <h1 class="page-title">${t("navVersions")}</h1>
          <p class="page-subtitle">${t("versionsSub")}</p>
        </div>
        <button id="btn-refresh-versions" class="btn">${ICONS.sync}<span>${t("refresh")}</span></button>
      </div>

      <div class="card">
        <div class="card-head">
          <span class="card-title">${t("javaRuntimes")}</span>
        </div>
        <div class="skin-grid" style="grid-template-columns:repeat(auto-fill, minmax(210px, 1fr));">
          ${appState.javaRuntimes.map((j) => `
            <div class="row-card" style="flex-direction:column;align-items:flex-start;gap:8px;">
              <div>
                <div class="row-title">Java ${j.majorVersion}</div>
                <div class="row-sub">${esc(j.component)}</div>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;width:100%;">
                <span class="chip ${j.installed ? "green" : ""}">${j.installed ? t("installedBadge") : t("missingBadge")}</span>
                ${!j.installed ? `<button class="btn btn-primary" style="padding:4px 10px;font-size:11px;" data-install-java="${esc(j.component)}" data-java-major="${j.majorVersion}">${t("download")}</button>` : ""}
              </div>
            </div>
          `).join("")}
        </div>
      </div>

      <div class="card">
        <div class="toolbar" style="margin-bottom:12px;">
          <input id="ver-search" class="input grow" placeholder="${esc(t("searchVersionPlaceholder"))}" value="${esc(f.query)}">
          <button id="ver-tog-snap" class="btn ${f.snapshots ? "btn-primary" : ""}">${t("snapshots")}</button>
          <button id="ver-tog-old" class="btn ${f.old ? "btn-primary" : ""}">${t("old")}</button>
        </div>
        <div class="list-stack" style="max-height:420px;overflow-y:auto;">
          ${filtered.map((v) => `
            <div class="row-card">
              <div>
                <div class="row-title">${esc(v.id)} ${v.installed ? `<span class="chip green" style="margin-left:6px;padding:1px 7px;font-size:10px;">${t("downloadedBadge")}</span>` : ""}</div>
                <div class="row-sub">${esc(v.versionType)} · ${fmtDate(v.releaseTime)}</div>
              </div>
              <div class="row-actions">
                <button class="btn" style="padding:5px 10px;font-size:11.5px;" data-quick-create-ver="${esc(v.id)}">${t("createInstanceFromVer")}</button>
                ${v.installed ? `<button class="icon-btn-sm" data-del-ver="${esc(v.id)}">${ICONS.trash}</button>` : ""}
              </div>
            </div>
          `).join("")}
        </div>
      </div>
    </div>
  `;
}

export function bindVersionsEvents() {
  document.getElementById("btn-refresh-versions")?.addEventListener("click", async () => {
    appState.versionsLoaded = false;
    await appActions.ensureTabData("versions");
    appActions.render();
  });

  document.getElementById("ver-search")?.addEventListener("input", (e) => {
    versionsFilter.query = e.target.value;
    appActions.render();
    const inp = document.getElementById("ver-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });

  document.getElementById("ver-tog-snap")?.addEventListener("click", () => {
    versionsFilter.snapshots = !versionsFilter.snapshots;
    appActions.render();
  });

  document.getElementById("ver-tog-old")?.addEventListener("click", () => {
    versionsFilter.old = !versionsFilter.old;
    appActions.render();
  });

  document.querySelectorAll("[data-install-java]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = t("downloading");
      try {
        await invoke("install_java_runtime", {
          component: btn.dataset.installJava,
          majorVersion: Number(btn.dataset.javaMajor)
        });
        appState.javaRuntimes = await invoke("list_java_runtimes");
        toast(t("javaInstalledToast"), "success");
        appActions.render();
      } catch (err) {
        toast(String(err), "error");
        btn.disabled = false;
        btn.textContent = t("download");
      }
    });
  });

  document.querySelectorAll("[data-quick-create-ver]").forEach((btn) => {
    btn.addEventListener("click", () => appActions.openCreateInstanceModal(btn.dataset.quickCreateVer));
  });

  document.querySelectorAll("[data-del-ver]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await invoke("delete_cached_version", { versionId: btn.dataset.delVer });
        appState.versionsLoaded = false;
        await appActions.ensureTabData("versions");
        appActions.render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });
}
