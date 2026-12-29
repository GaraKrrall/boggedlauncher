import { ICONS, loaderIcon } from "../icons.js";
import { appState } from "../core/state.js";
import { t, esc, safeImgUrl } from "../core/utils.js";

const STORAGE_KEY = "bogged.tasks.v1";
const MAX_HISTORY = 60;

function loadStoredTasks() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && item.id && item.title && item.status === "complete")
      .slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
}

function saveStoredTasks(tasks) {
  try {
    const completed = tasks.filter((item) => item.status === "complete").slice(0, MAX_HISTORY);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(completed));
  } catch {
    // ignore storage quota errors
  }
}

export const tasksState = {
  open: false,
  completeCollapsed: false,
  unreadCount: 0,
  tasks: loadStoredTasks()
};

let completeFlashTimer = null;

function fmtTaskAgo(ts) {
  if (!ts) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  const isTr = appState.settings?.language === "tr";
  if (diffSec < 45) return isTr ? "Az önce" : "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return isTr ? `${mins} dk önce` : `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return isTr ? `${hrs} sa önce` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return isTr ? `${days}g önce` : `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (days < 90) return isTr ? `${weeks}h önce` : `${weeks}w ago`;
  const months = Math.max(1, Math.floor(days / 30));
  if (months < 12) return isTr ? `${months}ay önce` : `${months}mo ago`;
  const years = Math.floor(months / 12);
  return isTr ? `${years}y önce` : `${years}y ago`;
}

function taskIconHtml(task) {
  const safeIcon = safeImgUrl(task.iconUrl, true);
  if (safeIcon) {
    return `<img src="${esc(safeIcon)}" alt="" loading="lazy">`;
  }
  if (task.loader) {
    return loaderIcon(task.loader);
  }
  switch (task.kind) {
    case "modpack":
    case "import":
      return ICONS.box;
    case "export":
      return ICONS.share;
    case "shader":
      return ICONS.sparkles;
    case "resourcepack":
      return ICONS.palette;
    case "datapack":
      return ICONS.layers;
    case "download":
      return ICONS.download;
    default:
      return ICONS.puzzle;
  }
}

export function getActiveTasksCount() {
  return tasksState.tasks.filter((item) => item.status === "running").length;
}

export function syncTasksRailButton(justCompleted = false) {
  const btn = document.getElementById("btn-rail-tasks");
  if (!btn) return;
  const activeCount = getActiveTasksCount();
  btn.classList.toggle("active", tasksState.open);
  btn.classList.toggle("tasks-running", activeCount > 0);

  let badge = btn.querySelector(".rail-tasks-badge");
  const badgeVal = activeCount > 0 ? activeCount : (!tasksState.open && tasksState.unreadCount > 0 ? tasksState.unreadCount : 0);
  if (badgeVal > 0) {
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "rail-tasks-badge";
      btn.appendChild(badge);
    }
    badge.textContent = badgeVal > 9 ? "9+" : String(badgeVal);
    badge.classList.toggle("is-running", activeCount > 0);
  } else if (badge) {
    badge.remove();
  }

  if (justCompleted) {
    btn.classList.remove("tasks-completed-flash");
    void btn.offsetWidth;
    btn.classList.add("tasks-completed-flash");
    const iconSlot = btn.querySelector(".rail-tasks-icon");
    if (iconSlot) iconSlot.innerHTML = ICONS.check;
    if (completeFlashTimer) clearTimeout(completeFlashTimer);
    completeFlashTimer = setTimeout(() => {
      completeFlashTimer = null;
      const liveBtn = document.getElementById("btn-rail-tasks");
      if (!liveBtn) return;
      liveBtn.classList.remove("tasks-completed-flash");
      const slot = liveBtn.querySelector(".rail-tasks-icon");
      if (slot) slot.innerHTML = ICONS.tasks;
    }, 1500);
  }
}

