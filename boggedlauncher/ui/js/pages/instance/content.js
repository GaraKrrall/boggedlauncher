import { invoke } from "../../api.js";
import { ICONS } from "../../icons.js";
import { appState, activeInstance, saveModMetaCache, appActions } from "../../core/state.js";
import { t, esc, fmtSize, toast, safeImgUrl } from "../../core/utils.js";
import { instanceState } from "./state.js";
import { discoverState } from "../discover/state.js";

let modIconFetchSeq = 0;
let packIconFetchSeq = 0;

export function cancelIconFetches() {
  modIconFetchSeq++;
  packIconFetchSeq++;
}

function packKindToMrType(kind) {
  if (kind === "shaderpack") return "shader";
  if (kind === "datapack") return "datapack";
  return "resourcepack";
}

function packKindLabel(kind) {
  if (kind === "shaderpack") return "Shader Pack";
  if (kind === "datapack") return "Datapack";
  return "Resource Pack";
}

export function getFilteredInstalledMods() {
  const ic = instanceState.ic;
  const q = (ic.query || "").trim().toLowerCase();
  const curInstId = activeInstance()?.id || "";
  const rows = instanceState.installedMods.filter((m) => {
    if (ic.filter === "enabled" && !m.enabled) return false;
    if (ic.filter === "disabled" && m.enabled) return false;
    if (q) {
      const meta = (m.projectId && appState.modMetaCache[m.projectId]) || appState.modMetaCache[`${curInstId}:${m.filename}`] || null;
      if (!`${meta?.title || ""} ${m.displayName} ${m.filename}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });
  if (ic.sort === "size") rows.sort((a, b) => (b.size || 0) - (a.size || 0));
  else if (ic.sort === "enabled") rows.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.displayName.localeCompare(b.displayName));
  else rows.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return rows;
}

export function getFilteredPacks() {
  const ic = instanceState.ic;
  const kindMap = { resourcepacks: "resourcepack", datapacks: "datapack", shaders: "shaderpack" };
  const activeKind = kindMap[appState.subtab] || ic.packTab || "all";
  const q = (ic.query || "").trim().toLowerCase();
  const curInstId = activeInstance()?.id || "";
  return instanceState.packs.filter((p) => {
    if (activeKind !== "all" && p.kind !== activeKind) return false;
    if (q) {
      const meta = appState.modMetaCache[`${curInstId}:pack:${p.kind}:${p.filename}`] || null;
      if (!`${meta?.title || ""} ${p.filename}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });
}

export function renderInstalledModsRows(shown, remaining) {
  if (shown.length === 0) {
    return `<div class="empty-state" style="padding:36px 16px;">${t("noModsHint")}</div>`;
  }
  const curInstId = activeInstance()?.id || "";
  return `
    <div class="ic-head">
      <span>${t("colProject")}</span>
      <span>${t("colVersion")}</span>
      <span style="text-align:right;">${t("colActions")}</span>
    </div>
    ${shown.map((m) => {
    const meta = (m.projectId && appState.modMetaCache[m.projectId]) || appState.modMetaCache[`${curInstId}:${m.filename}`] || null;
    const safeIcon = safeImgUrl(meta?.iconUrl);
    const iconHtml = safeIcon
      ? `<img src="${esc(safeIcon)}" alt="" loading="lazy">`
      : ICONS.puzzle;
    const titleText = meta?.title
      ? ((m.projectId && m.displayName === m.projectId) || !m.projectId ? meta.title : m.displayName)
      : m.displayName;
    const subText = (m.projectId || meta?.projectId) ? "Modrinth" : t("localFile");
    const pidResolved = m.projectId || meta?.projectId || "";
    return `
      <div class="ic-row ${m.enabled ? "" : "disabled"} ${pidResolved ? "is-clickable" : ""}" data-open-mod-pid="${esc(pidResolved)}" data-open-mod-name="${esc(titleText)}" data-open-mod-file="${esc(m.filename)}">
        <div class="ic-proj">
          <div class="ic-icon" data-mod-icon="${esc(m.projectId || "")}" data-mod-file="${esc(m.filename)}">${iconHtml}</div>
          <div style="min-width:0;">
            <div class="ic-title" data-mod-title="${esc(m.projectId || "")}" data-mod-file-title="${esc(m.filename)}">${esc(titleText)}</div>
            <div class="ic-sub" data-mod-file-sub="${esc(m.filename)}">${subText}</div>
          </div>
        </div>
        <div class="ic-ver">
          <div class="ic-ver-main">${fmtSize(m.size)}</div>
          <div class="ic-ver-file">${esc(m.filename)}</div>
        </div>
        <div class="ic-actions">
          <div class="switch ${m.enabled ? "on" : ""}" data-toggle-mod="${esc(m.filename)}"></div>
          <button type="button" class="icon-btn-sm" data-delete-mod="${esc(m.filename)}" title="${t("delete")}">${ICONS.trash}</button>
        </div>
      </div>
    `;
  }).join("")}
    ${remaining > 0 ? `<button type="button" class="ic-more-btn" id="ic-more-mods">${t("showMore", { n: remaining })}</button>` : ""}
  `;
}

export function renderPacksRows(shown, remaining) {
  if (shown.length === 0) {
    return `<div class="empty-state" style="padding:36px 16px;">${t("noPacks")}</div>`;
  }
  const curInstId = activeInstance()?.id || "";
  return `
    <div class="ic-head">
      <span>${t("colProject")}</span>
      <span>${t("colVersion")}</span>
      <span style="text-align:right;">${t("colActions")}</span>
    </div>
    ${shown.map((p) => {
    const packKey = `${p.kind}:${p.filename}`;
    const meta = appState.modMetaCache[`${curInstId}:pack:${packKey}`] || null;
    const safeIcon = safeImgUrl(meta?.iconUrl);
    const iconHtml = safeIcon
      ? `<img src="${esc(safeIcon)}" alt="" loading="lazy">`
      : (p.kind === "shaderpack" ? ICONS.sparkles : ICONS.box);
    const titleText = meta?.title || p.filename;
    const subText = meta?.projectId ? "Modrinth" : packKindLabel(p.kind);
    const pidResolved = meta?.projectId || "";
    return `
      <div class="ic-row ${pidResolved ? "is-clickable" : ""}" data-open-pack-pid="${esc(pidResolved)}" data-open-pack-kind="${esc(p.kind)}" data-open-pack-name="${esc(titleText)}" data-open-pack-key="${esc(packKey)}">
        <div class="ic-proj">
          <div class="ic-icon" data-pack-icon="${esc(packKey)}">${iconHtml}</div>
          <div style="min-width:0;">
            <div class="ic-title" data-pack-title="${esc(packKey)}">${esc(titleText)}</div>
            <div class="ic-sub" data-pack-sub="${esc(packKey)}">${subText}</div>
          </div>
        </div>
        <div class="ic-ver">
          <div class="ic-ver-main">${fmtSize(p.size)}</div>
          <div class="ic-ver-file">${esc(p.filename)}</div>
        </div>
        <div class="ic-actions"></div>
      </div>
    `;
  }).join("")}
    ${remaining > 0 ? `<button type="button" class="ic-more-btn" id="ic-more-packs">${t("showMore", { n: remaining })}</button>` : ""}
  `;
}

export function bindModRowActions(inst) {
  document.querySelectorAll("[data-toggle-mod]").forEach((sw) => {
    sw.addEventListener("click", async () => {
      try {
        await invoke("toggle_mod", { instanceId: inst.id, filename: sw.dataset.toggleMod });
        await appActions.loadActiveInstanceDetails();
        appActions.render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.querySelectorAll("[data-delete-mod]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await invoke("delete_mod", { instanceId: inst.id, filename: btn.dataset.deleteMod });
        await appActions.loadActiveInstanceDetails();
        appActions.render();
      } catch (err) {
        toast(String(err), "error");
      }
    });
  });

  document.getElementById("ic-more-mods")?.addEventListener("click", () => {
    instanceState.ic.visibleCount += 100;
    const box = document.getElementById("ic-table-body");
    if (box) {
      const rows = getFilteredInstalledMods();
      const shown = rows.slice(0, instanceState.ic.visibleCount);
      box.innerHTML = renderInstalledModsRows(shown, Math.max(0, rows.length - shown.length));
      bindModRowActions(inst);
    }
  });

  document.querySelectorAll("[data-open-mod-pid]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("[data-toggle-mod]") || e.target.closest("[data-delete-mod]")) return;
      const fname = row.dataset.openModFile;
      const instId = inst?.id || activeInstance()?.id || "";
      const pid = row.dataset.openModPid || appState.modMetaCache[`${instId}:${fname}`]?.projectId || "";
      if (!pid) return;
      const meta = appState.modMetaCache[pid] || {};
      discoverState.targetId = instId;
      discoverState.projectType = "mod";
      appState.tab = "discover";
      appActions.openProjectDetail({
        projectId: pid,
        slug: pid,
        title: meta.title || row.dataset.openModName || pid,
        description: "",
        author: "",
        downloads: 0,
        follows: 0,
        iconUrl: meta.iconUrl || null,
        categories: [],
        versions: [],
        projectType: "mod"
      }, "instance");
    });
  });

  if (appState.subtab === "mods") {
    fetchInstalledModIcons();
  }
}

