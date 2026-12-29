import { invoke } from "../../api.js";
import { ICONS, loaderIcon } from "../../icons.js";
import { appState, activeInstance, appActions } from "../../core/state.js";
import { t, esc, fmtCountCompact, fmtCountInt, fmtRelativeTime, toast, openExternalUrl, safeImgUrl } from "../../core/utils.js";
import { discoverState } from "./state.js";
import { startTask, completeTask, failTask } from "../../services/tasks.js";
import {
  MR_LOADERS,
  MR_CATEGORIES,
  mrCatLabel,
  mrCatIcon,
  mrProjectUrl,
  mrInstalledProjectIds,
  mrSearchPlaceholder,
  buildMrPagination,
  runModrinthSearch
} from "./helpers.js";

let mrSearchTimer = null;

export function renderModrinthPage() {
  const s = discoverState;
  const ptype = s.projectType || "mod";
  const targetInst = appState.store.instances.find((i) => i.id === (s.targetId || appState.store.activeInstanceId)) || activeInstance();
  const installedIds = mrInstalledProjectIds(targetInst);
  const allHits = s.results?.hits || [];
  const total = s.results?.totalHits || 0;
  const qContent = (s.contentQuery || "").trim().toLowerCase();

  const hits = allHits.filter((h) => {
    if (s.hideInstalled && ptype === "mod" && installedIds.has(h.projectId)) return false;
    if (qContent) {
      const hay = `${h.title} ${h.description} ${h.author} ${(h.categories || []).join(" ")}`.toLowerCase();
      if (!hay.includes(qContent)) return false;
    }
    return true;
  });

  const tabs = [
    ["modpack", t("tabModpacks")],
    ["mod", t("tabMods")],
    ["resourcepack", t("tabResourcepacks")],
    ["datapack", t("tabDatapacks")],
    ["shader", t("tabShaders")]
  ];

  const categories = MR_CATEGORIES[ptype] || MR_CATEGORIES.mod;
  const activeVersion = s.versionFilterManual ? s.selectedVersion : (ptype === "mod" && targetInst ? targetInst.minecraftVersion : s.selectedVersion);
  const activeLoader = s.loaderFilterManual ? s.selectedLoader : (ptype === "mod" && targetInst && targetInst.loader !== "vanilla" ? targetInst.loader : s.selectedLoader);

  const mcReleases = (appState.mcVersions || [])
    .filter((v) => v.versionType === "release")
    .map((v) => v.id);
  const defaultVersions = mcReleases.length > 0
    ? mcReleases
    : ["1.21.5", "1.21.4", "1.21.1", "1.21", "1.20.6", "1.20.4", "1.20.1", "1.19.4", "1.19.2", "1.18.2", "1.16.5", "1.12.2", "1.8.9"];
  const vQuery = (s.versionSearch || "").trim().toLowerCase();
  const visibleVersions = defaultVersions.filter((v) => !vQuery || v.toLowerCase().includes(vQuery)).slice(0, 60);

  const hasActiveFilters = Boolean(s.selectedCategories.length || s.selectedEnvs.length || activeVersion || activeLoader || qContent);

  return `
    <div class="mr-layout">
      <div class="mr-main">
        <div class="mr-top-row">
          <div class="mr-tabs">
            ${tabs.map(([id, label]) => `
              <button type="button" class="mr-tab ${ptype === id ? "active" : ""}" data-mr-tab="${id}">${label}</button>
            `).join("")}
          </div>
          <div class="mr-target-wrap">
            ${ptype === "modpack" ? `
              <button type="button" id="btn-page-import-pack" class="btn" style="height:38px;border-radius:11px;">${ICONS.download}<span>${t("importModpack")}</span></button>
            ` : `
              <select id="mr-target" class="select mr-target-select" title="${t("targetInstanceLabel")}">
                ${appState.store.instances.length === 0
      ? `<option value="">${t("noInstanceOption")}</option>`
      : appState.store.instances.map((i) => `<option value="${esc(i.id)}" ${targetInst?.id === i.id ? "selected" : ""}>${esc(i.name)} (${esc(i.minecraftVersion)})</option>`).join("")}
              </select>
            `}
          </div>
        </div>

        <form id="mr-search-form" class="mr-search-wrap">
          <span class="mr-search-icon">${ICONS.search}</span>
          <input id="mr-query" class="mr-search-input" placeholder="${esc(mrSearchPlaceholder(ptype))}" value="${esc(s.query)}">
        </form>

        <div class="mr-controls-row">
          <div class="mr-controls-left">
            <div class="mr-select-pill">
              <span class="mr-select-label">${t("sortByLabel")}</span>
              <select id="mr-sort" class="select">
                <option value="relevance" ${s.index === "relevance" ? "selected" : ""}>${t("sortRelevance")}</option>
                <option value="downloads" ${s.index === "downloads" ? "selected" : ""}>${t("sortDownloads")}</option>
                <option value="follows" ${s.index === "follows" ? "selected" : ""}>${t("sortFollows")}</option>
                <option value="newest" ${s.index === "newest" ? "selected" : ""}>${t("sortNewest")}</option>
                <option value="updated" ${s.index === "updated" ? "selected" : ""}>${t("sortUpdated")}</option>
              </select>
            </div>
            <div class="mr-select-pill">
              <span class="mr-select-label">${t("viewLabel")}</span>
              <select id="mr-limit" class="select">
                ${[10, 20, 50].map((lim) => `<option value="${lim}" ${Number(s.limit) === lim ? "selected" : ""}>${lim}</option>`).join("")}
              </select>
            </div>
          </div>
          ${buildMrPagination(s.offset, s.limit, total)}
        </div>

        ${s.loading
      ? `<div class="mr-empty">${t("searchingModrinth")}</div>`
      : hits.length === 0
        ? `<div class="mr-empty">${t("noResults")}</div>`
        : `<div class="mr-list">
                ${hits.map((h) => {
          const isInst = ptype === "mod" && installedIds.has(h.projectId);
          const loaderKeys = ["fabric", "forge", "neoforge", "quilt"];
          const cats = h.categories || [];
          const primaryLoader = cats.find((c) => loaderKeys.includes(c));
          const regularCats = cats.filter((c) => !loaderKeys.includes(c));
          const shownCats = regularCats.slice(0, 3);
          const extraCount = Math.max(0, regularCats.length - shownCats.length + cats.filter((c) => loaderKeys.includes(c) && c !== primaryLoader).length);
          const relTime = fmtRelativeTime(h.dateModified);

          const safeIcon = safeImgUrl(h.iconUrl);
          return `
                    <article class="mr-card" data-mr-card="${esc(h.projectId)}">
                      <div class="mr-card-icon">
                        ${safeIcon ? `<img src="${esc(safeIcon)}" alt="${esc(h.title)}" loading="lazy">` : ICONS.puzzle}
                      </div>
                      <div class="mr-card-body">
                        <div class="mr-card-title-row">
                          <span class="mr-card-title">${esc(h.title)}</span>
                          <span class="mr-card-author">${t("byAuthor")} ${esc(h.author)}</span>
                          <button type="button" class="mr-card-ext" data-mr-open="${esc(mrProjectUrl(h))}" title="${t("openOnModrinth")}">${ICONS.externalLink}</button>
                        </div>
                        <div class="mr-card-desc">${esc(h.description)}</div>
                        <div class="mr-tags">
                          ${shownCats.map((c) => `<span class="mr-tag">${mrCatIcon(c)}<span>${esc(mrCatLabel(c))}</span></span>`).join("")}
                          ${primaryLoader ? `<span class="mr-tag loader-${primaryLoader}">${loaderIcon(primaryLoader)}<span>${primaryLoader === "neoforge" ? "NeoForge" : primaryLoader.charAt(0).toUpperCase() + primaryLoader.slice(1)}</span></span>` : ""}
                          ${extraCount > 0 ? `<span class="mr-tag">+${extraCount}</span>` : ""}
                        </div>
                      </div>
                      <div class="mr-card-side">
                        <button type="button" class="mr-install-btn ${isInst ? "installed" : ""}" data-mr-install="${esc(h.projectId)}" data-mr-title="${esc(h.title)}" data-mr-type="${esc(h.projectType || ptype)}" data-mr-url="${esc(mrProjectUrl(h))}" ${isInst ? "disabled" : ""}>
                          ${isInst ? `${ICONS.check}<span>${t("installed")}</span>` : `${ICONS.plus}<span>${t("install")}</span>`}
                        </button>
                        <div class="mr-card-stats">
                          <div class="mr-stat-row">
                            <span class="mr-stat">${ICONS.download}<span>${fmtCountCompact(h.downloads)}</span></span>
                            <span class="mr-stat">${ICONS.heart}<span>${fmtCountInt(h.follows)}</span></span>
                          </div>
                          ${relTime ? `<span class="mr-stat mr-stat-time">${ICONS.clock}<span>${esc(relTime)}</span></span>` : ""}
                        </div>
                      </div>
                    </article>
                  `;
        }).join("")}
              </div>`}

        ${total > s.limit ? `<div style="display:flex;justify-content:flex-end;margin-top:4px;">${buildMrPagination(s.offset, s.limit, total)}</div>` : ""}
      </div>

      <aside class="mr-sidebar">
        <div class="mr-hide-row">
          <span>${t("hideAlreadyInstalled")}</span>
          <div class="switch ${s.hideInstalled ? "on" : ""}" id="mr-hide-installed" role="switch" aria-checked="${s.hideInstalled ? "true" : "false"}"></div>
        </div>

        <div class="mr-acc">
          <button type="button" class="mr-acc-head" data-mr-acc="version">
            <span>${t("filterGameVersion")}${activeVersion ? `<span class="mr-filter-active-count">1</span>` : ""}</span>
            ${s.openSections.version ? ICONS.chevronUp : ICONS.chevronDown}
          </button>
          ${s.openSections.version ? `
            <div class="mr-acc-body">
              <div class="mr-search-wrap">
                <span class="mr-search-icon" style="left:10px;">${ICONS.search}</span>
                <input id="mr-ver-search" class="mr-acc-search" placeholder="${esc(t("filterPlaceholder"))}" value="${esc(s.versionSearch)}">
              </div>
              <div class="mr-ver-list">
                <button type="button" class="mr-filter-item ${!activeVersion ? "active" : ""}" data-mr-ver="">${t("allVersions")}</button>
                ${visibleVersions.map((v) => `
                  <button type="button" class="mr-filter-item ${activeVersion === v ? "active" : ""}" data-mr-ver="${esc(v)}">${esc(v)}</button>
                `).join("")}
              </div>
            </div>
          ` : ""}
        </div>

        ${(ptype === "modpack" || ptype === "mod") ? `
          <div class="mr-acc">
            <button type="button" class="mr-acc-head" data-mr-acc="loader">
              <span>${t("filterLoader")}${activeLoader ? `<span class="mr-filter-active-count">1</span>` : ""}</span>
              ${s.openSections.loader ? ICONS.chevronUp : ICONS.chevronDown}
            </button>
            ${s.openSections.loader ? `
              <div class="mr-acc-body">
                ${MR_LOADERS.map((ld) => `
                  <button type="button" class="mr-filter-item ${activeLoader === ld.id ? "active" : ""}" data-mr-loader="${ld.id}">
                    ${loaderIcon(ld.id)}<span>${ld.label}</span>
                  </button>
                `).join("")}
              </div>
            ` : ""}
          </div>
        ` : ""}

        <div class="mr-acc">
          <button type="button" class="mr-acc-head" data-mr-acc="category">
            <span>${t("filterCategory")}${s.selectedCategories.length ? `<span class="mr-filter-active-count">${s.selectedCategories.length}</span>` : ""}</span>
            ${s.openSections.category ? ICONS.chevronUp : ICONS.chevronDown}
          </button>
          ${s.openSections.category ? `
            <div class="mr-acc-body">
              ${categories.map(([slug, labelKey, iconKey]) => `
                <button type="button" class="mr-filter-item ${s.selectedCategories.includes(slug) ? "active" : ""}" data-mr-cat="${slug}">
                  ${ICONS[iconKey] || ICONS.layers}<span>${t(labelKey)}</span>
                </button>
              `).join("")}
            </div>
          ` : ""}
        </div>

        <div class="mr-acc">
          <button type="button" class="mr-acc-head" data-mr-acc="content">
            <span>${t("filterIncludedContent")}</span>
            ${s.openSections.content ? ICONS.chevronUp : ICONS.chevronDown}
          </button>
          ${s.openSections.content ? `
            <div class="mr-acc-body">
              <div class="mr-search-wrap">
                <span class="mr-search-icon" style="left:10px;">${ICONS.search}</span>
                <input id="mr-content-search" class="mr-acc-search" placeholder="${esc(t("searchContentPlaceholder"))}" value="${esc(s.contentQuery)}">
              </div>
            </div>
          ` : ""}
        </div>

        <div class="mr-acc" style="border-bottom:none;">
          <button type="button" class="mr-acc-head" data-mr-acc="env">
            <span>${t("filterEnvironment")}${s.selectedEnvs.length ? `<span class="mr-filter-active-count">${s.selectedEnvs.length}</span>` : ""}</span>
            ${s.openSections.env ? ICONS.chevronUp : ICONS.chevronDown}
          </button>
          ${s.openSections.env ? `
            <div class="mr-acc-body">
              <button type="button" class="mr-filter-item ${s.selectedEnvs.includes("client") ? "active" : ""}" data-mr-env="client">
                ${ICONS.monitor}<span>${t("envClient")}</span>
              </button>
              <button type="button" class="mr-filter-item ${s.selectedEnvs.includes("server") ? "active" : ""}" data-mr-env="server">
                ${ICONS.server}<span>${t("envServer")}</span>
              </button>
            </div>
          ` : ""}
        </div>

        ${hasActiveFilters ? `<button type="button" id="mr-clear-filters" class="mr-clear-btn">${t("filterClearAll")}</button>` : ""}
      </aside>
    </div>
  `;
}

