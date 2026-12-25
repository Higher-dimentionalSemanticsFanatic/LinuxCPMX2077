---
tags: [cpmx2077, install, database]
---
# Deploy and tracking

Back to [[Home]] · previous: [[Layout detection]] · next: [[Versions and replacing]].

Code: `Installer::conflicts`, `Installer::finish`, `Installer::deploy`,
`resolve_ci`, `atomic_copy` in `crates/core/src/install.rs`.

```mermaid
flowchart TD
  plan([Plan: staged → target pairs]) --> c{conflicts:<br/>db.owners_of target<br/>for each file}
  c -- "owned by an enabled mod<br/>and overwrite off" --> err(["Error::Conflict 'path (from Mod)'<br/>UI: tick Allow overwriting other mods"])
  c -- "free, or overwrite on" --> row[db.insert_mod]
  row --> mv["rename incoming-*/files<br/>→ staging/MOD_ID"]
  mv --> loop
  subgraph loop[deploy, per planned file]
    rc["resolve_ci: match existing<br/>folder names ignoring case"] --> chk{"inside game dir?<br/>target not a symlink?"}
    chk -- no --> unsafe([UnsafeArchive → rollback])
    chk -- yes --> exists{target file exists<br/>and no mod owns it?}
    exists -- yes --> same{"mod-only folder and<br/>same bytes as the mod's?"}
    same -- yes --> cp
    same -- no --> bk["back_up: copy original to<br/>backups/GAME_ID/path,<br/>db.set_backup"]
    exists -- no --> cp
    bk --> cp["atomic_copy: temp file<br/>in target folder + rename"]
    cp --> rec["db.add_mod_file:<br/>rel_path, staged_path,<br/>sha256, size"]
  end
  loop -- any error --> rb([discard_failed: undeploy what was copied])
  loop -- ok --> idx[analysis::index_mod<br/>failure only logged]
```

## Ownership rules

- A path's owners are the **enabled** mods with a `mod_files` row for it
  (`owners_of` matches `lower(rel_path)`). Disabled mods don't block.
- With **Allow overwriting other mods** ticked, the new mod's copy goes on top.
  The overridden mod keeps its `mod_files` row, so when the new mod is removed
  the previous owner's staged copy is put back ([[Disable, enable, uninstall, verify]]).
- Only a file **no mod owns** is backed up: that is treated as an original
  game file (or something installed by hand). One backup per game + path.
  Outside the mod-only folders, a file that matches no owner's copy also
  counts as unowned: a game update can put its own file back over a mod's.
- **Mod-only folders** (`cleanup::is_mod_only`: `archive/pc/mod`,
  `bin/x64/plugins`, `red4ext`, `r6/scripts`, `r6/tweaks`, `r6/input`,
  `mods`) hold nothing of the game's. A file there identical to the one being
  installed is that mod, put there another way: no backup, or uninstall would
  put it back.
- `back_up` keeps an earlier saved original outside the mod-only folders
  unless the game updated since it was saved (`Db::game_updated_since`); the
  edited file on disk then goes to the removed-files folder.
- `mod_files` has primary key `(mod_id, rel_path)` and is written with
  `INSERT OR REPLACE`: two staged files mapped to the same target inside one
  mod silently become one (see [[Known gaps]]).

## What is kept where

| Thing | Location | Used by |
|---|---|---|
| Unpacked mod | `staging/MOD_ID/` (staged paths as in the archive) | enable, restoring an overridden file, analysis index, File map |
| Original game file | `backups/GAME_ID/<target>` | uninstall / disable |
| Files taken out besides a mod's own | `removed-files/<date> <mod>/<game path>` (`cleanup::Bin`) | the user, by hand |
| Archive hashes | `mods.archive_sha256`, `archive_md5` | update checks, MCP |
| Game build at install | `mods` row (via `game_versions`) | game version ribbon |

## Not tracked

Files the game or a framework writes later (`r6/cache/modded`, CET
`db.sqlite3` / settings, `user.ini` edits, RED4ext logs) never enter
`mod_files`. Uninstall finds them by place instead: the mod's own folders
(`cleanup::own_paths`) and what its kind generates (`cleanup::Generator`).
See [[Disable, enable, uninstall, verify]].
