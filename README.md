<div align="center">

![Bogged Launcher logo](./boggedlauncher/ui/assets/logowithtext.png)

A fast, lightweight, and modern Minecraft launcher built with **Rust** and **Tauri**.

[![Latest Release](https://img.shields.io/github/v/release/GaraKrrall/boggedlauncher?style=flat-square&color=7c6af7)](https://github.com/GaraKrrall/boggedlauncher/releases/latest)
[![Online Players](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Flauncher.garakrral.com&query=%24.online&label=online&color=22c55e&style=flat-square)](https://github.com/GaraKrrall/boggedlauncher/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows-1f232a?style=flat-square)](https://github.com/GaraKrrall/boggedlauncher/releases)
[![Built with Tauri](https://img.shields.io/badge/built%20with-Rust%20%26%20Tauri-24292f?style=flat-square)](https://tauri.app/)

<br />

![Bogged Launcher Discover View](./Screenshot%202026-12-27%20135347.png)

</div>

---


> **Note:** As of version **26.1.2**, offline/cracked account support has been completely removed. A valid **Microsoft account** owning a legitimate copy of **Minecraft: Java Edition** is required to play.



## Overview

Bogged Launcher provides a clean, responsive desktop experience for managing Minecraft installations, discovering community content, and keeping game profiles organized without unnecessary overhead.

## **Key Features**

**Instance Management:** Create, customize, and launch isolated Minecraft profiles with support for Vanilla, Fabric, Forge, NeoForge, Quilt, and Bedrock Edition.

**Integrated Content Discovery:** Browse and install Modpacks, Mods, Resource Packs, Data Packs, and Shaders directly from Modrinth with live search and version filtering.

**Per-Instance Tooling:** Manage installed mods, resource packs, data packs, shaders, worlds, screenshots, shared options sync, and live console logs from a single workspace.

**Account Support:** Sign in with Microsoft accounts or play offline, complete with skin preview and management.

**Automatic Updates:** Background update checks and seamless self-updating directly from GitHub Releases.

**Built for Performance:** Native Rust backend with minimal memory footprint and fast startup times.
## Instance Library

![Bogged Launcher Instances View](./Screenshot%202026-12-27%20135321.png)

## Installation

Download the latest release for Windows from the [GitHub Releases](https://github.com/GaraKrrall/boggedlauncher/releases/latest) page and run the executable.

## Building from Source

### Prerequisites

- [Rust](https://www.rust-lang.org/tools/install) (stable toolchain)
- [Node.js](https://nodejs.org/) (v18+)
- [Tauri Prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform

### Steps

```bash
git clone https://github.com/GaraKrrall/boggedlauncher.git
cd boggedlauncher/boggedlauncher
cargo tauri build
```

For development mode:

```bash
cargo tauri dev
```

## Code Signing Policy

Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

- Build and release process: All official builds are produced automatically via GitHub Actions workflows from this repository.
- Privacy policy: This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.


## Contributing

Bug reports, feature suggestions, and pull requests are welcome. Please open an issue on the [Issues](https://github.com/GaraKrrall/boggedlauncher/issues) page before submitting major changes.
