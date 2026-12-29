import { invoke } from "../../api.js";
import { ICONS, loaderIcon } from "../../icons.js";
import { renderMarkdown } from "../../markdown.js";
import { appState, activeInstance, appActions } from "../../core/state.js";
import { t, esc, fmtDate, fmtCountCompact, toast, openExternalUrl, isSafeExternalUrl, safeImgUrl } from "../../core/utils.js";
import { openModalSimple } from "../../core/modal.js";
import { discoverState } from "./state.js";
import { mrCatLabel, mrProjectUrl, mrInstalledProjectIds } from "./helpers.js";
import { startTask, completeTask, failTask } from "../../services/tasks.js";

export async function openProjectDetail(hit, returnTab = null) {
  const s = discoverState;
  s.detailReturnTab = returnTab;
  appState.tab = "discover";
  s.detailHit = hit;
  s.detail = null;
  s.detailVersions = [];
  s.detailTeam = [];
  s.detailTab = "description";
  s.detailError = null;
  s.detailLoading = true;
  appActions.render();
  const scroller = document.getElementById("content-scroll");
  if (scroller) scroller.scrollTop = 0;

  try {
    const pid = encodeURIComponent(hit.projectId);
    const [projRes, verRes] = await Promise.all([
      fetch(`https://api.modrinth.com/v2/project/${pid}`),
      fetch(`https://api.modrinth.com/v2/project/${pid}/version`)
    ]);
    if (!projRes.ok) throw new Error(`HTTP ${projRes.status}`);
    const proj = await projRes.json();
    const vers = verRes.ok ? await verRes.json() : [];
    let team = [];
    if (proj.team) {
      const teamRes = await fetch(`https://api.modrinth.com/v2/team/${encodeURIComponent(proj.team)}/members`).catch(() => null);
      if (teamRes?.ok) team = await teamRes.json();
    }
    if (s.detailHit?.projectId !== hit.projectId) return;
    s.detail = proj;
    s.detailVersions = Array.isArray(vers) ? vers.slice(0, 60) : [];
    s.detailTeam = Array.isArray(team) ? team : [];
  } catch {
    if (s.detailHit?.projectId !== hit.projectId) return;
    s.detailError = t("detailLoadFailed");
  } finally {
    if (s.detailHit?.projectId === hit.projectId) {
      s.detailLoading = false;
      appActions.render();
    }
  }
}

