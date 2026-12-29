const out = document.getElementById("out");
const inp = document.getElementById("inp");
const statusEl = document.getElementById("status");
const history = [];
let histIdx = -1;

const invoke = window.__TAURI__?.core?.invoke;
const emit = window.__TAURI__?.event?.emit;
const getWin = window.__TAURI__?.window?.getCurrentWindow;

const API_LIST = [
  ["get_bootstrap", "Returns settings, store, system summary, running instances"],
  ["save_settings", "Saves AppSettings JSON"],
  ["reset_settings", "Resets settings to defaults"],
  ["create_instance", "Creates a new Minecraft instance"],
  ["update_instance", "Updates instance config"],
  ["duplicate_instance", "Duplicates an instance"],
  ["delete_instance", "Deletes an instance and files"],
  ["launch_instance", "Prepares & launches Minecraft"],
  ["stop_instance", "Stops running instance process"],
  ["list_installed_mods", "Fast metadata list of installed JARs"],
  ["toggle_mod", "Enables/disables a mod JAR"],
  ["delete_mod", "Deletes a mod JAR"],
  ["search_modrinth", "Queries Modrinth v2 API with facets"],
  ["install_modrinth_mod", "Downloads mod + required deps"],
  ["install_modrinth_modpack", "Downloads & imports .mrpack"],
  ["list_mc_versions", "Fetches Mojang version manifest"],
  ["list_java_runtimes", "Checks managed Java runtimes"],
  ["check_updates", "Checks GitHub Releases for latest version"],
  ["download_update", "Downloads & SHA-256 verifies update asset"],
  ["apply_pending_update", "Schedules update apply (restart bool)"],
  ["open_dev_console", "Opens/focuses this Developer Console"],
  ["trigger_restart", "Restarts Bogged Launcher process"],
  ["trigger_rust_panic", "Triggers a real Rust panic hook test"]
];

function print(text, cls = "") {
  const div = document.createElement("div");
  div.className = `line ${cls}`;
  div.textContent = text;
  out.appendChild(div);
  out.scrollTop = out.scrollHeight;
}

