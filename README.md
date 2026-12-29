# CPMX2077

**A Linux-native mod manager for Cyberpunk 2077**, for the game running under
Proton (Steam) or Heroic (GOG). It finds your game, installs mods the way
each one expects, keeps track of every file, and tells you which mod broke
your game when something goes wrong.

[![build](https://github.com/Higher-dimentionalSemanticsFanatic/LinuxCPMX2077/actions/workflows/build.yml/badge.svg)](https://github.com/Higher-dimentionalSemanticsFanatic/LinuxCPMX2077/actions/workflows/build.yml)
[![latest release](https://img.shields.io/github/v/release/Higher-dimentionalSemanticsFanatic/LinuxCPMX2077?include_prereleases&label=release)](https://github.com/Higher-dimentionalSemanticsFanatic/LinuxCPMX2077/releases)
[![license: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

![Installed mods: the mod list with game version and profiles above it, and the Netrunner panel below showing conflicts for the selected mod](docs/images/installed-mods.png)

## Download

**Current version: [v0.11.0](https://github.com/Higher-dimentionalSemanticsFanatic/LinuxCPMX2077/releases/tag/v0.11.0)** (pre-release).
Get the AppImage (`CPMX2077_0.11.0_amd64.AppImage`) from that page, make it
executable (`chmod +x`) and run it. `SHA256SUMS` on the same page lists the
checksum of every file. A Windows installer
(`CPMX2077_0.11.0_x64-setup.exe`) is built too; see
[Windows](#windows-preview).

- **New here?** Follow [Getting started](docs/getting-started.md): install,
  connect Nexus, set up the frameworks and Proton, and install your first mod.
  The app also opens a short introduction tour on first start (Settings →
  Start tour shows it again), and a First setup checklist in Installed mods
  ticks off frameworks, Linux setup and the Nexus account.
- **Reference:** the [user guide](docs/user-guide.md) explains how the app
  works and what every tab and button does, plus troubleshooting.

Pedals, a wheel or a flight stick the game doesn't read? That is a separate
game mod, [CyberHID](https://github.com/Higher-dimentionalSemanticsFanatic/CyberHID):
Get mods › GitHub lists it, and on Linux the Game panel sets the
`PROTON_ENABLE_HIDRAW` launch option it needs for the connected controllers.

## Highlights

- **Installs mods properly**: FOMOD installers as an in-app wizard, REDmod,
  CET, RED4ext, redscript, ArchiveXL and TweakXL layouts, loose files. Never
  overwrites another mod's files without asking. Uninstalling puts back what
  was there before and takes out the settings, logs and generated files the
  mod left.
- **Handles game updates**: clears caches built for the old version and lists
  the frameworks that need a new release.
- **Fixes the Linux side for you**: the Visual C++ runtime in the Proton
  prefix and the Steam launch options mods need, each with an Undo.
- **Featured GitHub mods**: frameworks, libraries (Audioware, Mod Settings,
  Input Loader, ...) and mods published as GitHub releases, installed with
  what they need.
- **Nexus Mods and GitHub in the app**: browse, download, verify and install,
  with a download queue and update checks.
- **Netrunner panel**: one place to see what's wrong, docked under the
  installed mods list and following the mod you select there. A file map of
  everything mods installed, a graph of how mods interact, a conflicts check
  that needs no AI, and crash and log analysis that names the mod behind an
  error.
- **Safe downloads**: Nexus files must match the checksum Nexus knows for
  them, GitHub files the SHA-256 GitHub publishes, and archives are unpacked
  with zip-bomb and path checks.

| | |
|---|---|
| ![Netrunner panel: conflicts for the selected mod](docs/images/netrunner.png) | ![File map: every file mods installed, by game folder, with the mod it came from and its status](docs/images/file-map.png) |
| **Netrunner** follows the selected mod and lists what needs attention. | **File map** shows which mod owns each file. |
| ![Graph: mods, the frameworks they need and what they touch, as a flowchart with clashes in red](docs/images/graph.png) | ![Crashes and logs: the last game start step by step, with the first step that failed marked](docs/images/crashes.png) |
| **Mod interaction** shows how mods connect and where they clash. | **Crashes & logs** walks through the last start and marks where it broke. |
| ![Canvas: installed mods as tiles, one column per tag, with Figure buttons on the character and clothing columns](docs/images/installed-mods-canvas.png) | ![Figure: a drawn body with a slot per body part and clothing slot, each holding the mods placed there](docs/images/figure.png) |
| **Canvas** sorts mods into columns by tag, category or source. | **Figure** places character and clothing mods on a body by the files they change. |

Screenshots show sample data, with file locations blurred.

## What it does

- **Finds the game**: scans every Steam library (native, Flatpak, Snap) and
  Heroic's GOG installs, reads the Steam build id and the executable's version,
  locates the Proton prefix, and detects CET, RED4ext, redscript, ArchiveXL,
  TweakXL, Codeware and REDmod.
- **Linux setup, fixed for you**: checks what mods need from Proton/Wine and
  fixes it after one confirmation, each with an Undo: installs the Visual C++
  2015-2022 runtime into the prefix (`vcrun2022` via protontricks, or
  winetricks with the game's own Proton/Wine build), sets Steam's launch
  options (`WINEDLLOVERRIDES="winmm,version=n,b" %command% --launcher-skip`,
  plus `-modded` for REDmod; only while Steam is closed), sets the same DLL overrides in a
  Heroic prefix, and merges mod folders that exist under two spellings.
  With an HDR10 display it checks what the game needs to offer HDR under
  Proton (Wayland session, desktop HDR, driver version, a Proton build with
  the Wine Wayland driver or gamescope) and adds the HDR variables to the
  launch options. With CyberHID installed it lists the connected wheels,
  pedals and sticks in `PROTON_ENABLE_HIDRAW` and checks their
  `/dev/hidraw` access.
  Installing a mod that needs one of these asks to set it up straight away.
- **Tracks everything** in a SQLite library (`~/.local/share/cp2077-modmanager/`):
  each mod, its source, the game build it was installed on, the archive's
  SHA-256/MD5, and every file it put into the game with its SHA-256.
- **Installs archives** (`.zip`, `.7z`; `.rar` via system `bsdtar`/`unrar`)
  the way each mod expects:
  - **FOMOD installers** run as an in-app wizard: steps, option groups and
    their pick-one/pick-any rules, recommended/required/not-usable options
    (including ones that depend on files already in the game, e.g. "needs
    CET"), condition flags, hidden steps, conditional files and priorities.
    Installer images are shown; UTF-16 XML is handled.
  - Game-root layouts (even wrapped in a folder): CET, RED4ext, redscript,
    ArchiveXL/TweakXL, `engine/` configs.
  - Standalone CET mod folders (with `init.lua`) go to
    `bin/x64/plugins/cyber_engine_tweaks/mods/`.
  - REDmod folders (`info.json` + `archives/`, `scripts/`, …) go to `mods/`,
    with `-modded` added to the launch options by the Linux setup. A switch
    next to REDmod in the Game panel enables or disables REDmod mods, and
    `--launcher-skip` keeps CD Projekt's REDprelauncher from opening.
  - Loose `.archive` / `.xl` / `.reds` / tweak files.
- **Conflicts**: refuses to overwrite another mod's files unless you allow it;
  uninstalling the winner restores the loser's copy, and original game files
  are backed up and restored.
- **Clean uninstall**: files a mod changed or created since install, and files
  generated for it (Input Loader's merged button files, the compiled script
  cache), are moved out of the game folder to a removed-files folder. The
  confirmation lists the mods that need the one being removed.
- **Switching versions**: installing another version of an installed mod
  (from an archive, the Downloads tab, Nexus or GitHub) replaces it in place:
  the old files come out, the new ones go in, and a disabled mod stays
  disabled. It counts as the same mod when it comes from the same GitHub
  repository, or installs some of the same files and comes from the same
  Nexus page, has the same name apart from version numbers, or mostly
  overlaps. An optional file from the same Nexus page that shares no files
  with the main one is installed next to it, and so is an add-on file from the
  same GitHub release.
- **Modpacks tab**: browse and search Nexus collections, open one to see
  which of its mods you have, which are missing, turned off or on another
  version, and install the missing ones through the download queue, by
  default into a mod profile of the collection's own (your current mods are
  saved as a profile first).
  Installing from a collection follows it: "Check for updates" asks Nexus
  for new revisions, and opening one shows what the new revision adds,
  changes and drops, with one button to update. Your own tags (with colors,
  as many per mod as you like) sort installed mods your way and stay with a
  mod through updates. A predefined tag set (Visuals › Textures, Lighting,
  Weather & sky…, 13 groups) can be enabled per group, with tag suggestions
  from each mod's Nexus page tags, name, files, TweakXL records and redscript
  targets. "Export mod list" saves your mods, tags and followed
  collections to a JSON file; "Import mod list" applies its tags and offers
  to get the mods you don't have.
- **Dependencies and recommendations**: "Dependencies" in Installed mods
  lists what each mod needs indented under it, from its Nexus page and from
  the frameworks its files use (redscript for `.reds`, ArchiveXL for `.xl`,
  …), marked installed, turned off, already in the game folder or missing,
  with a button to get what's missing (or "Get missing" for all of them),
  plus which mods need it. "Recommendations" lists requirements the author's
  note marks optional, in a different row colour; both can be on together. "Missing on top" lists
  each missing item once, ranked by how many installed mods list it. A mod's
  page in Get mods marks its requirements the same way.
- **Canvas view** in Installed mods: the installed mods as tiles with
  their Nexus pictures, one column per tag, Nexus category, source or
  enabled state, next to the usual list. Characters and Clothing columns
  open the **Figure**: a drawn body with a slot per body part and clothing
  slot (Hair, Eyes, Face, Skin, Outer torso, Legs, Feet, ...), each mod
  placed by its TweakXL item types and game paths (archive paths read with
  WolvenKit), its name or its tag.
- **Mod page** button in Installed mods opens a mod's Nexus or GitHub page
  in Get mods.
- **Ultra+ recommendations**: with the Ultra+ path tracing mod installed, a
  section under Installed mods lists what the Ultra+ team's page recommends next to
  it and what conflicts with it, marks what you have, and queues the missing
  ones. Installed conflicts also show as known problems in Netrunner.
- **Patch-note cross-reference**: a section under Installed mods lists each mod's last
  update (Nexus page or newest release) against the official patch notes
  (built in, 1.04 to 2.51): which game patches came out since, warnings for
  script mods older than Update 2.0's rework and outdated core frameworks,
  plus notes on features a patch added to the base game (metro, Radioport,
  transmog, AutoDrive, …) and mods no longer published on Nexus. Hints only.
- **ReShade**: a section under Installed mods installs ReShade from reshade.me
  (or a setup file you downloaded), checks the DLL inside the setup before
  using it, loads it as `dxgi.dll` (or `d3d12.dll` when that name is taken),
  checks for updates, and uninstalls it without leftovers. Presets stay. On
  Linux it adds ReShade's DLL override to the launch options fix and offers
  Microsoft's shader compiler (`d3dcompiler_47`) for the prefix.
  Shader packs (Standard effects, SweetFX, qUINT, iMMERSE, prod80, AstrayFX,
  FXShaders) install from their GitHub repositories, shaders and textures
  only, one folder per pack. The preset list shows which preset is active,
  switches between them, names effect files a preset needs but that
  aren't installed, and repairs `ReShade.ini` search paths a preset mod
  replaced.
- **OptiScaler FSR4.1.1 Lite**: a section under Installed mods installs OptiScaler from its
  GitHub releases as a tracked mod (as `wininet.dll`, clear of CET, RED4ext
  and ReShade), optionally with AMD's FSR 4.1.1 upscaler DLL (4.1.1.2740,
  checked against AMD's repository). On Linux it adds OptiScaler's DLL
  override to the launch options fix and can set up the FSR 4.1.1 shader
  overrides (exact or lossy) that vkd3d-proton loads through
  `VKD3D_SHADER_OVERRIDE`.
- **RadioEXT**: a section under Installed mods lists radioExt's custom
  stations and creates new ones from your music files (name, FM number,
  volume, icon, web stream, play order, song names from ID3/FLAC/Ogg tags).
  Song files are copied after a content check against their format; each
  station is a tracked mod, so disable, delete and profiles work on it.
  A station icon can be made from a PNG: CPMX2077 writes the texture,
  atlas and `.archive` itself and installs them with the station.
  Installs radioExt from GitHub when it's missing.
- **Enable/disable** without uninstalling: switching a mod off removes its files
  from the game (bringing back whatever they replaced) and keeps the checked
  copy stored at install (**Open stored copy** shows it), so switching it on again needs no re-download. Files the mod changed
  after install, such as its own settings, stay in place and are kept when it
  comes back. Disabled mods are left out of the compatibility check and crash
  analysis.
- **Mods installed by hand**: mods already in the game folder (copied in by
  hand or by another manager) are listed under Installed mods, grouped per
  archive or folder, and included in the compatibility check, graph and
  load-order wins/losses. **Adopt** starts tracking them in place, so they
  can be switched off, verified and uninstalled. **Uninstall** removes one
  without adopting it, moving its files to a removed-files folder.
- **Mod profiles**: named lists of enabled mods, filed under each game
  version. Applying one enables its mods and disables every other installed
  mod in the same game folder; mods updated since still match. The current
  version's chip switches to the stock game (every mod disabled).
- **Multi-select**: select several installed mods to enable, disable,
  tag or uninstall them together, or several downloads to delete them, with one
  confirmation listing what is removed.
- **Netrunner panel** (formerly the Netrunner and Diagnostics tabs): a
  resizable panel under Installed mods › Overview (List or Canvas), folded
  to a strip with the counts when hidden. Tabs: Summary (game setup
  warnings, recent crashes, mods named in log errors, compatibility
  problems), Files (the file map), Conflicts, Mod interaction (the graph),
  Crashes & logs, Launch options (a bracket under each part of the Steam
  launch options, with what it does and which setup fix adds it) and
  WolvenKit. Selecting a mod in the list, the canvas, the graph or the file
  map scopes every tab to it.
- **File map**: a registry-editor style tree of every file mods installed,
  by game folder or by mod, showing which mod owns each file, where it is
  installed and whether it is in use, overridden by a newer mod, missing or
  switched off. A **Load order** view and column give each `.archive` its
  load position (file name or `modlist.txt`, REDmods last) and how many
  shared resources it wins or loses. The order can be changed (drag, or
  "Load first" from a conflict) after a warning; it is written as a
  `modlist.txt` CPMX2077 can remove again, and saved with profiles. “Show in graph” next to a
  finding or a crash suspect lights up the mods involved and what they share.
- **Compatibility check** (no AI needed): every enabled mod is indexed for
  what it touches: game resources inside `.archive` files (and which of them
  replace base-game resources), redscript `@replaceMethod`/`@wrapMethod`/
  `@addField`/`@addMethod`, TweakXL records and properties, ArchiveXL resource
  patches, CET `Override`/`Observe` hooks and RED4ext plugins. Netrunner
  lists hard clashes, overlaps (with which archive wins the
  load order) and frameworks a mod needs that aren't installed.
- **Agent access (read-only MCP)**: `CPMX2077_<version>_amd64.AppImage --mcp`
  serves the mod list, file hashes, the compatibility index and the game's
  logs to an agent such as Claude Code
  (`claude mcp add cp2077-mods -- /path/to/AppImage --mcp`). The database is
  opened read-only, there are no tools that change or run anything, and logs
  are only readable from a fixed list of known locations.
- **WolvenKit**: Netrunner downloads WolvenKit from its GitHub releases
  (the CLI on Linux and Windows, the editor on Windows), shows whether the
  .NET runtime the CLI needs is installed, lists an archive's files, and
  checks radio station icons by reading them back.
- **Crashes & logs**: lists every REDengine crash report in the Proton prefix
  (`REDEngine/ReportQueue`) with what the game reported, the module it crashed
  in (from the crash dump), the mods named, GPU memory and the tracked quest
  step; reads the CET, RED4ext, ArchiveXL, TweakXL, Codeware and
  redscript logs (plus per-mod CET logs and Proton's `steam-1091500.log`),
  sorts errors by game session (the last one first), names the installed mod
  each one mentions, and explains known messages in plain words. A startup
  timeline shows each stage of the last start (RED4ext, its plugins, script
  mods, CET, ArchiveXL, TweakXL, Codeware, crash) and marks the first one that
  failed. A list of known problem mods from the modding wiki's troubleshooting
  guide (`crates/core/data/known_issues.json`) is checked too.
- **Mod interaction graph**: mods, the frameworks they need, the game classes, tweak
  records and resources they touch, with clashes highlighted. "Group by"
  rings or heads the nodes by node type, mod type, tag, Nexus category or
  source; clicking a type in the legend hides or shows it. Selecting a node
  fades the rest by link distance or hides everything unrelated.
- **Verify**: re-hashes a mod's files and reports missing, edited or
  overridden ones.
- **Nexus Mods sign-in**: “Sign in with Nexus Mods” uses Nexus SSO, so you
  log in on nexusmods.com in your browser and the app receives an API key; your
  password never goes through the app. Pasting a personal API key works too.
  Keys live only in the system keyring (Secret Service), never in a file.
- **Browse Nexus Mods in the app**: search by name, and sort the matches or
  all mods with the Trending, Latest added, Latest updated, Most endorsed and
  Most downloaded buttons (paged). A mod's page shows its description as plain
  text, stats and files grouped as on the website (old versions folded away),
  with mods you already have marked “installed”. Click an author's name to list
  all their mods. Adult-flagged mods are hidden unless you turn them on in
  Settings.
- **Nexus downloads**: Premium accounts download and install straight from a
  mod's file list. Free accounts click “Get from Nexus”: the file's page opens
  in a Nexus window inside the app, you sign in and click “Slow download”
  there yourself, and the app catches the `nxm://` link the page sends and
  downloads, verifies and installs the file. Nexus doesn't let free accounts
  download through its API, so that one click on their page is required. “Or
  use your browser” opens the page in your normal browser instead; the app
  offers to register itself as the `nxm://` handler first (also in
  Settings). Pasting a mod URL, ID or `nxm://` link still works. The ⬇ button
  on a mod's card offers its two newest main files, and the download's
  progress shows on the card, on its row in Downloads and in a panel at the
  bottom with one bar per file, side by side. A file you already downloaded is never
  fetched twice: the app installs the copy you have.
- **GitHub as a second source**: the core frameworks (CET, RED4ext,
  redscript, ArchiveXL, TweakXL, Codeware) and many mods ship as GitHub
  releases. Pick the GitHub tile in Get mods to search, or paste `owner/repo` or a
  repository URL, see its releases and download an asset. A download is only
  accepted from GitHub's own hosts and must match the SHA-256 digest GitHub
  publishes for the asset; it then goes through the same installer. Sources
  sit behind one `ModSource` interface (`crates/core/src/sources/`), so more
  can be added. Release lists are cached for 10 minutes to stay within
  GitHub's 60 requests an hour without a token, so a brand-new release can
  take that long to show up.
- **Download queue**: “Select” on the Get mods page lets you pick many mods,
  then “Download all” queues them. GitHub mods and Premium Nexus downloads run
  straight through. For a free account one Nexus window steps through the
  file pages in turn (“Mod 3 of 12”): you click the download button on each,
  and the app downloads and installs that mod in the background while moving
  on to the next page. Skip and Cancel are in the window's “Download queue”
  menu and in the queue panel. Update all uses the same queue.
- **Tags, versions and updates**: the Installed tab can be filtered by tag
  or Nexus category and sorted by name, tag/category, version or source. Downloads show
  the mod version, the game version they were downloaded on, the source, the
  download and install dates and how the file was verified, with a search box
  and sorting by any column. “Check for updates” (also run at start-up) asks
  Nexus and GitHub for newer files; outdated mods get an Update button in the
  Installed and Downloads tabs, and an update replaces the old version in
  place. “Update all” lists every pending update and asks before queueing
  them.
- **Mod list**: each Installed mod shows its Nexus thumbnail (saved locally
  after the first load) and an Enabled switch next to Uninstall.
- **API quota**: the app reads Nexus' `X-RL-*` rate-limit headers, shows how
  many requests are left, stops sending when Nexus says the quota is used up
  (or returns 429) until it resets, and pauses browsing when fewer than 25
  requests remain so downloads and checksum checks still work. Lists and mod
  pages are cached for a few minutes.
- **Terminal**: Settings → *Debug mode* opens a terminal, docked in
  the sidebar or popped out into its own window, that streams every Nexus and GitHub API request and every operation on
  your machine (downloads, checksum checks, extractions, files copied,
  backed up, moved or deleted, Linux setup fixes), with filters, Copy and
  Save…. API keys and signed download links are never shown.
- **App update notice**: on startup (and from Settings → *Check now*) the
  app compares its version with the newest CPMX2077 release on GitHub,
  pre-releases included, and shows a notice with the release notes and a
  link to the release page. Notify only: nothing is downloaded or replaced.

### Windows (preview)

Linux is the main target; the Windows build is an early preview working
towards full support. Run `CPMX2077_<version>_x64-setup.exe` from Releases.
It installs for your user only (no admin rights) and isn't code-signed yet,
so SmartScreen asks once: More info, Run anyway. What differs from Linux:

- **Finding the game**: Steam via the registry and its library folders, GOG
  Galaxy via the registry, and the Epic Games launcher's install manifests.
  Picking the folder by hand works as on Linux.
- **No Linux setup panel**: the game runs natively, so there's no prefix,
  runtime or DLL override to fix. Install the Visual C++ runtime yourself if
  CET or RED4ext ask for it.
- **API key** is kept in Windows Credential Manager.
- **`nxm://` links**: installing doesn't take them over from Vortex or Mod
  Organizer. “Handle nxm:// links” in Settings points them at CPMX2077 (a
  per-user registry entry).
- **Crash reports** are read from `%LOCALAPPDATA%\REDEngine\ReportQueue`.
- **`.rar` archives** use the `tar.exe` that ships with Windows 10 and 11.
- The library lives in `%APPDATA%\cp2077-modmanager\`.

Not yet tested on a real Windows machine: CI builds, lints and unit-tests
the Windows code on Windows.

### Nexus SSO slug

Nexus only allows browser sign-in for applications it has registered, and
identifies them by a slug. Once Nexus issues one, either build with
`NEXUS_SSO_APP_SLUG=<slug>` or enter it under Settings. Until then the API key
field is the way to connect.

## Download safety

- Archive formats are identified by magic bytes, never by extension.
- Entry names with `..`, absolute paths, drive letters, `:` or NUL are
  rejected; symlink entries are refused; extraction writes with `create_new`
  and checks every parent directory resolves inside the target.
- Entry count and *actual* decompressed bytes are capped (zip-bomb defence);
  any failure deletes the partial extraction.
- Files are deployed with atomic temp-file + rename and never written through
  symlinks in the game directory.
- Nexus downloads are only fetched over HTTPS from `nexusmods.com` /
  `nexus-cdn.com` (redirects included), must match the advertised size, and
  their MD5 must be recognised by Nexus for that exact mod and file, otherwise
  the file is discarded.
- GitHub downloads are only fetched over HTTPS from `github.com` and its
  release-asset hosts and must match the asset's published SHA-256 digest.
  Older assets without a digest are marked unverified. WolvenKit is one of
  them, unpacked with the same checks as mod archives into the app's data
  folder.
- The in-app Nexus window has no access to the app's commands. It only hands
  over `nxm://` links; links to other sites open in your browser.

## Building

```sh
# Debian/Ubuntu
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libssl-dev patchelf
cargo install tauri-cli --version "^2" --locked

cargo test --workspace
cd src-tauri && cargo tauri build --bundles appimage
```

On Windows (with the WebView2 runtime, which Windows 10 and 11 include), run
`cargo tauri build --bundles nsis` in `src-tauri`; the installer lands in
`target/release/bundle/nsis/`.

The AppImage lands in `target/release/bundle/appimage/`. CI builds it on every
push (see `.github/workflows/build.yml`). Pushing a version tag that matches
the version in `src-tauri/tauri.conf.json` (e.g. `v0.1.0`), or running the
workflow from the Actions tab with "release" ticked, publishes the AppImage
and the Windows installer as a release with a SHA256SUMS file, then deletes
the older releases (their git tags stay).

## Layout

- `crates/core` – all logic (detection, database, extraction, install, Nexus
  client, secrets); no GUI dependency, fully unit-tested.
- `src-tauri` – Tauri 2 shell exposing core functions as commands.
- `ui` – plain HTML/CSS/JS frontend (no build step).

## Roadmap

- REDmod load order (`redMod deploy`)
- Applying a collection's own load order and settings files
- Full Windows support

## Contributing

Bug reports and pull requests are welcome. See
[CONTRIBUTING.md](CONTRIBUTING.md): run the tests and clippy before pushing,
and update the user docs with every change users can see.

## License and disclaimer

CPMX2077 is free software under the [GNU GPL v3](LICENSE). It is a fan-made
tool and is not made by, endorsed by or affiliated with CD PROJEKT RED or
Nexus Mods. Cyberpunk 2077 is a trademark of CD PROJEKT S.A.
