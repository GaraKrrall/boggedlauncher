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
