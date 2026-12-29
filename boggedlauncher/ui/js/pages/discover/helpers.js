import { invoke } from "../../api.js";
import { ICONS, loaderIcon } from "../../icons.js";
import { appState, activeInstance } from "../../core/state.js";
import { t, toast } from "../../core/utils.js";
import { discoverState } from "./state.js";

export const MR_LOADERS = [
  { id: "fabric", label: "Fabric" },
  { id: "forge", label: "Forge" },
  { id: "neoforge", label: "NeoForge" },
  { id: "quilt", label: "Quilt" }
];

export const MR_CATEGORIES = {
  modpack: [
    ["adventure", "catAdventure", "compass"],
    ["challenging", "catChallenging", "chart"],
    ["combat", "catCombat", "swords"],
    ["kitchen-sink", "catKitchenSink", "coffee"],
    ["lightweight", "catLightweight", "feather"],
    ["magic", "catMagic", "sparkles"],
    ["multiplayer", "catMultiplayer", "users"],
    ["optimization", "catOptimization", "bolt"],
    ["quests", "catQuests", "scroll"],
    ["technology", "catTechnology", "cpu"]
  ],
  mod: [
    ["adventure", "catAdventure", "compass"],
    ["decoration", "catDecoration", "palette"],
    ["equipment", "catEquipment", "swords"],
    ["food", "catFood", "coffee"],
    ["game-mechanics", "catGameMechanics", "wrench"],
    ["library", "catLibrary", "book"],
    ["magic", "catMagic", "sparkles"],
    ["optimization", "catOptimization", "bolt"],
    ["storage", "catStorage", "box"],
    ["technology", "catTechnology", "cpu"],
    ["utility", "catUtility", "sliders"],
    ["worldgen", "catWorldgen", "globe"]
  ],
  resourcepack: [
    ["combat", "catCombat", "swords"],
    ["decoration", "catDecoration", "palette"],
    ["fonts", "catFonts", "book"],
    ["gui", "catGui", "monitor"],
    ["models", "catModels", "box"],
    ["realistic", "catRealistic", "sparkles"],
    ["simplistic", "catSimplistic", "feather"],
    ["themed", "catThemed", "layers"],
    ["tweaks", "catTweaks", "sliders"],
    ["utility", "catUtility", "wrench"],
    ["vanilla-like", "catVanillaLike", "leaf"]
  ],
  datapack: [
    ["adventure", "catAdventure", "compass"],
    ["decoration", "catDecoration", "palette"],
    ["equipment", "catEquipment", "swords"],
    ["game-mechanics", "catGameMechanics", "wrench"],
    ["magic", "catMagic", "sparkles"],
    ["mobs", "catMobs", "users"],
    ["optimization", "catOptimization", "bolt"],
    ["storage", "catStorage", "box"],
    ["utility", "catUtility", "sliders"],
    ["worldgen", "catWorldgen", "globe"]
  ],
  shader: [
    ["atmosphere", "catAtmosphere", "sparkles"],
    ["cartoon", "catCartoon", "palette"],
    ["fantasy", "catFantasy", "sparkles"],
    ["high", "catHigh", "chart"],
    ["low", "catLow", "feather"],
    ["medium", "catMedium", "sliders"],
    ["path-tracing", "catPathTracing", "bolt"],
    ["potato", "catPotato", "cpu"],
    ["realistic", "catRealistic", "monitor"],
    ["shadows", "catShadows", "layers"],
    ["vanilla-like", "catVanillaLike", "leaf"]
  ]
};

const MR_CAT_LABEL_KEYS = {
  adventure: "catAdventure",
  challenging: "catChallenging",
  combat: "catCombat",
  "kitchen-sink": "catKitchenSink",
  lightweight: "catLightweight",
  magic: "catMagic",
  multiplayer: "catMultiplayer",
  optimization: "catOptimization",
  quests: "catQuests",
  technology: "catTechnology",
  utility: "catUtility",
  library: "catLibrary",
  worldgen: "catWorldgen",
  storage: "catStorage",
  decoration: "catDecoration",
  equipment: "catEquipment",
  mobs: "catMobs",
  food: "catFood",
  gui: "catGui",
  atmosphere: "catAtmosphere",
  realistic: "catRealistic",
  "vanilla-like": "catVanillaLike",
  fantasy: "catFantasy",
  shadows: "catShadows",
  curseforge: "catCurseforge",
  "game-mechanics": "catGameMechanics",
  management: "catManagement",
  social: "catSocial",
  economy: "catEconomy",
  minigame: "catMinigame",
  transportation: "catTransportation",
  misc: "catMisc",
  fonts: "catFonts",
  models: "catModels",
  tweaks: "catTweaks",
  themed: "catThemed",
  simplistic: "catSimplistic",
  audio: "catAudio",
  blocks: "catBlocks",
  items: "catItems",
  entities: "catEntities",
  environment: "catEnvironment",
  "path-tracing": "catPathTracing",
  cartoon: "catCartoon",
  low: "catLow",
  medium: "catMedium",
  high: "catHigh",
  potato: "catPotato"
};

