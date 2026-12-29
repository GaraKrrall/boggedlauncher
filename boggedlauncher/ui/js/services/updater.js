import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import { renderMarkdown } from "../markdown.js";
import { appState, appActions } from "../core/state.js";
import { t, esc, toast } from "../core/utils.js";
import { openModalSimple } from "../core/modal.js";

export const updaterState = {
  releases: [],
  updateInfo: null,
  updateProgress: null,
  downloading: false,
  readyToApply: false
};

export async function loadReleases() {
  try {
    updaterState.releases = await invoke("get_release_notes", { limit: 6 });
  } catch {
    updaterState.releases = [];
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