function renderTaskRow(task) {
  const isRunning = task.status === "running";
  const pct = typeof task.progress === "number" ? Math.min(100, Math.max(0, Math.round(task.progress))) : null;
  const timeText = isRunning
    ? (pct !== null && pct > 0 ? `${pct}%` : t("taskInProgress"))
    : fmtTaskAgo(task.completedAt || task.createdAt);

  return `
    <div class="task-row ${isRunning ? "is-running" : ""}" data-task-id="${esc(task.id)}">
      <div class="task-icon kind-${esc(task.kind || "mod")}">${taskIconHtml(task)}</div>
      <div class="task-info">
        <div class="task-title">${esc(task.title)}</div>
        <div class="task-meta">
          <span>${esc(timeText)}</span>
          <span class="task-dot">•</span>
          <span>${esc(task.subtitle || "")}</span>
        </div>
        ${isRunning ? `
          <div class="task-progress-track">
            <div class="task-progress-fill ${pct === null ? "is-indeterminate" : ""}" style="width:${pct ?? 40}%"></div>
          </div>
        ` : ""}
      </div>
      ${isRunning ? `<span class="spinner" style="width:14px;height:14px;flex-shrink:0;"></span>` : `
        <button type="button" class="task-del-btn" data-task-remove="${esc(task.id)}" title="${t("delete")}">${ICONS.trash}</button>
      `}
    </div>
  `;
}

export function renderTasksPopover() {
  let pop = document.getElementById("tasks-popover");
  if (!tasksState.open) {
    if (pop) pop.remove();
    return;
  }
  const shell = document.querySelector("#app > .shell");
  if (!shell) return;
  if (!pop) {
    pop = document.createElement("div");
    pop.id = "tasks-popover";
    pop.className = "tasks-popover";
    shell.appendChild(pop);
  }

  const running = tasksState.tasks.filter((item) => item.status === "running");
  const completed = tasksState.tasks.filter((item) => item.status === "complete");

  pop.innerHTML = `
    <div class="tasks-head">
      <span class="tasks-title">${t("tasksTitle")}</span>
    </div>
    <div class="tasks-body">
      ${running.length > 0 ? `
        <div class="tasks-section">
          <div class="tasks-sec-head">
            <span class="tasks-sec-label">${t("tasksRunning")} (${running.length})</span>
          </div>
          <div class="tasks-list">
            ${running.map(renderTaskRow).join("")}
          </div>
        </div>
      ` : ""}

      ${completed.length > 0 ? `
        <div class="tasks-section">
          <div class="tasks-sec-head">
            <button type="button" class="tasks-sec-toggle" id="tasks-toggle-complete">
              ${tasksState.completeCollapsed ? ICONS.chevronRight : ICONS.chevronDown}
              <span>${t("tasksComplete")}</span>
            </button>
            <button type="button" class="tasks-clear-btn" id="tasks-clear-all">${t("tasksClearAll")}</button>
          </div>
          ${tasksState.completeCollapsed ? "" : `
            <div class="tasks-list">
              ${completed.map(renderTaskRow).join("")}
            </div>
          `}
        </div>
      ` : ""}

      ${running.length === 0 && completed.length === 0 ? `
        <div class="tasks-empty">${t("tasksEmpty")}</div>
      ` : ""}
    </div>
  `;

  pop.querySelector("#tasks-toggle-complete")?.addEventListener("click", () => {
    tasksState.completeCollapsed = !tasksState.completeCollapsed;
    renderTasksPopover();
  });

  pop.querySelector("#tasks-clear-all")?.addEventListener("click", () => {
    clearCompletedTasks();
  });

  pop.querySelectorAll("[data-task-remove]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      removeTask(btn.dataset.taskRemove);
    });
  });
}

