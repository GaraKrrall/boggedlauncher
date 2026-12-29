import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import { renderMarkdown } from "../markdown.js";
import { appState, appActions } from "../core/state.js";
import { t, esc, fmtDate, toast, openExternalUrl } from "../core/utils.js";
import { openModalSimple } from "../core/modal.js";

export const updaterState = {
  releases: [],
  updateInfo: null,
  updateProgress: null,
  downloading: false,
  readyToApply: false
};

export async function loadReleases(limit = 10) {
  try {
    updaterState.releases = await invoke("get_release_notes", { limit });
  } catch {
    updaterState.releases = [];
  }
}

export async function openChangelogModal() {
  const repoClean = String(appState.settings?.githubRepo || "GaraKrrall/boggedlauncher").trim();
  const releasesUrl = /^[\w.-]+\/[\w.-]+$/.test(repoClean)
    ? `https://github.com/${repoClean}/releases`
    : "https://github.com/GaraKrrall/boggedlauncher/releases";

  const renderBody = (loading) => {
    if (loading) {
      return `<div class="cl-empty"><span class="spinner"></span><span>${esc(t("changelogLoading"))}</span></div>`;
    }
    const list = updaterState.releases || [];
    if (list.length === 0) {
      return `<div class="cl-empty">${esc(t("changelogEmpty"))}</div>`;
    }
    return list.map((rel, idx) => `
      <article class="cl-entry">
        <div class="cl-entry-head">
          <div class="cl-entry-title-row">
            <span class="cl-ver-pill">${esc(rel.tagName || rel.name || "")}</span>
            ${idx === 0 ? `<span class="chip green" style="padding:2px 8px;font-size:10.5px;">${esc(t("changelogLatestBadge"))}</span>` : ""}
            ${rel.name && rel.name !== rel.tagName ? `<span class="cl-entry-name">${esc(rel.name)}</span>` : ""}
          </div>
          <span class="cl-entry-date">${esc(fmtDate(rel.publishedAt))}</span>
        </div>
        <div class="cl-entry-body patch-md">
          ${rel.body ? renderMarkdown(rel.body) : `<p class="md-p">${esc(t("changelogEmpty"))}</p>`}
        </div>
      </article>
    `).join("");
  };

  const draw = (loading) => {
    openModalSimple(`
      <div class="cl-modal">
        <div class="cl-head">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <span class="cl-head-icon">${ICONS.changelog}</span>
            <div style="min-width:0;">
              <div class="cl-title">${esc(t("changelogTitle"))}</div>
              <div class="card-sub">${esc(t("changelogSub"))}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <button type="button" class="btn" id="btn-cl-github" style="height:32px;padding:0 11px;font-size:12px;">${ICONS.externalLink}<span>${esc(t("changelogViewGithub"))}</span></button>
            <button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button>
          </div>
        </div>
        <div class="cl-list">${renderBody(loading)}</div>
      </div>
    `, 700);
    document.getElementById("btn-cl-github")?.addEventListener("click", () => {
      openExternalUrl(releasesUrl);
    });
  };

  if (!updaterState.releases || updaterState.releases.length === 0) {
    draw(true);
    await loadReleases(10);
    if (!document.getElementById("modal-root")?.classList.contains("hidden")) {
      draw(false);
    }
  } else {
    draw(false);
  }
}

export function openUpdatePopup(info, ready = false) {
  if (!info?.updateAvailable) return;
  const rel = info.release;
  openModalSimple(`
    <div style="padding:22px;">
      <div class="card-head" style="margin-bottom:10px;">
        <span class="card-title" style="font-size:18px;font-weight:800;">${esc(t("updateReady"))}: v${esc(info.latestVersion)}</span>
        <button type="button" class="icon-btn-sm" id="modal-close-btn">${ICONS.close}</button>
      </div>
      <div class="card-sub" style="margin-bottom:12px;">v${esc(info.currentVersion)} -> v${esc(info.latestVersion)}</div>
      ${rel?.body ? `<div class="log-box" style="height:180px;margin-bottom:14px;white-space:normal;font-family:var(--font);">${renderMarkdown(rel.body)}</div>` : ""}
      <div id="upd-popup-status" class="card-sub" style="margin-bottom:14px;">
        ${ready ? esc(t("updateDownloadedToast", { ver: info.latestVersion })) : esc(t("updatingToast"))}
      </div>
      <div class="toolbar" style="justify-content:flex-end;">
        <button type="button" class="btn" id="modal-cancel-btn">${esc(t("notNow"))}</button>
        <button type="button" class="btn btn-primary" id="btn-upd-popup-apply" ${ready ? "" : "disabled"}>
          ${ready ? esc(t("restartToUpdate", { ver: info.latestVersion })) : esc(t("downloading"))}
        </button>
      </div>
    </div>
  `, 520);
  document.getElementById("btn-upd-popup-apply")?.addEventListener("click", async () => {
    try {
      await invoke("apply_pending_update", { restart: true });
    } catch (err) {
      toast(String(err), "error");
    }
  });
}

export async function runUpdateCheck(showFeedback = false) {
  try {
    updaterState.updateInfo = await invoke("check_updates");
    if (updaterState.updateInfo.updateAvailable && updaterState.updateInfo.release) {
      openUpdatePopup(updaterState.updateInfo, updaterState.readyToApply);
      if (!updaterState.downloading && !updaterState.readyToApply) {
        updaterState.downloading = true;
        invoke("download_update", { release: updaterState.updateInfo.release })
          .then(() => {
            updaterState.downloading = false;
            updaterState.readyToApply = true;
            const st = document.getElementById("upd-popup-status");
            const btn = document.getElementById("btn-upd-popup-apply");
            if (st) st.textContent = t("updateDownloadedToast", { ver: updaterState.updateInfo.latestVersion });
            if (btn) {
              btn.disabled = false;
              btn.textContent = t("restartToUpdate", { ver: updaterState.updateInfo.latestVersion });
            } else {
              openUpdatePopup(updaterState.updateInfo, true);
            }
            appActions.render();
          })
          .catch(() => {
            updaterState.downloading = false;
          });
      }
    } else if (showFeedback) {
      toast(t("upToDateToast"), "info");
    }
    if (appState.tab === "settings" || appState.tab === "home") appActions.render();
  } catch (err) {
    if (showFeedback) toast(String(err), "error");
  }
}
