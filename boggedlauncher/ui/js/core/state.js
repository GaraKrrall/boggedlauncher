import { loadModMetaCache, scheduleSaveModMetaCache } from "./cache.js";

export const appState = {
  settings: null,
  store: null,
  system: null,
  tab: "home",
  subtab: "mods",
  mcVersions: [],
  versionsLoaded: false,
  javaRuntimes: [],
  modMetaCache: Object.create(null)
};

export const runtimeState = {
  running: new Set(),
  launching: new Set(),
  stopping: new Set(),
  progress: {},
  logs: {}
};

export const appActions = {
  render: () => {},
  refreshBootstrap: async () => {},
  ensureTabData: async () => {},
  loadActiveInstanceDetails: async () => {},
  switchToInstance: () => {},
  openLoginScreen: () => {},
  closeAccountMenu: () => {},
  openProjectDetail: async () => {},
  runModrinthSearch: async () => {},
  openCreateInstanceModal: async () => {},
  openEditInstanceModal: () => {},
  openExportModpackModal: () => {},
  startModpackImportFlow: async () => {},
  runUpdateCheck: async () => {},
  openUpdatePopup: () => {},
  loadReleases: async () => {}
};

export function activeAccount() {
  const id = appState.store?.activeAccountId;
  return appState.store?.accounts?.find((a) => a.id === id) || null;
}

export function activeInstance() {
  const id = appState.store?.activeInstanceId;
  return appState.store?.instances?.find((i) => i.id === id) || appState.store?.instances?.[0] || null;
}

export async function initModMetaCache() {
  await loadModMetaCache(appState.modMetaCache);
}

export function saveModMetaCache() {
  scheduleSaveModMetaCache(appState.modMetaCache);
}