export function startTask({ id, title, subtitle, iconUrl = null, loader = null, kind = "mod", progress = null }) {
  const taskId = id || `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const existing = tasksState.tasks.find((item) => item.id === taskId);
  if (existing) {
    existing.title = title ?? existing.title;
    existing.subtitle = subtitle ?? existing.subtitle;
    if (iconUrl !== undefined && iconUrl !== null) existing.iconUrl = iconUrl;
    if (loader !== undefined && loader !== null) existing.loader = loader;
    existing.status = "running";
    if (progress !== null) existing.progress = progress;
  } else {
    tasksState.tasks.unshift({
      id: taskId,
      title: title || "Task",
      subtitle: subtitle || "",
      iconUrl,
      loader,
      kind,
      status: "running",
      progress,
      createdAt: Date.now(),
      completedAt: null
    });
  }
  syncTasksRailButton(false);
  if (tasksState.open) renderTasksPopover();
  return taskId;
}

export function updateTask(taskId, patch = {}) {
  const item = tasksState.tasks.find((x) => x.id === taskId);
  if (!item) return;
  if (patch.title !== undefined) item.title = patch.title;
  if (patch.subtitle !== undefined) item.subtitle = patch.subtitle;
  if (patch.progress !== undefined) item.progress = patch.progress;
  if (patch.iconUrl !== undefined) item.iconUrl = patch.iconUrl;
  if (patch.loader !== undefined) item.loader = patch.loader;
  if (tasksState.open) renderTasksPopover();
}

export function completeTask(taskId, patch = {}) {
  const idx = tasksState.tasks.findIndex((x) => x.id === taskId);
  const now = Date.now();
  if (idx >= 0) {
    const item = tasksState.tasks[idx];
    if (patch.title !== undefined) item.title = patch.title;
    if (patch.subtitle !== undefined) item.subtitle = patch.subtitle;
    if (patch.iconUrl !== undefined) item.iconUrl = patch.iconUrl;
    if (patch.loader !== undefined) item.loader = patch.loader;
    item.status = "complete";
    item.progress = 100;
    item.completedAt = now;
    tasksState.tasks.splice(idx, 1);
    tasksState.tasks.unshift(item);
  } else {
    tasksState.tasks.unshift({
      id: taskId || `task-${now}`,
      title: patch.title || "Task",
      subtitle: patch.subtitle || "",
      iconUrl: patch.iconUrl || null,
      loader: patch.loader || null,
      kind: patch.kind || "mod",
      status: "complete",
      progress: 100,
      createdAt: now,
      completedAt: now
    });
  }
  if (!tasksState.open) {
    tasksState.unreadCount += 1;
  }
  saveStoredTasks(tasksState.tasks);
  syncTasksRailButton(true);
  if (tasksState.open) renderTasksPopover();
}

export function failTask(taskId) {
  const idx = tasksState.tasks.findIndex((x) => x.id === taskId);
  if (idx >= 0) {
    tasksState.tasks.splice(idx, 1);
  }
  syncTasksRailButton(false);
  if (tasksState.open) renderTasksPopover();
}

export function removeTask(taskId) {
  const idx = tasksState.tasks.findIndex((x) => x.id === taskId);
  if (idx >= 0) {
    tasksState.tasks.splice(idx, 1);
    saveStoredTasks(tasksState.tasks);
    syncTasksRailButton(false);
    renderTasksPopover();
  }
}

export function clearCompletedTasks() {
  tasksState.tasks = tasksState.tasks.filter((item) => item.status === "running");
  tasksState.unreadCount = 0;
  saveStoredTasks(tasksState.tasks);
  syncTasksRailButton(false);
  renderTasksPopover();
}

export function toggleTasksPopover() {
  tasksState.open = !tasksState.open;
  if (tasksState.open) {
    tasksState.unreadCount = 0;
  }
  syncTasksRailButton(false);
  renderTasksPopover();
}

export function closeTasksPopover() {
  if (!tasksState.open) return;
  tasksState.open = false;
  syncTasksRailButton(false);
  renderTasksPopover();
}