export function bindPackRowActions(inst) {
  document.getElementById("ic-more-packs")?.addEventListener("click", () => {
    instanceState.ic.visibleCount += 100;
    const box = document.getElementById("ic-pack-body");
    if (box) {
      const rows = getFilteredPacks();
      const shown = rows.slice(0, instanceState.ic.visibleCount);
      box.innerHTML = renderPacksRows(shown, Math.max(0, rows.length - shown.length));
      bindPackRowActions(inst);
    }
  });

  document.querySelectorAll("[data-open-pack-key]").forEach((row) => {
    row.addEventListener("click", () => {
      const packKey = row.dataset.openPackKey;
      const kind = row.dataset.openPackKind || "resourcepack";
      const instId = inst?.id || activeInstance()?.id || "";
      const cached = appState.modMetaCache[`${instId}:pack:${packKey}`] || {};
      const pid = row.dataset.openPackPid || cached.projectId || "";
      if (!pid) return;
      const meta = appState.modMetaCache[pid] || cached || {};
      const mrType = packKindToMrType(kind);
      discoverState.targetId = instId;
      discoverState.projectType = mrType;
      appState.tab = "discover";
      appActions.openProjectDetail({
        projectId: pid,
        slug: pid,
        title: meta.title || row.dataset.openPackName || pid,
        description: "",
        author: "",
        downloads: 0,
        follows: 0,
        iconUrl: meta.iconUrl || null,
        categories: [],
        versions: [],
        projectType: mrType
      }, "instance");
    });
  });

  if (appState.subtab === "resourcepacks" || appState.subtab === "datapacks" || appState.subtab === "shaders" || appState.subtab === "packs") {
    fetchInstalledPackIcons();
  }
}

