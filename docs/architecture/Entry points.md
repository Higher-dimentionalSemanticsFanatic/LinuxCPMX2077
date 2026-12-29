---
tags: [cpmx2077, install]
---
# Entry points

Back to [[Home]] · next: [[Archive extraction]].

Everything a player can click that ends in an install. All of them reach
`Installer::prepare` and then `finish` / `finish_auto` / `finish_replacing`
(see [[Install pipeline]]).

```mermaid
flowchart LR
  file["Installed mods:<br/>Install from archive…"] --> ia[install_archive]
  dl["Downloads:<br/>Install / Switch to this"] --> idl[install_download]
  prem["Get mods (Premium):<br/>Download & install"] --> nd[nexus_download<br/>installTo = game]
  free["Get mods (free):<br/>Get from Nexus"] --> win[Nexus window,<br/>player clicks<br/>Mod Manager Download] --> nxm[nxm:// link caught] --> q
  gh["Get mods → GitHub:<br/>Download & install"] --> sd[source_download<br/>installTo = game]
  fw["Frameworks / Modpacks:<br/>Install, Install all"] --> q[Download queue<br/>app.js runDownload] --> idl
  upd["Update / Update all /<br/>Update with this"] --> nd & sd & q
  ia & idl & nd & sd --> bi[main.rs begin_install]
  bi --> prep[Installer::prepare]
  prep -- FOMOD or Versions step --> pend[NeedsChoices →<br/>wizard → finish_install]
  prep -- no questions --> auto[finish_auto or<br/>finish_replacing]
  pend --> auto
  rsh["ReShade card:<br/>Install / Update"] --> rsi[reshade::install<br/>reshade::install_pack] --> fin[finish / finish_replacing]
  opt["OptiScaler page:<br/>Install / Update"] --> opi[optiscaler::install] --> fin
  rad["RadioEXT:<br/>Create / Save station"] --> rds[radioext::save] --> fin
```

| Entry | Command | Source recorded | Replaces | Notes |
|---|---|---|---|---|
| **Install from archive…** | `install_archive` | `manual` | auto ([[Versions and replacing]]) | Name from FOMOD `moduleName`, else file name |
| Downloads **Install** / **Switch to this** | `install_download` | from the download row (`nexus`, `github`, …) | `replaces` = the other version of the same item (UI `sameMod`: same Downloads group) | Name from `download_meta`: the item name `downloads::item_name` gives (file title for a separate file of a Nexus page; `merge_same_mod` joins versions whose titles differ only by version number, and featured GitHub mods with their Nexus page, `sources::github::NEXUS_PAGES`) |
| **Download & install** (Nexus, Premium) | `nexus_download` (`run_download`) | `nexus` + mod/file id; download row gets `file_line` / `file_title` from `downloads::file_line` (page files and update chain via `files_with_updates`) | `replaces` from the update check | Already-downloaded files skip the download. Name = file title when the file isn't the page's only main file line, else the mod name |
| **Get from Nexus** (free account) | Nexus window → `nxm://` → queue → `nexus_download` → `install_download` | `nexus` | as queued | One click per mod; no automated clicking (product rule) |
| GitHub **Download & install** | `source_download` | `github` + repo | same repo | SHA-256 checked against GitHub's digest |
| Frameworks **Install**, Modpacks **Install all** | `enqueue(...)` → queue | per item | | Queue downloads one at a time, then installs one at a time; a FOMOD pauses the queue for the wizard |
| ReShade card | `reshade_install*`, `reshade_pack_install` | `reshade` / pack repo | previous ReShade / pack | Builds its own staging, skips layout detection and FOMOD |
| OptiScaler page **Install OptiScaler** / **Update to …** | `optiscaler_install` | `optiscaler` + `optiscaler/OptiScaler`; `source_file` = DLL name | previous OptiScaler | Newest stable GitHub release (SHA-256 checked when published). `optiscaler::install` stages the archive with `Installer::prepare`, skips layout detection and FOMOD, and relays it with `optiscaler::layout`: everything beside `OptiScaler.dll` to `bin/x64`, that DLL renamed to the proxy name (`pick_proxy`: `wininet.dll`, then `dxgi.dll`), setup scripts dropped. With the FSR box ticked, `download_amd_dll` fetches AMD's `amd_fidelityfx_upscaler_dx12.dll` 4.1.1.2740 (pinned commit, checked by `check_amd_dll`: git blob id and version resource) and it replaces the archive's copy in staging; `fsr4_ini` then sets the staged `OptiScaler.ini` to FSR 4 with the INT8 model (`fsr4_settings` reads the key names and values from the shipped ini's comments: `fsr31` + `Fsr4ForceEnableInt8` in 0.9.5, `ffx` + `Fsr4Model` later), so the tracked hash is of the edited file. |
| OptiScaler page **Fix OptiScaler.ini** | `optiscaler_fix_ini` | — | — | `optiscaler::fix_ini`: sets the `fsr4_settings` the deployed ini lacks (`fsr4_ini_changes`, shown in `Status.ini_changes`) in the game file and the staged copy and rewrites its `mod_files` hash. Repairs installs that wrote `Dx12Upscaler=ffx` into 0.9.5. |
| RadioEXT **Create station** / **Save station** | `radio_save` | `radioext` + station folder in `source_ref` | the station's earlier version (same folder) | `radioext::save` stages the station laid out from the game root (game-root layout): the user's song files copied after a content check, kept songs hard-linked from the stored copy, `metadata.json` written. With a PNG picked (`icon_png`), `inkicon::build` writes a texture and atlas into `archive/pc/mod/cpmx2077_radio_<slug>.archive` (`icon_archive_rel`), staged with the station so it deploys, disables and uninstalls with it, and `customIcon` points at the atlas; saving again without a PNG reuses the stored copy while `customIcon` still names that atlas. A folder no mod owns is renamed aside while it installs, so its files aren't backed up as game files, then removed (put back on failure). |

## Before an archive reaches the installer

- **Nexus**: `nexus::Client::download` hashes the file and checks its MD5
  against Nexus' `md5_search`. A mismatch or a hash Nexus has no record of
  deletes the file; a lookup that fails keeps it marked *unverified*.
- **GitHub**: SHA-256 compared with the digest GitHub publishes for the asset;
  a mismatch deletes the file.
- Identical bytes already in Downloads are kept once (`keep_one_copy`).

These checks are product requirements (README "Download safety").
