# Bogged Launcher 26.1.2

New Features

    Switched exclusively to official Microsoft authentication and removed offline and cracked login support across the launcher and backend.
    Removed the forced login screen on first launch so you can browse instances and Discover freely, while requiring a signed in Microsoft account to download Minecraft, launch the game, or edit skins and capes in the Wardrobe.
    Added automatic cleanup on startup that removes any previously saved offline sessions.
    Added lightweight anonymous active session heartbeat pings while the launcher is running to power live active player counts.

Other Improvements

    Embedded the Microsoft OAuth Client ID at compile time with XOR masking during builds so no plaintext .env file is ever packaged into releases.
    Removed pinned promotional projects from the Discover Mods and Data Packs listings along with their custom winter card decoration code and styles.
    Split the monolithic global frontend state object into isolated domain owned stores across core, runtime, Discover, instance, login, shell, updater, and individual page modules.
    Added the GNU GPL v3 license and updated the README to clarify Microsoft account requirements.

# Bogged Launcher 26.1.0

New Features

    Redesigned the Wardrobe page with a dedicated 3D character preview stage, floating username tag, live skin search, Add skin button, and collapsible Saved skins and Capes sections.
    Added full body 3D WebGL thumbnail previews for every saved skin card using a shared offscreen renderer.
    Added the custom Minecraft font for the Wardrobe character nametag and account names inside the profile switcher menu.
    Added hidden winter easter eggs including periodic automatic snow blizzards, a secret snow keyword blizzard trigger, a golden crowned snowman after smashing three snowmen quickly, and occasional shooting stars.

Other Improvements

    Persisted the main shell and left sidebar DOM across page updates so navigation and in page filtering no longer rebuild the sidebar or flicker icons.
    Migrated the mod and pack metadata cache from localStorage to asynchronous IndexedDB with automatic LRU eviction and legacy storage migration.
    Replaced Windows PowerShell folder and URL launching with native explorer and ShellExecute handlers, adding subfolder path traversal protection and strict URL scheme validation.
    Paused background WebGL and winter canvas render loops automatically while the launcher window is hidden or minimized, and precomputed the snowbank ground curve for lower CPU usage.
    Optimized batch mod and pack icon DOM updates using single pass lookup maps instead of repeated DOM queries.
    Removed unused legacy frontend modules, unreachable overview subtab code, dead Rust functions, redundant comments, and all remaining Rust compiler warnings.
    Standardized all remaining backend error messages to clear English across authentication, instances, loaders, modpacks, skins, and Mojang downloads.

Bug Fixes

    Fixed non fatal async command rejections and transient UI errors triggering full screen kernel panic overlays instead of clean error toasts.
    Fixed PowerShell execution failures when opening instance folders, external links, or Minecraft Bedrock Edition on Windows.
    Fixed inverted WebGL triangle winding that caused front faces of 3D character skins to be culled and appear hollow.
    Fixed transparent holes appearing on the back of Classic character arms and legs, and corrected cape orientation and swing direction so capes no longer clip into the body.
    Fixed the Wardrobe 3D viewer starting overly zoomed in and cropping skin hats and feet on cards.
    Fixed Wardrobe control chips below the character being unclickable while remote skin or cape textures were loading.
    Fixed the Apply skin button remaining visible even after the selected skin and variant were already applied.
    Fixed legacy 64x32 skins failing to render left arms and legs by normalizing them to 64x64 before upload.
    Fixed unsafe unwrap usage in offline login and guarded all previously unhandled frontend command invocations.

# Bogged Launcher 26.0.9

New Features

    Rebuilt the Home page into an instance library grid with search, sorting, custom instance icons, and direct navigation into each instance's Mods tab.
    Added Minecraft Bedrock Edition support in the Create Instance dialog with dedicated launcher detection and launch flow.
    Added custom loader logos for Vanilla, Fabric, Forge, NeoForge, Quilt, and Bedrock along with a rotating modded loader icon during instance creation.
    Separated instance content management into dedicated Mods, Resource Packs, Data Packs, and Shaders tabs with direct Modrinth installation.
    Replaced the Versions rail tab with a global Screenshots gallery supporting search, sorting, grouping by date or instance, collapsible sections, and full preview.
    Redesigned the Worlds tab with world thumbnails, relative timestamps, quick Play action, and a three dot menu for opening the world folder or deleting with confirmation.
    Added a persistent Winter Update canvas at the bottom of the launcher with falling snow, accumulating snow drifts, directional Gara animations rolling three snowballs to build smiling snowmen, and click to shatter snowmen that thicken the snow layer.
    Added pinned Structures and Structures+ recommendations with snowy card caps, pine trees, and snowmen at the top of the first page of Discover Mods and Data Packs when the search bar is empty.
    Added instant live search in Discover so results update automatically as you type without pressing Enter.
    Added automatic Modrinth logo and title resolution plus click to open project details for installed Shaders, Data Packs, and Resource Packs inside instances, matching the Mods tab.
    Added a transparent progress bar Play button that displays live download and launch progress directly inside the button.
    Added an automatic update popup dialog that highlights the highest available semantic release version and handles background downloading and installation.

Other Improvements

    Refactored the frontend JavaScript from a single monolithic app.js into modular ES modules split across core, pages, modals, and services.
    Added parallel multi threaded SHA1 hashing for both mods and packs to resolve Modrinth metadata and icons rapidly in batches.
    Moved Microsoft Azure OAuth client configuration out of the Settings UI into environment variables.
    Refreshed the overall dark UI theme and removed visual clutter such as synced badges, green status dots, and redundant folder buttons.
    Added a back navigation return path so opening a Modrinth project page from an instance returns directly to that instance.
    Updated the root README with launcher screenshots, feature overview, and build instructions.

Bug Fixes

    Fixed an issue where existing instances inside the Roaming instances directory were occasionally not detected on startup.
    Fixed slow or missing mod icons when switching between instances by adding request sequence guards and parallel batch lookups.
    Fixed clicking the Install button on Discover cards accidentally opening the project detail view at the same time.
    Fixed pinned winter cards remaining visible during Discover searches and adjusted excess spacing between snowy cards.
    Fixed clicking installed mods inside an instance failing to navigate to the project detail view.
    Fixed remaining Turkish strings appearing in the interface and updater messages when English was selected.
    Fixed missing updater module compilation error and cleaned up unused Rust imports.
