export const PINNED_SLUGS = Object.freeze(["structures-mod", "structures-pluss"]);
export const PINNED_SLUG_SET = new Set(PINNED_SLUGS);

export const state = {
  settings: null,
  store: null,
  system: null,
  running: new Set(),
  launching: new Set(),
  stopping: new Set(),
  progress: {},
  logs: {},
  tab: "home",
  subtab: "mods",
  homeFilter: { query: "", sort: "name", loader: "all" },
  showLogin: false,
  loginMode: "main",
  deviceCode: null,
  accountMenuOpen: false,
  mcVersions: [],
  versionsLoaded: false,
  versionsFilter: { query: "", snapshots: false, old: false },
  javaRuntimes: [],
  installedMods: [],
  modMetaCache: (() => {
    try { return JSON.parse(localStorage.getItem("bogged_mod_meta_v1") || "{}"); }
    catch { return {}; }
  })(),
  worlds: [],
  packs: [],
  screenshots: [],
  allScreenshots: [],
  ssLoaded: false,
  ssFilter: { query: "", sort: "date", group: "date", collapsed: {} },
  syncStatus: null,
  sharedOptionsText: "",
  instanceOptionsText: "",
  modSearch: { query: "", results: null, offset: 0, index: "relevance", loading: false, targetId: null },
  packSearch: { query: "", results: null, offset: 0, index: "relevance", loading: false },
  mr: {
    projectType: "mod",
    query: "",
    index: "relevance",
    limit: 20,
    offset: 0,
    results: null,
    loading: false,
    targetId: null,
    hideInstalled: false,
    selectedVersion: "",
    selectedLoader: "",
    selectedCategories: [],
    selectedEnvs: [],
    contentQuery: "",
    versionSearch: "",
    versionFilterManual: false,
    loaderFilterManual: false,
    openSections: { version: false, loader: false, category: true, content: true, env: true },
    detail: null,
    detailTab: "description",
    detailLoading: false,
    detailError: null,
    detailVersions: [],
    detailTeam: [],
    detailHit: null
  },
  releases: [],
  updateInfo: null,
  updateProgress: null,
  updateDownloading: false,
  updateReadyToApply: false,
  ic: { query: "", sort: "name", filter: "all", packTab: "all", visibleCount: 100 },
  consoleFilter: { level: "ALL", query: "", autoScroll: true },
  skinViewer: null,
  selectedSkinId: null,
  previewSkinUrl: null,
  previewCapeUrl: null,
  previewSlim: false,
  viewerWalk: true,
  viewerOuter: true
};

// Shared action hooks registered by app.js to avoid circular imports between modules.
export const appActions = {
  render: () => {},
  refreshBootstrap: async () => {},
  ensureTabData: async () => {},
  loadActiveInstanceDetails: async () => {},
  switchToInstance: () => {},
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
  const id = state.store?.activeAccountId;
  return state.store?.accounts?.find((a) => a.id === id) || null;
}

export function activeInstance() {
  const id = state.store?.activeInstanceId;
  return state.store?.instances?.find((i) => i.id === id) || state.store?.instances?.[0] || null;
}

export function saveModMetaCache() {
  try {
    localStorage.setItem("bogged_mod_meta_v1", JSON.stringify(state.modMetaCache));
  } catch { /* ignore quota */ }
}