export function renderProjectDetailPage() {
  const s = discoverState;
  const hit = s.detailHit;
  const proj = s.detail;
  const targetInst = appState.store.instances.find((i) => i.id === (s.targetId || appState.store.activeInstanceId)) || activeInstance();
  const ptype = proj?.project_type || hit?.projectType || s.projectType || "mod";
  const installedIds = mrInstalledProjectIds(targetInst);
  const isInst = ptype === "mod" && installedIds.has(hit.projectId);

  const title = proj?.title || hit.title;
  const desc = proj?.description || hit.description;
  const iconUrl = proj?.icon_url || hit.iconUrl;
  const downloads = proj?.downloads ?? hit.downloads ?? 0;
  const followers = proj?.followers ?? hit.follows ?? 0;
  const cats = proj?.categories || hit.categories || [];
  const loaders = proj?.loaders || cats.filter((c) => ["fabric", "forge", "neoforge", "quilt"].includes(c));
  const gameVersions = proj?.game_versions || hit.versions || [];
  const gallery = proj?.gallery || [];
  const clientSide = proj?.client_side || "unknown";
  const serverSide = proj?.server_side || "unknown";
  const extUrl = mrProjectUrl(hit);

  const bodyHtml = (() => {
    if (s.detailLoading) return `<div class="mr-empty">${t("loadingProject")}</div>`;
    if (s.detailError) return `<div class="mr-empty">${esc(s.detailError)}</div>`;

    if (s.detailTab === "versions") {
      if (!s.detailVersions.length) return `<div class="mr-empty">${t("noVersionsFound")}</div>`;
      return `
        <div class="mpd-ver-list">
          ${s.detailVersions.map((v) => {
        const vType = v.version_type || "release";
        const typeLabel = vType === "beta" ? t("releaseTypeBeta") : vType === "alpha" ? t("releaseTypeAlpha") : t("releaseTypeRelease");
        const typeClass = vType === "beta" ? "amber" : vType === "alpha" ? "red" : "green";
        return `
              <div class="mpd-ver-row">
                <div style="min-width:0;flex:1;">
                  <div class="mpd-ver-name">${esc(v.name || v.version_number)}</div>
                  <div class="mpd-ver-meta">
                    <span class="chip ${typeClass}" style="padding:1px 7px;font-size:10.5px;">${typeLabel}</span>
                    <span>${esc((v.loaders || []).join(", "))}</span>
                    <span>${esc((v.game_versions || []).slice(0, 4).join(", "))}${(v.game_versions || []).length > 4 ? ` +${v.game_versions.length - 4}` : ""}</span>
                    <span>${fmtDate(v.date_published)}</span>
                    <span>${fmtCountCompact(v.downloads || 0)}</span>
                  </div>
                </div>
                <button type="button" class="btn" style="padding:6px 10px;font-size:11.5px;" data-mr-open="${esc(extUrl)}/version/${encodeURIComponent(v.id)}">${ICONS.externalLink}</button>
              </div>
            `;
      }).join("")}
        </div>
      `;
    }

    if (s.detailTab === "gallery") {
      if (!gallery.length) return `<div class="mr-empty">${t("noGallery")}</div>`;
      return `
        <div class="mpd-gallery-grid">
          ${gallery.map((g) => {
        const gUrl = safeImgUrl(g?.url);
        if (!gUrl) return "";
        return `
            <div class="mpd-gallery-card" data-mpd-img="${esc(gUrl)}" data-mpd-cap="${esc(g.title || "")}">
              <img src="${esc(gUrl)}" alt="${esc(g.title || title)}" loading="lazy">
              ${g.title ? `<div class="mpd-gallery-cap">${esc(g.title)}</div>` : ""}
            </div>
          `;
      }).join("")}
        </div>
      `;
    }

    return `<div class="mpd-body-card patch-md">${proj?.body ? renderMarkdown(proj.body) : `<p>${esc(desc)}</p>`}</div>`;
  })();

  const compatVersions = [...gameVersions].reverse().slice(0, 12);

  return `
    <div class="mpd-layout">
      <div class="mpd-main">
        <div class="mpd-topbar">
          <button type="button" id="mpd-back" class="mpd-back-btn" title="${t("back")}">${ICONS.arrowLeft}</button>
          ${targetInst ? `
            <div class="mpd-inst-crumb">
              ${loaderIcon(targetInst.loader)}
              <span>${esc(targetInst.name)}</span>
              <span style="color:var(--text-muted);font-weight:500;">· ${esc(targetInst.minecraftVersion)}</span>
            </div>
          ` : ""}
        </div>

        <div class="mpd-header">
          <div class="mpd-header-left">
            <div class="mpd-icon">${safeImgUrl(iconUrl) ? `<img src="${esc(safeImgUrl(iconUrl))}" alt="${esc(title)}">` : ICONS.puzzle}</div>
            <div style="min-width:0;">
              <h1 class="mpd-title">${esc(title)}</h1>
              <p class="mpd-summary">${esc(desc)}</p>
              <div class="mpd-stats-line">
                <span class="mr-stat">${ICONS.download}<span>${t("downloadsCount", { n: fmtCountCompact(downloads) })}</span></span>
                <span class="mr-stat">${ICONS.heart}<span>${t("followersCount", { n: fmtCountCompact(followers) })}</span></span>
                ${cats.slice(0, 3).map((c) => `<span class="mr-tag">${esc(mrCatLabel(c))}</span>`).join("")}
              </div>
            </div>
          </div>

          <div class="mpd-header-actions">
            <button type="button" class="mr-install-btn ${isInst ? "installed" : ""}" id="mpd-install-btn" ${isInst ? "disabled" : ""}>
              ${isInst ? `${ICONS.check}<span>${t("installed")}</span>` : `${ICONS.plus}<span>${t("install")}</span>`}
            </button>
            <button type="button" class="icon-square-btn" style="height:36px;width:36px;" data-mr-open="${esc(extUrl)}" title="${t("openOnModrinth")}">${ICONS.externalLink}</button>
          </div>
        </div>

        <div class="mpd-tabs">
          <button type="button" class="mpd-tab ${s.detailTab === "description" ? "active" : ""}" data-mpd-tab="description">${t("tabDescription")}</button>
          <button type="button" class="mpd-tab ${s.detailTab === "versions" ? "active" : ""}" data-mpd-tab="versions">${t("tabVersions")}</button>
          <button type="button" class="mpd-tab ${s.detailTab === "gallery" ? "active" : ""}" data-mpd-tab="gallery">${t("tabGallery")}</button>
        </div>

        ${bodyHtml}
      </div>

      <aside class="mpd-sidebar">
        <div class="mpd-side-block">
          <div class="mpd-side-title">${t("compatibility")}</div>
          <div class="mpd-side-sub">Minecraft: Java Edition</div>
          <div class="mpd-chip-row">
            ${compatVersions.map((v) => `<span class="mr-tag" style="font-size:11px;height:22px;">${esc(v)}</span>`).join("")}
          </div>
          ${loaders.length ? `
            <div class="mpd-side-sub" style="margin-top:6px;">${t("platforms")}</div>
            <div class="mpd-chip-row">
              ${loaders.map((rawLd) => {
        const ldStr = String(rawLd ?? "");
        const ldLower = ldStr.toLowerCase();
        const safeClass = ["fabric", "forge", "neoforge", "quilt"].includes(ldLower) ? `loader-${ldLower}` : "";
        const label = ldLower === "neoforge" ? "NeoForge" : (ldStr ? ldStr.charAt(0).toUpperCase() + ldStr.slice(1) : "");
        return `<span class="mr-tag ${safeClass}" style="font-size:11px;height:22px;">${loaderIcon(ldLower)}<span>${esc(label)}</span></span>`;
      }).join("")}
            </div>
          ` : ""}
          <div class="mpd-side-sub" style="margin-top:6px;">${t("supportedEnvs")}</div>
          <div class="mpd-chip-row">
            ${(clientSide === "required" || clientSide === "optional") ? `<span class="mr-tag">${ICONS.monitor}<span>${t("clientSide")}</span></span>` : ""}
            ${(serverSide === "required" || serverSide === "optional") ? `<span class="mr-tag">${ICONS.server}<span>${t("serverSide")}</span></span>` : ""}
          </div>
        </div>

        <div class="mpd-side-block">
          <div class="mpd-side-title">${t("links")}</div>
          ${isSafeExternalUrl(proj?.issues_url) ? `<button type="button" class="mpd-link-btn" data-mr-open="${esc(proj.issues_url)}">${ICONS.alertCircle}<span>${t("reportIssues")}</span></button>` : ""}
          ${isSafeExternalUrl(proj?.source_url) ? `<button type="button" class="mpd-link-btn" data-mr-open="${esc(proj.source_url)}">${ICONS.code}<span>${t("viewSource")}</span></button>` : ""}
          ${isSafeExternalUrl(proj?.wiki_url) ? `<button type="button" class="mpd-link-btn" data-mr-open="${esc(proj.wiki_url)}">${ICONS.book}<span>${t("visitWiki")}</span></button>` : ""}
          ${isSafeExternalUrl(proj?.discord_url) ? `<button type="button" class="mpd-link-btn" data-mr-open="${esc(proj.discord_url)}">${ICONS.discord}<span>${t("joinDiscord")}</span></button>` : ""}
          ${(proj?.donation_urls || []).filter((d) => isSafeExternalUrl(d?.url)).slice(0, 2).map((d) => `<button type="button" class="mpd-link-btn" data-mr-open="${esc(d.url)}">${ICONS.heart}<span>${t("donate")}${d.platform ? ` (${esc(d.platform)})` : ""}</span></button>`).join("")}
          ${isSafeExternalUrl(extUrl) ? `<button type="button" class="mpd-link-btn" data-mr-open="${esc(extUrl)}">${ICONS.externalLink}<span>${t("openOnModrinth")}</span></button>` : ""}
        </div>

        ${cats.length ? `
          <div class="mpd-side-block">
            <div class="mpd-side-title">${t("tags")}</div>
            <div class="mpd-chip-row">
              ${cats.map((c) => `<span class="mr-tag">${esc(mrCatLabel(c))}</span>`).join("")}
            </div>
          </div>
        ` : ""}

        <div class="mpd-side-block">
          <div class="mpd-side-title">${t("creators")}</div>
          ${s.detailTeam.length > 0
      ? s.detailTeam.slice(0, 6).map((m) => {
        const av = safeImgUrl(m.user?.avatar_url);
        return `
              <div class="mpd-creator">
                ${av ? `<img src="${esc(av)}" alt="">` : `<div style="width:30px;height:30px;border-radius:50%;background:rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:center;">${ICONS.user}</div>`}
                <div>
                  <div class="mpd-creator-name">${esc(m.user?.username || hit.author)}</div>
                  <div class="mpd-creator-role">${esc(m.role || t("ownerRole"))}</div>
                </div>
              </div>
            `;
      }).join("")
      : `<div class="mpd-creator"><div class="mpd-creator-name">${esc(hit.author)}</div></div>`}
        </div>
      </aside>
    </div>
  `;
}

