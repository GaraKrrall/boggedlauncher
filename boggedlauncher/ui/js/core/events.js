import { invoke, listen } from "../api.js";
import { ICONS } from "../icons.js";
import { appState, runtimeState, activeInstance, appActions } from "./state.js";
import { updaterState, openChangelogModal } from "../services/updater.js";
import { startTask, updateTask, completeTask, failTask, closeTasksPopover } from "../services/tasks.js";
import { t, esc, toast, openExternalUrl } from "./utils.js";
import { closeModal } from "./modal.js";

const GECKO_ASCII = [
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⣀⡀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣠⣤⣤⣾⣿⣿⣿⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣾⣦⣠⣄⠀⠀⠀⢻⣿⣿⣿⣿⣿⡏⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣴⣿⣿⣟⠉⠀⠀⠀⠸⣿⣿⣿⣿⣿⡧⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠘⢿⣷⣄⠀⣠⣾⣿⣿⠛⠋⠉⠁⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠙⢿⣿⣿⣿⣿⣿⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣰⣿⣿⣿⣿⣿⣿⠀⠀⢠⡀⠀⠀⠀",
  "⠀⠀⠀⠀⡀⠀⠀⣀⠀⠀⢀⣠⣤⣄⡀⣰⣿⣿⣿⣿⣿⣿⣿⣦⣀⣸⣿⣿⠗⠀",
  "⠀⠀⣰⡏⠀⠀⠀⣻⣷⣾⠿⠿⠿⢿⣿⣿⣿⣿⣿⣿⣿⡟⠈⠙⠛⠋⠻⡧⠀⠀",
  "⠀⢰⣿⡇⠀⠀⠘⠛⠻⠿⠄⠀⠀⠀⣿⣿⣿⣿⣿⣿⣿⠁⠀⠀⠀⠀⠀⠀⠀⠀",
  "⠀⢸⣿⡇⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⣿⣿⣿⣿⣿⣿⣿⣷⣄⠀⠀⠀⠀⠀⠀⠀",
  "⠀⠈⣿⣷⡀⠀⠀⠀⠀⠀⠀⠀⣰⣿⣿⣿⣿⡿⠋⠀⠈⢻⣿⡆⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠹⣿⣿⣦⣀⠀⠀⣀⣴⣾⣿⣿⣿⣿⠟⠀⠀⠀⠀⢀⣻⣷⠀⠀⠀⠀⠀⠀",
  "⠀⠀⠀⠘⠿⣿⣿⣿⣿⣿⣿⣿⡿⠟⠉⠀⠀⠀⠀⠀⠈⠛⣿⣿⠛⠓⠀⠀⠀⠀",
  "⠀⠀⠀⠀⠀⠀⠈⠉⠉⠉⠉⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠘⠃⠀⠀⠀⠀⠀⠀"
].join("\n");

export function initResponsiveScale() {
  const apply = () => {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 780;
    const ratio = Math.min(w / 1280, h / 780);
    const scale = ratio >= 1
      ? Math.min(1.45, 1 + (ratio - 1) * 0.62)
      : Math.max(0.90, 1 - (1 - ratio) * 0.40);
    document.documentElement.style.setProperty("--ui-scale", scale.toFixed(3));
  };
  apply();
  window.addEventListener("resize", apply);
}

export function syncTitlebarRunningPill() {
  const pill = document.getElementById("titlebar-running-pill");
  const label = document.getElementById("titlebar-running-label");
  if (!pill || !label) return;

  const runningIds = Array.from(runtimeState.running || []);
  const launchingIds = Array.from(runtimeState.launching || []).filter((id) => !runtimeState.running.has(id));
  const progressIds = Object.keys(runtimeState.progress || {}).filter(
    (id) => !runtimeState.running.has(id) && !runtimeState.launching.has(id)
  );
  const activeIds = [...runningIds, ...launchingIds, ...progressIds];

  if (activeIds.length === 0) {
    pill.classList.remove("is-running", "is-launching");
    pill.dataset.instId = "";
    const txt = t("noRunningInstances");
    label.textContent = txt;
    pill.title = txt;
    return;
  }

  const primaryId = activeIds[0];
  const inst = appState.store?.instances?.find((i) => i.id === primaryId);
  const baseName = inst?.name || primaryId;
  const display = activeIds.length > 1 ? `${baseName} +${activeIds.length - 1}` : baseName;
  const isRunning = runningIds.length > 0;

  pill.classList.toggle("is-running", isRunning);
  pill.classList.toggle("is-launching", !isRunning);
  pill.dataset.instId = primaryId;
  label.textContent = display;
  pill.title = `${display} · ${isRunning ? t("running") : t("launching")}`;
}

