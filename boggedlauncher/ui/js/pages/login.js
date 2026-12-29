import { invoke } from "../api.js";
import { ICONS } from "../icons.js";
import { state, appActions } from "../core/state.js";
import { t, esc, toast, safeCopy, openExternalUrl } from "../core/utils.js";

export function renderLoginView() {
  let inner = "";
  if (state.loginMode === "ms-device" && state.deviceCode) {
    inner = `
      <div class="device-code-box">
        <div class="login-eyebrow">${esc(state.deviceCode.verificationUri)}</div>
        <div class="device-code">${esc(state.deviceCode.userCode)}</div>
        <div class="login-actions" style="justify-content:center;">
          <button id="btn-copy-code" class="btn btn-primary">${ICONS.copy}<span>${t("copyCode")}</span></button>
          <button id="btn-open-ms-uri" class="btn">${ICONS.share}<span>${t("openInBrowser")}</span></button>
        </div>
        <div style="margin-top:12px;font-size:12px;color:var(--text-muted);">${t("waitingBrowser")}</div>
      </div>
      <div style="margin-top:16px;text-align:center;">
        <button id="btn-cancel-ms" class="btn-text-muted">${t("cancel")}</button>
      </div>
    `;
  } else {
    inner = `
      <div class="login-actions">
        <button id="btn-login-ms" class="btn-ms">${ICONS.microsoft}<span>${t("signInMs")}</span></button>
        <button id="btn-login-close" class="btn-text-muted">${t("notNow")}</button>
      </div>
    `;
  }

  return `
    <div class="login-screen">
      <div class="login-card">
        <div class="login-brand">
          <img src="assets/bogged-logo-dark.png" alt="Bogged Studios">
        </div>
        <div class="login-eyebrow">Bogged Launcher</div>
        <h1 class="login-title">${t("signInTitle")}</h1>
        <p class="login-desc">${t("signInSub")}</p>
        ${inner}
      </div>
    </div>
  `;
}

export function bindLoginEvents() {
  document.getElementById("btn-login-ms")?.addEventListener("click", async () => {
    try {
      const dc = await invoke("start_ms_login");
      state.deviceCode = dc;
      state.loginMode = "ms-device";
      appActions.render();
      try {
        const acc = await invoke("poll_ms_login", {
          deviceCode: dc.deviceCode,
          interval: dc.interval,
          expiresIn: dc.expiresIn
        });
        await appActions.refreshBootstrap();
        state.showLogin = false;
        state.loginMode = "main";
        state.deviceCode = null;
        toast(t("signedInAs", { name: acc.username }), "success");
        appActions.render();
      } catch (pollErr) {
        if (state.loginMode === "ms-device") {
          toast(String(pollErr), "error");
          state.loginMode = "main";
          state.deviceCode = null;
          appActions.render();
        }
      }
    } catch (err) {
      toast(String(err), "error");
    }
  });

  document.getElementById("btn-copy-code")?.addEventListener("click", () => {
    if (state.deviceCode) {
      safeCopy(state.deviceCode.userCode, t("codeCopied"));
    }
  });

  document.getElementById("btn-open-ms-uri")?.addEventListener("click", () => {
    if (state.deviceCode) {
      openExternalUrl(state.deviceCode.verificationUri);
    }
  });

  document.getElementById("btn-cancel-ms")?.addEventListener("click", () => {
    invoke("cancel_ms_login").catch(() => { });
    state.loginMode = "main";
    state.deviceCode = null;
    appActions.render();
  });

  document.getElementById("btn-login-close")?.addEventListener("click", () => {
    state.showLogin = false;
    state.loginMode = "main";
    appActions.render();
  });
}
