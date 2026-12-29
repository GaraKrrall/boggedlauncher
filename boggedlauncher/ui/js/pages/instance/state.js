export const instanceState = {
  installedMods: [],
  worlds: [],
  packs: [],
  syncStatus: null,
  sharedOptionsText: "",
  instanceOptionsText: "",
  ic: { query: "", sort: "name", filter: "all", packTab: "all", visibleCount: 100 },
  consoleFilter: { level: "ALL", query: "", autoScroll: true }
};

export function resetInstanceView() {
  instanceState.ic.query = "";
  instanceState.ic.filter = "all";
  instanceState.ic.visibleCount = 100;
  instanceState.installedMods = [];
  instanceState.worlds = [];
  instanceState.packs = [];
}