async function runCommand(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return;
  history.unshift(trimmed);
  histIdx = -1;
  print(`bogged> ${trimmed}`, "cmd");

  const parts = trimmed.split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const args = parts.slice(1);
  const rest = args.join(" ");

  try {
    if (cmd === "help" || cmd === "?") {
      print("Available developer commands:", "accent");
      print("  help                 - Show this command list");
      print("  kpanic [test|msg]    - Trigger Kernel Panic screen on main window");
      print("  kpanic rust          - Trigger actual Rust panic hook test");
      print("  restart              - Restart Bogged Launcher immediately");
      print("  update               - Check for updates and auto-download if newer");
      print("  update apply         - Apply downloaded pending update & restart");
      print("  list api | api       - List registered backend Tauri API commands");
      print("  instances            - Dump all configured instances");
      print("  accounts             - Dump configured accounts");
      print("  sysinfo              - Show OS, RAM, app version, data dir");
      print("  ping modrinth        - Measure latency to api.modrinth.com");
      print("  ping mojang          - Measure latency to Mojang version manifest");
      print("  clear | cls          - Clear console output");
      print("  exit | close         - Close Developer Console window");
      return;
    }

    if (cmd === "clear" || cmd === "cls") {
      out.textContent = "";
      return;
    }

    if (cmd === "exit" || cmd === "close") {
      if (getWin) await getWin().close();
      else window.close();
      return;
    }

    if (cmd === "kpanic") {
      if (args[0]?.toLowerCase() === "rust") {
        print("Invoking Rust panic hook test...", "warn");
        await invoke("trigger_rust_panic");
        return;
      }
      const reason = (!rest || rest.toLowerCase() === "test")
        ? "VFS: Unable to mount root fs on unknown-block(0,0) [TEST_PANIC]"
        : rest;
      print(`Emitting kernel-panic: ${reason}`, "warn");
      if (emit) await emit("kernel-panic", { code: "ERR_MANUAL_KPANIC", message: reason, source: "devconsole" });
      print("Kernel panic dispatched to main window.", "ok");
      return;
    }

    if (cmd === "restart") {
      print("Restarting Bogged Launcher...", "warn");
      await invoke("trigger_restart");
      return;
    }

    if (cmd === "update") {
      if (args[0]?.toLowerCase() === "apply") {
        print("Applying pending update and restarting...", "warn");
        const applied = await invoke("apply_pending_update", { restart: true });
        if (!applied) print("No pending update found on disk.", "dim");
        return;
      }
      statusEl.textContent = "CHECKING";
      const res = await invoke("check_updates");
      print(`Current: v${res.currentVersion} | Latest: v${res.latestVersion} | Available: ${res.updateAvailable}`, "accent");
      if (res.updateAvailable && res.release) {
        print("Downloading update in background...", "warn");
        const p = await invoke("download_update", { release: res.release });
        print(`Downloaded & verified: ${p}`, "ok");
        print("Run 'update apply' to apply and restart.", "dim");
      } else {
        print("Already up to date.", "ok");
      }
      statusEl.textContent = "READY";
      return;
    }

    if (cmd === "api" || (cmd === "list" && args[0]?.toLowerCase() === "api")) {
      print(`Registered Tauri IPC Commands (${API_LIST.length}):`, "accent");
      for (const [name, desc] of API_LIST) {
        print(`  ${name.padEnd(28)} ${desc}`);
      }
      return;
    }

    if (cmd === "instances") {
      const boot = await invoke("get_bootstrap");
      const list = boot?.store?.instances || [];
      print(`Instances (${list.length}):`, "accent");
      for (const i of list) {
        print(`  [${i.loader}] ${i.name} (${i.minecraftVersion}) prepared=${i.prepared} id=${i.id}`);
      }
      return;
    }

    if (cmd === "accounts") {
      const boot = await invoke("get_bootstrap");
      const list = boot?.store?.accounts || [];
      const active = boot?.store?.activeAccountId;
      print(`Accounts (${list.length}):`, "accent");
      for (const a of list) {
        print(`  ${a.id === active ? "*" : " "} ${a.username} (${a.kind}) uuid=${a.uuid}`);
      }
      return;
    }

    if (cmd === "sysinfo") {
      const boot = await invoke("get_bootstrap");
      const s = boot?.system || {};
      print(`App Version : v${s.appVersion}`, "accent");
      print(`OS / Arch   : ${s.os} / ${s.arch}`);
      print(`RAM Total   : ${s.totalRamMb} MB (rec: ${s.recommendedRamMb} MB)`);
      print(`Data Dir    : ${s.dataDir}`);
      print(`Running     : ${(boot?.runningInstances || []).length}`);
      return;
    }

    if (cmd === "ping") {
      const target = (args[0] || "modrinth").toLowerCase();
      const url = target === "mojang"
        ? "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
        : "https://api.modrinth.com/v2/search?query=sodium&limit=1";
      const t0 = performance.now();
      const r = await fetch(url);
      const ms = Math.round(performance.now() - t0);
      print(`GET ${url} -> HTTP ${r.status} (${ms} ms)`, r.ok ? "ok" : "err");
      return;
    }

    print(`Unknown command: '${cmd}'. Type 'help' for available commands.`, "err");
  } catch (err) {
    statusEl.textContent = "ERROR";
    print(`ERROR: ${String(err)}`, "err");
    setTimeout(() => { statusEl.textContent = "READY"; }, 1200);
  }
}

inp.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const val = inp.value;
    inp.value = "";
    runCommand(val);
  } else if (e.key === "ArrowUp") {
    if (histIdx < history.length - 1) {
      histIdx++;
      inp.value = history[histIdx];
    }
    e.preventDefault();
  } else if (e.key === "ArrowDown") {
    if (histIdx > 0) {
      histIdx--;
      inp.value = history[histIdx];
    } else {
      histIdx = -1;
      inp.value = "";
    }
    e.preventDefault();
  }
});

document.addEventListener("click", () => inp.focus());
print("Bogged Launcher Developer Console v1.0", "accent");
print("Type 'help' for commands, 'kpanic test' to test Kernel Panic, 'list api' for IPC APIs.", "dim");
print("");
