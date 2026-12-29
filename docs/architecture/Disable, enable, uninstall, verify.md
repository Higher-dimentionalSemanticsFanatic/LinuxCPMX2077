---
tags: [cpmx2077, install, uninstall]
---
# Disable, enable, uninstall, verify

Back to [[Home]] · previous: [[Versions and replacing]] · next: [[After install]].

Code: `Installer::undeploy`, `disable`, `enable`, `uninstall`, `verify`.
Commands: `disable_mod`, `enable_mod`, `uninstall_mod`, `verify_mod`.

## undeploy (shared by disable and uninstall)

```mermaid
flowchart TD
  f([each mod_files row]) --> on{file on disk<br/>inside game dir?}
  on -- no --> skip([nothing to do])
  on -- yes --> same{"current SHA-256 =<br/>recorded SHA-256?"}
  same -- no --> other{"matches another<br/>owner's copy?"}
  other -- yes --> leave1([leave: another mod overrode it])
  other -- no --> kept(["leave: changed after install<br/>(settings) → kept list"])
  same -- yes --> del[delete file]
  del --> next{another enabled owner<br/>with a staged copy?}
  next -- yes --> put[copy theirs back]
  next -- no --> bkp{backup of the<br/>original game file?}
  bkp -- yes --> restore[restore it, delete backup]
  bkp -- no --> prune[remove empty parent folders]
```

## The four actions

| Action | Effect on game folder | Effect on library |
|---|---|---|
| **Disable** | status set to disabled first (so it no longer owns files), then `undeploy`; then `clear_generated` | staged copy kept; changed files saved in `kept_files` with their hash |
| **Enable** | staged copies re-checked against recorded SHA-256 (refuses if missing/changed: "reinstall the mod"); files still in `kept_files` with an unchanged hash are left alone; conflicts checked as on install; then `deploy` | status enabled, `kept_files` cleared |
| **Uninstall** | see below | `mods` row and `staging/MOD_ID` deleted; rows cascade. The `downloads` row and its archive are untouched, so `install_download` reinstalls it |
| **Verify** | read-only | reports ok / missing / modified / overridden per file |

## Uninstall

`Installer::uninstall`. Nothing extra is deleted: it is moved to
`removed-files/<date> <mod>/` (`cleanup::Bin`), and the command returns an
`UninstallReport` (count, folder, files left).

1. `own_folders_to_empty`: the mod's own folders, worked out before backups
   are used up.
2. `undeploy` (if enabled).
3. `take_out_changed`: each changed file of the mod (`kept_files` for a
   disabled one). Moved out if it is in a mod-only folder, or is a settings
   file that replaced nothing; the backup, if any, is put back. Otherwise it
   may be the game's own and is reported as left.
4. Each own folder is emptied, runtime files included.
5. `clear_generated`: files generated because of the mod.

**Own folders** (`cleanup::own_paths`): only the mod that ships the marker
owns the folder. CET mod (`init.lua`), RED4ext plugin (DLL), REDmod
(`info.json`), radio station (`metadata.json`), Cyber Engine Tweaks itself
(its folder without `mods/`), RED4ext itself (`red4ext/logs`,
`red4ext/config.ini`). Skipped when another installed mod has files in it,
when a different copy of the marker was there before the mod, or (disabled
mod) when a marker is there that the mod didn't leave. Symlinks are not
followed.

**Generated files** (`cleanup::Generator`): Input Loader or RED4ext →
`engine/config/platform/pc/input_loader.ini`, `r6/cache/inputContexts.xml`,
`r6/cache/inputUserMappings.xml`; redscript or a REDmod mod →
`r6/cache/modded`. Skipped while another enabled mod is the same generator
(each REDmod mod counts on its own).

## Game updates

`note_game` (`src-tauri/src/main.rs`) calls
`Db::upsert_game_noting_update`; on a new game version,
`cleanup::after_game_update` moves the generated files above out and lists
the installed frameworks. The UI shows **Game updated** once.

For a removal made outside the app, `linux_setup` check `input-loader-stale`
(all platforms) offers to move Input Loader's files out when
`input_loader.ini` is present without RED4ext or the loader.

Before uninstalling, the UI asks `needed_by` for the enabled mods that need
the ones being removed.

## Adopting untracked mods

`untracked::scan` lists mods in the game folder with no `mod_files` row
(command `untracked_mods`, section *Not installed by CPMX2077* in
`app.js`). Units: each `archive/pc/mod/*.archive` with `<stem>.xl` /
`<name>.archive.xl`, leftover `.xl` files alone, and one per entry under
`mods/`, CET `mods/`, `red4ext/plugins/` (minus ArchiveXL, TweakXL,
Codeware), `r6/scripts/`, `r6/tweaks/`. `.log` and `.disabled` files are
ignored; a folder unit holding any tracked path is skipped (it is a tracked
mod's runtime files), whether or not that file is on disk, so a disabled
mod's settings are not listed. Symlinks are not followed.

`untracked::adopt` (command `adopt_mods`) re-scans, finds the unit by key,
inserts a `mods` row with source `adopted` and `archive_name` = the unit's
path, copies each file to `staging/MOD_ID/<rel_path>`, records its SHA-256
in `mod_files` and dates `installed_at` by the newest file. Nothing is
deployed and no backups are made, since the files are already in place.
From then on Disable / Enable / Uninstall / Verify above apply unchanged.
On failure the row and staging folder are removed.

`untracked::uninstall` (command `uninstall_untracked`) removes a unit
without adopting it. There is no stored copy, so nothing is deleted:
`cleanup::Bin` moves a folder unit as a whole (logs and `.disabled` files
too), or a file unit's files, to `removed-files/<date> <name>/`, then
`clear_generated` runs as for a tracked mod. A file still in place
afterwards (reached through a link out of the game folder) is an error.

Unadopted units still feed the analysis: `analysis::untracked_indexes`
scans them in place (archive scans cached by path, size and mtime) and adds
them to `report_for_game` / `report_from_index` with negative ids and the
name suffix *(untracked)*; `file_tree::build` adds their resource touches to
the wins/loses counts.

## Mod profiles

`profiles::apply` (command `apply_profile`, card in `ui/profiles.js`) runs
**Disable** on every enabled mod not in the profile, then **Enable** (no
overwrite) on every disabled mod in it. Failures are collected per mod and
the rest go ahead. Profiles live in `profiles` / `profile_mods`, keyed by
game version string and `modpacks::mod_key` plus archive name.

Modpack installs (`ui/modpacks.js`, **Separate profile** ticked) call
`profiles::switch_to_pack` (command `switch_to_modpack_profile`; dry run
`pack_plan` / `modpack_profile_plan`) before queueing: it saves the enabled
mods as *Before* followed by the collection name when no profile is active, creates or reuses
the profile whose `collection_slug` is the collection, writes the
collection's mods (`nexus:<id>` + file name, merged with what the profile
already lists) plus enabled frameworks (`dependencies::framework_of`), sets
`load_order` to `''` and applies it. Queued mods are `missing` until they
install, then count as part of the profile.