export function bindProjectDetailEvents() {
  const s = discoverState;
  const hit = s.detailHit;
  if (!hit) return;

  document.getElementById("mpd-back")?.addEventListener("click", () => {
    const backTab = s.detailReturnTab;
    s.detailReturnTab = null;
    s.detailHit = null;
    s.detail = null;
    if (backTab) appState.tab = backTab;
    appActions.render();
  });

  document.querySelectorAll("[data-mpd-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      s.detailTab = btn.dataset.mpdTab;
      appActions.render();
    });
  });

  document.querySelectorAll("[data-mr-open]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openExternalUrl(btn.dataset.mrOpen);
    });
  });

  document.querySelectorAll("[data-mpd-img]").forEach((el) => {
    el.addEventListener("click", () => {
      const imgUrl = safeImgUrl(el.dataset.mpdImg);
      if (!imgUrl) return;
      openModalSimple(`
        <div style="padding:16px;">
          <div class="card-head">
            <span class="card-title">${esc(el.dataset.mpdCap || hit.title)}</span>
            <button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button>
          </div>
          <img src="${esc(imgUrl)}" style="width:100%;border-radius:10px;display:block;">
        </div>
      `, 820);
    });
  });

  document.getElementById("mpd-install-btn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const ptype = s.detail?.project_type || hit.projectType || s.projectType;
    const iconUrl = s.detail?.icon_url || hit.iconUrl || null;
    const title = s.detail?.title || hit.title;
    const taskSubtitle = ptype === "modpack"
      ? t("taskModpackInstall")
      : ptype === "resourcepack"
        ? t("taskResourcepackInstall")
        : ptype === "datapack"
          ? t("taskDatapackInstall")
          : ptype === "shader"
            ? t("taskShaderInstall")
            : t("taskModInstall");
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span><span>${t("installing")}</span>`;
    const taskId = startTask({
      title,
      subtitle: taskSubtitle,
      iconUrl,
      kind: ptype
    });
    try {
      if (ptype === "modpack") {
        const created = await invoke("install_modrinth_modpack", { projectId: hit.projectId });
        await appActions.refreshBootstrap();
        appState.store.activeInstanceId = created.id;
        s.detailHit = null;
        appState.tab = "instance";
        appState.subtab = "mods";
        completeTask(taskId, {
          title: created.name,
          subtitle: t("taskModpackInstall"),
          iconUrl: iconUrl || created.customIconPath || null,
          loader: created.loader
        });
        appActions.render();
      } else if (ptype === "resourcepack" || ptype === "shader" || ptype === "datapack") {
        const targetId = s.targetId || appState.store.activeInstanceId;
        if (!targetId) throw new Error(t("needInstanceFirst"));
        await invoke("install_modrinth_pack", {
          instanceId: targetId,
          projectId: hit.projectId,
          projectType: ptype
        });
        completeTask(taskId, { title, subtitle: taskSubtitle, iconUrl });
        btn.classList.add("installed");
        btn.innerHTML = `${ICONS.check}<span>${t("installed")}</span>`;
      } else {
        const targetId = s.targetId || appState.store.activeInstanceId;
        if (!targetId) throw new Error(t("needInstanceFirst"));
        await invoke("install_modrinth_mod", {
          instanceId: targetId,
          projectId: hit.projectId,
          projectTitle: hit.title
        });
        await appActions.refreshBootstrap();
        completeTask(taskId, { title, subtitle: taskSubtitle, iconUrl });
        btn.classList.add("installed");
        btn.innerHTML = `${ICONS.check}<span>${t("installed")}</span>`;
      }
    } catch (err) {
      failTask(taskId);
      toast(String(err), "error");
      btn.disabled = false;
      btn.innerHTML = `${ICONS.plus}<span>${t("install")}</span>`;
    }
  });
}