async function batchResolveModrinthHashes(hashes) {
  const promises = [];
  for (let i = 0; i < hashes.length; i += 100) {
    const chunk = hashes.slice(i, i + 100);
    promises.push(
      fetch("https://api.modrinth.com/v2/version_files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hashes: chunk, algorithm: "sha1" })
      }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
    );
  }
  return Promise.all(promises);
}

async function batchFetchModrinthProjects(projectIds) {
  const promises = [];
  for (let i = 0; i < projectIds.length; i += 100) {
    const chunk = projectIds.slice(i, i + 100);
    const url = `https://api.modrinth.com/v2/projects?ids=${encodeURIComponent(JSON.stringify(chunk))}`;
    promises.push(fetch(url).then((r) => (r.ok ? r.json() : [])).catch(() => []));
  }
  return Promise.all(promises);
}

export async function fetchInstalledModIcons() {
  const inst = activeInstance();
  if (!inst || instanceState.installedMods.length === 0) return;
  const instId = inst.id;
  const mySeq = ++modIconFetchSeq;

  const projectIds = [];
  const seenPid = new Set();
  const missingFiles = [];

  for (const m of instanceState.installedMods) {
    if (m.projectId && !appState.modMetaCache[m.projectId] && !seenPid.has(m.projectId)) {
      seenPid.add(m.projectId);
      projectIds.push(m.projectId);
    } else if (!m.projectId && !appState.modMetaCache[`${instId}:${m.filename}`]) {
      missingFiles.push(m.filename);
    }
  }

  if (projectIds.length === 0 && missingFiles.length === 0) return;
  try {
    const hashToFile = {};
    const fileToPid = {};
    if (missingFiles.length > 0) {
      const shaMap = await invoke("get_mod_sha1_map", { instanceId: instId }).catch((err) => {
        console.warn("get_mod_sha1_map unavailable:", err);
        return {};
      });
      if (mySeq !== modIconFetchSeq || activeInstance()?.id !== instId) return;
      const hashes = [];
      for (const fname of missingFiles) {
        const h = shaMap[fname];
        if (h) {
          hashToFile[h] = hashToFile[h] || [];
          hashToFile[h].push(fname);
          hashes.push(h);
        }
      }
      const maps = await batchResolveModrinthHashes(hashes);
      if (mySeq !== modIconFetchSeq || activeInstance()?.id !== instId) return;
      for (const map of maps) {
        for (const [hash, ver] of Object.entries(map || {})) {
          const pid = ver?.project_id;
          if (!pid) continue;
          if (!seenPid.has(pid) && !appState.modMetaCache[pid]) {
            seenPid.add(pid);
            projectIds.push(pid);
          }
          for (const fname of hashToFile[hash] || []) {
            fileToPid[fname] = pid;
          }
        }
      }
      for (const fname of missingFiles) {
        if (!fileToPid[fname]) {
          appState.modMetaCache[`${instId}:${fname}`] = { miss: true };
        }
      }
    }

    const projGroups = await batchFetchModrinthProjects(projectIds);
    if (mySeq !== modIconFetchSeq || activeInstance()?.id !== instId) return;

    const iconByPid = new Map();
    const titleByPid = new Map();
    document.querySelectorAll("[data-mod-icon]").forEach((el) => {
      const k = el.dataset.modIcon;
      if (!k) return;
      if (!iconByPid.has(k)) iconByPid.set(k, []);
      iconByPid.get(k).push(el);
    });
    document.querySelectorAll("[data-mod-title]").forEach((el) => {
      const k = el.dataset.modTitle;
      if (!k) return;
      if (!titleByPid.has(k)) titleByPid.set(k, []);
      titleByPid.get(k).push(el);
    });

    for (const items of projGroups) {
      if (!Array.isArray(items)) continue;
      for (const proj of items) {
        if (!proj?.id || proj.id === "__proto__" || proj.id === "constructor" || proj.id === "prototype") continue;
        const safeIcon = safeImgUrl(proj.icon_url);
        appState.modMetaCache[proj.id] = {
          projectId: proj.id,
          iconUrl: safeIcon,
          title: proj.title || ""
        };
        if (safeIcon && iconByPid.has(proj.id)) {
          const imgHtml = `<img src="${esc(safeIcon)}" alt="" loading="lazy">`;
          for (const el of iconByPid.get(proj.id)) el.innerHTML = imgHtml;
        }
        if (proj.title && titleByPid.has(proj.id)) {
          for (const el of titleByPid.get(proj.id)) {
            if (el.textContent === proj.id) el.textContent = proj.title;
          }
        }
      }
    }

    if (mySeq !== modIconFetchSeq || activeInstance()?.id !== instId) return;
    const fileEntries = Object.entries(fileToPid);
    if (fileEntries.length > 0) {
      const iconByFile = new Map();
      const titleByFile = new Map();
      const subByFile = new Map();
      const rowByFile = new Map();
      document.querySelectorAll("[data-mod-file]").forEach((el) => iconByFile.set(el.dataset.modFile, el));
      document.querySelectorAll("[data-mod-file-title]").forEach((el) => titleByFile.set(el.dataset.modFileTitle, el));
      document.querySelectorAll("[data-mod-file-sub]").forEach((el) => subByFile.set(el.dataset.modFileSub, el));
      document.querySelectorAll("[data-open-mod-file]").forEach((el) => rowByFile.set(el.dataset.openModFile, el));

      for (const [fname, pid] of fileEntries) {
        const meta = appState.modMetaCache[pid];
        if (!meta) continue;
        appState.modMetaCache[`${instId}:${fname}`] = meta;
        const iconEl = iconByFile.get(fname);
        const safeIcon = safeImgUrl(meta.iconUrl);
        if (safeIcon && iconEl) iconEl.innerHTML = `<img src="${esc(safeIcon)}" alt="" loading="lazy">`;
        const titleEl = titleByFile.get(fname);
        if (meta.title && titleEl) titleEl.textContent = meta.title;
        const subEl = subByFile.get(fname);
        if (subEl) subEl.textContent = "Modrinth";
        const rowEl = rowByFile.get(fname);
        if (rowEl) {
          rowEl.dataset.openModPid = pid;
          if (meta.title) rowEl.dataset.openModName = meta.title;
          rowEl.classList.add("is-clickable");
        }
      }
    }
    saveModMetaCache();
  } catch {
  }
}