export function bindModrinthEvents() {
  const s = discoverState;

  document.getElementById("btn-page-import-pack")?.addEventListener("click", () => appActions.startModpackImportFlow());

  document.querySelectorAll("[data-mr-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.mrTab;
      if (next === s.projectType) return;
      s.projectType = next;
      if (mrSearchTimer) { clearTimeout(mrSearchTimer); mrSearchTimer = null; }
      s.selectedCategories = [];
      s.offset = 0;
      s.versionFilterManual = false;
      s.loaderFilterManual = false;
      s.detailHit = null;
      s.loading = true;
      appState.tab = "discover";
      appActions.render();
      runModrinthSearch(0).then(() => {
        if (appState.tab === "discover" && s.projectType === next) appActions.render();
      });
    });
  });

  document.querySelectorAll("[data-mr-card]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest(".mr-card-side") || e.target.closest("[data-mr-install]") || e.target.closest("[data-mr-open]")) return;
      const pid = card.dataset.mrCard;
      const hit = (s.results?.hits || []).find((h) => h.projectId === pid);
      if (hit) appActions.openProjectDetail(hit);
    });
  });

  document.getElementById("mr-search-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (mrSearchTimer) { clearTimeout(mrSearchTimer); mrSearchTimer = null; }
    s.query = document.getElementById("mr-query")?.value || "";
    await runModrinthSearch(0);
    appActions.render();
  });

  document.getElementById("mr-query")?.addEventListener("input", (e) => {
    s.query = e.target.value;
    if (mrSearchTimer) clearTimeout(mrSearchTimer);
    const typedVal = s.query;
    mrSearchTimer = setTimeout(async () => {
      mrSearchTimer = null;
      if (appState.tab !== "discover" || s.detailHit) return;
      await runModrinthSearch(0);
      if (appState.tab !== "discover" || s.detailHit || s.query !== typedVal) return;
      const activeEl = document.activeElement;
      const wasFocused = activeEl && activeEl.id === "mr-query";
      const selStart = wasFocused ? activeEl.selectionStart : null;
      const selEnd = wasFocused ? activeEl.selectionEnd : null;
      appActions.render();
      if (wasFocused) {
        const nextInput = document.getElementById("mr-query");
        if (nextInput) {
          nextInput.focus();
          if (selStart !== null && selEnd !== null) {
            nextInput.setSelectionRange(selStart, selEnd);
          }
        }
      }
    }, 250);
  });

  document.getElementById("mr-target")?.addEventListener("change", async (e) => {
    s.targetId = e.target.value;
    s.versionFilterManual = false;
    s.loaderFilterManual = false;
    await runModrinthSearch(0);
    appActions.render();
  });

  document.getElementById("mr-sort")?.addEventListener("change", async (e) => {
    s.index = e.target.value;
    await runModrinthSearch(0);
    appActions.render();
  });

  document.getElementById("mr-limit")?.addEventListener("change", async (e) => {
    s.limit = Number(e.target.value) || 20;
    await runModrinthSearch(0);
    appActions.render();
  });

  document.querySelectorAll("[data-mr-page]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const page = Number(btn.dataset.mrPage);
      if (!page || page < 1) return;
      await runModrinthSearch((page - 1) * s.limit);
      appActions.render();
      const scroller = document.getElementById("content-scroll");
      if (scroller) scroller.scrollTop = 0;
    });
  });

  document.getElementById("mr-hide-installed")?.addEventListener("click", () => {
    s.hideInstalled = !s.hideInstalled;
    appActions.render();
  });

  document.querySelectorAll("[data-mr-acc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.mrAcc;
      s.openSections[key] = !s.openSections[key];
      appActions.render();
    });
  });

  document.getElementById("mr-ver-search")?.addEventListener("input", (e) => {
    s.versionSearch = e.target.value;
    appActions.render();
    const inp = document.getElementById("mr-ver-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });

  document.getElementById("mr-content-search")?.addEventListener("input", (e) => {
    s.contentQuery = e.target.value;
    appActions.render();
    const inp = document.getElementById("mr-content-search");
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });

  document.querySelectorAll("[data-mr-ver]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      s.selectedVersion = btn.dataset.mrVer;
      s.versionFilterManual = true;
      await runModrinthSearch(0);
      appActions.render();
    });
  });

  document.querySelectorAll("[data-mr-loader]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ld = btn.dataset.mrLoader;
      const cur = s.loaderFilterManual ? s.selectedLoader : "";
      s.selectedLoader = cur === ld ? "" : ld;
      s.loaderFilterManual = true;
      await runModrinthSearch(0);
      appActions.render();
    });
  });

  document.querySelectorAll("[data-mr-cat]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cat = btn.dataset.mrCat;
      const idx = s.selectedCategories.indexOf(cat);
      if (idx >= 0) s.selectedCategories.splice(idx, 1);
      else s.selectedCategories.push(cat);
      await runModrinthSearch(0);
      appActions.render();
    });
  });

  document.querySelectorAll("[data-mr-env]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const env = btn.dataset.mrEnv;
      const idx = s.selectedEnvs.indexOf(env);
      if (idx >= 0) s.selectedEnvs.splice(idx, 1);
      else s.selectedEnvs.push(env);
      await runModrinthSearch(0);
      appActions.render();
    });
  });

  document.getElementById("mr-clear-filters")?.addEventListener("click", async () => {
    s.selectedCategories = [];
    s.selectedEnvs = [];
    s.selectedVersion = "";
    s.selectedLoader = "";
    s.versionFilterManual = true;
    s.loaderFilterManual = true;
    s.contentQuery = "";
    s.versionSearch = "";
    await runModrinthSearch(0);
    appActions.render();
  });

  document.querySelectorAll("[data-mr-open]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openExternalUrl(btn.dataset.mrOpen);
    });
  });

  document.querySelectorAll("[data-mr-install]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      const pid = btn.dataset.mrInstall;
      const title = btn.dataset.mrTitle;
      const ptype = btn.dataset.mrType || s.projectType;
      const hit = (s.results?.hits || []).find((h) => h.projectId === pid);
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
        iconUrl: hit?.iconUrl || null,
        kind: ptype
      });
      try {
        if (ptype === "modpack") {
          const created = await invoke("install_modrinth_modpack", { projectId: pid });
          await appActions.refreshBootstrap();
          appState.store.activeInstanceId = created.id;
          appState.tab = "instance";
          appState.subtab = "mods";
          completeTask(taskId, {
            title: created.name,
            subtitle: t("taskModpackInstall"),
            iconUrl: hit?.iconUrl || created.customIconPath || null,
            loader: created.loader
          });
          appActions.render();
        } else if (ptype === "resourcepack" || ptype === "shader" || ptype === "datapack") {
          const targetId = s.targetId || appState.store.activeInstanceId;
          if (!targetId) throw new Error(t("needInstanceFirst"));
          await invoke("install_modrinth_pack", {
            instanceId: targetId,
            projectId: pid,
            projectType: ptype
          });
          completeTask(taskId, { title, subtitle: taskSubtitle, iconUrl: hit?.iconUrl || null });
          btn.classList.add("installed");
          btn.innerHTML = `${ICONS.check}<span>${t("installed")}</span>`;
        } else {
          const targetId = s.targetId || appState.store.activeInstanceId;
          if (!targetId) throw new Error(t("needInstanceFirst"));
          await invoke("install_modrinth_mod", {
            instanceId: targetId,
            projectId: pid,
            projectTitle: title
          });
          await appActions.refreshBootstrap();
          completeTask(taskId, { title, subtitle: taskSubtitle, iconUrl: hit?.iconUrl || null });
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
  });
}