export function mrCatLabel(slug) {
  const key = MR_CAT_LABEL_KEYS[slug];
  if (key) return t(key);
  return String(slug || "").replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function mrCatIcon(slug) {
  const loaderNames = { fabric: "fabric", forge: "forge", neoforge: "neoforge", quilt: "quilt" };
  if (loaderNames[slug]) return loaderIcon(slug);
  const all = Object.values(MR_CATEGORIES).flat();
  const found = all.find((x) => x[0] === slug);
  return found && ICONS[found[2]] ? ICONS[found[2]] : ICONS.layers;
}

export function mrProjectUrl(hit) {
  if (hit.url) return hit.url;
  const typePath = {
    modpack: "modpack",
    mod: "mod",
    resourcepack: "resourcepack",
    datapack: "datapack",
    shader: "shader"
  }[hit.projectType] || "project";
  return `https://modrinth.com/${typePath}/${encodeURIComponent(hit.slug || hit.projectId)}`;
}

export function mrInstalledProjectIds(targetInst) {
  const ids = new Set();
  if (!targetInst?.modOrigins) return ids;
  for (const origin of Object.values(targetInst.modOrigins)) {
    if (origin?.projectId) ids.add(origin.projectId);
  }
  return ids;
}

export function mrSearchPlaceholder(type) {
  if (type === "modpack") return t("searchPacks");
  if (type === "resourcepack") return t("searchResourcepacks");
  if (type === "datapack") return t("searchDatapacks");
  if (type === "shader") return t("searchShaders");
  return t("searchMods");
}

export function buildMrPagination(offset, limit, total) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const curPage = Math.floor(offset / limit) + 1;
  if (totalPages <= 1) return "";
  const pages = [];
  if (totalPages <= 6) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (curPage > 3) pages.push("...");
    const start = Math.max(2, curPage - 1);
    const end = Math.min(totalPages - 1, curPage + 1);
    for (let i = start; i <= end; i++) pages.push(i);
    if (curPage < totalPages - 2) pages.push("...");
    pages.push(totalPages);
  }
  return `
    <div class="mr-pagination">
      <button class="mr-page-btn" data-mr-page="${curPage - 1}" ${curPage <= 1 ? "disabled" : ""} aria-label="${t("prev")}">${ICONS.chevronLeft}</button>
      ${pages.map((p) => p === "..."
    ? `<span class="mr-page-dots">…</span>`
    : `<button class="mr-page-btn ${p === curPage ? "active" : ""}" data-mr-page="${p}">${p}</button>`
  ).join("")}
      <button class="mr-page-btn" data-mr-page="${curPage + 1}" ${curPage >= totalPages ? "disabled" : ""} aria-label="${t("next")}">${ICONS.chevronRight}</button>
    </div>
  `;
}

let mrSearchSeq = 0;

export async function runModrinthSearch(offset = 0) {
  const s = discoverState;
  const ptype = s.projectType || "mod";
  const mySeq = ++mrSearchSeq;
  s.loading = true;
  s.offset = offset;
  const target = appState.store.instances.find((i) => i.id === (s.targetId || appState.store.activeInstanceId)) || activeInstance();
  const mcVer = s.versionFilterManual
    ? (s.selectedVersion || null)
    : (ptype === "mod" && target ? target.minecraftVersion : null);
  const loaderVal = s.loaderFilterManual
    ? (s.selectedLoader || null)
    : (ptype === "mod" && target && target.loader !== "vanilla" ? target.loader : null);
  try {
    const res = await invoke("search_modrinth", {
      query: s.query,
      projectType: ptype,
      mcVersion: mcVer,
      loader: loaderVal,
      categories: s.selectedCategories.length ? s.selectedCategories : null,
      environments: s.selectedEnvs.length ? s.selectedEnvs : null,
      index: s.index,
      offset,
      limit: Number(s.limit) || 20
    });
    if (mySeq !== mrSearchSeq) return;
    s.results = res;
  } catch (err) {
    if (mySeq === mrSearchSeq) toast(String(err), "error");
  } finally {
    if (mySeq === mrSearchSeq) s.loading = false;
  }
}