export function initTitlebar() {
  const minBtn = document.getElementById("btn-win-min");
  const maxBtn = document.getElementById("btn-win-max");
  const closeBtn = document.getElementById("btn-win-close");
  const clBtn = document.getElementById("btn-win-changelog");
  const runPill = document.getElementById("titlebar-running-pill");
  minBtn.innerHTML = ICONS.min;
  maxBtn.innerHTML = ICONS.max;
  closeBtn.innerHTML = ICONS.close;
  if (clBtn) {
    clBtn.innerHTML = ICONS.changelog;
    clBtn.addEventListener("click", () => {
      closeTasksPopover();
      appActions.closeAccountMenu();
      openChangelogModal();
    });
  }
  if (runPill) {
    runPill.addEventListener("click", () => {
      const id = runPill.dataset.instId;
      if (!id) return;
      closeTasksPopover();
      appActions.closeAccountMenu();
      appActions.switchToInstance(id);
    });
  }
  minBtn.addEventListener("click", () => invoke("win_minimize").catch(() => { }));
  maxBtn.addEventListener("click", () => invoke("win_toggle_maximize").catch(() => { }));
  closeBtn.addEventListener("click", () => invoke("win_close").catch(() => { }));
}

export function updateProgressDom(p) {
  const fill = document.getElementById("play-progress-fill");
  const playLabel = document.getElementById("play-btn-label");
  const btn = document.getElementById("btn-play-inst");
  const pct = Math.min(100, Math.max(0, Math.round(p.percent || 0)));
  if (btn) {
    btn.classList.add("is-busy");
    btn.disabled = true;
  }
  if (fill) fill.style.width = `${pct}%`;
  if (playLabel) {
    const labelText = p.label ? p.label : t("preparing");
    playLabel.textContent = pct > 0 ? `${labelText} (${pct}%)` : labelText;
  }
}

export function appendLogLineDom(level, text) {
  const boxes = document.querySelectorAll(".js-live-log");
  boxes.forEach((box) => {
    const fLevel = box.dataset.filterLevel || "ALL";
    const fQuery = (box.dataset.filterQuery || "").toLowerCase();
    if (fLevel !== "ALL" && level !== fLevel) return;
    if (fQuery && !text.toLowerCase().includes(fQuery)) return;
    const div = document.createElement("div");
    div.className = `log-line ${level}`;
    div.textContent = text;
    box.appendChild(div);
    if (box.dataset.autoscroll !== "false") {
      box.scrollTop = box.scrollHeight;
    }
  });
  const counter = document.getElementById("log-line-count");
  const inst = activeInstance();
  if (counter && inst) {
    counter.textContent = `${(runtimeState.logs[inst.id] || []).length} ${t("lines")}`;
  }
}

export function syncSidebarInstanceState(instId) {
  const row = document.querySelector(`[data-select-inst="${CSS.escape(instId)}"]`);
  if (!row) return;
  const inst = appState.store?.instances?.find((i) => i.id === instId);
  if (!inst) return;
  const isRunning = runtimeState.running.has(instId);
  const isPrep = runtimeState.launching.has(instId) || (Boolean(runtimeState.progress[instId]) && !isRunning);
  const isStop = runtimeState.stopping.has(instId);
  const dot = row.querySelector(".status-dot");
  const txt = row.querySelector(".inst-status span:last-child");
  if (dot) dot.className = `status-dot ${isRunning ? "running" : isPrep || isStop ? "preparing" : inst.prepared ? "ready" : ""}`;
  if (txt) txt.textContent = isStop ? t("stopping") : isRunning ? t("running") : isPrep ? t("preparing") : inst.prepared ? t("ready") : t("needsPrepare");
}