export async function fetchInstalledPackIcons() {
  const inst = activeInstance();
  if (!inst || instanceState.packs.length === 0) return;
  const instId = inst.id;
  const mySeq = ++packIconFetchSeq;

  const missingKeys = [];
  for (const p of instanceState.packs) {
    const packKey = `${p.kind}:${p.filename}`;
    if (!appState.modMetaCache[`${instId}:pack:${packKey}`]) {
      missingKeys.push(packKey);
    }
  }
  if (missingKeys.length === 0) return;

  try {
    const shaMap = await invoke("get_pack_sha1_map", { instanceId: instId }).catch((err) => {
      console.warn("get_pack_sha1_map unavailable:", err);
      return {};
    });
    if (mySeq !== packIconFetchSeq || activeInstance()?.id !== instId) return;

    const hashToKeys = {};
    const hashes = [];
    for (const packKey of missingKeys) {
      const h = shaMap[packKey];
      if (h) {
        hashToKeys[h] = hashToKeys[h] || [];
        hashToKeys[h].push(packKey);
        hashes.push(h);
      }
    }

    const projectIds = [];
    const seenPid = new Set();
    const keyToPid = {};

    if (hashes.length > 0) {
      const maps = await batchResolveModrinthHashes(hashes);
      if (mySeq !== packIconFetchSeq || activeInstance()?.id !== instId) return;
      for (const map of maps) {
        for (const [hash, ver] of Object.entries(map || {})) {
          const pid = ver?.project_id;
          if (!pid) continue;
          if (!seenPid.has(pid) && !appState.modMetaCache[pid]) {
            seenPid.add(pid);
            projectIds.push(pid);
          }
          for (const packKey of hashToKeys[hash] || []) {
            keyToPid[packKey] = pid;
          }
        }
      }
    }

    for (const packKey of missingKeys) {
      if (!keyToPid[packKey]) {
        appState.modMetaCache[`${instId}:pack:${packKey}`] = { miss: true };
      }
    }

    if (projectIds.length > 0) {
      const projGroups = await batchFetchModrinthProjects(projectIds);
      if (mySeq !== packIconFetchSeq || activeInstance()?.id !== instId) return;
      for (const items of projGroups) {
        if (!Array.isArray(items)) continue;
        for (const proj of items) {
          if (!proj?.id || proj.id === "__proto__" || proj.id === "constructor" || proj.id === "prototype") continue;
          appState.modMetaCache[proj.id] = {
            projectId: proj.id,
            iconUrl: safeImgUrl(proj.icon_url),
            title: proj.title || ""
          };
        }
      }
    }

    if (mySeq !== packIconFetchSeq || activeInstance()?.id !== instId) return;
    const packEntries = Object.entries(keyToPid);
    if (packEntries.length > 0) {
      const iconByKey = new Map();
      const titleByKey = new Map();
      const subByKey = new Map();
      const rowByKey = new Map();
      document.querySelectorAll("[data-pack-icon]").forEach((el) => iconByKey.set(el.dataset.packIcon, el));
      document.querySelectorAll("[data-pack-title]").forEach((el) => titleByKey.set(el.dataset.packTitle, el));
      document.querySelectorAll("[data-pack-sub]").forEach((el) => subByKey.set(el.dataset.packSub, el));
      document.querySelectorAll("[data-open-pack-key]").forEach((el) => rowByKey.set(el.dataset.openPackKey, el));

      for (const [packKey, pid] of packEntries) {
        const meta = appState.modMetaCache[pid];
        if (!meta) continue;
        appState.modMetaCache[`${instId}:pack:${packKey}`] = meta;
        const iconEl = iconByKey.get(packKey);
        const safeIcon = safeImgUrl(meta.iconUrl);
        if (safeIcon && iconEl) iconEl.innerHTML = `<img src="${esc(safeIcon)}" alt="" loading="lazy">`;
        const titleEl = titleByKey.get(packKey);
        if (meta.title && titleEl) titleEl.textContent = meta.title;
        const subEl = subByKey.get(packKey);
        if (subEl) subEl.textContent = "Modrinth";
        const rowEl = rowByKey.get(packKey);
        if (rowEl) {
          rowEl.dataset.openPackPid = pid;
          if (meta.title) rowEl.dataset.openPackName = meta.title;
          rowEl.classList.add("is-clickable");
        }
      }
    }
    saveModMetaCache();
  } catch {
  }
}
