# Privacy Policy

![Bogged Launcher](boggedlauncher/ui/assets/logowithtext.png)

**Last updated:** December 29, 2026

Bogged Launcher respects your privacy. This policy explains what limited data the launcher sends over the network, how it is used, and how your account information is handled.

## 1. Active Player Count (Optional Telemetry)

Starting with version **26.1.1**, Bogged Launcher sends a minimal, anonymous heartbeat ping to **`launcher.garakrral.com/ping`** solely to count **active players**. You can disable this at any time in **Settings -> Anonymous activity telemetry**.

- **What is sent:** Only a random, per-session anonymous identifier (`id`) generated in memory while the launcher is open. Nothing else is transmitted.
- **What is NOT collected:** We do **not** collect your Microsoft credentials, usernames, Minecraft UUIDs, access tokens, passwords, hardware identifiers, installed mod lists, launcher version, or personal files.
- **Retention:** Session entries automatically expire after 90 seconds of inactivity.
- **Sharing:** This data is never sold or shared with any third parties.

The complete source code for the active-player counter endpoint is open source and available in [`telemetry-worker/pingpong.js`](https://github.com/s3mswastaken/boggedlauncher/blob/main/telemetry-worker/pingpong.js).

## 2. Microsoft Accounts

- Bogged Launcher requires an official **Microsoft account** with a valid Minecraft: Java Edition license.
- Authentication is performed directly with official Microsoft, Xbox Live, and Minecraft Services endpoints using OAuth 2.0 Device Code flow.
- Tokens are stored strictly locally on your device (`store.json`) and are redacted from frontend WebView IPC responses.

## 3. External Services

Bogged Launcher communicates only with the following endpoints:
- **`launcher.garakrral.com`** (First-party, optional): receives the anonymous active-session ping described above when telemetry is enabled.
- **Modrinth (`api.modrinth.com`, `cdn.modrinth.com`)**: for browsing, resolving metadata, and downloading mods, modpacks, resource packs, data packs, and shaders.
- **GitHub (`api.github.com`, `github.com`, GitHub release CDNs)**: for checking release notes and downloading SHA-256 verified launcher updates.
- **Official Microsoft / Xbox Live / Mojang / Minecraft services**: for authentication, Java runtimes, version manifests, game assets, libraries, and skin/cape management (`textures.minecraft.net`).
- **Mod Loader Metadata & Maven Mirrors** (Fabric, Quilt, Forge, NeoForge): only when creating or launching modded instances.

## 4. Open Source & Transparency

Bogged Launcher is open-source software licensed under the GNU GPL v3. You can inspect the exact source code responsible for network requests and telemetry at any time in this repository.

## 5. Contact

If you have questions about this Privacy Policy, please open an issue on the [GitHub Issues](https://github.com/s3mswastaken/boggedlauncher/issues) page or contact the maintainer at **me@garakrral.com**.
