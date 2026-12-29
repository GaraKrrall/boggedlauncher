import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import { appState, appActions } from "../core/state.js";
import { t, esc, safeImgUrl } from "../core/utils.js";
import { openModalSimple } from "../core/modal.js";

export const screenshotsState = {
  items: [],
  loaded: false,
  filter: { query: "", sort: "date", group: "date", collapsed: {} }
};

export async function ensureScreenshotsLoaded() {
  if (screenshotsState.loaded) return;
  screenshotsState.items = await invoke("list_all_screenshots").catch(() => []);
  screenshotsState.loaded = true;
}

export function renderScreenshotsPage() {
  const f = screenshotsState.filter;
  const q = (f.query || "").trim().toLowerCase();
  const locale = appState.settings?.language === "en" ? "en-US" : "tr-TR";
  const all = screenshotsState.items || [];

  const filtered = all.filter((s) => {
    if (!q) return true;
    return `${s.filename} ${s.instanceName}`.toLowerCase().includes(q);
  });

  if (f.sort === "name") filtered.sort((a, b) => a.filename.localeCompare(b.filename));
  else filtered.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  const now = new Date();
  const groups = new Map();
  for (const s of filtered) {
    let label = "";
    if (f.group === "instance") {
      label = s.instanceName || "Unknown";
    } else {
      const d = new Date((s.createdAt || 0) * 1000);
      if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
        label = t("thisMonth");
      } else {
        label = d.toLocaleDateString(locale, { month: "long", year: "numeric" });
      }
    }
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(s);
  }

  return `
    <div class="screenshots-page">
      <div class="ss-header">
        <h1 class="ss-title">${t("screenshotsTitle")}</h1>
        <button type="button" id="ss-refresh" class="icon-square-btn" style="height:36px;width:36px;" title="${t("refresh")}">${ICONS.sync}</button>
      </div>

      <div class="ss-controls">
        <div class="home-search-wrap">
          ${ICONS.search}
          <input id="ss-search" class="home-search-input" placeholder="${esc(t("searchNScreenshots", { n: all.length }))}" value="${esc(f.query)}">
        </div>
        <select id="ss-sort" class="select" style="height:40px;">
          <option value="date" ${f.sort === "date" ? "selected" : ""}>${t("sortDateTaken")}</option>
          <option value="name" ${f.sort === "name" ? "selected" : ""}>${t("sortName")}</option>
        </select>
        <select id="ss-group" class="select" style="height:40px;">
          <option value="date" ${f.group === "date" ? "selected" : ""}>${t("groupByDate")}</option>
          <option value="instance" ${f.group === "instance" ? "selected" : ""}>${t("groupByInstance")}</option>
        </select>
      </div>

      ${!screenshotsState.loaded
      ? `<div class="mr-empty">${t("loadingProject")}</div>`
      : filtered.length === 0
        ? `<div class="mr-empty">${t("noScreenshotsAll")}</div>`
        : Array.from(groups.entries()).map(([label, items]) => {
          const collapsed = Boolean(f.collapsed[label]);
          return `
                <div class="ss-group">
                  <button type="button" class="ss-group-head" data-ss-toggle="${esc(label)}">
                    ${collapsed ? ICONS.chevronRight : ICONS.chevronUp}
                    <span>${esc(label)}</span>
                    <span class="ss-count">${items.length}</span>
                  </button>
                  ${collapsed ? "" : `
                    <div class="ss-grid">
                      ${items.map((s) => {
          const safeUrl = safeImgUrl(s.dataUrl);
          if (!safeUrl) return "";
          return `
                        <button type="button" class="ss-card" data-ss-open="${esc(safeUrl)}" data-ss-name="${esc(s.filename)} · ${esc(s.instanceName)}">
                          <img src="${esc(safeUrl)}" alt="${esc(s.filename)}" loading="lazy">
                        </button>
                      `;
        }).join("")}
                    </div>
                  `}
                </div>
              `;
        }).join("")}
    </div>
  `;
}

export function bindScreenshotsEvents() {
  document.getElementById("ss-refresh")?.addEventListener("click", () => {
    screenshotsState.loaded = false;
    appActions.render();
    invoke("list_all_screenshots")
      .then((items) => { screenshotsState.items = items || []; screenshotsState.loaded = true; if (appState.tab === "screenshots") appActions.render(); })
      .catch(() => { screenshotsState.loaded = true; if (appState.tab === "screenshots") appActions.render(); });
  });

  document.getElementById("ss-search")?.addEventListener("input", (e) => {
    screenshotsState.filter.query = e.target.value;
    appActions.render();
    const inp = document.getElementById("ss-search");
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  });

  document.getElementById("ss-sort")?.addEventListener("change", (e) => {
    screenshotsState.filter.sort = e.target.value;
    appActions.render();
  });

  document.getElementById("ss-group")?.addEventListener("change", (e) => {
    screenshotsState.filter.group = e.target.value;
    appActions.render();
  });

  document.querySelectorAll("[data-ss-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lbl = btn.dataset.ssToggle;
      screenshotsState.filter.collapsed[lbl] = !screenshotsState.filter.collapsed[lbl];
      appActions.render();
    });
  });

  document.querySelectorAll("[data-ss-open]").forEach((el) => {
    el.addEventListener("click", () => {
      openModalSimple(`
        <div style="padding:16px;">
          <div class="card-head">
            <span class="card-title">${esc(el.dataset.ssName)}</span>
            <button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button>
          </div>
          <img src="${esc(el.dataset.ssOpen)}" style="width:100%;border-radius:10px;display:block;">
        </div>
      `, 900);
    });
  });
}