export function syncPlayButtonDom(instId) {
  const inst = activeInstance();
  if (!inst || inst.id !== instId) return;
  const btn = document.getElementById("btn-play-inst");
  const label = document.getElementById("play-btn-label");
  const fill = document.getElementById("play-progress-fill");
  const icon = btn?.querySelector(".js-play-icon");
  if (!btn || !label) return;

  const isRunning = runtimeState.running.has(instId);
  const isStopping = runtimeState.stopping.has(instId);
  const isLaunching = runtimeState.launching.has(instId);
  const prog = runtimeState.progress[instId];

  btn.disabled = isStopping || (isLaunching && !isRunning);
  btn.classList.toggle("btn-danger", isRunning);
  btn.classList.toggle("btn-primary", !isRunning);
  btn.classList.toggle("is-busy", isLaunching || isStopping);

  if (isStopping) {
    label.textContent = t("stopping");
    if (icon) icon.innerHTML = `<span class="spinner"></span>`;
  } else if (isRunning) {
    label.textContent = t("stop");
    if (fill) fill.style.width = "0%";
    if (icon) icon.innerHTML = ICONS.stop;
  } else if (isLaunching || prog) {
    const pct = Math.min(100, Math.max(0, Math.round(prog?.percent || 0)));
    const labelText = prog?.label ? prog.label : t("launching");
    label.textContent = pct > 0 ? `${labelText} (${pct}%)` : labelText;
    if (fill) fill.style.width = `${pct}%`;
    if (icon) icon.innerHTML = `<span class="spinner"></span>`;
  } else {
    label.textContent = t("play");
    if (fill) fill.style.width = "0%";
    if (icon) icon.innerHTML = ICONS.play;
  }
}

