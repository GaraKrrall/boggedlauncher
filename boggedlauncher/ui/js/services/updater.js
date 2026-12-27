import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import { renderMarkdown } from "../markdown.js";
import { state, appActions } from "../core/state.js";
import { t, esc, toast } from "../core/utils.js";
import { openModalSimple } from "../core/modal.js";

export async function loadReleases() {
  try {
    state.releases = await invoke("get_release_notes", { limit: 6 });
  } catch {
    state.releases = [];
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
    state.updateInfo = await invoke("check_updates");
    if (state.updateInfo.updateAvailable && state.updateInfo.release) {
      if (!state.updateReadyToApply) {
        openUpdatePopup(state.updateInfo, false);
      } else {
        openUpdatePopup(state.updateInfo, true);
      }
      if (!state.updateDownloading && !state.updateReadyToApply) {
        state.updateDownloading = true;
        invoke("download_update", { release: state.updateInfo.release })
          .then(() => {
            state.updateDownloading = false;
            state.updateReadyToApply = true;
            const st = document.getElementById("upd-popup-status");
            const btn = document.getElementById("btn-upd-popup-apply");
            if (st) st.textContent = t("updateDownloadedToast", { ver: state.updateInfo.latestVersion });
            if (btn) {
              btn.disabled = false;
              btn.textContent = t("restartToUpdate", { ver: state.updateInfo.latestVersion });
            } else {
              openUpdatePopup(state.updateInfo, true);
            }
            appActions.render();
          })
          .catch(() => {
            state.updateDownloading = false;
          });
      }
    } else if (showFeedback) {
      toast(t("upToDateToast"), "info");
    }
    if (state.tab === "settings" || state.tab === "home") appActions.render();
  } catch (err) {
    if (showFeedback) toast(String(err), "error");
  }
}
