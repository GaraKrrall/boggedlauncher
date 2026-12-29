# Privacy Policy

![Bogged Launcher](boggedlauncher/ui/assets/logowithtext.png)

**Last updated:** December 28, 2026

Bogged Launcher respects your privacy. This policy explains what limited data the launcher collects, how it is used, and how your account information is handled.

## 1. Active Player Count (Telemetry)

Starting with version **26.1.1**, Bogged Launcher sends a minimal, anonymous signal to **`launcher.garakrral.com`** solely to count **active players**.

- **What is sent:** Only a random, ephemeral per-session UUID (`id`) that expires after 90 seconds and is regenerated every time the launcher restarts. Nothing else is transmitted.
- **What is NOT collected:** We do **not** collect your Microsoft credentials, Minecraft usernames, Minecraft account tokens, passwords, IP address logs for tracking, hardware identifiers, installed mod lists, launcher version, or personal files.
- **Purpose:** Strictly to measure approximate active player counts and understand overall usage of Bogged Launcher.
- **Sharing:** This data is never sold or shared with any third parties.

The complete source code for the active-player counter endpoint is open source and available at [`/telemetry-worker`](https://github.com/GaraKrrall/boggedlauncher/tree/main/telemetry-worker).

## 2. Microsoft Accounts

- When signing in with a **Microsoft account**, authentication is performed directly with official Microsoft, Xbox Live, and Minecraft endpoints (`login.microsoftonline.com`, `user.auth.xboxlive.com`, `xsts.auth.xboxlive.com`, and `api.minecraftservices.com`). Your tokens are stored locally on your device only and are not exposed to the UI webview.

## 3. External Services

Bogged Launcher only communicates with the following endpoints:
- **`launcher.garakrral.com`** (First-party): receives the anonymous active-status ping described above.
- **Modrinth API & CDN**: for browsing and downloading mods, modpacks, resource packs, data packs, and shaders (and allowlisted modpack download hosts such as GitHub/GitLab when importing `.mrpack`/`.modpack` files).
- **GitHub Releases**: for checking and downloading SHA-256 verified launcher updates.
- **Official Microsoft / Mojang & Mod Loader services**: Microsoft/Xbox/Minecraft authentication, Mojang game/runtime manifests (`piston-meta.mojang.com`, `launchermeta.mojang.com`, `libraries.minecraft.net`, `resources.download.minecraft.net`, `textures.minecraft.net`), and official loader metadata/installers (`meta.fabricmc.net`, `meta.quiltmc.org`, `maven.neoforged.net`, `maven.minecraftforge.net`).

## 4. Open Source & Transparency

Bogged Launcher is open-source software. You can inspect the exact source code responsible for network requests and telemetry at any time in this repository.

## 5. Contact

If you have questions about this Privacy Policy, please open an issue on the [GitHub Issues](https://github.com/GaraKrrall/boggedlauncher/issues) page or contact the maintainer at **me@garakrral.com**.