export function showKernelPanic(code, message, source = "unknown") {
  if (document.getElementById("kpanic-screen")) return;
  const ver = appState.system?.appVersion || "1.0.0";
  const ts = new Date().toISOString();
  const report = `[${ts}] v${ver} | ${code} | ${source}\n${message}`;
  const overlay = document.createElement("div");
  overlay.id = "kpanic-screen";
  overlay.className = "kpanic-overlay";
  overlay.innerHTML = `
    <pre class="kpanic-art">${GECKO_ASCII}</pre>
    <div class="kpanic-title">${t("panicTitle")}</div>
    <div class="kpanic-sub">${t("panicSub")}</div>
    <div class="kpanic-err">${esc(message)}</div>
    <div class="kpanic-code">CODE: ${esc(code)} · SRC: ${esc(source)} · v${esc(ver)} · ${esc(ts)}</div>
    <div class="kpanic-actions">
      <button type="button" class="kpanic-btn" id="kp-reboot">${t("panicReboot")}</button>
      <button type="button" class="kpanic-btn" id="kp-copy">${t("panicCopy")}</button>
      <button type="button" class="kpanic-btn" id="kp-dismiss">${t("panicDismiss")}</button>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector("#kp-reboot")?.addEventListener("click", () => {
    invoke("trigger_restart").catch(() => window.location.reload());
  });
  overlay.querySelector("#kp-copy")?.addEventListener("click", () => {
    navigator.clipboard.writeText(report).catch(() => { });
  });
  overlay.querySelector("#kp-dismiss")?.addEventListener("click", () => {
    overlay.remove();
  });
}

export async function initListeners() {
  await listen("launch-progress", (e) => {
    const p = e.payload;
    if (!p?.instanceId) return;
    runtimeState.progress[p.instanceId] = p;
    const instObj = appState.store?.instances?.find((i) => i.id === p.instanceId);
    const launchTaskId = `launch-${p.instanceId}`;
    startTask({
      id: launchTaskId,
      title: instObj?.name || p.instanceId,
      subtitle: p.label || t("taskInstanceInstall"),
      iconUrl: instObj?.customIconPath || null,
      loader: instObj?.loader || null,
      kind: "download",
      progress: Math.round(p.percent || 0)
    });
    updateTask(launchTaskId, {
      subtitle: p.label || t("taskInstanceInstall"),
      progress: Math.round(p.percent || 0)
    });
    syncSidebarInstanceState(p.instanceId);
    syncTitlebarRunningPill();
    const inst = activeInstance();
    if (inst && inst.id === p.instanceId && appState.tab === "instance") {
      updateProgressDom(p);
      syncPlayButtonDom(p.instanceId);
    }
  });

  await listen("game-log", (e) => {
    const ev = e.payload;
    const formatted = `[${ev.timestamp}] [${ev.level}] ${ev.line}`;
    if (!runtimeState.logs[ev.instanceId]) runtimeState.logs[ev.instanceId] = [];
    runtimeState.logs[ev.instanceId].push(formatted);
    if (runtimeState.logs[ev.instanceId].length > 2500) {
      runtimeState.logs[ev.instanceId].splice(0, 500);
    }
    const inst = activeInstance();
    if (inst && inst.id === ev.instanceId && appState.tab === "instance") {
      appendLogLineDom(ev.level, formatted);
    }
  });

  await listen("instance-started", (e) => {
    const id = e.payload?.instanceId;
    if (!id) return;
    const hadProgress = Boolean(runtimeState.progress[id]);
    runtimeState.launching.delete(id);
    runtimeState.stopping.delete(id);
    runtimeState.running.add(id);
    delete runtimeState.progress[id];
    if (hadProgress) {
      const instObj = appState.store?.instances?.find((i) => i.id === id);
      completeTask(`launch-${id}`, {
        title: instObj?.name || id,
        subtitle: t("taskInstanceInstall"),
        iconUrl: instObj?.customIconPath || null,
        loader: instObj?.loader || null
      });
    }
    syncSidebarInstanceState(id);
    syncTitlebarRunningPill();
    if (activeInstance()?.id === id && appState.tab === "instance") {
      document.getElementById("live-progress-strip")?.classList.add("hidden");
      syncPlayButtonDom(id);
    }
  });

  await listen("instance-stopped", (e) => {
    const id = e.payload?.instanceId;
    if (!id) return;
    runtimeState.running.delete(id);
    runtimeState.launching.delete(id);
    runtimeState.stopping.delete(id);
    delete runtimeState.progress[id];
    syncSidebarInstanceState(id);
    syncTitlebarRunningPill();
    if (activeInstance()?.id === id && appState.tab === "instance") {
      document.getElementById("live-progress-strip")?.classList.add("hidden");
      syncPlayButtonDom(id);
    }
  });

  await listen("launch-error", (e) => {
    const id = e.payload?.instanceId;
    if (id) {
      failTask(`launch-${id}`);
      runtimeState.launching.delete(id);
      runtimeState.stopping.delete(id);
      delete runtimeState.progress[id];
      syncSidebarInstanceState(id);
      syncTitlebarRunningPill();
      if (activeInstance()?.id === id && appState.tab === "instance") {
        document.getElementById("live-progress-strip")?.classList.add("hidden");
        syncPlayButtonDom(id);
      }
    }
    toast(e.payload?.error || t("launchFailed"), "error");
  });

  await listen("update-progress", (e) => {
    updaterState.updateProgress = e.payload;
    const bar = document.getElementById("settings-update-bar");
    const wrap = document.getElementById("settings-update-wrap");
    if (bar && wrap) {
      wrap.classList.remove("hidden");
      bar.style.width = `${Math.round(e.payload?.percent || 0)}%`;
    }
  });

  await listen("kernel-panic", (e) => {
    const p = e.payload || {};
    showKernelPanic(p.code || "ERR_KERNEL_PANIC", p.message || "VFS: Unable to mount root fs on unknown-block(0,0)", p.source || "runtime");
  });

  let recentSyncErrors = [];
  window.addEventListener("error", (e) => {
    const msg = e.message || String(e.error || "Unknown script error");
    const src = `${e.filename || "ui"}:${e.lineno || 0}`;
    console.error("[UncaughtError]", src, msg, e.error);
    const now = Date.now();
    recentSyncErrors = recentSyncErrors.filter((ts) => now - ts < 2500);
    recentSyncErrors.push(now);
    const appEmpty = !document.getElementById("app")?.innerHTML.trim();
    if (appEmpty || recentSyncErrors.length >= 3) {
      showKernelPanic("ERR_UNCAUGHT_EXCEPTION", msg, src);
    } else {
      toast(msg.slice(0, 180), "error");
    }
  });

  window.addEventListener("unhandledrejection", (e) => {
    e.preventDefault();
    const raw = e.reason?.message || (typeof e.reason === "string" ? e.reason : String(e.reason || "Unexpected async error"));
    console.error("[UnhandledRejection]", e.reason);
    const clean = raw.replace(/\s+/g, " ").trim().slice(0, 200);
    toast(clean || "An unexpected error occurred.", "error");
  });

  window.addEventListener("click", (e) => {
    const extEl = e.target.closest("[data-ext-url]");
    if (extEl) {
      e.preventDefault();
      openExternalUrl(extEl.dataset.extUrl);
      return;
    }
    if (!e.target.closest(".account-zone")) {
      appActions.closeAccountMenu();
    }
    if (!e.target.closest("#tasks-popover") && !e.target.closest("#btn-rail-tasks")) {
      closeTasksPopover();
    }
    const ctx = document.querySelector(".context-menu");
    if (ctx && !e.target.closest(".context-menu") && !e.target.closest("[data-ctx-btn]")) {
      ctx.remove();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.altKey && e.shiftKey && (e.key.toLowerCase() === "k" || e.key === "F12")) {
      e.preventDefault();
      invoke("open_dev_console").catch(() => { });
      return;
    }
    if (e.key === "Escape") {
      if (!document.getElementById("modal-root")?.classList.contains("hidden")) {
        closeModal();
      } else {
        document.querySelector(".context-menu")?.remove();
        appActions.closeAccountMenu();
        closeTasksPopover();
      }
    }
  });
}
