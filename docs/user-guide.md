# CPMX2077 user guide

A reference for how CPMX2077 works and what each part of the window does.
New here? Start with [Getting started](getting-started.md). Screenshots
show sample data, with file locations blurred.

The app shows tab names, buttons and headings in capitals (INSTALL FROM
ARCHIVE…); this guide writes them in normal case (**Install from
archive…**). The selected tab is the amber one in the left menu.

Two tabs have sections listed under them in the left menu: **Installed
mods** (**Overview**, **ReShade**, **OptiScaler FSR4.1.1 Lite**, **RadioEXT**, **Ultra+
recommendations**, **Patch-note cross-reference**) and **Get mods** (**Browse mods**,
**Modpacks**). **▾** next to the tab shows or hides its sections; the choice
is kept. A section shows in the menu once it applies: ReShade and Patch-note
check once a mod is installed, Ultra+ recommendations once Ultra+ is in the
game. OptiScaler FSR4.1.1 Lite and RadioEXT show whenever a game is selected.

- [How it works](#how-it-works)
- [Game panel](#game-panel)
- [Installed mods](#installed-mods)
- [Modpacks](#modpacks)
- [Netrunner](#netrunner)
- [Get mods](#get-mods)
- [Downloads](#downloads)
- [Settings](#settings)
- [Download safety](#download-safety)
- [Letting Claude look at your mods (MCP)](#letting-claude-look-at-your-mods-mcp)
- [Where things are stored](#where-things-are-stored)
- [Troubleshooting](#troubleshooting)

## How it works

CPMX2077 installs mods straight into the game folder, the way the mods'
authors describe, and remembers every file it put there.

1. **Get an archive**: from Nexus Mods, from a GitHub release, or a `.zip`,
   `.7z` or `.rar` you already have. Downloads are verified before anything
   is unpacked (see [Download safety](#download-safety)) and kept in the
   download folder, one folder per mod.
2. **Work out the layout**: the archive is unpacked into a staging folder
   and the app decides where each file goes:
   - a **FOMOD installer** runs as a wizard where you pick options;
   - files already laid out like the game folder (`bin/`, `archive/`,
     `r6/`, `red4ext/`, `engine/`, `mods/`) go where they say, even inside
     an extra wrapper folder;
   - a CET mod folder (with `init.lua`) goes to
     `bin/x64/plugins/cyber_engine_tweaks/mods/`;
   - a REDmod folder (`info.json` plus `archives/`, `scripts/`, …) goes to
     `mods/`;
   - loose `.archive`, `.xl`, `.reds` and tweak files go to their usual
     folders, loose `.ini` files to `engine/config/platform/pc/`, and ReShade
     presets (an `.ini` with a `Techniques=` line) to `bin/x64/`;
   - an archive holding alternative packs (for example several presets)
     asks which one you want in a **Versions** step;
   - readmes and screenshots are skipped, and downloads that are not game
     mods (only documents, a script, or a standalone program such as a save
     editor) are refused with a message saying why.
3. **Deploy**: each file is written with a safe temp-file-and-rename. If a
   file belongs to another mod, the install stops unless you tick **Allow
   overwriting other mods**. Original game files that get replaced are backed
   up first.
4. **Record**: the library database stores the mod, its source, version,
   the game build it was installed on, the archive's checksums and every
   installed file with its SHA-256. A staged copy of the mod is kept so it
   can be switched off and on again without downloading.
5. **Index**: every enabled mod is scanned for what it touches (game
   resources in `.archive` files, redscript methods, TweakXL records,
   ArchiveXL patches, CET hooks, RED4ext plugins). This index drives the
   compatibility check, the graph and the dependency list.

Uninstalling reverses step 3: the mod's files are removed, a file another
mod had installed underneath comes back, and backed-up game files are
restored. It then takes out what the mod left behind (see
[What uninstall removes](#what-uninstall-removes)).

Installing another version of a mod you have replaces it in place: the old
files come out, the new ones go in, and a disabled mod stays disabled. It
counts as the same mod when it comes from the same GitHub repository, or
when it installs some of the same files and comes from the same Nexus page,
has the same name apart from version numbers, or mostly overlaps. An
optional file from the same Nexus page that shares no files with the main
one is installed next to it instead, and so is an add-on from a GitHub
release: a second file of the same release with no files in common with the
first (the height adjustment of Immersive First Person, for example).

## Game panel

The top of the left-hand menu: the setup items and frameworks of the
install the rest of the app works on. The install list itself (with each
install's folder, version and prefix) is in
[Settings › Game installs](#settings). A drop-down to switch installs shows
here only when more than one is found; while none is found, the panel has
**Rescan** and **Add path…**.

To make the left-hand menu wider or narrower, drag the line between it and
the main area left or right. The width is kept the next time you open the
app, and a docked terminal fills whatever width you choose. Double-click
the line to put it back to the default. With the line selected (Tab to
it), the left and right arrow keys also resize it.

- **Leftover Input Loader files** (Linux and Windows; only when
  `engine/config/platform/pc/input_loader.ini` is in the game folder and
  RED4ext or Input Loader is not) → **Remove** moves that file and the
  merged button files in `r6/cache` out of the game folder. They point the
  game at old button files that nothing rebuilds, for example after RED4ext
  was deleted by hand. Input Loader writes new ones when it runs again.
- **Linux setup items**: what mods need from Proton/Wine, each with a fix
  button and, after a fix, **Undo**. Every fix asks for confirmation first,
  and the app offers fixes on its own after you install a mod that needs one
  (after a download queue, once the whole queue has finished).
  - *Visual C++ runtime* → **Install vcrun2022** (protontricks, Flatpak
    protontricks, or winetricks with the game's own Proton). If protontricks
    crashes with a Python error, the next of these that is installed runs
    instead, and the result line says which one. **Install d3dcompiler_47**
    does the same.
  - *Steam launch options* → **Set launch options** writes
    `WINEDLLOVERRIDES="winmm,version=n,b" %command% --launcher-skip` (plus
    `-modded` when REDmod mods are installed and the REDmod switch is not
    off). `--launcher-skip` starts the game without CD Projekt's
    REDprelauncher window; its Enable mods setting is replaced by the REDmod
    switch under **Frameworks**. With ReShade in the game, its DLL and
    `d3dcompiler_47` join the list:
    `WINEDLLOVERRIDES="winmm,version,dxgi,d3dcompiler_47=n,b" %command% --launcher-skip`.
    With OptiScaler in the game, the name it loads as (`wininet` or `dxgi`)
    joins the list too.
    Other variables and overrides already in your launch options are kept.
    Only works while Steam is closed. **Copy** copies the whole line to paste
    yourself.
  - *Shader compiler for ReShade* (only with ReShade installed) →
    **Install d3dcompiler_47** installs Microsoft's shader compiler into the
    prefix with protontricks or winetricks (winetricks takes the DLL from
    Mozilla's Firefox installer). Wine's own `d3dcompiler_47` fails to
    compile many ReShade effects.
  - *DLL overrides* (Heroic) → **Set overrides** sets `winmm` and `version`
    (and ReShade's DLL and `d3dcompiler_47` with ReShade installed, and
    OptiScaler's DLL with OptiScaler installed) to native-then-builtin in the
    prefix.
  - *FSR 4 shader overrides* (only after you pick **Exact** or **Lossy** in
    the [OptiScaler FSR4.1.1 Lite](#optiscaler-fsr411-lite) section) → **Set launch option** puts
    `VKD3D_SHADER_OVERRIDE='Z:<folder>'` in front of your launch options,
    keeping everything else. With **Off** picked while the variable is still
    set, **Remove launch option** takes it out. Steam closed only; on Heroic,
    **Copy** gives the variable to add under the game's environment
    variables.
  - *CyberHID controllers* (only with
    [CyberHID](https://github.com/Higher-dimentionalSemanticsFanatic/CyberHID)
    installed) → **Set launch option** adds every connected joystick, wheel,
    pedal set or throttle (read from `/sys/class/hidraw`; gamepads are left
    out) to `PROTON_ENABLE_HIDRAW='0x046d/0xc24f,…'`, keeping entries already
    there. Without it Proton passes these controllers through SDL: at most 6
    axes per device, generic axis names, and a device with 6 axes and 14 or
    more buttons turns into an XInput pad, which CyberHID skips. Proton 9 or
    newer. Connect the controllers before Rescan; with none connected the
    item shows as fine. **Undo** puts back the earlier value. Steam closed
    only; on Heroic, **Copy** gives the variable to add under the game's
    environment variables.
  - *CyberHID controller access* (only when a controller's `/dev/hidraw` node
    can't be opened for reading and writing; Proton then keeps it on SDL) →
    **Copy** copies a command that installs a udev rule
    (`/etc/udev/rules.d/70-cyberhid.rules`, `TAG+="uaccess"` for those
    vendor and product ids) and reloads udev. It needs root, so run it in a
    terminal yourself, then Rescan.
  - *Folder names* → **Merge folders** joins mod folders that exist under two
    spellings.
  - *HDR* (only when a connected display lists HDR10/PQ in its EDID) →
    **Set HDR launch options**. Lists what was checked: the display, the
    session (Wayland or X11), the desktop and whether its HDR is enabled
    (read from `kscreen-doctor` on KDE; *not checked* elsewhere), the GPU
    driver (`/proc/driver/nvidia/version` or `vulkaninfo`) and the Proton
    build that last ran the prefix. Requirements:
    - Wayland session with HDR enabled in the desktop's display settings
      (KDE Plasma 6: System Settings › Display & Monitor › Enable HDR;
      GNOME 48 or newer: Settings › Displays). X11 has no HDR output.
    - Mesa 25.1 or newer, or NVIDIA 595 or newer. Older drivers work only
      with `vk_hdr_layer` installed; the app then adds `ENABLE_HDR_WSI=1`.
    - GE-Proton 10 or newer, or proton-cachyos: the button adds
      `PROTON_ENABLE_WAYLAND=1 DXVK_HDR=1`. Valve's Proton has no Wine
      Wayland driver; with `gamescope` installed the button adds
      `DXVK_HDR=1 gamescope -W <width> -H <height> -f --hdr-enabled --force-grab-cursor -- `
      before `%command%` instead (size from the display's preferred mode).
      `--force-grab-cursor` keeps the mouse captured in gamescope; without
      it the camera stops turning at the window edge. A wrapper set by an
      earlier version without it is marked as a problem, and the button adds
      it. With gamescope in use, the item names GE-Proton 10 or newer
      (Steam › Properties › Compatibility) as the way to output HDR without
      gamescope.
      Without either: select GE-Proton in Steam › Properties › Compatibility.
    - Both methods work (GE-Proton 10+ or proton-cachyos, and `gamescope`
      installed): **Set HDR launch options** uses Wine's Wayland driver, and
      **Set HDR with gamescope** uses the gamescope wrapper instead. Once one
      is set, **Use gamescope instead** or **Use Wayland instead** swaps the
      HDR settings and keeps the rest of the launch options. The Wayland
      method runs without a nested compositor, so the mouse is never
      confined to a gamescope window.
    Other launch options are kept; **Undo** removes only the HDR variables
    and the HDR `gamescope` wrapper. Only works while Steam is closed. With
    Heroic, **Copy** copies the variables for Heroic › game settings ›
    Advanced › Environment variables. Once set, pick *HDR10 PQ* in the game's
    Settings › Video › HDR Mode.
    The item stays a problem while the desktop runs the display in HDR and
    the game can't use it (the game then renders SDR inside an HDR signal).
    When the desktop reports HDR disabled on every display, it shows as
    *✓ HDR (desktop in SDR mode)*; desktops that aren't checked count as HDR.
- **Frameworks**: CET, RED4ext, redscript, ArchiveXL, TweakXL, Codeware and
  REDmod, highlighted when present in the game folder. While any of the six
  GitHub frameworks is missing, **Install missing frameworks** under the
  list queues them from GitHub, each after what it needs (REDmod ships with
  the game). Framework problems such as *ArchiveXL is installed but
  RED4ext is missing* are listed above with the same button.
- **REDmod switch** (next to *REDmod*, when `tools/redmod` is in the game
  folder): enables or disables REDmod mods (folders in `mods/`) without
  the REDprelauncher. *enabled* means `-modded` is in Steam's launch
  options; the game then deploys changed REDmods itself at start. Switching
  adds or removes `-modded`, always adds `--launcher-skip`, and is kept:
  **Set launch options** does not add `-modded` back while the switch is
  off. Only works while Steam is closed (Linux and Windows). Hover for the
  number of REDmod mods found. For GOG, Epic and Heroic the switch is
  greyed out (*not Steam*): add `-modded --launcher-skip` to the game
  arguments in that launcher.

## Installed mods

![The Installed mods tab with the game panel on the left](images/installed-mods.png)

The mods CPMX2077 installed in the selected game (**Overview** in the
menu). **List** / **Canvas** above the filters switches between the table
below and the [Canvas view](#canvas-view); the choice is kept. The name
filter, **All tags and categories** and the game version filter apply to
both.

**First setup** checklist: on top of the list while a first-run step is
open. *Core frameworks* (**Install missing frameworks**), *Linux setup*
(**Fix now** offers every open fix in one dialog; not on Windows) and
*Nexus account* (**Connect in Get mods**), each ticked once done. **Hide**
removes it; the same buttons stay in the Game panel and Get mods.

| Column / control | What it does |
|---|---|
| Selection box (first column) | Selects the mod for the actions in the selection bar. It changes nothing on its own; see *Selecting several mods* below. |
| Picture | The mod's thumbnail from its Nexus page, fetched once and saved in `~/.cache/cp2077-modmanager/thumbnails/` (Windows: `%LOCALAPPDATA%\cp2077-modmanager\thumbnails`), so the list shows it offline. Needs a connected Nexus account the first time; a plain box stands in for mods without a Nexus page or picture. Hidden when the window is narrower than 1400 px. The picture URL is checked against Nexus again after 30 days. |
| **Name / Tags & category / Mod version / Source** | Click a heading to sort (*Tags & category* sorts by a mod's first tag, then its Nexus category). **Mod version** is the mod's own version (the game version is under **Installed on game**). A mod's tags show as chips: **+ Tag** (or **+** once it has one) adds one of your tags (see [Modpacks](#modpacks)), **×** on a chip takes it off. Dashed chips are suggested tags from the predefined tag set: click to add, **×** to dismiss. A mod can have any number of tags. The Nexus category is shown under them, behind a small Nexus Mods logo, so it isn't mistaken for a CPMX2077 tag. |
| **Installed** | The date the mod went into this game (hover for the time). Click the heading to sort newest first, for example to find what was added before the game started crashing. For adopted mods (see [Not installed by CPMX2077](#not-installed-by-cpmx2077)) it is the date of their newest file. |
| **Installed on game** | The game version when the mod went in. *game updated since* means the game has been patched since: red when an update or the patch-note cross-reference names the mod, plain when neither does (hover for both builds). A second badge comes from the [patch-note cross-reference](#patch-note-cross-reference): *updated before 2.1* (the mod's last update is older than that game patch; red for a warning), *predates game 2.51* (a core framework's file is older than a game patch and a newer release exists), *unlisted on Nexus*. Hover it for the details. |
| **Update to …** | Appears when a newer file is available. *Switch to stable …* appears when you run a pre-release and a stable release is out. |
| **Mod page** | Opens the mod's page in **Get mods** (description, files, requirements), for mods from Nexus or GitHub. From there **Open on nexusmods.com** opens the website. Not shown for mods installed from an archive on disk. |
| **Verify** | Re-hashes the mod's files and reports missing, edited or overridden ones. |
| **Open stored copy** | Shown instead of **Verify** on a disabled mod. Opens the folder with the copy **Enabled** puts back (`~/.local/share/cp2077-modmanager/staging/<number>/`; Windows: `%APPDATA%\cp2077-modmanager\staging\<number>\`). |
| **Enabled** switch | The slider next to **Uninstall**. Off disables a mod without uninstalling it: its files are removed from the game folder, game files it replaced are restored, and the copy CPMX2077 stored at install stays in its storage folder (see **Open stored copy**). On puts the files back from that copy, no download needed. Files the mod changed after install (its own settings) stay in the game. Disabled mods are left out of compatibility and crash checks. Hover the **Enabled** heading for the difference to **Uninstall**. |
| **Uninstall** | Removes the mod and its stored copy, restores what it replaced, and takes out what it left behind (see [What uninstall removes](#what-uninstall-removes)). The confirmation lists the enabled mods that need this one. The downloaded archive is not deleted: the confirmation names it, and **Install** on its row in [Downloads](#downloads) reinstalls the mod. |

**Narrow windows**: below the default window size, long file names break,
the buttons get smaller and the **Files** and **Installed** columns are left
out; near the smallest window size **Source** is left out too. **Enabled**
and **Uninstall** stay on screen. A wider window brings the columns back.

**Enabled** vs **Uninstall**: switching **Enabled** off keeps the mod in the
list with a stored copy, so it can come back without a download.
**Uninstall** deletes the stored copy and removes the mod from the list; its
confirmation points at **Enabled** for keeping the mod. The archive in
**Downloads** stays, so the mod can be reinstalled from there without a new
download; delete it there to free the space. Mods put in with **Install from
archive…** have no Downloads entry: the archive stays where you picked it,
and **Install from archive…** reinstalls it.

**What Enabled and Uninstall do**, under the list, opens the same
explanation in the app, with the folders' full paths.

#### What uninstall removes

- The files the mod installed. Backed-up game files and files of a mod
  underneath come back.
- Files the mod shipped that were changed since, such as edited settings.
- Everything else in the mod's own folder: settings, databases and logs
  written since install. A mod's own folder is its CET folder under
  `bin/x64/plugins/cyber_engine_tweaks/mods/`, its plugin folder under
  `red4ext/plugins/`, its REDmod folder under `mods/`, or its radio station.
  Cyber Engine Tweaks, RED4ext and Input Loader also take their settings and
  logs.
- Files generated because of the mod. With **Input Loader** or **RED4ext**:
  `input_loader.ini` and the merged button files in `r6/cache`. With
  **redscript** or a REDmod mod: the compiled script cache `r6/cache/modded`.
  The game and frameworks rebuild these at the next launch.

The extra files are not deleted. They are moved to
`~/.local/share/cp2077-modmanager/removed-files/<date> <mod name>/`
(Windows: `%APPDATA%\cp2077-modmanager\removed-files\`) with the same
paths they had in the game folder, so settings can be copied back. The
message after uninstalling gives the folder. Delete it when you don't need
it.

Left in place:

- A changed file that may be the game's own (outside the mod folders, and
  either not a settings file or one the mod had replaced). The message names
  it; **Verify integrity of game files** in Steam restores the original.
- A folder that holds another installed mod's files: only this mod's own
  files come out of it.
- A folder that already held a different copy of the mod before it was
  installed: that copy comes back.

**Enabled** off removes generated files the same way, and keeps the mod's
settings in the game.

### Not installed by CPMX2077

A section under the list, shown when the game folder holds mods CPMX2077
has no record of: copied in by hand, or put there by another mod manager.
They are grouped the way they are installed: one `.archive` in
`archive/pc/mod` with the ArchiveXL `.xl` files named after it, one REDmod
folder in `mods/`, one CET mod folder, one RED4ext plugin folder (ArchiveXL,
TweakXL and Codeware are frameworks and are listed in the Game panel
instead), and one entry in `r6/scripts` or `r6/tweaks`. Log files and
`.disabled` files are left out. A folder that holds a file of an installed
mod belongs to that mod (files it wrote itself, such as settings) and is
not listed.

| Column / control | What it does |
|---|---|
| **Name / Type / Location** | The archive or folder name, what kind of mod it is, and where it is in the game folder. |
| **Files / Size / Modified** | How many files it has, their total size and the date of the newest one. |
| **Open folder** | Opens the folder that holds it. |
| **Adopt** | Records its files and their SHA-256 hashes and stores a copy, the same as an install. It then appears in the list above with the source *Adopted*, and **Enabled**, **Verify** and **Uninstall** work on it. Nothing in the game folder changes. Uninstalling an adopted mod deletes its files: there is no archive to reinstall it from. |
| **Adopt all** | Adopts every mod in the section after one confirmation listing them. |

These mods are included in [Conflicts](#conflicts), the
[Mod interaction](#mod-interaction) graph and the File map's **wins N / loses M** counts with
*(untracked)* after their name, whether or not you adopt them. They can't
be switched off until they are adopted.

### Canvas view

![Canvas view grouped by tag](images/installed-mods-canvas.png)

**Canvas** shows the same mods as tiles, one column per group, so you can
see at a glance which mods carry which tag.

- **Group by**: **Tag** (one column per tag in your tag list order, then
  *No tags*), **Tag group** (one column per enabled group of the
  [predefined tag set](#modpacks), *Your tags* for your own tags, then *No
  tags*), **Nexus category** (headings marked with the Nexus Mods logo), **Source** (Nexus, GitHub, Local, …) or
  **Enabled / disabled**. The column heading shows the group's mod count.
- A mod with several tags shows in each of its tag columns; the dots after
  its name are its other tags, in their colors.
- The number on the right of a tile is the mod's file count. **▲** marks an
  available update. Faded, dashed tiles are disabled mods; untick **Show
  disabled** to hide them.
- Click a tile to select it: the [Netrunner panel](#netrunner) below shows
  that mod. Double-click a tile to open that mod in **List** (name filter
  set to it). Click a tag or category heading to show that group in
  **List**.
- Hover a tile for its state, file count, tags and Nexus category.
- Tiles show the mod's Nexus picture on the left (a dark square for mods
  without a Nexus page or picture).

#### Figure

Columns of the **Characters** and **Clothing** tag groups (Body, Face &
hair, Skin & tattoos, Makeup, Character preset, NPC appearance, Outfits,
Accessories, Wardrobe & transmog, Atelier shop, Armor stats, or the whole
group under **Group by: Tag group**) have a **Figure** button in their
heading. It opens the Character figure: a drawn body with a slot for each
body part on the left (Hair, Eyes, Face, Makeup, Skin, Tattoos & scars,
Body) and each clothing slot on the right (Head, Face wear, Outer torso,
Inner torso, Accessories, Legs, Feet). Tags without a body part (Full
outfits, Character preset, NPC appearance, Wardrobe & transmog, Atelier
shop, Armor stats) sit in a row under the figure. The slot of the column you
came from is lit. **‹ Board** goes back to the columns.

![The Character figure with mods in the Hair, Face wear, Outer torso and Skin slots](images/figure.png)

- Each slot shows its name, mod count, **▲** count of available updates
  and the mods' pictures with their names. A line runs from the slot to its
  point on the body. Hover a slot or a picture to light its lines; a mod in
  several slots lights all of them.
- The badge on a picture says where the slot came from: **FILES** (the mod's
  TweakXL item types such as `Items.GenericOuterChestClothing`, or game
  paths in its tweak, ArchiveXL or archive files, such as garment meshes
  `t2_…` for outer torso or `base\characters\common\hair\`), **NAME**
  (words in the mod name, such as *jacket*, *boots*, *ponytail*) or **TAG**
  (only the tag: Face & hair goes to Face, Skin & tattoos to Skin, Outfits
  to Full outfits, Accessories to Accessories). An Outfits mod in three or
  more clothing slots also shows under Full outfits.
- A slot shows as many pictures as fit the window (one to three). With more
  mods, **+N List all** opens a list of every mod in the slot inside the
  figure, scrolling on its own, with **Filter by name** (from nine mods),
  **Open in List** (the List view filtered to that tag) and **✕**. Click
  outside it or press **Esc** to close it.
- **+ Get mods** opens Get mods searching Nexus for the slot's name.
- Click a picture to select the mod for the [Netrunner panel](#netrunner);
  double-click to open it in **List**, as on the board.
- **Read archive paths** (shown when mods have `.archive` files) lists those
  archives with the WolvenKit CLI from [Netrunner › WolvenKit](#netrunner),
  so their game paths set the slots. The listing is saved per archive file
  (by SHA-256) in the app data folder (`figure-archives`), so each archive is
  read once. Next to it: how many mods with archives have been read. Without
  the WolvenKit CLI and .NET the button is greyed out. Without WolvenKit,
  slots come from tweak and ArchiveXL files, names and tags.
- Filters above (name, tag, game version, **Show disabled**) apply to the
  figure too. Mods without a Characters or Clothing tag stay on the board;
  the line under the figure counts them.

### Selecting several mods

- Tick the box in the first column of each mod. **Shift**-click a second box
  to select every mod between the two. The box in the header selects every
  mod the current filters show.
- With at least one mod selected, a bar above the list shows the count and:
  - **Enable**: switches the selected disabled mods on. A mod whose files
    conflict with an enabled mod is left off and named in the report; switch
    it on with its own **Enabled** switch to choose which mod's files win.
  - **Disable**: switches the selected enabled mods off.
  - **Add tag…** / **Remove tag…**: puts one of your tags on every selected
    mod, or takes it off (shown once you have tags).
  - **Uninstall**: one confirmation lists every selected mod and the enabled
    mods that need one of them, then uninstalls them, newest install first,
    so files one mod replaced are put back in order.
  - **Clear selection**.
- Changing the filter drops hidden mods from the selection, so an action only
  touches mods on screen.

Above the list:

- **Allow overwriting other mods**: lets the next install replace files that
  belong to another mod. Uninstalling the winner later restores the loser's
  copy.
- **Check for updates** asks Nexus and GitHub for newer files (also runs at
  start-up). **Update all** checks first (unless a check ran in the last
  10 minutes), then lists every mod with a newer file, current version →
  new version, and asks **Proceed** or **Cancel**. **Proceed** puts them all
  in the download queue: GitHub files and Nexus files on a Premium account
  download through the API; on a free account the Nexus window steps
  through the files, one **Slow download** click each. Each update
  replaces the installed version and keeps its tags.
- **Install from archive…** installs a `.zip`, `.7z` or `.rar` from disk.
- **Game version and profiles**: one column per game version the app has
  seen, oldest on the left. Each column shows the game version on top
  (*current* on the version installed now, with the number of mods
  installed on it), then, on the current version, the solid **Stock** tag,
  then a dropdown with that version's mod profiles (named lists of enabled
  mods). The dropdown is closed by default and shows the active profile's
  name, or **Profiles (N)**; click it to list the profile chips and
  **+ Profile**. Each profile chip shows its name, mod count and what
  applying it would change; *active* (green dot) means the enabled mods
  match it now. Click a chip or **Stock** to show its actions under the
  ribbon.
  - **Stock** (*no mods*, or *active* when every mod is off) is the stock game:
    **Apply** disables every enabled mod (stored copies are kept; files not
    installed by CPMX2077 stay in the game folder) and removes a load order
    set in CPMX2077. When the enabled mods
    match no profile, it first offers to save them as *Before stock*, so
    one click brings them back.
  - **+ Profile** (current version only): type a name and click **Save N
    enabled mods as profile**. Names are up to 60 characters and unique per
    game version.
  - On a profile:
    - **Apply**: one confirmation lists the mods to enable, to disable and
      the profile's mods that are no longer installed (skipped). Then it
      enables the profile's mods and disables every other installed mod,
      in the same game folder. A mod whose files conflict with an enabled
      mod stays off and is named in the report. A profile saved under an
      older game version can be applied too; the confirmation names both
      versions, since mods may need updates.
    - **Update from enabled mods**: replace the profile's list with the mods
      enabled now (and the archive [load order](#file-map)).
    - **Rename**, **Delete** (installed mods are not changed).
  - Mods are matched by their Nexus mod, source listing or (manual installs)
    name, so a mod updated after the profile was saved still counts. Where a
    mod has several files installed (main plus optional file), only the
    files in the profile are enabled.
  - Modpack profiles: installing from a collection with **Separate profile**
    ticked (see [Modpacks](#modpacks)) creates a profile named after the
    collection; its chip tooltip names the collection.
- **Filter by name**: shows mods whose name or archive name contains the
  text.
- **Tag and category filter**: one of your tags (or *No tags*), or a Nexus
  category.
- **Game version filter** (with two or more game versions seen): the mods
  installed on one version. For an older version, a summary shows what you
  had when the game updated and what changed since (updated, turned off,
  removed, added).
- **Dependencies** and **Recommendations** are two checkboxes that add rows
  under each mod; turn on either, both, or neither (plain list). With both
  on, each mod's dependencies come first, then its recommendations, each row
  in its own colour.
- **Dependencies** (teal rows) lists what each mod needs, indented under it:
  its Nexus page's requirements and the frameworks its files use (redscript
  for `.reds`, ArchiveXL for `.xl`, …). Each is marked installed, turned off,
  already in the game folder, or missing, with a button to get it (**Turn
  on**, **Install** from GitHub, **Get from Nexus**, or **Open link** for
  off-site requirements). The requirements come from each mod's Nexus page,
  asked again once a day, so a requirement you have never installed still
  shows up as missing. A requirement hosted outside Nexus whose presence
  can't be checked is marked **not verified**. A mod with nothing found in
  either source shows "No requirements listed on its Nexus page; no
  framework use found in its files" (or "No Nexus page to read requirements
  from" for mods not installed from Nexus). Under a mod that others need, a
  "Needed by" line names them.
- **Recommendations** (amber rows) lists the Nexus requirements whose
  author's note marks them optional: notes such as "optional",
  "recommended", "only if you want …" or "not required". A requirement the
  mod's files use is always a dependency, whatever its note says. Under a mod
  that others recommend, a "Recommended by" line names them.
- **Missing on top** (on by default) puts a block above the mods with each
  missing dependency once (and, below it, each missing recommendation), the number of turned-on mods
  that list it in front, most first, and the mods that list it. Mods with
  something missing sort above the rest, keeping the column sort within each
  part.
- The line next to the buttons counts what is missing for your turned-on
  mods, and **Get missing (N)** queues all of it at once (whatever the
  checked boxes show): core frameworks from GitHub,
  everything else from Nexus.

### Ultra+ recommendations

When [Ultra+](https://www.nexusmods.com/cyberpunk2077/mods/10490) (the path
tracing mod) is installed, through CPMX2077 or by hand or with Ultra+
Manager, **Ultra+ recommendations** appears under Installed mods in the
menu. It shows
what the Ultra+ team's
[Cyberpunk page](https://theultraplace.com/games/cyberpunk2077/) lists, and
where each mod stands in your game. The heading line sums it up (conflicting
mods installed, how many recommended mods you have, and a missing
requirement).

- **Conflicts with Ultra+ path tracing**: mods the Ultra+ team says don't
  work with its path tracing. Ones you have are marked *installed* in red,
  with **Turn off**; ones you turned off or don't have are marked green
  (*turned off*, *not installed*). Also listed: RedHotTools, which Ultra+ itself checks for
  at start-up because it turns Ultra+'s V5 lighting off.
- **Recommended for path tracing and ray tracing**: mods the Ultra+ team
  suggests alongside it, with notes such as The Nullifier's "set 'Fix Broken
  PT Lights' to disabled". **Get** adds a missing one to the download queue,
  **Turn on** switches one back on, and **Get all missing** queues them all.
- **Also recommended for ray tracing only**: Ultra+ doesn't fix ray traced
  lighting, so the Ultra+ team suggests these when you play with ray tracing.
  Several of them are in the conflicts list too, since they don't belong in a
  path tracing setup.
- **Required** appears only when Cyber Engine Tweaks or RED4ext is missing.
- **Refresh from Ultra+ page** reads the lists again from the Ultra+ team's
  page (its public source on GitLab) and keeps them. Until you do, the card
  uses a copy built into the app; the line under the heading says which.
- **Open the Ultra+ page** opens the page in your browser. **Open Project
  Ultrapunk modpack** opens the collection the page suggests instead of
  adding mods one by one.

*not installed* means CPMX2077 didn't install it; a mod you copied in by hand
can't be told apart by name. Installed conflicts and the setting notes also
show under **Known problems** in the Netrunner panel's
[Crashes & logs](#crashes--logs).

### Patch-note cross-reference

![The Patch-note cross-reference section listing mods by last update](images/patch-note-check.png)

The **Patch-note cross-reference** section (under Installed mods in the menu) compares
each turned-on mod's **last update** with the game's official patch notes
(cyberpunk.net), from Hotfix 1.04 to Patch 2.51. The list is built into the
app; the line under the heading says when it was last compared with the
official notes. The heading line counts the mods last updated before a game
patch and the warnings, and shows the game version used (from the game's
exe; when it can't be read, every listed patch counts). Nothing is changed
or turned off: these are hints.

Last update dates:

- **Nexus page**: the date Nexus gives for the mod page's last update.
- **newest release**: for GitHub mods, the newest release's date.
- **installed file**: until the two above are read, the installed file's
  upload date (Nexus puts it in every file name).
- **Read release dates** asks Nexus (one request per 50 mods) for each mod
  page's last update, summary and page status, and GitHub for release dates,
  and keeps them in the library database. It also runs once by itself the
  first time you open the section without dates. Without a Nexus API key
  only GitHub is read. Mods that couldn't be read are listed under the
  button.

The table lists the mods last updated before a game patch, the longest
without an update first:

| Column | What it shows |
|---|---|
| **Last update** | The date and where it came from. |
| **Game patches since** | *before 2.1* is the first game patch released after the mod's last update; then how many patches came out since. **Patch 2.1 notes** opens that patch's official notes. |
| Notes under it | *Game 2.0 reworked: …* (the mod is older than Update 2.0, which reworked perk trees, cyberware, the NCPD, vehicle combat and enemy scaling). *Possibly covered by game 2.1: …* (the mod's name or Nexus summary matches a feature that patch added, such as the NCART metro, Radioport, transmog, AutoDrive or the vignette toggle; some mods are matched by their Nexus id). *Installed file: …; Nexus page updated since* (check the mod for a newer file). *… file predates game 2.51* for core frameworks. *Nexus page status: removed* (or hidden). |
| **warning** | Mods with scripts, CET, plugins or TweakXL files last updated before Update 2.0, and core frameworks (Cyber Engine Tweaks, RED4ext, redscript, ArchiveXL, TweakXL, Codeware) whose installed file predates a game patch while a newer release exists. The modding wiki's rule: after a game update every core framework needs a release from after that update. |

Mods updated after every game patch you have are folded under **Updated
after game 2.51**. Mods without any date (installed from an archive on
disk, or from a source without dates) are listed at the bottom as *Not
checked*.

### After a game update

The first time CPMX2077 sees a new game version, it shows **Game updated**:

- The compiled script cache (`r6/cache/modded`) and Input Loader's merged
  button files are moved to the removed-files folder. They were built for the
  old version, and are rebuilt at the next launch.
- The installed frameworks are listed: each needs a release made for the new
  version before the game starts with it. Run **Check for updates** under
  **Installed mods**, or switch mods off with **Enabled**.

Uninstalling a mod after an update doesn't put an older version's game file
back over a newer one the update installed.

### ReShade

![The ReShade card with a shader pack and two presets](images/reshade-card.png)

The **ReShade** section (under Installed mods in the menu) installs
[ReShade](https://reshade.me/), the post-processing injector used for
sharpening, colour grading and presets, and keeps it up to date. Its heading
line shows the installed version and the DLL name it loads as, or *not
installed*. Click the heading to open or fold the card.

- **Install ReShade** reads the newest version from reshade.me, downloads
  the standard setup (`ReShade_Setup_<version>.exe`, not the add-on build)
  from reshade.me only, and takes `ReShade64.dll` out of it. Before
  installing, the app checks that the DLL is a 64-bit Windows DLL, that its
  version information names ReShade, and that its version matches the setup's
  file name. reshade.me publishes no checksums, so the SHA-256 of the setup is
  recorded and shown as **Setup SHA-256** instead.
- **Install from setup file…** does the same with a setup you downloaded
  from reshade.me in your browser, for when the app can't reach the site.
- ReShade goes in as `bin/x64/dxgi.dll`, the name it loads under in a
  DirectX 12 game. If another program (an upscaler or another injector)
  already uses `dxgi.dll`, it goes in as `bin/x64/d3d12.dll`; if both names
  are taken, the card names what's using them and installs nothing. A ReShade
  you copied in yourself is backed up and put back when you uninstall.
- If the game has no `bin/x64/ReShade.ini`, the app writes one that points
  ReShade at `bin/x64/reshade-shaders/` for effects and textures. An existing
  `ReShade.ini` is left alone.
- ReShade is listed in the mod table like any mod (source *reshade.me*), so
  the **Enabled** switch, **Verify**, **Uninstall** and the File map work on it.
  The card has **Disable**/**Enable** and **Uninstall** too.
- **Check for updates** reads the newest version from reshade.me and the
  newest commit of each installed shader pack. When ReShade is newer,
  **Update to &lt;version&gt;** installs it in place of the old one under the
  same DLL name; ReShade's settings and your presets stay. A pack with a newer
  commit shows **Update**.
- **Uninstall** removes the DLL, the `ReShade.ini` the app wrote (with any
  changes ReShade made to it) and ReShade's log. Presets you made
  (`ReShadePreset.ini` and others) stay in `bin/x64`.

On Linux the card also shows what ReShade needs from Proton:

- **Launch options** (Steam) or **DLL overrides** (Heroic): *set* when Wine
  loads ReShade's DLL from the game folder first. *not set* shows the line to
  use, with **Copy**; **Set launch options** in the Game panel writes it for
  you while Steam is closed. Without it, ReShade may not load.
- **Shader compiler**: *d3dcompiler_47 native*, or *Wine builtin* with a
  pointer to **Install d3dcompiler_47** in the Game panel.

Right after ReShade is installed, the app offers both fixes in one dialog,
like it does after installing CET or RED4ext. On Windows none of this is
needed and the rows don't show.

**Shader packs** lists effect collections from their authors' GitHub
repositories: Standard effects (the ones ReShade's own installer offers),
SweetFX, qUINT, iMMERSE, prod80, AstrayFX and FXShaders. **Install**
downloads the newest commit of that repository from GitHub and installs only
its shader files (`.fx`, `.fxh`) and textures, each pack in its own folder:
`bin/x64/reshade-shaders/Shaders/<pack>/` and
`bin/x64/reshade-shaders/Textures/<pack>/`, so packs that ship the same
header don't collide. Scripts, readmes and anything else in the repository
are left out. Each pack is a mod row too (*SweetFX (ReShade shaders)*),
with the commit date and id as its version, and **Disable**, **Enable** and
**Uninstall** next to it. GitHub publishes no checksums for these archives;
the commit id pins what was installed.

**Presets** lists the ReShade presets in `bin/x64` and its direct subfolders
(such as `bin/x64/reshade-presets/`): `.ini` files with a `Techniques=`
line, with the mod that installed each one. *active* marks the preset ReShade
loads, whether you picked it here or in ReShade's overlay; **Use** makes
another one active by setting `PresetPath` in `ReShade.ini`, from the next
game start.

*N effect files missing* names the effect files a preset uses that ReShade
does not reach through the `EffectSearchPaths` in `ReShade.ini` (by default
everything under `reshade-shaders/Shaders`; a preset mod's own folders count
when its `ReShade.ini` lists them). **Find shader packs** reads each listed
pack's file list on GitHub and shows which pack has each missing file, with
an **Install** button for a pack you don't have yet. Files no listed pack
ships show *not in a listed pack*; the preset's mod page says where to get
them.

Preset mods install like any other mod. Their `.ini` goes to `bin/x64` and
their shaders to `bin/x64/reshade-shaders`, so they show up here. A download
that is only a preset `.ini` (no folders) is recognised by its `Techniques=`
line and goes to `bin/x64`, not to the engine config folder like other loose
`.ini` files. A preset mod that bundles its own ReShade (`dxgi.dll`)
clashes with the ReShade installed here: the install stops and names the
file, and **Allow overwriting other mods** lets the mod's copy win. A
`ReShade.ini` in a preset mod replaces the one in the game folder; the old one
is backed up and comes back when you uninstall the preset mod. When that
`ReShade.ini`'s search paths skip folders under `reshade-shaders` (for
example the shader packs installed here), *N shader folders not in search
paths* lists them above the presets; **Add to search paths** appends
`reshade-shaders\Shaders\**` and `reshade-shaders\Textures\**` to
`ReShade.ini` and keeps the mod's own entries.

**Browse preset mods** opens Get mods with a Nexus search for "reshade
preset", most endorsed first.

In game, the Home key opens ReShade's overlay.

### OptiScaler FSR4.1.1 Lite

The **OptiScaler FSR4.1.1 Lite** section (under Installed mods in the menu) installs
[OptiScaler](https://github.com/optiscaler/OptiScaler), which takes the
game's DLSS, XeSS or FSR 3.1 input and runs another upscaler, FSR 4
included. Single-player only: OptiScaler's own page warns that anti-cheat
can ban for it.

- **Install OptiScaler** reads the newest stable release on GitHub
  (pre-releases and nightlies are skipped), downloads its archive and checks
  the SHA-256 GitHub publishes for it. Everything next to `OptiScaler.dll`
  goes to `bin/x64`; the setup scripts (`.bat`, `.sh`) are left out, since
  the app does their job.
- **Load as** picks the system DLL name OptiScaler loads under. OptiScaler's
  wiki lists `wininet.dll` and `dxgi.dll` for Cyberpunk 2077. `wininet.dll`
  is the default: `winmm.dll` and `version.dll` belong to RED4ext and CET,
  and ReShade usually has `dxgi.dll`. A name another mod or an untracked file
  already uses is refused, with the owner named.
- **Use AMD's FSR 4.1.1 upscaler DLL** (ticked by default) also downloads
  `amd_fidelityfx_upscaler_dx12.dll` 4.1.1.2740 from AMD's FidelityFX SDK
  2.3.0 on GitHub (a fixed commit). It must match its git blob id and name
  version 4.1.1.2740 in its version information, or nothing is installed.
  It replaces the upscaler DLL in OptiScaler's archive. The shader overrides
  below need exactly this file. The same box sets `OptiScaler.ini` to start
  on FSR 4 with the INT8 model: in OptiScaler 0.9.5 that is
  `Dx12Upscaler=fsr31` under `[Upscalers]`, and `UpscalerIndex=0` and
  `Fsr4ForceEnableInt8=1` under `[FSR]`. The key names and values are read
  from the comments in the `OptiScaler.ini` the release ships (later
  OptiScaler builds call the upscaler `ffx` and the model key `Fsr4Model`).
  Left on `auto`, OptiScaler picks XeSS or FSR 3 on cards it doesn't count
  as FSR 4 capable, RX 7000 included, and can pick the FP8 model on RX 7000
  under Proton, which OptiScaler's issue tracker reports crashing on level
  load. On an RX 9000 card, set the model to FP8 in OptiScaler's overlay.
- OptiScaler is one mod row (source *GitHub optiscaler/OptiScaler*), so
  **Disable**, **Uninstall** and **Verify** work as for any mod.
  **Check for updates** reads the newest stable release; **Update to …**
  replaces the installed copy.
- The table shows the version, the DLL name, and *Upscaler DLL*: the
  version of `bin/x64/amd_fidelityfx_upscaler_dx12.dll` read from the file,
  marked *AMD 4.1.1.2740* or *not 4.1.1.2740*. For an install with AMD's
  DLL, *OptiScaler.ini* shows *FSR 4, INT8 model* when the file holds the
  values above, or *FSR 4 not set* with the values that differ and a
  **Fix OptiScaler.ini** button. The button writes them into the file and
  its staged copy and updates the recorded hash, so **Verify** stays clean.
  Installs from before 2026-12-29 wrote `Dx12Upscaler=ffx`, which
  OptiScaler 0.9.5 does not accept (its overlay then shows XeSS); the
  button repairs that.
- On Linux, while Steam's launch options lack OptiScaler's DLL override, the
  *Steam launch options* item from the Game panel shows here with its
  **Set launch options** button.

In game: set the game's upscaler (Settings › Graphics › Resolution scaling)
to FSR 3.1 or XeSS and press Insert: OptiScaler's overlay shows the
upscaler in use, FSR 4 when installed with AMD's DLL; otherwise pick it there.
OptiScaler's wiki reports noise with DLSS input and path tracing on AMD
cards. The overlay also shows the upscaler time per frame.

**FSR 4.1.1 shader overrides** (Linux only) are faster replacements for
the shaders in AMD's FSR 4.1.1, from
[fsr4-shader-performance-overrides](https://github.com/zgauthier2000/fsr4-shader-performance-overrides).
vkd3d-proton loads them through the `VKD3D_SHADER_OVERRIDE` launch option.

- They match AMD's upscaler DLL 4.1.1.2740 only. With another version in
  `bin/x64` the section shows *no effect*.
- They are for Radeon RX 7000 and RX 6000 cards, not RX 9000. The
  repository measured 15 to 35% less FSR 4 time at 4K on RX 7000 cards in
  most reports, and little at 1080p on some cards.
- They were built from Proton's translation on an RX 7800 XT. On some
  setups the picture comes out wrong (darker); pick **Off** then.
- **Download shader overrides** reads the repository's newest commit and
  downloads every `.spv` file in `prebuilt/` and `prebuilt-lossy/`. Each file
  must match its git blob id from GitHub's file list, or the whole download
  is discarded and the previous files stay. **Download again** gets the
  newest commit.
- **Off**, **Exact** (AMD's picture, byte for byte) or **Lossy** (faster,
  runs FSR 4's network every other frame, so the picture differs; the app
  asks first and links the repository's `WARNING.txt`; **No** keeps the previous choice). The choice is per
  game.
- After **Exact** or **Lossy**, the *FSR 4 shader overrides* item appears
  here and in the Game panel with **Set launch option**. OptiScaler keeps
  showing the FSR version as plain 4.1.1; a lower upscaler time in its
  overlay shows the overrides apply.

### RadioEXT

The **RadioEXT** section (under Installed mods in the menu) lists
the custom stations of [radioExt](https://github.com/justarandomguyintheinternet/CP77_radioExt)
and creates new ones from your own music. radioExt needs CET and RED4ext.
Each station is a folder in
`bin/x64/plugins/cyber_engine_tweaks/mods/radioExt/radios/` holding a
`metadata.json` (name, FM number, volume, icon, stream, play order) and the
song files. radioExt shows each song under its file name.

The top rows show whether radioExt's CET part (`init.lua`) and RED4ext part
(`red4ext/plugins/RadioExt/RadioExt.dll`) are in the game. While either is
missing, **Install radioExt** queues radioExt's newest release from GitHub.

The station table, sorted by FM number:

| Column | What it shows |
|---|---|
| **FM** / **Station** | The FM number and in-game name, with the folder name and where the station comes from: *made in CPMX2077*, *from &lt;mod&gt;* (installed with a mod), or *not tracked* (copied in by hand). Red badges name what radioExt would report in its CET console: no `metadata.json`, an unreadable `metadata.json`, no songs on a station that isn't a stream, or a play order naming a missing file. |
| **Songs** | Number of song files, *stream* for a web-stream station, *fixed order* when a play order is set. |
| **Icon** | The UIIcon record, *PNG icon* for an icon made here from a PNG, or the `.inkatlas` part for a custom icon from a mod. |
| **State** | *enabled*, or *disabled* for a station switched off here. |

Buttons per station:

- **Edit** opens the editor. Shown for stations made here and for
  *not tracked* folders. Saving a *not tracked* folder installs it as a
  station made here: from then on it is tracked like any mod.
- **Check icon** (stations with a *PNG icon*): reads the station's icon
  archive back with the WolvenKit CLI and shows, per file, the class
  WolvenKit read (*CBitmapTexture 256×256*, *inkTextureAtlas part icon*) and
  whether the extracted bytes are identical to the archive's. Needs the
  WolvenKit CLI and its .NET runtime ([WolvenKit](#wolvenkit) in Netrunner).
- **Open folder** opens the station's folder.
- **Disable** / **Enable** and **Delete** (stations made here): the same
  as the mod list's **Enabled** switch and **Uninstall**.

Stations installed with another mod aren't edited here; change them through
that mod. Archives of radioExt stations from Nexus install like any other
mod. An archive with station folders but without the game path
(`StationName/metadata.json` plus songs, or a `radios/` folder) goes into
radioExt's `radios` folder, one folder per station.

**New station** opens an empty editor:

- **Station name**: shown in game. radioExt's convention puts the FM number
  first (*99.9 Night City Nights*); a leading number follows the **FM**
  field.
- **FM**: sorts the station into the radio list (0.1–999.9).
- **Volume**: multiplier for the whole station (1.0 = unchanged), to match
  vanilla stations.
- **Icon source**, one of three:
  - **Game icon**: a `UIIcon.` record from the game's TweakDB, such as
    `UIIcon.alcohol_absynth` (radioExt's template), in **UIIcon record**.
    Suggestions list the icons the other stations use.
  - **PNG image**: **Choose PNG…** picks any PNG up to 4096×4096 and 32 MB
    and shows a preview. The image is centred on a transparent square and
    scaled to 256×256. On save, CPMX2077 writes it as a game texture
    (`.xbm`, uncompressed RGBA) and an atlas (`.inkatlas`, part *icon*) in
    `archive/pc/mod/cpmx2077_radio_<station>.archive` and points the
    station's custom icon at it. The archive belongs to the station: it is
    disabled, enabled and deleted with it, and kept when you save the
    station again without picking a new PNG. Built into CPMX2077; WolvenKit
    is not needed to make it, only to check it (**Check icon**). In-game
    display is not yet confirmed.
  - **Mod .inkatlas**: a texture from an installed archive mod:
    **inkatlas path** (resource path with backslashes) and **inkatlas
    part**.
- **Web stream**: plays an internet audio stream (**Stream URL**,
  `http://` or `https://`) instead of song files.
- **Add songs…** picks files. Accepted: mp3, mp2, flac, ogg, wav, wax, wma,
  opus, aiff, aif, aifc. Each file's first bytes are checked against its
  format; a file whose content doesn't match is refused, and one with the
  wrong extension (a FLAC named `.mp3`) gets the right one. opus and aiff are
  marked *recent radioExt only*: older radioExt versions skip them. Files are
  copied; the originals stay where they are.
- **Name from tags**: names added files *Artist - Title* from their ID3
  (MP3), FLAC or Ogg tags. Files without tags keep their name. Every name
  can be edited in the song list.
- **Play in this order**: writes the list order as radioExt's play order,
  with **↑** / **↓** to move songs. Off, radioExt plays the songs shuffled.
- **Remove** takes a song out of the station.
- **Create station** / **Save station** installs the station. It shows in
  the mod list with source *Radio station*. Saving changes installs the
  station again as a new version of the same mod; songs already in it are
  reused from the stored copy, not copied from the game folder. radioExt
  reads stations at game start.

## Modpacks

Under **Get mods** in the menu. Nexus collections, your own tags, and mod list import/export. Needs a
connected Nexus account for collections.

- **Search collections**: search Cyberpunk 2077 collections and sort by most
  endorsed, most downloaded, best rated, recently updated or newest.
- **Open a collection** to see each of its mods marked as installed, missing,
  turned off, or a different file than the collection lists. Then:
  - **Install required mods** queues the missing required ones;
  - **Install all, with optional** also queues optional ones;
  - a button replaces mods you have on another version with the file the
    collection lists;
  - **Follow** tracks the collection without installing anything;
    **Open on nexusmods.com** opens its page.
  - **Separate profile** (ticked by default, the choice is kept): the
    install buttons above (and **Update to revision N**) first switch to a
    [mod profile](#installed-mods) of the collection's own, named after it
    and filed under the current game version. One confirmation lists the
    mods to disable (enabled, not in the collection) and to enable (in the
    collection, turned off); **Switch and install** accepts it. When the enabled mods match no profile, they
    are saved first as profile *Before* followed by the collection name. The profile lists the
    required mods, the optional ones already installed (all optional ones
    with **Install all, with optional**) and the frameworks enabled now
    (CET, RED4ext, redscript, ArchiveXL, TweakXL, Codeware), and uses the
    game's default archive load order. Mods still in the download queue
    count once installed. Installing from the same collection again adds to
    its profile. Switch back with **Apply** on the other profile under
    **Installed mods** › **Game version and profiles**. Untick it to install
    on top of the mods enabled now.
  While queued mods download and install, each missing mod's row shows its
  queue state (*downloading*, *waiting for FOMOD selections*, *failed: …*)
  and the list updates as each one finishes.
  Mods the collection lists from outside Nexus are named so you can get them
  by hand. Collection load order and bundled settings files are not applied
  yet.
- **Collections you follow**: installing from a collection follows it.
  **N required missing** opens the list of required mods not installed,
  each with its queue state or *not installed* (a failed install shows the
  reason).
  **Check for updates** asks Nexus for new revisions; **See what changed**
  shows what a revision adds, changes and drops, with one button to update.
  **Stop following** leaves its mods installed.
- **Your tags**: add tags with a name and color (a new tag starts with a colour no other tag uses), rename them or change their
  color, or delete them (a deleted tag comes off its mods; the mods stay
  installed). Give mods tags in Installed mods; a mod can have several. Tags
  stay with a mod through updates and can group the [Mod interaction](#mod-interaction) graph. The
  list shows how many mods have each tag. (Older versions had one "custom
  category" per mod; those became tags automatically.)
- **Predefined tag set** (under Your tags): finer tags than the Nexus
  categories, in 13 groups. Tick a group to add its tags to your list; untick
  it to remove them again (if mods carry them, a dialog asks first, since the
  tags come off those mods). Hover a group to read what each tag covers.
  Added tags work like your own: rename, recolor or delete them. A tag you
  already had with the same name joins the group and keeps its colour. In
  the tag lists and pickers, set tags are listed under their group's name.

  | Group | Tags |
  |---|---|
  | Visuals | Textures, Lighting, Weather & sky, VFX & particles, Post-processing, ReShade preset, LOD & draw distance, Performance |
  | Characters | Body, Face & hair, Skin & tattoos, Makeup, Character preset, NPC appearance |
  | Clothing | Outfits, Accessories, Wardrobe & transmog, Atelier shop, Armor stats |
  | Weapons | New weapons, Weapon appearance, Weapon balance |
  | Vehicles | New vehicles, Vehicle appearance, Driving & handling, Vehicle combat |
  | Gameplay | Quality of life, Combat, Enemy AI, Stealth, Quickhacks, Cyberware, Perks & progression, Loot & economy, Crafting, Police & crime, Difficulty |
  | World | Locations & interiors, Crowds & traffic, NPC behavior, Apartments, Props & decor, Quests & content |
  | Interface | HUD, Menus, Map, Fonts & text, Photo mode |
  | Audio | Music & radio, Sound effects, Voice |
  | Animation | Animations, Poses |
  | Fixes | Bug fixes, Stability, Compatibility patch |
  | Tools | Framework, Modder's resource, Utility, Cheats |
  | Other | Translation, Save game |

- **Suggest tags from Nexus page tags, mod name, Nexus category, installed
  files, TweakXL records and redscript targets** (on by default): for the tags of enabled
  groups, Installed mods shows dashed chips such as *+ Lighting* next to a
  mod's tags. Hovering one shows what matched (a tag on the mod's Nexus
  page, its Nexus category, a word in its name, an installed file such as `bin/x64/*.ini` for a ReShade preset, a
  TweakXL record such as `Vehicle.…driveModel`, a redscript class such as
  `PreventionSystem`). Click the chip to add the tag, **×** to dismiss the
  suggestion for that mod. Nothing is tagged without a click. TweakXL and
  redscript matches come from the compatibility index, which is built when a
  mod is installed. Nexus page tags are fetched for installed Nexus mods when
  Installed mods opens (20 mods per request, again after a week), only with
  a connected Nexus account. At most six suggestions per mod.
- **Export mod list…** saves your mods, tags and followed collections to a
  JSON file. **Import mod list…** reads one, adds its tags (and gives your
  installed mods the tags the list has for them, on top of the ones they
  already have) and offers to get the mods you don't have. Mod lists exported
  by older versions, with categories, still import: their categories become
  tags.

## Netrunner

![The Netrunner panel under Installed mods, showing one mod's conflicts](images/netrunner.png)

Checks of the mods and the game setup (called Diagnostics in earlier
versions), as a panel at the bottom of **Installed mods › Overview**, under
**List** and **Canvas**. Drag its top edge to change its height
(double-click the edge to reset; the arrow keys work too when it has focus).
**Hide** folds it to a one-line strip at the bottom with the counts of the
last check (*problems*, *overlaps*, *log errors*, *setup*) and the selected
mod; click the strip (**Show ▴**) to open the panel again. The panel opens
on its own the first time you show Overview for a game and runs the checks;
**Check again** reruns every check. Open, height and tab are remembered.

Tabs: **Summary**, **Files**, **Conflicts**, **Mod interaction**, **Crashes &
logs**, **Launch options**, **WolvenKit**. A red number on a tab counts what
needs attention there: setup problems on Summary, problems and overlaps on
Conflicts, log errors and a crash of the last session on Crashes & logs.

**Follows the selection.** The panel is about the mods selected above, shown
after **>** next to the title (*All mods* when none):

- Click a row in **List** (not its buttons, switches or tags) or a tile in
  **Canvas** to select that mod; click it again to deselect. Ticked rows
  (see [Selecting several mods](#selecting-several-mods)) take precedence.
  Clicking a node in Mod interaction or a mod in Files selects that mod
  too. The selected rows and tiles are outlined.
- *Files* opens the mod's branch **By mod** (a mod's files are marked in the
  other arrangements), *Conflicts* and *Crashes & logs* list only what names
  the selected mods (a yellow line above says how many of all are shown;
  **Show all** there clears the selection), and *Mod interaction* selects the
  mod's node (several mods: lights them up).
- **× all mods** next to the name clears the selection.

**Summary** sums up what needs attention: game setup problems, where the
last start went wrong (**Start here**), whether the game crashed in the
last session, errors from that session, known problem mods, and
compatibility problems. *Game setup* lists the same items as the Game
panel: Linux setup fixes still open (each with its fix button, such as
**Install vcrun2022**) and frameworks that are installed without what they
need (with **Install missing frameworks**). **Show in graph** next to a
finding switches to *Mod interaction* and lights up the mods involved.

### File map

The **Files** tab.

![The file map showing the archive/pc/mod folder and which mod each file came from](images/file-map.png)

Every file your mods put into the game, laid out like the game folder, in
the style of a registry editor. Folders are on the left: click one to open
it and see what's inside on the right, or use the arrow keys (up and down to
move, right to open, left to close). The bar above shows where you are;
click any part of it to go back up, and **Open in file manager** opens that
folder in the system file manager (xdg-open on Linux, Explorer on Windows).
With a mod selected in **By mod**, it opens the deepest folder that holds all
of that mod's files (the game folder when they are spread over several).

Each file shows its name, **Install location** (the folder it sits in inside the
game folder; click it to open that folder, hover for the full path), the
**Mod** it came from, its **Status** and its size:

- **In use**: the file is in the game folder and this mod's copy is the one
  the game loads.
- **Overridden by …**: a newer mod installed the same file over this one.
  Uninstalling or turning off the newer mod brings this copy back.
- **Missing**: the mod is on, but the file is gone from the game folder
  (deleted by hand or by another tool). **Verify** in Installed mods
  checks it in detail; reinstalling the mod puts it back.
- **Mod off**: the mod is switched off, so its files are kept outside the
  game until you turn it on again.

A red **!** next to a folder means something inside it is missing or
overridden. **By folder** / **By mod** switches between the game's folder
layout and one branch per mod (click a mod name in the list to jump to its
branch). In **By mod**, clicking a mod opens its whole folder structure at
once; the other mods stay collapsed. **Find a file or mod…** lists every file whose path or mod name
matches.

Selecting a mod in the File map (in **By mod**, or a mod name in the
**Mod** column) selects it for the whole panel, and selecting a mod above
(List, Canvas, Mod interaction) opens its branch here. The map only shows
files CPMX2077 installed, not the game's own files or mods installed by
hand.

**Load order** (column and view). The game reads `.archive` files in a fixed
order, and when two archives contain the same resource, the one loaded
first is used:

- Archives in `archive/pc/mod` load first, sorted by file name in byte
  order (`!` and `_` and uppercase letters before lowercase), or in the
  order of `archive/pc/mod/modlist.txt` when that file exists (archives it
  doesn't list follow, by name).
- REDmod archives (`mods/<name>/archives`) load after all of them, so an
  archive mod always beats a REDmod on a shared resource.

The **Load order** column shows each loaded archive's position (**#3**),
counted over every archive in those folders, including ones not installed
by CPMX2077. **REDmod** marks REDmod archives. **wins N / loses M** counts
the resources the archive shares with other mods' archives that it wins
(loads first) and loses, counting archives not installed by CPMX2077 too; click it for the archives involved, each with its
position and which one is used (needs **Check again** to have run). In **By
mod**, a mod's archive positions show next to its name (**#3**, or
**#3–#5** for several archives). **Sort: load order** sorts folders, mods
and files by position instead of name. The **Load order** view lists every
archive in load order (archives not installed by CPMX2077 are marked *not
installed by CPMX2077*) and says how the order is decided (file name, a
`modlist.txt` written by CPMX2077, or one written by something else).

Changing the order:

- **Change order** makes the `archive/pc/mod` archives movable: drag a row,
  or use **▲** / **▼**. REDmod archives stay after them. **Save order**
  first shows a warning (what `modlist.txt` changes, that the RED modding
  wiki advises against it, that archives installed later load after the
  listed ones); **Write modlist.txt** writes `archive/pc/mod/modlist.txt`,
  **Cancel** changes nothing.
- In the wins/losses dialog of an archive that loses to another
  `archive/pc/mod` archive, **Load *name* first** moves it directly before
  the archive that wins, after the same warning.
- **Reset to file-name order** (shown while the order is CPMX2077's)
  removes the `modlist.txt` it wrote. A `modlist.txt` that was there before
  CPMX2077 wrote its own is kept in the app's backups folder and put back.
  A `modlist.txt` written by something else is never deleted.
- Archives are never renamed (that would break update matching and
  verification). While the order is CPMX2077's, the *modlist.txt changes
  your archive load order* known-problem notice is not shown.
- Saving a profile stores the order with it, and applying the profile
  restores it (or the file-name order). **Stock** resets it. Profiles
  saved before this leave the order as it is.

### Mod interaction

![The Mod interaction graph in the Flowchart (left to right) layout](images/graph.png)

The **Mod interaction** tab (called *How your mods connect* before) is a
graph of how your mods interact: mods, the frameworks they need, game classes, tweak
records and resources they touch, and the base game. Clashes are drawn in
red. A framework you installed through the app (CET, RED4ext, redscript,
ArchiveXL, TweakXL, Codeware, matched by Nexus id or GitHub repository) is
one *Framework* node, not a mod node plus a framework node.

- **Layout**: *Web* (force layout) or *Flowchart* (left to right).
- **Group by** gathers nodes into groups: *Node type* (mods, frameworks, game
  classes, …), *Mod type* (what a mod's files are: Archive, Redscript,
  TweakXL, CET, RED4ext plugin, REDmod, or a mix such as "Archive + CET"),
  *Tag*, *Nexus category* or *Source* (Nexus, GitHub, Local).
  *Nothing* turns grouping off. In the web, each group gets a dashed ring
  with its name and size; a mod with several tags sits between its tags'
  rings and is counted in each. In the flowchart, each group gets a heading
  in its column, and a mod with several tags is listed under its first tag.
  Game parts (classes, records, resources) are only grouped by *Node type*.
  Clicking a mod shows its tags in the details panel.
- **Selection** sets what happens to the rest of the graph when you click a
  node, measured in links from that node (the second list: **1 link** to
  **4 links**, default 2). Paths stop at frameworks and the base game, since
  nearly every mod links to them.
  - *Fade by distance* (default): the selected node at full strength, nodes
    further away fainter, nodes beyond the distance almost invisible.
  - *Hide unrelated*: only the nodes within the distance stay, laid out on
    their own and fitted to the view. A note at the top left shows how many
    of all nodes are shown; **Show all**, or clicking empty space, brings
    the full graph back as it was and clears the selection. Clicking
    another node isolates around that one.
  - A mod selected in List, Canvas or Files is selected here the same way
    and centred.
  - *Highlight neighbours*: the previous behaviour, direct neighbours bright
    and everything else dimmed.
- **Hide harmless hooks** hides hooks that several mods share without
  conflict.
- **Legend**: click a node type (*Mod*, *Framework*, *Game class*, …) to
  hide it in both layouts, together with every line to it; click it again to
  show it. Hidden types are struck through and stay hidden the next time you
  open the app. Parts a hidden mod touches stay visible. **Show in graph**
  turns *Mod* back on if it is hidden.
- Drag to pan, scroll or use the zoom bar (− / 100% / + / **Fit**), drag a
  node to move it, click a node for its details. **Re-layout** starts over.
- Large libraries (several thousand nodes) stay responsive: zooming and
  panning redraw at most once per screen refresh, and far-off groups of
  nodes are counted together while the web layout settles. If the graph
  stops drawing, it says so in red and the error is listed in the
  [terminal](#terminal).

### Conflicts

The **Conflicts** tab (called *Compatibility* before). Lists, by severity:

- **Problems**: clashes where only one mod can win, such as two mods
  replacing the same redscript method, or a framework a mod needs that isn't
  installed.
- **Overlaps to check**: resources or tweak values several mods change, with
  which archive wins the load order (by file name or `modlist.txt`, REDmod
  archives after all others; see [Load order](#file-map)).
- **Shared hooks (chained, all run)**: several mods hook the same function.
  Hooks are chained, so every one runs; they only clash if they change the
  same return value.

Mods in the game folder that CPMX2077 didn't install are checked too,
marked *(untracked)*; see [Not installed by CPMX2077](#not-installed-by-cpmx2077).

**Show what's affected** lists the exact resources or records. Base-game
resources are shown by hash. *What each mod changes* is a per-mod summary
table. No AI is involved: this is a local index of the mods' files.

### Crashes & logs

![Crashes & logs with the startup timeline and Start here on the step that failed](images/crashes.png)

Reads the game's REDengine crash reports
(`AppData/Local/REDEngine/ReportQueue` in the game's Proton or Wine prefix),
the CET, RED4ext, ArchiveXL, TweakXL, Codeware and redscript logs, per-mod CET
logs and Proton's `steam-1091500.log`.

- **Last game session.** The top card says when the game last started,
  when it last wrote a log, and whether it crashed. CPMX2077 works this out
  from the time stamps in the RED4ext, CET and redscript logs.
- **Crash reports.** One entry per crash the game saved, newest first, with
  the time, what the game reported, the module it crashed in, and the mods
  named. **Last session** marks a crash from the last time the game ran, and
  *same spot in N reports* means several crashes happened at the same place in
  the same module. Select an entry to open it (see
  [Crash reports](#crash-reports)). The five newest are listed; the rest are
  under **Older crash reports**. The newest 100 are read.
- **Last start, step by step.** One line per stage of a modded start, in the
  order the game runs them: *Mod loader (RED4ext)*, *RED4ext plugins*,
  *Script mods (redscript)*, *Cyber Engine Tweaks (CET)*, *Game file
  extensions (ArchiveXL)*, *Item and stat changes (TweakXL)*, *Script
  extensions (Codeware)* and *Game crash*. Each shows ✓ (fine), ! (worth a
  look), ✗ (failed), – (didn't run) or ○ (not installed), the installed
  version, the mods involved and **What to do**. The first failed step is
  marked **Start here**: errors after it usually follow from it. For example,
  if the RED4ext log stops at "Loading plugin from …", the game died while
  loading that plugin, and the step names the mod that installed it.
  **Log lines** shows the lines behind the result.
- **Known problems.** Mods and setups the modding wiki's troubleshooting
  guide warns about, each with what to do and **Read more on the modding
  wiki**: cybercmd next to RED4ext, CTD Helper, NPCs Gone Wild, System-Ex,
  Respector, the old Material and Texture Override, KSUV and VTK together, two
  copies of Virtual Atelier, a `modlist.txt` that changes the archive load
  order, ReShade or OptiScaler files, more than about 460 mods, and a script
  mod installed twice. With Ultra+ installed, mods the Ultra+ team lists as
  conflicting with it show here too, with **Read more on the Ultra+ page**
  (see [Ultra+ recommendations](#ultra-recommendations)).
- **Errors and warnings from the last session** (from the logs) come first,
  each matched to
  the installed mod it mentions, with the time it was written. Known messages
  (for example `EXCEPTION_ACCESS_VIOLATION`, `Gpu Crash`, "Failed to resolve
  address for hash" or a script error) get a plain explanation and **What to
  do**. Script errors keep the line that says what went wrong. Harmless
  messages the wiki says to ignore (such as "Failed to create record") are
  left out. Older errors are folded under **Errors and warnings from earlier
  sessions**: they were not reproduced in the last session, so they may
  already be resolved. If no launch log with a start time is found, errors
  from all sessions are listed together.

#### Crash reports

![A crash report with the error, the faulting module, the mod named, GPU memory and quest step](images/crash-report.png)

The game saves a folder for every crash, named
`Cyberpunk2077-<date>-<time>-…`. An entry shows what that folder holds; lines
the report doesn't have are left out.

| Line | What it is |
| --- | --- |
| **Error reason**, **Expression**, **Message**, **Source file** | The text of the report's `stacktrace.txt`. |
| **Meaning**, **What to do** | A plain explanation, for messages that are known. |
| **Faulting module** | The program file the crash happened in, the position inside it, and its version, read from the crash dump (`Cyberpunk2077.dmp`). |
| **Exception** | The Windows error code and, for access violations, the address. |
| **Mods named** | Installed mods that own the faulting module, or that the error text names. **Show in graph** lights them up. |
| **Game patch**, **GPU**, **Memory** | The game version, the graphics card, the video memory in use, and whether the engine ran out of memory. |
| **Quest step**, **Position** | The tracked quest step in the loaded save, and where the player was. |
| **Plugins loaded** | The mod and framework plugins (`.dll`, `.asi`) that were loaded. |
| **Files** | The report's text files; select one to read it. |

**Open folder** opens the report's folder, for example to attach it to a bug
report.

The faulting module is where the game stopped, not proof of the cause. A crash
inside `Cyberpunk2077.exe` can still come from a mod's files, and a framework
such as TweakXL can crash on another mod's file. A module that belongs to a
mod's own plugin is the strongest lead.

With mods selected above, only the crash reports and log lines naming them are
listed.

**Logs found** lists every log with **View** (with **Copy all** and **Open
folder**). It includes RED4ext's dated logs, ArchiveXL's and TweakXL's dated
logs and other RED4ext plugins' own logs.

### Launch options

The game's Steam launch options (read from Steam's `localconfig.vdf`), split
into parts with a curly bracket under each: environment variables such as
`WINEDLLOVERRIDES`, wrapper programs such as `gamescope … --` or `mangohud`,
`%command%` (the game's start command) and game arguments such as
`--launcher-skip` and `-modded`. The label under each bracket names the part.
Click a part (or use the left and right arrow keys) to show a box with:

- what it does;
- the entries inside it: each DLL in `WINEDLLOVERRIDES` with its load order
  (*native, then builtin*) and the mod it is for (`version` = CET, `winmm` =
  RED4ext, ReShade's and OptiScaler's DLL names as found in `bin/x64`,
  `d3dcompiler_47` = ReShade's shader compiler), or each `gamescope` option;
- the entries inside it: each controller in `PROTON_ENABLE_HIDRAW` as its
  USB vendor and product id;
- **Added by**: the Game panel item that writes it (*Steam launch options*,
  *HDR*, *FSR 4 shader overrides*, *CyberHID controllers* or the *REDmod
  switch*), or *Not added by CPMX2077*;
- warnings, labelled red with `!`: a variable after `%command%` or in a line
  without `%command%` (Steam passes it to the game as an argument and does not
  set it), a `gamescope` wrapper without `--`, or a shader-override path that
  is not a `Z:/` path.

Parts not in the app's list (other variables, programs or arguments) get a
grey bracket and a generic explanation. The text box above the brackets holds
the line: edit it, or paste a line from a guide or from Heroic's environment
variables, to check it. Nothing is written to Steam; **Current line** puts
Steam's line back. The section reloads after every Linux setup fix. For GOG,
Epic and manual installs no Steam line is read; paste the launcher's settings
instead. On Windows the game loads mod DLLs without overrides, so Wine and
Proton parts are marked *no effect on Windows*.

### WolvenKit

[WolvenKit](https://github.com/WolvenKit/WolvenKit) is the Cyberpunk 2077
modding toolkit. This section downloads it from its GitHub releases into
CPMX2077's data folder (not into the game) and runs its command-line build.

| Row | What it shows |
|---|---|
| **Newest release** | The newest stable release on GitHub, with a link to its release page. |
| **WolvenKit CLI** | The installed version of WolvenKit's command-line build, and *SHA-256 matches GitHub* when the download matched the digest GitHub published (*no GitHub digest* otherwise). **Install** / **Update** downloads `WolvenKit.ConsoleLinux-<version>.zip` (Windows: `WolvenKit.Console-<version>.zip`); **Remove** deletes it. |
| **.NET runtime** | The runtime the installed CLI needs (from its `WolvenKit.CLI.runtimeconfig.json`, currently Microsoft.NETCore.App 10), where `dotnet` was found (`DOTNET_ROOT`, `PATH`, `~/.dotnet`, the standard install folders) and which runtimes it lists. *missing* means the CLI can't run: install your distribution's .NET runtime package (`dotnet-runtime-10.0` on Ubuntu and Fedora, `dotnet-runtime` on Arch) or Microsoft's install script into `~/.dotnet`, then **Check again**. CPMX2077 doesn't install .NET itself. |
| **WolvenKit editor** | Windows only: the editor (`WolvenKit-<version>.zip`, self-contained, no .NET install needed), with **Open WolvenKit**. On Linux the row says it's a Windows program; the CLI covers what CPMX2077 uses. |

Buttons:

- **List archive contents…** picks an `.archive` file and lists the files
  in it as WolvenKit reads them: by name where WolvenKit's hash list or the
  archive's own name list has one, else by hash. Up to 5000 lines.
- **Open folder** opens the folder WolvenKit is kept in.
- **WolvenKit wiki** opens WolvenKit's documentation.

Used by: **Check icon** in [RadioEXT](#radioext).

## Get mods

Browse, download and install mods. The tiles under **Mod source** pick the
source: **Nexus Mods**, **GitHub** or **Local archive**. The open one has an
amber frame and is marked *Selected*. The same logos appear next to each mod's
source in **Installed mods** and **Downloads**.

### Nexus Mods

- **Connect with an API key**: paste your API key and click **Connect**
  (stored in the system keyring only). **Open Nexus API keys page** opens
  the page on nexusmods.com where the key is listed. **Sign in with Nexus
  Mods** (browser sign-in) only appears once a Nexus application slug is set
  in Settings.
- With a free account, one line under your name says how downloads work
  (**Get from Nexus**, then **Slow download**). While downloads started in
  your normal browser don't reach the app, it also has **Send Nexus
  downloads to CPMX2077**. **Hide** removes the line.
- **Browse**: search by name and filter by category. Sort buttons:
  **Trending** (most downloaded of the mods added in the last two weeks),
  **Latest added**, **Latest updated**, **Most endorsed**, **Most
  downloaded**. With the search box empty, a button lists all mods in that
  order; with text in it, it sorts the matches. A new search starts with the
  best match first; **Search** or Enter returns to that order. Pick 10–80
  mods per page and jump to any page.
- **Mods by an author**: click the author's name after "by" on a mod card or
  a mod page to list every Cyberpunk 2077 mod that member uploaded. The top
  of the list shows their name, how many mods they have, their unique
  downloads, when they joined and Nexus' *recognised author* mark, with a
  **Sort** menu and **Back to all mods**. Searching or clicking a sort button
  also leaves the author's list.
- **Download from the card**: the **⬇** button on a mod's picture lists up
  to two of its main files, newest first (the primary file first when the
  author marked one; mods without main files show their optional files).
  Files you already have say *already downloaded*. Click one to download and
  install it the same way as on the mod page, or **All files…** to open the
  mod page.
- **Mod page**: description, stats, requirements and tags, and files grouped
  as on the website (old versions folded away). Mods you have are marked
  installed. Each Nexus requirement has a **You have** column (installed,
  turned off, in the game folder, or missing) with a button to get or turn
  on what you lack, and a line saying how many required ones are missing;
  **Get missing** queues them all. Requirements whose author's note marks
  them optional get an amber **recommended** badge and are counted
  separately, not queued by **Get missing**. This works before you install the mod, so you
  can see what it will need. **Refresh** asks Nexus again instead of using the saved copy.
- **Missing requirements**: before a Nexus file downloads (from the mod
  page or the **⬇** button on a card), its required mods are checked
  against the game. When some are missing, a *Missing requirements* dialog
  lists them: **Queue requirements first** queues them (core frameworks from
  GitHub, the rest from Nexus) with the mod after them; **Install without
  them** installs the mod alone and switches on **Dependencies** in
  Installed mods, so the missing ones show at the top. Required mods that
  are installed but disabled are listed too.
- **Downloading a file**:
  - *Premium*: **Download & install** downloads through the API and
    installs.
  - *Free*: **Get from Nexus** opens the file page in a Nexus window inside
    the app. Click **Slow download** there; the app catches the `nxm://`
    link, closes the Nexus window, downloads, verifies and installs. *or use your browser* opens the
    page in your normal browser instead (the app offers to become the
    `nxm://` handler first).
  - You stay on **Get mods** while it downloads. Progress shows on the mod's
    card when you started from the card, on the file's row in **Downloads**,
    and in the [downloads panel](#downloads-panel) at the bottom of the window.
- **No duplicate downloads**: a file that is already in your downloads (same
  Nexus or GitHub file, still on disk and complete) is not downloaded again.
  The app installs the copy you have and says so. Files in your downloads
  are marked *downloaded* on the mod page, and the download queue skips the
  Nexus window for them. Clicking the same file twice while it downloads
  shows "this file is already downloading". If a download turns out to be
  byte-for-byte the same as a file you already have, the new copy is
  deleted and the entry points at the old one. To fetch a file again,
  **Delete** it in Downloads first.
- **Have a link?**: paste a Nexus mod URL or ID, an `nxm://` link (including
  collection links), or a GitHub repository link.
- **Requests left** shows your Nexus API quota. Browsing pauses when fewer
  than 25 requests remain so downloads still work, and nothing is sent once
  Nexus says the quota is used up until it resets.
- **API requests** (Settings → debug mode) lists every request with timing.
  Your API key is never shown. **Open terminal** there opens the
  [terminal](#terminal).
- Adult-flagged mods are hidden unless you turn them on in Settings.

### GitHub

![Get mods switched to GitHub, showing the featured list](images/get-mods-github.png)

The core frameworks, many libraries and some mods ship as GitHub releases.

- With an empty search, the featured list shows mods published on GitHub,
  each with a badge. **Install missing frameworks** installs every core
  framework the game lacks, each after what it needs. Everything else installs
  only when you pick it.
- On a featured mod's page, **Install with what it needs** queues it after
  whatever it needs that the game doesn't have yet.
- The featured mods other than the frameworks and CyberHID were picked from
  GitHub in December 2026: each had a release since October 2026 that
  installs into the game folder. Their download layout was checked, not how
  they behave in the game.

| Badge | On the list |
|---|---|
| *Framework* | CET, RED4ext, redscript, ArchiveXL, TweakXL, Codeware |
| *Library* (other mods need them) | Audioware, Input Loader, Mod Settings, RedData, RedFileSystem, RedHttpClient, RedSocket, Custom Hacking System |
| *Mod* | CyberHID, Equipment-EX, PhotoMode-EX, radioExt, Let There Be Flight, In-World Navigation, Custom Game Controller, New Game+, Immersive First Person, Vehicle Security Rework, A.G.I.S. All Game Items Store, Better Loot Markers, BetterSleeves, Render Plane Fix, Loot Icons Extension, DiscordRPC 2, Cyberpunk Archipelago |
| *Modder tool* | RedHotTools, World Builder, Removal Editor |

- **CyberHID** adds pedals, wheels, flight sticks and button boxes to the
  game's gamepad input; bindings are set in its window in the Cyber Engine
  Tweaks overlay, so it needs RED4ext and CET. On Linux, installing it adds
  the *CyberHID controllers* item to the Linux setup fixes.
- **A.G.I.S. All Game Items Store** also needs Virtual Atelier, which is only
  on Nexus Mods; get it there.
- A release with more than one file to choose from (BetterSleeves with or
  without its clothing fixes, Immersive First Person and its add-ons) asks
  **Several files: select the file to install** when queued; on the mod's page
  each file has its own **Download & install**.
- Developer builds (`DEV_ONLY`), debug symbols, tracker packs and builds for
  other systems are listed but not offered for install.
- A repository with pre-releases only (CyberHID 0.x) installs its newest
  pre-release; otherwise the newest full release is used.
- **redscript stays on 0.5.x.** Its 1.x releases are a rewritten compiler,
  published on GitHub and not on its Nexus page (still 0.5.32 on 2026-12-27).
  **Install missing frameworks** installs the newest 0.5.x release, marked
  *(default)* on redscript's page, and **Check for updates** / **Update all**
  never move 0.5.x to 1.x. The 1.x releases are listed as *(manual only)*
  with their own **Download & install**. An installed 1.x release gets 1.x
  updates and no switch back; to return, install the *(default)* release.
- Search by name, or paste `owner/repo` or a repository URL, to see its
  releases and assets.
- Release lists are cached for 10 minutes (GitHub allows 60 requests an hour
  without a token), so a brand-new release can take that long to show.

### Downloads panel

A panel at the bottom of the window appears while files download: one bar
per file, side by side, each with the mod name, percentage and size. A
finished bar stays where it is, marked *downloaded*, *already in downloads*
or *failed*, so the running bars don't move. The panel floats over the page
and the page gets the same amount of empty space at its end, so nothing
stays hidden under it and nothing on the page moves when it opens or closes.
Messages show above it. Once every file is finished the bars clear after 8
seconds, or at once with **Clear**. The download queue shares this panel.

### Download queue

**Select several**, click mods, then **Download all**. GitHub and Premium
downloads run straight through. For a free account one Nexus window steps
through the file pages ("Mod 3 of 12"): click the download button on each
page and the app installs that mod in the background while it moves on.
The [downloads panel](#downloads-panel) shows the queue's progress and the
files downloading, with **Show Nexus window**,
**Skip this mod**, **Cancel** and **Show list**. Closing the Nexus window
pauses the queue; **Resume** carries on. Skip and Cancel are also in the
window's *Download queue* menu.

- **Several files**: when a mod has more than one file to choose from
  (Premium and GitHub; a free account picks the file in the Nexus window), a
  *Several files: select the file to install* dialog lists them. **Install
  this file** carries on with it; **Skip this mod** leaves it out.
- **FOMOD installers last**: a mod with a FOMOD installer is marked
  *waiting for FOMOD selections* and the queue installs the other mods
  first. Its installer opens once everything else is done, one after
  another.
- When the queue finishes, a clean run clears itself after 10 seconds.
  When something failed, the list stays open with the full error for each
  mod until you click **Clear**.

### Local archive

For a mod you already have as a file. **Install from archive…** picks a `.zip`,
`.7z` or `.rar` on this computer and installs it into the selected game, the
same as the button of that name in **Installed mods**, with the same checks and
FOMOD wizard. **Allow overwriting other mods** is the same setting in both
places. The mod is listed with the source *Local*.

## Downloads

Every archive you downloaded, grouped by mod with each version under it.

- **Separate files of one Nexus page** (add-on packs, optional files, such as
  the LUT packs of LUT Switcher 3) are separate items, named by their file
  title on Nexus with *from <mod name>* after it. The main file keeps the
  mod's name, and installed mods get the same name. Files of one page are
  listed as versions of one item when the author linked them as updates on
  Nexus (the page's file update chain), or when their titles match once the
  version numbers are removed (*Audioware - v1.0.3* and *Audioware*).
  Archives downloaded before the chain was recorded are told apart by the
  file title in the archive name.
- **One mod from Nexus and GitHub**: for the mods in the **GitHub** list under
  **Get mods** that also have a Nexus page (Cyber Engine Tweaks, Audioware
  and others), the downloads from both are one item. Its folder row shows both
  sources, and **Switch to this** replaces the installed version whichever
  source it came from.

- Columns: version, the game version it was downloaded on, source, size,
  **Downloaded** (date and time the archive was downloaded), **Installed**
  (when that archive was installed into the selected game; *—* when it isn't
  installed there) and how it was verified. Dates are in local time.
- **Narrow windows**: the row buttons are stacked and long names wrap, so
  **Install** and **Delete** stay on screen. Near the smallest window size the
  game version, size and **Installed** columns are left out.
- **Sorting**: click a column header to sort by it; click again to reverse.
  Newest download first is the default. Dates and size start newest or
  largest first. A folder sorts by its newest version, its latest date or
  its total size; the versions inside stay newest first. The order is kept
  between sessions.
- **Filter by mod, file or version**: the search box in the header matches
  mod names, file names, versions, game versions, channels and sources.
  Folders with a match open and show only the matching versions.
- **Files downloading** are listed on top of the list with their own
  progress bar, and replaced by the finished download. When you have
  scrolled down, the rows on screen keep their place as these rows come and
  go.
- **Channel filter**: stable, beta and nightly; stable only; or beta and
  nightly only. The channel comes from the version and file name and from
  GitHub's pre-release flag.
- **Install** or **Switch to this** installs that file, replacing the version
  you have. **Switch to this** shows only when another version of the same
  item is installed; another file of the same Nexus page installs next to it. **Delete** removes the file from disk. An installed mod stays
  installed; only the archive goes.
- *installed* / *installed, off* / *not installed*: whether that archive is
  installed in the selected game. Uninstalling a mod keeps its download, so
  the row shows *not installed* and **Install** reinstalls it.
- **Deleting several**: tick the box in the first column of each download.
  A folder's box selects all its versions, **Shift**-click selects a range and
  the header box selects everything the channel filter and search show. The bar above
  the list shows the count and total size; **Delete** lists the files in one
  confirmation and deletes them.
- Each file is kept once: downloading the same file again uses this copy
  (see *No duplicate downloads* under Get mods).
- **Open all folders** expands every mod.

## Settings

- **Game installs**: every Cyberpunk 2077 install found, in a drop-down.
  Steam libraries (native, Flatpak and Snap Steam) and Heroic's GOG installs
  are scanned (on Windows: Steam, GOG Galaxy and Epic). Below it the
  selected install's version (from the game's executable), Steam build
  (from Steam's manifest), folder and Proton prefix. **Rescan** looks
  again; **Add path…** adds a game folder by hand (the folder that contains
  `bin/x64/Cyberpunk2077.exe`).
- **CPMX2077 updates**: compares this build's version with the newest
  CPMX2077 release on GitHub, pre-releases included. *Check on startup* (on
  by default) runs the check each time the app starts; **Check now** runs it
  at once and shows the result next to the button. When a newer release is
  out, a notice appears above the current tab with **Show release notes**,
  **Open release page** (opens it in your browser) and **Dismiss** (hides
  the notice for that release; a newer release shows it again). Nothing is
  downloaded or replaced: get the new AppImage or Windows installer from
  the release page. The check is one request to GitHub's API with no
  account; if GitHub can't be reached or its hourly limit is used up, the
  result line says so and nothing else happens.
- **Download location**: where archives are kept, one folder per mod.
  **Change…** offers to move existing downloads; **Use the default folder**
  goes back; **Sort into mod folders** tidies loose files.
- **Nexus downloads from your browser**: **Handle nxm:// links** makes
  CPMX2077 the handler for "Mod Manager Download" links clicked in your
  normal browser. It replaces any other app that handled them.
- **Let Claude look at your mods**: the command to connect Claude Code to
  the read-only MCP server, with **Copy**.
- **Nexus browser sign-in**: the application slug Nexus issues for browser
  sign-in.
- **Nexus browsing**: show adult content, debug mode, *Terminal
  opens* (**In the sidebar**, the default, or **In its own window**), **Open
  terminal** and **Clear saved pages**. Ticking *Debug mode* adds the
  API request list to Get mods, opens the [terminal](#terminal)
  and adds a **Terminal** button under the tabs in the sidebar. Pages and
  searches are saved for a week; lists count as fresh for 5 minutes and mod
  pages for 10.
- **Nexus account**: **Forget API key** removes it from the keyring.
- **Introduction tour**: **Start tour** reopens the walkthrough shown on
  first start. Each step switches to its tab and outlines one element:
  the Game panel, the tabs, **Install missing frameworks** under the
  Frameworks list, the Linux setup items (not on Windows), the Nexus
  account box (API key, Free vs Premium downloads), Installed mods, the
  *Game version and profiles* ribbon (profiles under each game version,
  **+ Profile**, **Apply**, **Stock**, load order saved with a
  profile), the Netrunner panel, and last the First setup checklist. The outlined
  element stays clickable and can be scrolled (the outline and the step
  card follow it); everything else is dimmed. **Next** / **Back**
  or the arrow keys step through, **Skip tour** or Esc closes it, and the
  last step has **Open getting started guide**. Closing it returns to the
  tab you were on.

### Terminal

A terminal that shows, live and oldest first, every Nexus API request and
everything the app does on your machine. It works the same on Linux and
Windows and needs no terminal program.

By default it sits at the foot of the main window's sidebar, under the
**Terminal** button. That button shows or hides it, and **Open terminal** in Settings or in Get mods' *API requests* list shows it too.
Drag its bottom-right corner to make it taller.

- **Pop out** (in the docked terminal) moves it to a window of its own.
- **Dock** (in that window) closes the window and puts it back in the
  sidebar.
- **Hide** (in the docked terminal) tucks it away; the app remembers this
  until you show it again.
- To always open it as a window, set *Terminal opens* in Settings to
  **In its own window**.

Docked, it is a compact version: the filter checkboxes are behind
**Filters**, and each line's text goes under its time and tag.

It looks like the computer terminals in Cyberpunk 2077: a black screen
with glowing yellow-green text and scanlines, next to a light panel with the
CPMX2077 emblem. **STATUS** at the top reads *ONLINE* while lines stream in
and *PAUSED* after **Pause**. The light panel is shown only in the
separate window, when it's wide enough.

Each line has a time, a tag and what happened, with the file or folder in
brighter text. `VERIFY` and `INFO` results sit on a highlighted bar, and
errors show in red:

| Tag | What it means |
| --- | --- |
| `NEXUS` | A Nexus API request: endpoint, status, time taken, requests left, or *(cached)* / *(saved copy)* / *(held back)* when it wasn't sent |
| `API` | A GitHub API request, with status and requests left |
| `DOWNLOAD` | A file being fetched (host shown without its signed link), and its size when done |
| `VERIFY` | The download's MD5/SHA-256 checked against Nexus or GitHub, or an archive hashed before install |
| `EXTRACT` | An archive being unpacked into staging, and how many files came out |
| `COPY` | A mod file written into the game folder |
| `BACKUP` | An original game file (or a Proton prefix file) saved before it is replaced |
| `RESTORE` | A file put back: the original game file, or another mod's copy |
| `MOVE` | A file moved: a finished download, sorting downloads into folders, a Linux setup fix moving files |
| `DELETE` | A file or folder removed: uninstalled mod files, a deleted download, a stored copy |
| `SETUP` | Linux setup fixes and undos (including the protontricks command run), settings files rewritten, mod list exports |
| `INFO` | Summaries: mod installed, enabled, disabled or uninstalled |
| `ERROR` | Something failed or a download was discarded (always shown), including script errors in the app window ("Window error: …") |

- The checkboxes **API**, **Downloads**, **Extractions**, **File changes**
  and **Setup & summaries** hide or show those lines; **Filter text…**
  shows only lines containing what you type.
- **Follow** keeps the newest line in view. **Pause** stops new lines
  (**Resume** picks up everything that happened meanwhile).
- **Copy** copies the shown lines; **Save…** writes them to a `.log` file
  to attach to a bug report.
- **Clear** empties the terminal and the API request list.

The app keeps the most recent 5000 operations in memory while it runs, so
the terminal also shows what happened before you opened it. Nothing is
written to disk unless you click **Save…**. Your API key and the signed
part of download links are never shown.

## Download safety

- Archive formats are identified by their content, never by extension.
- Entries with `..`, absolute paths, drive letters, `:` or NUL are rejected;
  symlinks are refused; every write is checked to land inside the target
  folder.
- Entry count and actual unpacked size are capped (zip-bomb defence). A
  failed extraction is deleted.
- Files are deployed with temp-file-and-rename and never written through a
  symlink in the game folder.
- Nexus downloads come only over HTTPS from Nexus' own hosts, must match the
  advertised size, and their MD5 must be known to Nexus for that exact mod
  and file, or the file is discarded.
- GitHub downloads come only over HTTPS from GitHub's hosts and must match
  the asset's published SHA-256. Older assets without a digest are marked
  unverified.
- ReShade shader packs come only from the listed repositories on GitHub, as
  the source archive of one commit, over HTTPS from GitHub's hosts. Only
  shader and texture files are installed from them.
- OptiScaler comes only from its GitHub releases, like other GitHub
  downloads. AMD's FSR 4.1.1 upscaler DLL comes from AMD's FidelityFX SDK
  repository at a fixed commit and must match a git blob id built into the
  app and name version 4.1.1.2740. FSR 4 shader overrides come from one
  listed repository; each file must match the git blob id in GitHub's file
  list for that commit.
- WolvenKit comes only from its GitHub releases, like other GitHub
  downloads, and is unpacked with the same checks as mod archives into the
  app's data folder, never into the game. It runs only when you use a
  WolvenKit button.
- PNG files for station icons are checked before decoding: PNG signature,
  at most 32 MB and 4096×4096.
- ReShade comes only over HTTPS from reshade.me, with no redirects to other
  hosts. The DLL taken out of the setup must be a 64-bit Windows DLL that
  names ReShade in its version information and has the version in the setup's
  file name, or the setup is discarded.
- The in-app Nexus window can't call any of the app's functions. It only
  hands over `nxm://` links; other sites open in your browser.

## Letting Claude look at your mods (MCP)

Running the AppImage with `--mcp` starts a read-only
[MCP](https://modelcontextprotocol.io) server that an agent such as Claude
Code can use to help diagnose your setup:

```sh
claude mcp add cp2077-mods -- /path/to/CPMX2077_<version>_amd64.AppImage --mcp
```

Tools: `list_games`, `list_mods`, `get_mod`, `find_touches`,
`compatibility_report`, `crash_analysis`, `list_logs`, `read_log`. The
database is opened read-only, nothing can be changed, installed or run, and
logs are only readable from a fixed list of known locations.

## Where things are stored

| What | Where |
|---|---|
| Library database | `~/.local/share/cp2077-modmanager/library.sqlite3` |
| Downloads (default) | `~/.local/share/cp2077-modmanager/downloads/` |
| Staged copies of mods | `~/.local/share/cp2077-modmanager/staging/` |
| Backed-up game files | `~/.local/share/cp2077-modmanager/backups/` |
| Files moved out of the game by uninstall, disable and game updates | `~/.local/share/cp2077-modmanager/removed-files/` |
| Archive load order set in Netrunner | `archive/pc/mod/modlist.txt` in the game folder; a `modlist.txt` that was there before: `~/.local/share/cp2077-modmanager/backups/modlist-<game id>.txt` |
| Linux setup records and backups | `~/.local/share/cp2077-modmanager/setup/<game>/` |
| ReShade setups from reshade.me | `~/.local/share/cp2077-modmanager/reshade/` |
| AMD's FSR 4.1.1 upscaler DLL (OptiScaler archives are deleted after install) | `~/.local/share/cp2077-modmanager/optiscaler/` |
| FSR 4 shader overrides | `~/.local/share/cp2077-modmanager/fsr4-shader-overrides/` (`prebuilt/`, `prebuilt-lossy/`) |
| WolvenKit (Netrunner) | `~/.local/share/cp2077-modmanager/tools/wolvenkit/` (`cli/`, `editor/` on Windows; release archives are deleted after unpacking) |
| Radio station icons made from a PNG | `archive/pc/mod/cpmx2077_radio_<station>.archive` in the game folder |
| Saved Nexus pages | `~/.cache/cp2077-modmanager/nexus/` |
| Mod thumbnails | `~/.cache/cp2077-modmanager/thumbnails/` |
| Refreshed Ultra+ recommendations | In the library database (settings) |
| Release dates for the patch-note cross-reference | In the library database (`release_dates`) |
| Nexus API key | System keyring (Secret Service) only |

On Windows the library folders are under `%APPDATA%\cp2077-modmanager\`,
saved Nexus pages under `%LOCALAPPDATA%\cp2077-modmanager\nexus\`, and the
API key is in Windows Credential Manager.

### Windows differences (preview)

- The Game panel has no Linux setup items; the game runs natively.
- Crash reports are read from `%LOCALAPPDATA%\REDEngine\ReportQueue` (only the
  `Cyberpunk2077…` folders).
- **Handle nxm:// links** in Settings writes a per-user registry entry.
  Installing CPMX2077 doesn't take the links over from Vortex or Mod
  Organizer on its own.
- `.rar` archives are unpacked with the `tar.exe` built into Windows 10
  and 11.
- The Netrunner panel's WolvenKit tab also offers the WolvenKit editor (it's a Windows
  program) and downloads the Windows build of the CLI.
- The OptiScaler FSR4.1.1 Lite section has no FSR 4.1.1 shader overrides: they are a
  vkd3d-proton (Proton) feature. OptiScaler and AMD's DLL install the same
  way.

## Troubleshooting

**CET or RED4ext doesn't start.** Almost always the Visual C++ runtime.
Use **Install vcrun2022** in the Game panel, or run
`protontricks 1091500 vcrun2022` yourself, then check the Steam launch
options are set (Steam must be closed while the app sets them).

**Install vcrun2022 fails with `No such file or directory: …/appcache/appinfo.vdf`.**
Newer Steam clients keep this list in a folder, `appcache/appinfo`, which
protontricks reads from version 1.15.2 on. Update protontricks (your
distribution's package, or
`flatpak install flathub com.github.Matoking.protontricks`), then click
**Install vcrun2022** again. With winetricks and cabextract installed, the
app uses them instead on its own.

**ReShade doesn't show up in game.** On Linux, check the ReShade card's
**Launch options** row says *set*; Steam must be closed while the app writes
them. If the overlay opens but effects fail to compile, use **Install
d3dcompiler_47** in the Game panel.

**The game's HDR Mode is greyed out.** Check the *HDR* item in the Game
panel: it names what is missing (Wayland session, desktop HDR, driver
version, a Proton build with the Wine Wayland driver, or the launch
options). No *HDR* item means no connected display lists HDR10 in its EDID.

**Set launch options says Steam is running.** Steam overwrites its settings
while it runs. Quit Steam completely and click the button again. The same
applies to the REDmod switch.

**The REDprelauncher window opens before the game.** Steam's launch options
lack `--launcher-skip`. Click **Set launch options** (Steam closed), or flip
the REDmod switch, which adds it.

**The camera stops turning in game (HDR with gamescope).** The mouse
reaches the edge of the gamescope window. The *HDR* item marks a gamescope
wrapper without `--force-grab-cursor` as a problem; click **Set HDR launch
options** with Steam closed.

**The game isn't found.** Use **Add path…** (Game panel, or Settings → Game installs) and pick the folder holding
`bin/x64/Cyberpunk2077.exe`. Run the game once through Steam or Heroic first
so its prefix exists.

**An install says a file belongs to another mod.** Two mods ship the same
file. Tick **Allow overwriting other mods** if you want the new one to win;
uninstalling it later restores the other mod's copy.

**"Get from Nexus" does nothing after clicking download.** Make sure you
clicked the download in CPMX2077's own Nexus window, or that CPMX2077 handles
`nxm://` links (Settings) if you used your browser.

**The game crashes.** In Installed mods › Overview, open the Netrunner panel's *Crashes & logs* tab. The newest
[crash report](#crash-reports) says what the game reported and in which module
it stopped. Then take the step marked **Start here** under *Last start, step
by step*, and *Known problems*. Mods named in errors and crash reports from
the last session are listed; turn them
off with the **Enabled** switch to test, start the game again, then **Check
again**. The compatibility list may also name a clash.

**Something went wrong and you want to see exactly what happened.** Tick
*Debug mode* in Settings and use the [terminal](#terminal): it
lists each request, download, checksum check, extraction and file the app
touched. **Save…** gives you a log to attach to a bug report.

**Browsing stopped working.** Check *Requests left* on the Get mods tab;
Nexus limits API requests per hour and per day. Saved pages still open.
