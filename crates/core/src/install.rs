//! Installing an archive into the game: extract to staging, work out where the
//! files belong, check for conflicts, deploy with backups, and record every
//! file's hash so the mod can be verified and cleanly removed later.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::activity::{self, Kind};
use crate::archive::{self, Limits};
use crate::cleanup::{self, Bin, Generator, OwnPath};
use crate::db::{Db, GameRow, ModFile, ModRow, NewMod, STATUS_DISABLED, STATUS_ENABLED};
use crate::fomod;
use crate::hash;
use crate::{Error, Result};

/// Top-level folders of the game directory that mods install into.
pub const KNOWN_ROOTS: &[&str] = &["archive", "bin", "engine", "r6", "red4ext", "mods", "tools"];

#[derive(Debug, Clone, Serialize)]
pub struct PlannedFile {
    /// Path inside the extracted archive.
    pub staged: String,
    /// Path inside the game directory.
    pub target: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Plan {
    pub files: Vec<PlannedFile>,
    /// Files that don't belong in the game dir (readmes, screenshots).
    pub skipped: Vec<String>,
    pub layout: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Conflict {
    pub path: String,
    pub other_mod_id: i64,
    pub other_mod_name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct InstallReport {
    pub mod_id: i64,
    pub name: String,
    pub layout: String,
    pub files_installed: usize,
    pub skipped: Vec<String>,
    pub overwritten_mods: Vec<Conflict>,
    pub backed_up_game_files: Vec<String>,
    /// The installed version this one took the place of, e.g. "Mod 1.2".
    pub replaced: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct EnableReport {
    pub files_deployed: usize,
    /// Files changed after install that stayed in the game dir while the mod
    /// was disabled; they're kept rather than reset to the mod's copy.
    pub kept_in_place: Vec<String>,
    pub overwritten_mods: Vec<Conflict>,
    pub backed_up_game_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VerifyReport {
    pub ok: usize,
    pub missing: Vec<String>,
    pub modified: Vec<String>,
    /// Files whose current content belongs to another mod that overrode this one.
    pub overridden: Vec<String>,
}

fn is_known_root(name: &str) -> bool {
    KNOWN_ROOTS.iter().any(|r| r.eq_ignore_ascii_case(name))
}

fn lower_ext(p: &str) -> String {
    Path::new(p).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}

fn file_name(p: &str) -> &str {
    p.rsplit('/').next().unwrap_or(p)
}

/// Decide where each extracted file goes in the game directory.
///
/// Handles the common Cyberpunk packaging styles: files already laid out from
/// the game root (optionally wrapped in one or more folders), loose `.archive`
/// files, loose redscript files, and REDmod folders with an `info.json`.
pub fn plan(files: &[String], mod_name: &str) -> Result<Plan> {
    // 1. Find the shallowest prefix whose children include a known root.
    let mut best: Option<(usize, String)> = None;
    for f in files {
        let parts: Vec<&str> = f.split('/').collect();
        let dirs = &parts[..parts.len().saturating_sub(1)];
        if let Some(depth) = dirs.iter().position(|p| is_known_root(p))
            && best.as_ref().is_none_or(|(d, _)| depth < *d) {
                best = Some((depth, parts[..depth].join("/")));
            }
    }
    if let Some((_, prefix)) = best {
        let mut out = Plan { files: vec![], skipped: vec![], layout: "game-root".into() };
        let pfx = if prefix.is_empty() { String::new() } else { format!("{prefix}/") };
        for f in files {
            match f.strip_prefix(&pfx) {
                Some(rest) if rest.split('/').next().is_some_and(is_known_root) && rest.contains('/') => {
                    out.files.push(PlannedFile { staged: f.clone(), target: rest.to_string() })
                }
                _ => out.skipped.push(f.clone()),
            }
        }
        if !prefix.is_empty() {
            out.layout = format!("game-root (inside '{prefix}')");
        }
        return Ok(out);
    }

    // 2. REDmod: a folder with info.json next to REDmod content folders.
    let redmod_dirs = ["archives", "customsounds", "scripts", "tweaks"];
    let redmod_info = files.iter().find(|f| {
        if !file_name(f).eq_ignore_ascii_case("info.json") {
            return false;
        }
        let dir = f.rsplit_once('/').map(|(d, _)| format!("{}/", d.to_lowercase())).unwrap_or_default();
        files.iter().any(|o| {
            o.to_lowercase()
                .strip_prefix(&dir)
                .and_then(|rest| rest.split_once('/'))
                .is_some_and(|(first, _)| redmod_dirs.contains(&first))
        })
    });
    if let Some(info) = redmod_info {
        let dir = info.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_default();
        let folder = if dir.is_empty() { sanitize_folder(mod_name) } else { file_name(&dir).to_string() };
        let pfx = if dir.is_empty() { String::new() } else { format!("{dir}/") };
        let mut out = Plan { files: vec![], skipped: vec![], layout: "redmod".into() };
        for f in files {
            match f.strip_prefix(&pfx) {
                Some(rest) => out.files.push(PlannedFile { staged: f.clone(), target: format!("mods/{folder}/{rest}") }),
                None => out.skipped.push(f.clone()),
            }
        }
        return Ok(out);
    }

    // 3. Cyber Engine Tweaks mod folder packaged on its own (has init.lua).
    if let Some(init) = files
        .iter()
        .filter(|f| file_name(f).eq_ignore_ascii_case("init.lua"))
        .min_by_key(|f| f.matches('/').count())
    {
        let dir = init.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_default();
        let folder = if dir.is_empty() { sanitize_folder(mod_name) } else { file_name(&dir).to_string() };
        let pfx = if dir.is_empty() { String::new() } else { format!("{dir}/") };
        let mut out = Plan { files: vec![], skipped: vec![], layout: "cet-mod".into() };
        for f in files {
            match f.strip_prefix(&pfx) {
                Some(rest) => out.files.push(PlannedFile {
                    staged: f.clone(),
                    target: format!("bin/x64/plugins/cyber_engine_tweaks/mods/{folder}/{rest}"),
                }),
                None => out.skipped.push(f.clone()),
            }
        }
        return Ok(out);
    }

    // 3b. radioExt stations packaged without the game path: folders with a
    // metadata.json next to songs (or inside a `radios` folder) go into
    // radioExt's `radios` folder, one station per folder.
    if let Some(out) = radio_stations(files, mod_name) {
        return Ok(out);
    }

    // 4. ReShade presets: shaders and preset .ini files go next to the
    // game exe, where ReShade looks for them (not into the engine config).
    let is_reshade_dir = |d: &str| d.eq_ignore_ascii_case("reshade-shaders");
    if let Some(root) = files
        .iter()
        .filter_map(|f| {
            let parts: Vec<&str> = f.split('/').collect();
            let i = parts[..parts.len() - 1].iter().position(|p| is_reshade_dir(p))?;
            Some(parts[..i].join("/"))
        })
        .min_by_key(|r| r.matches('/').count())
    {
        let pfx = if root.is_empty() { String::new() } else { format!("{root}/") };
        let mut out = Plan { files: vec![], skipped: vec![], layout: "reshade".into() };
        for f in files {
            let target = match f.strip_prefix(&pfx) {
                Some(rest) if rest.split('/').next().is_some_and(is_reshade_dir) => Some(format!("bin/x64/{rest}")),
                _ if lower_ext(f) == "ini" => Some(format!("bin/x64/{}", file_name(f))),
                _ => None,
            };
            match target {
                Some(t) => out.files.push(PlannedFile { staged: f.clone(), target: t }),
                None => out.skipped.push(f.clone()),
            }
        }
        return Ok(out);
    }

    // A program with its own files (WolvenKit, save editors) isn't a mod,
    // even if it ships an example .yaml or .archive.
    if files.iter().any(|f| lower_ext(f) == "exe") {
        return Err(Error::Other(not_a_game_mod(files)));
    }

    // 5. Loose archive / redscript / tweak files.
    let mut out = Plan { files: vec![], skipped: vec![], layout: "loose".into() };
    let script_dir = sanitize_folder(mod_name);
    for f in files {
        let target = match lower_ext(f).as_str() {
            "archive" | "xl" => Some(format!("archive/pc/mod/{}", file_name(f))),
            "reds" => Some(format!("r6/scripts/{script_dir}/{}", file_name(f))),
            "yaml" | "yml" | "tweak" => Some(format!("r6/tweaks/{script_dir}/{}", file_name(f))),
            _ => None,
        };
        match target {
            Some(t) => out.files.push(PlannedFile { staged: f.clone(), target: t }),
            None => out.skipped.push(f.clone()),
        }
    }
    if !out.files.is_empty() {
        return Ok(out);
    }

    // 6. Nothing but engine config tweaks: loose .ini files go where the
    // game reads them (mod pages say "put user.ini in engine/config/platform/pc").
    let ini: Vec<&String> = files.iter().filter(|f| lower_ext(f) == "ini").collect();
    if !ini.is_empty() {
        let mut out = Plan { files: vec![], skipped: vec![], layout: "engine-config".into() };
        for f in files {
            if lower_ext(f) == "ini" {
                out.files.push(PlannedFile { staged: f.clone(), target: format!("{ENGINE_CONFIG_DIR}/{}", file_name(f)) });
            } else {
                out.skipped.push(f.clone());
            }
        }
        return Ok(out);
    }
    Err(Error::Other(not_a_game_mod(files)))
}

/// The station folders of an archive of radioExt stations, laid out in
/// radioExt's `radios` folder. A station is a folder with `metadata.json`
/// and at least one song radioExt plays, or with `metadata.json` inside a
/// folder named `radios` (a web-stream station has no songs). `None` when
/// the archive has no station.
fn radio_stations(files: &[String], mod_name: &str) -> Option<Plan> {
    let dir_of = |f: &str| f.rsplit_once('/').map(|(d, _)| d.to_string()).unwrap_or_default();
    let mut stations: Vec<String> = files
        .iter()
        .filter(|f| file_name(f).eq_ignore_ascii_case(crate::radioext::METADATA))
        .map(|f| dir_of(f))
        .filter(|d| {
            let in_radios = d.rsplit_once('/').map_or("", |(p, _)| p).rsplit('/').next().is_some_and(|p| p.eq_ignore_ascii_case("radios"));
            in_radios || files.iter().any(|o| dir_of(o) == *d && crate::radioext::is_audio(o))
        })
        .collect();
    // A station inside another station's folder isn't one.
    stations.sort_by_key(|d| d.matches('/').count());
    let mut kept: Vec<String> = Vec::new();
    for d in stations {
        if !kept.iter().any(|k| k.is_empty() || d.starts_with(&format!("{k}/"))) {
            kept.push(d);
        }
    }
    if kept.is_empty() {
        return None;
    }
    let mut out = Plan { files: vec![], skipped: vec![], layout: "radioext-station".into() };
    for f in files {
        let station = kept.iter().find(|d| d.is_empty() || f.starts_with(&format!("{d}/")));
        match station {
            Some(d) => {
                let folder = if d.is_empty() { sanitize_folder(mod_name) } else { file_name(d).to_string() };
                let rest = if d.is_empty() { f.as_str() } else { &f[d.len() + 1..] };
                out.files.push(PlannedFile { staged: f.clone(), target: format!("{}/{folder}/{rest}", crate::radioext::RADIOS) });
            }
            None => out.skipped.push(f.clone()),
        }
    }
    Some(out)
}

/// ReShade presets are `.ini` files too: one planned for the engine config
/// or the game root (a preset-only archive, or a FOMOD without a folder) is
/// moved next to the game exe, where ReShade reads presets. Decided by the
/// file's content (a `Techniques=` line), since the names are arbitrary.
fn presets_next_to_exe(staged: &Path, plan: &mut Plan) {
    let mut moved = 0;
    for f in &mut plan.files {
        let dir = f.target.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        if lower_ext(&f.target) != "ini" || !(dir.is_empty() || dir.eq_ignore_ascii_case(ENGINE_CONFIG_DIR)) {
            continue;
        }
        let path = staged.join(&f.staged);
        let small = std::fs::metadata(&path).is_ok_and(|m| m.len() <= 1 << 20);
        if small && std::fs::read(&path).is_ok_and(|b| crate::reshade::is_preset(&String::from_utf8_lossy(&b))) {
            f.target = format!("bin/x64/{}", file_name(&f.target));
            moved += 1;
        }
    }
    if moved > 0 && moved == plan.files.len() && plan.layout == "engine-config" {
        plan.layout = "reshade".into();
    }
}

/// `new` and `old` are two different files of one release: the same version,
/// and file names that differ in more than the version number.
fn is_addon(new: &NewMod, old: &ModRow) -> bool {
    let shape = |f: &Option<String>| f.as_deref().map(crate::sources::github::asset_shape);
    new.version.is_some()
        && new.version == old.version
        && shape(&new.source_file).zip(shape(&old.source_file)).is_some_and(|(a, b)| a != b)
}

/// Why an archive has nothing to install, in words the user can act on.
fn not_a_game_mod(files: &[String]) -> String {
    // The shallowest match names the program itself, not a helper tool.
    let with_ext = |exts: &[&str]| {
        files
            .iter()
            .filter(|f| exts.contains(&lower_ext(f).as_str()))
            .min_by_key(|f| f.matches('/').count())
            .map(|f| file_name(f).to_string())
    };
    if let Some(exe) = with_ext(&["exe"]) {
        return format!("this download is a standalone program ({exe}), not a game mod: run it outside the game instead of installing it");
    }
    if let Some(script) = with_ext(&["bat", "cmd", "ps1", "sh"]) {
        return format!("this download is a script ({script}), not a game mod: there is nothing to install into the game");
    }
    const DOCS: &[&str] = &["pdf", "txt", "md", "rtf", "doc", "docx", "html", "htm", "png", "jpg", "jpeg", "gif", "webp", "bmp", "url", "xlsx", "xls", "csv", "odt", "ods"];
    if !files.is_empty() && files.iter().all(|f| DOCS.contains(&lower_ext(f).as_str())) {
        return "this download only has documents or pictures (instructions, previews), no game files".into();
    }
    "unrecognised archive layout: no archive/, bin/, r6/ or red4ext/ folder and no .archive file; install location can't be determined".into()
}

/// Where the game loads extra engine settings (`user.ini` and friends).
const ENGINE_CONFIG_DIR: &str = "engine/config/platform/pc";

/// Several loose files that look like versions of one thing
/// (`Skin_HEAD_PALE_Natural.archive`, `Skin_HEAD_TAN_Natural.archive`, ...)
/// become a one-step installer that lets the user untick the ones they don't
/// want. All are ticked by default, so installing without asking changes
/// nothing. `None` when the files don't follow such a naming pattern.
pub fn variant_choice(files: &[String]) -> Option<fomod::Installer> {
    let p = plan(files, "x").ok()?;
    if p.layout != "loose" {
        return None;
    }
    // `X.archive` and `X.archive.xl` belong together.
    let key = |staged: &str| {
        let mut k = file_name(staged);
        while let Some((stem, ext)) = k.rsplit_once('.') {
            if !["archive", "xl", "reds", "yaml", "yml", "tweak"].contains(&ext.to_ascii_lowercase().as_str()) {
                break;
            }
            k = stem;
        }
        k.to_string()
    };
    let mut groups: Vec<(String, Vec<&PlannedFile>)> = Vec::new();
    for f in &p.files {
        let k = key(&f.staged);
        match groups.iter_mut().find(|(g, _)| *g == k) {
            Some((_, v)) => v.push(f),
            None => groups.push((k, vec![f])),
        }
    }
    if groups.len() < 2 {
        return None;
    }
    let keys: Vec<Vec<char>> = groups.iter().map(|(k, _)| k.chars().collect()).collect();
    let first = &keys[0];
    let shortest = keys.iter().map(Vec::len).min()?;
    let mut pre = (0..shortest).take_while(|&i| keys.iter().all(|k| k[i] == first[i])).count();
    let mut suf = (0..shortest - pre)
        .take_while(|&i| keys.iter().all(|k| k[k.len() - 1 - i] == first[first.len() - 1 - i]))
        .count();
    // Cut back to a word boundary so "Cat_Red"/"Cat_Rose" read "Red"/"Rose".
    let is_sep = |c: char| matches!(c, '_' | '-' | ' ' | '.');
    while pre > 0 && !is_sep(first[pre - 1]) {
        pre -= 1;
    }
    while suf > 0 && !is_sep(first[first.len() - suf]) {
        suf -= 1;
    }
    if pre + suf < 3 {
        return None;
    }
    let names: Vec<String> =
        keys.iter().map(|k| k[pre..k.len() - suf].iter().collect::<String>().trim_matches(is_sep).to_string()).collect();
    // An empty name is the base file the others add to ("Mod" + "Mod_patch").
    if names.iter().any(String::is_empty) {
        return None;
    }
    let shared = format!("{}…{}", first[..pre].iter().collect::<String>(), first[first.len() - suf..].iter().collect::<String>());
    let plugins = groups
        .iter()
        .zip(names)
        .map(|((_, fs), name)| fomod::Plugin {
            name,
            description: fs.iter().map(|f| format!("{} → {}", file_name(&f.staged), f.target)).collect::<Vec<_>>().join("\n"),
            image: None,
            files: fs
                .iter()
                .map(|f| fomod::FileEntry {
                    source: f.staged.clone(),
                    destination: f.staged.clone(),
                    is_folder: false,
                    priority: 0,
                    always_install: false,
                    install_if_usable: false,
                })
                .collect(),
            flags: vec![],
            type_desc: fomod::TypeDescriptor::Static(fomod::PluginType::Optional),
        })
        .collect();
    Some(fomod::Installer {
        // Empty, so the mod keeps its own name rather than the installer's.
        module_name: String::new(),
        module_image: None,
        steps: vec![fomod::Step {
            name: "Versions".into(),
            groups: vec![fomod::Group {
                name: format!(
                    "This download has {} alternative versions of one file, matching {shared}. Untick the ones you don't want: the game loads every ticked one, and they conflict.",
                    groups.len()
                ),
                kind: fomod::GroupKind::SelectAtLeastOne,
                plugins,
            }],
            visible: None,
        }],
        module_dependencies: None,
        required_files: vec![],
        conditional: vec![],
    })
}

fn sanitize_folder(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ' ' { c } else { '_' })
        .collect();
    let s = s.trim().to_string();
    if s.is_empty() { "mod".into() } else { s }
}

/// Map a game-relative path onto the real directory names on disk, matching
/// case-insensitively so `Archive/PC/Mod` lands in the existing `archive/pc/mod`.
pub fn resolve_ci(base: &Path, rel: &str) -> PathBuf {
    let mut cur = base.to_path_buf();
    let parts: Vec<&str> = rel.split('/').collect();
    for part in parts {
        let exact = cur.join(part);
        if exact.exists() {
            cur = exact;
            continue;
        }
        let hit = std::fs::read_dir(&cur)
            .ok()
            .and_then(|rd| rd.flatten().find(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(part)));
        cur = match hit {
            Some(e) => e.path(),
            None => exact,
        };
    }
    cur
}

/// Copy via a temp file in the destination dir and rename, so a crash never
/// leaves a half-written game file.
fn atomic_copy(src: &Path, dst: &Path) -> Result<()> {
    let parent = dst.parent().ok_or_else(|| Error::Other("target has no parent".into()))?;
    std::fs::create_dir_all(parent)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    std::io::copy(&mut std::fs::File::open(src)?, tmp.as_file_mut())?;
    tmp.persist(dst).map_err(|e| Error::Io(e.error))?;
    Ok(())
}

pub struct Installer<'a> {
    pub db: &'a Db,
    pub staging_root: PathBuf,
    pub backups_root: PathBuf,
    /// Where files taken out of the game folder besides a mod's own are kept
    /// (see [`crate::cleanup`]).
    pub removed_root: PathBuf,
    pub limits: Limits,
}

/// What an uninstall did besides removing the mod's own files.
#[derive(Debug, Clone, Default, Serialize)]
pub struct UninstallReport {
    /// Files moved out of the game folder: settings and logs made there since
    /// install, and files generated for the mod.
    pub moved: usize,
    pub moved_to: Option<String>,
    /// Files left in the game folder because they may be the game's own.
    pub left: Vec<String>,
}

#[derive(Default)]
pub struct InstallOptions {
    pub meta: NewMod,
    /// Allow replacing files that another mod already installed.
    pub overwrite: bool,
    /// Answers for a FOMOD installer; `None` uses its defaults.
    pub fomod_choices: Option<fomod::Selections>,
}

/// An archive that has been hashed and extracted to staging but not yet
/// installed, so the user can answer installer questions first.
#[derive(Debug, Clone, Serialize)]
pub struct Prepared {
    /// Token identifying the staging directory.
    pub id: String,
    pub archive_name: String,
    pub archive_sha256: String,
    pub archive_md5: String,
    pub file_count: usize,
    pub fomod: Option<FomodInfo>,
    #[serde(skip)]
    pub dir: PathBuf,
    #[serde(skip)]
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FomodInfo {
    /// Folder inside the archive that holds `fomod/` (`""` or `"X/"`).
    pub root: String,
    pub installer: fomod::Installer,
    pub defaults: fomod::Selections,
    /// Not the mod's own installer: a "pick the variants" step the app made
    /// for an archive of loose alternative files (see [`variant_choice`]).
    pub variants: bool,
}

/// FOMOD file conditions look at what's already in the game directory.
pub fn game_files(game_dir: &Path) -> impl Fn(&str) -> fomod::FileState + '_ {
    move |rel: &str| {
        if crate::game::exists_ci(game_dir, rel) { fomod::FileState::Active } else { fomod::FileState::Missing }
    }
}

impl Installer<'_> {
    /// Files of `plan` that other installed mods already own.
    pub fn conflicts(&self, game: &GameRow, plan: &Plan) -> Result<Vec<Conflict>> {
        let mut names: HashMap<i64, String> = HashMap::new();
        let mut out = Vec::new();
        for f in &plan.files {
            for owner in self.db.owners_of(game.id, &f.target, -1)? {
                let name = match names.get(&owner.mod_id) {
                    Some(n) => n.clone(),
                    None => {
                        let n = self.db.get_mod(owner.mod_id)?.name;
                        names.insert(owner.mod_id, n.clone());
                        n
                    }
                };
                out.push(Conflict { path: f.target.clone(), other_mod_id: owner.mod_id, other_mod_name: name });
            }
        }
        Ok(out)
    }

    /// Hash and extract an archive, and read its FOMOD installer if it has one.
    pub fn prepare(&self, game: &GameRow, archive_path: &Path) -> Result<Prepared> {
        let (sha256, md5) = hash::file_digests(archive_path)?;
        activity::record_path(Kind::Verify, format!("Hashed archive: SHA-256 {sha256}"), archive_path);
        std::fs::create_dir_all(&self.staging_root)?;
        let dir = tempfile::Builder::new().prefix("incoming-").tempdir_in(&self.staging_root)?.keep();
        let id = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let extracted = match archive::extract(archive_path, &dir.join("files"), self.limits) {
            Ok(x) => x,
            Err(e) => {
                let _ = std::fs::remove_dir_all(&dir);
                return Err(e);
            }
        };
        let fomod = match fomod::find_config(&extracted.files) {
            Some((xml_path, root)) => {
                let read = std::fs::read(dir.join("files").join(&xml_path))
                    .map_err(Error::from)
                    .and_then(|b| fomod::decode_xml(&b))
                    .and_then(|x| fomod::parse(&x));
                match read {
                    Ok(installer) => {
                        let defaults = installer.default_selections(&game_files(Path::new(&game.path)));
                        Some(FomodInfo { root, installer, defaults, variants: false })
                    }
                    Err(e) => {
                        let _ = std::fs::remove_dir_all(&dir);
                        return Err(e);
                    }
                }
            }
            None => variant_choice(&extracted.files).map(|installer| {
                let defaults = vec![vec![(0..installer.steps[0].groups[0].plugins.len()).collect()]];
                FomodInfo { root: String::new(), installer, defaults, variants: true }
            }),
        };
        Ok(Prepared {
            id,
            archive_name: archive_path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            archive_sha256: sha256,
            archive_md5: md5,
            file_count: extracted.files.len(),
            fomod,
            dir,
            files: extracted.files,
        })
    }

    /// Look up a prepared archive by its token (e.g. after an app restart).
    pub fn prepared_dir(&self, id: &str) -> Result<PathBuf> {
        if !id.starts_with("incoming-") || id.contains('/') || id.contains("..") {
            return Err(Error::Other("invalid install token".into()));
        }
        Ok(self.staging_root.join(id))
    }

    /// Work out where every file goes, answering FOMOD questions with
    /// `choices` (or the installer's defaults).
    pub fn plan_prepared(&self, game: &GameRow, p: &Prepared, name: &str, choices: Option<&fomod::Selections>) -> Result<Plan> {
        let mut out = self.plan_prepared_by_name(game, p, name, choices)?;
        presets_next_to_exe(&p.dir.join("files"), &mut out);
        Ok(out)
    }

    fn plan_prepared_by_name(&self, game: &GameRow, p: &Prepared, name: &str, choices: Option<&fomod::Selections>) -> Result<Plan> {
        let Some(fm) = &p.fomod else { return plan(&p.files, name) };
        if fm.variants {
            let sel = choices.unwrap_or(&fm.defaults);
            let chosen: HashSet<String> =
                fm.installer.resolve(sel, &game_files(Path::new(&game.path)), &p.files)?.files.into_iter().map(|(src, _)| src).collect();
            let offered: HashSet<&str> = fm.installer.steps[0].groups[0]
                .plugins
                .iter()
                .flat_map(|pl| pl.files.iter().map(|f| f.source.as_str()))
                .collect();
            let mut full = plan(&p.files, name)?;
            let (keep, drop): (Vec<_>, Vec<_>) =
                full.files.into_iter().partition(|f| !offered.contains(f.staged.as_str()) || chosen.contains(&f.staged));
            full.files = keep;
            full.skipped.extend(drop.into_iter().map(|f| format!("{} (not chosen)", f.staged)));
            return Ok(full);
        }
        let rel: Vec<String> = p.files.iter().filter_map(|f| f.strip_prefix(&fm.root).map(String::from)).collect();
        let sel = choices.unwrap_or(&fm.defaults);
        let resolved = fm.installer.resolve(sel, &game_files(Path::new(&game.path)), &rel)?;
        if resolved.files.is_empty() {
            return Err(Error::Other("the chosen installer options don't install any files".into()));
        }
        Ok(Plan {
            files: resolved
                .files
                .into_iter()
                .map(|(src, dst)| PlannedFile { staged: format!("{}{}", fm.root, src), target: dst })
                .collect(),
            skipped: resolved.missing_sources.into_iter().map(|m| format!("{m} (named by installer, not in archive)")).collect(),
            layout: "fomod".into(),
        })
    }

    /// Install a prepared archive. On a conflict the prepared files are kept
    /// so the user can retry with overwriting allowed.
    pub fn finish(&self, game: &GameRow, p: &Prepared, opts: InstallOptions) -> Result<InstallReport> {
        let game_dir = PathBuf::from(&game.path);
        let mut meta = opts.meta;
        meta.archive_sha256 = p.archive_sha256.clone();
        meta.archive_md5 = p.archive_md5.clone();
        if meta.archive_name.is_empty() {
            meta.archive_name = p.archive_name.clone();
        }
        if meta.name.trim().is_empty() {
            meta.name = p
                .fomod
                .as_ref()
                .map(|f| f.installer.module_name.clone())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| p.archive_name.clone());
        }
        let plan = self.plan_prepared(game, p, &meta.name, opts.fomod_choices.as_ref())?;

        let conflicts = self.conflicts(game, &plan)?;
        if !conflicts.is_empty() && !opts.overwrite {
            let list: Vec<String> =
                conflicts.iter().map(|c| format!("{} (from {})", c.path, c.other_mod_name)).collect();
            return Err(Error::Conflict(list.join(", ")));
        }

        let mod_id = self.db.insert_mod(game, &meta)?;
        let stage_dir = self.staging_root.join(mod_id.to_string());
        if stage_dir.exists() {
            std::fs::remove_dir_all(&stage_dir)?;
        }
        std::fs::rename(p.dir.join("files"), &stage_dir)?;
        let _ = std::fs::remove_dir_all(&p.dir);
        activity::record_path(
            Kind::Move,
            format!("Kept the unpacked files of {} for enable/disable and uninstall", meta.name),
            &stage_dir,
        );

        match self.deploy(game, &game_dir, mod_id, &stage_dir, &plan) {
            Ok(backed_up) => {
                // Indexing failures shouldn't undo a good install; the
                // analysis re-indexes anything missing.
                if let Err(e) = crate::analysis::index_mod(self.db, &self.staging_root, mod_id) {
                    log::warn!("indexing mod {mod_id} failed: {e}");
                }
                activity::record(
                    Kind::Info,
                    format!("Installed {} ({} layout): {} files, {} game files backed up", meta.name, plan.layout, plan.files.len(), backed_up.len()),
                );
                Ok(InstallReport {
                mod_id,
                name: meta.name,
                layout: plan.layout,
                files_installed: plan.files.len(),
                skipped: plan.skipped,
                overwritten_mods: conflicts,
                backed_up_game_files: backed_up,
                replaced: None,
                })
            }
            Err(e) => {
                // Roll back whatever was deployed.
                activity::record(Kind::Error, format!("Installing {} failed, rolling back: {e}", meta.name));
                let _ = self.discard_failed(game, mod_id);
                Err(e)
            }
        }
    }

    /// Install `p` as the new version of `old`. The old version is taken out
    /// first so its files don't count as conflicts, and is put back if the
    /// new one fails to install. A disabled old version stays disabled.
    pub fn finish_replacing(&self, game: &GameRow, p: &Prepared, opts: InstallOptions, old: i64) -> Result<InstallReport> {
        let old_mod = self.db.get_mod(old)?;
        if old_mod.game_id != game.id {
            return Err(Error::Other(format!("{} belongs to another game install", old_mod.name)));
        }
        let was_enabled = old_mod.enabled();
        if was_enabled {
            self.disable(old)?;
        }
        match self.finish(game, p, opts) {
            Ok(mut r) => {
                self.retire(game, old)?;
                r.replaced = Some(match &old_mod.version {
                    Some(v) if !v.is_empty() => format!("{} {v}", old_mod.name),
                    _ => old_mod.name.clone(),
                });
                if !was_enabled {
                    self.disable(r.mod_id)?;
                }
                Ok(r)
            }
            Err(e) => {
                if was_enabled && let Err(back) = self.enable(old, true) {
                    log::warn!("could not re-enable {} after a failed update: {back}", old_mod.name);
                }
                Err(e)
            }
        }
    }

    /// Install `p`, replacing the installed mod it is another version of, if
    /// there is one (see [`Installer::previous_version`]).
    pub fn finish_auto(&self, game: &GameRow, p: &Prepared, opts: InstallOptions) -> Result<InstallReport> {
        let plan = self.plan_prepared(game, p, &opts.meta.name, opts.fomod_choices.as_ref())?;
        match self.previous_version(game, &opts.meta, &plan)? {
            Some(old) => self.finish_replacing(game, p, opts, old),
            None => self.finish(game, p, opts),
        }
    }

    /// The installed mod (enabled or not) that `plan` is another version of:
    /// the same GitHub repository, or one that installs some of the same
    /// files and either comes from the same Nexus page, has the same name
    /// apart from version numbers, or mostly overlaps it (at least half of
    /// each side's files are shared). An optional file from the same Nexus
    /// page that shares no files with the main file is a separate mod, and so
    /// is an add-on from the same repository: another file of the same
    /// release with no files in common.
    pub fn previous_version(&self, game: &GameRow, meta: &NewMod, plan: &Plan) -> Result<Option<i64>> {
        let targets: HashSet<String> = plan.files.iter().map(|f| f.target.to_lowercase()).collect();
        let name = base_name(&meta.name);
        let lower = |s: &Option<String>| s.as_deref().map(str::to_lowercase);
        let mut best: Option<(usize, i64)> = None;
        for m in self.db.mods(game.id)? {
            let files = self.db.mod_files(m.id)?;
            let shared = files.iter().filter(|f| targets.contains(&f.rel_path.to_lowercase())).count();
            let same_repo = !matches!(meta.source.as_str(), "nexus" | "manual")
                && meta.source == m.source
                && meta.source_ref.is_some()
                && lower(&meta.source_ref) == lower(&m.source_ref)
                && !(shared == 0 && is_addon(meta, &m));
            let same_page = meta.nexus_mod_id.is_some() && meta.nexus_mod_id == m.nexus_mod_id;
            let same_name = !name.is_empty() && name == base_name(&m.name);
            let mostly = !files.is_empty() && shared * 2 >= files.len() && shared * 2 >= targets.len();
            let is_version = same_repo || (shared > 0 && (same_page || same_name || mostly));
            if is_version && best.is_none_or(|(n, _)| shared > n) {
                best = Some((shared, m.id));
            }
        }
        Ok(best.map(|(_, id)| id))
    }

    pub fn discard(&self, p: &Prepared) {
        let _ = std::fs::remove_dir_all(&p.dir);
    }

    /// Remove leftovers of installs that were never finished.
    pub fn cleanup_incoming(&self) {
        if let Ok(rd) = std::fs::read_dir(&self.staging_root) {
            for e in rd.flatten() {
                if e.file_name().to_string_lossy().starts_with("incoming-") {
                    let _ = std::fs::remove_dir_all(e.path());
                }
            }
        }
    }

    /// Prepare and install in one go (FOMODs use `opts.fomod_choices` or
    /// their defaults).
    pub fn install(&self, game: &GameRow, archive_path: &Path, opts: InstallOptions) -> Result<InstallReport> {
        let p = self.prepare(game, archive_path)?;
        let r = self.finish(game, &p, opts);
        if r.is_err() {
            self.discard(&p);
        }
        r
    }

    fn deploy(&self, game: &GameRow, game_dir: &Path, mod_id: i64, stage_dir: &Path, plan: &Plan) -> Result<Vec<String>> {
        let mut backed_up = Vec::new();
        let mut bin = Bin::new(&self.removed_root, &format!("replaced by {}", self.db.get_mod(mod_id)?.name));
        for f in &plan.files {
            let src = stage_dir.join(&f.staged);
            let dst = resolve_ci(game_dir, &f.target);
            if !dst.starts_with(game_dir) {
                return Err(Error::UnsafeArchive(format!("{} resolves outside the game dir", f.target)));
            }
            if dst.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink()) {
                return Err(Error::UnsafeArchive(format!("refusing to write through symlink {}", dst.display())));
            }
            let sha = hash::sha256_file(&src)?;
            if dst.is_file() {
                let cur_sha = hash::sha256_file(&dst)?;
                let owners = self.db.owners_of(game.id, &f.target, mod_id)?;
                let mod_only = cleanup::is_mod_only(&f.target);
                // Another mod's copy needs no backup. Where the game has files
                // of its own, anything else there is one (an update can put it
                // back over a mod's).
                let owned = owners.iter().any(|o| o.sha256 == cur_sha) || (mod_only && !owners.is_empty());
                // The same bytes where only mods put files are this mod, put
                // there some other way: saving them as the original would put
                // the mod back on uninstall.
                let same = mod_only && cur_sha == sha;
                if !owned && !same && self.back_up(game, &f.target, &dst, &cur_sha, &mut bin)? {
                    backed_up.push(f.target.clone());
                }
            }
            atomic_copy(&src, &dst)?;
            let size = std::fs::metadata(&src)?.len() as i64;
            activity::record_path(Kind::Copy, format!("Copied {} ({})", f.staged, activity::size(size as u64)), &dst);
            self.db.add_mod_file(&ModFile {
                mod_id,
                rel_path: f.target.clone(),
                staged_path: f.staged.clone(),
                sha256: sha,
                size,
            })?;
        }
        Ok(backed_up)
    }

    /// Take a mod's files out of the game dir. A file is only deleted if it
    /// still has the content this mod installed; then the next enabled
    /// owner's copy or the original game file is put back. Returns the files
    /// that were changed after install (and aren't another mod's copy), which
    /// are left alone, with their current hash.
    fn undeploy(&self, game: &GameRow, mod_id: i64) -> Result<Vec<(String, String)>> {
        let game_dir = PathBuf::from(&game.path);
        let mut kept = Vec::new();
        for f in self.db.mod_files(mod_id)? {
            let dst = resolve_ci(&game_dir, &f.rel_path);
            if !dst.starts_with(&game_dir) || !dst.is_file() {
                continue;
            }
            let cur = hash::sha256_file(&dst)?;
            if cur != f.sha256 {
                // Overridden by another mod, or edited by the user or the mod
                // itself (configs); either way not ours to delete.
                let other = self.db.owners_of(game.id, &f.rel_path, mod_id)?.iter().any(|o| o.sha256 == cur);
                if !other {
                    kept.push((f.rel_path.clone(), cur));
                }
                continue;
            }
            std::fs::remove_file(&dst)?;
            activity::record_path(Kind::Delete, "Removed", &dst);
            if let Some(next) = self.db.owners_of(game.id, &f.rel_path, mod_id)?.into_iter().next() {
                let src = self.staging_root.join(next.mod_id.to_string()).join(&next.staged_path);
                if src.is_file() {
                    atomic_copy(&src, &dst)?;
                    activity::record_path(Kind::Restore, format!("Put back the copy from mod #{}", next.mod_id), &dst);
                    continue;
                }
            }
            self.put_back_original(game, &f.rel_path, &f.sha256, &dst)?;
        }
        Ok(kept)
    }

    /// Save the file at `dst` before a mod replaces it. Returns whether it is
    /// now the saved original. An original saved earlier stays unless the game
    /// updated since: what is there now is then an edited copy, and goes to
    /// the removed files.
    fn back_up(&self, game: &GameRow, rel: &str, dst: &Path, sha: &str, bin: &mut Bin) -> Result<bool> {
        if !cleanup::is_mod_only(rel)
            && let Some((old, _)) = self.db.backup(game.id, rel)?
            && let Ok(made) = std::fs::metadata(&old).and_then(|m| m.modified())
            && !self.db.game_updated_since(game.id, made)?
        {
            bin.copy(dst, rel)?;
            return Ok(false);
        }
        let backup = self.backups_root.join(game.id.to_string()).join(rel);
        atomic_copy(dst, &backup)?;
        activity::record_path(Kind::Backup, format!("Saved the original {rel} to"), &backup);
        self.db.set_backup(game.id, rel, &backup.to_string_lossy(), sha)?;
        Ok(true)
    }

    /// After a mod's file left `dst`: put back what it replaced, if anything.
    fn put_back_original(&self, game: &GameRow, rel: &str, mod_sha: &str, dst: &Path) -> Result<()> {
        let game_dir = PathBuf::from(&game.path);
        if let Some((backup, sha)) = self.db.take_backup(game.id, rel)? {
            // An identical copy saved where only mods put files is the mod
            // itself (from an earlier install), not something to restore.
            let is_the_mod = sha == mod_sha && cleanup::is_mod_only(rel);
            if !is_the_mod {
                atomic_copy(Path::new(&backup), dst)?;
                activity::record_path(Kind::Restore, "Put back the original game file", dst);
            }
            let _ = std::fs::remove_file(&backup);
            if !is_the_mod {
                return Ok(());
            }
        }
        cleanup::prune_parents(dst, &game_dir);
        Ok(())
    }

    /// Remove a mod and forget it. Its files go, along with whatever it left
    /// behind: files changed or created since install and files generated for
    /// it are moved to the removed-files folder.
    pub fn uninstall(&self, mod_id: i64) -> Result<UninstallReport> {
        let m = self.db.get_mod(mod_id)?;
        let game = self.db.game(m.game_id)?;
        let game_dir = PathBuf::from(&game.path);
        let files = self.db.mod_files(mod_id)?;
        let mut report = UninstallReport::default();
        let mut bin = Bin::new(&self.removed_root, &m.name);
        // Worked out first: undeploying uses up the backups.
        let own = self.own_folders_to_empty(&game, &m, &files)?;
        let changed = if m.enabled() { self.undeploy(&game, mod_id)? } else { self.db.kept_files(mod_id)? };
        for (rel, sha) in &changed {
            let Some(f) = files.iter().find(|f| &f.rel_path == rel) else { continue };
            self.take_out_changed(&game, mod_id, f, sha, &mut bin, &mut report)?;
        }
        for o in &own {
            bin.take(&game_dir, &o.path, o.skip)?;
        }
        self.clear_generated(&game, mod_id, files.iter().map(|f| f.rel_path.as_str()), &mut bin)?;
        report.moved = bin.count;
        report.moved_to = bin.dir().map(|d| d.to_string_lossy().into_owned());
        self.forget(&m)?;
        activity::record(Kind::Info, format!("Uninstalled {}", m.name));
        Ok(report)
    }

    /// The mod's own folders (see [`cleanup::own_paths`]) to empty when it is
    /// uninstalled: not shared with another installed mod, and not there
    /// before this mod was.
    fn own_folders_to_empty(&self, game: &GameRow, m: &ModRow, files: &[ModFile]) -> Result<Vec<OwnPath>> {
        let game_dir = PathBuf::from(&game.path);
        let kept: HashMap<String, String> = self.db.kept_files(m.id)?.into_iter().collect();
        let mut others = Vec::new();
        for o in self.db.mods(game.id)?.into_iter().filter(|o| o.id != m.id) {
            others.extend(self.db.mod_files(o.id)?);
        }
        let mut out = Vec::new();
        for own in cleanup::own_paths(files.iter().map(|f| f.rel_path.as_str())) {
            let Some(marker) = files.iter().find(|f| f.rel_path == own.marker) else { continue };
            if others.iter().any(|f| own.covers(&f.rel_path)) {
                activity::record(Kind::Info, format!("{} holds another mod's files: only {}'s own are removed", own.path, m.name));
                continue;
            }
            // Another copy was there before and comes back on uninstall.
            if self.db.backup(game.id, &marker.rel_path)?.is_some_and(|(_, sha)| sha != marker.sha256) {
                continue;
            }
            // A disabled mod's files are already out: a different marker
            // there now was put in by someone else since.
            if !m.enabled() {
                let dst = resolve_ci(&game_dir, &marker.rel_path);
                if dst.is_file() && kept.get(&marker.rel_path) != Some(&hash::sha256_file(&dst)?) {
                    continue;
                }
            }
            out.push(own);
        }
        Ok(out)
    }

    /// A file the mod shipped that changed since install. Moved out, unless it
    /// may be the game's own file (patched or replaced by an update).
    fn take_out_changed(&self, game: &GameRow, mod_id: i64, f: &ModFile, sha: &str, bin: &mut Bin, report: &mut UninstallReport) -> Result<()> {
        let game_dir = PathBuf::from(&game.path);
        let dst = resolve_ci(&game_dir, &f.rel_path);
        if !dst.starts_with(&game_dir) || !dst.is_file() || hash::sha256_file(&dst)? != sha {
            return Ok(());
        }
        if !self.db.owners_of(game.id, &f.rel_path, mod_id)?.is_empty() {
            return Ok(());
        }
        let replaced_a_file = self.db.backup(game.id, &f.rel_path)?.is_some();
        if !cleanup::is_mod_only(&f.rel_path) && (replaced_a_file || !cleanup::is_settings_file(&f.rel_path)) {
            activity::record_path(Kind::Info, "Left in place: changed after install, may be the game's own", &dst);
            report.left.push(f.rel_path.clone());
            return Ok(());
        }
        bin.take(&game_dir, &f.rel_path, None)?;
        self.put_back_original(game, &f.rel_path, &f.sha256, &dst)
    }

    /// Take out files generated because of this mod (merged button files, the
    /// compiled script cache), which would otherwise stay in use.
    pub(crate) fn clear_generated<'a>(&self, game: &GameRow, mod_id: i64, files: impl IntoIterator<Item = &'a str>, bin: &mut Bin) -> Result<()> {
        let game_dir = PathBuf::from(&game.path);
        let mine = Generator::in_files(files);
        if mine.is_empty() {
            return Ok(());
        }
        let mut elsewhere = BTreeSet::new();
        for o in self.db.mods(game.id)?.into_iter().filter(|o| o.id != mod_id && o.enabled()) {
            elsewhere.extend(Generator::in_files(self.db.mod_files(o.id)?.iter().map(|f| f.rel_path.as_str())));
        }
        for g in mine {
            if g.shared() && elsewhere.contains(&g) {
                continue;
            }
            for rel in g.files() {
                if self.db.owners_of(game.id, rel, mod_id)?.is_empty() {
                    bin.take(&game_dir, rel, None)?;
                }
            }
        }
        Ok(())
    }

    /// Delete the mod's record and stored copy.
    fn forget(&self, m: &ModRow) -> Result<()> {
        self.db.delete_mod(m.id)?;
        let stage = self.staging_root.join(m.id.to_string());
        if stage.exists() {
            std::fs::remove_dir_all(&stage)?;
            activity::record_path(Kind::Delete, "Deleted the stored copy", &stage);
        }
        Ok(())
    }

    /// Undo an install that failed partway: only what it copied comes out.
    fn discard_failed(&self, game: &GameRow, mod_id: i64) -> Result<()> {
        let m = self.db.get_mod(mod_id)?;
        self.undeploy(game, mod_id)?;
        self.forget(&m)
    }

    /// Drop the old version after its update went in. Settings it left behind
    /// that the new version replaced are kept with the removed files, not as
    /// "original game files", and folders the new version doesn't use are
    /// emptied.
    fn retire(&self, game: &GameRow, old: i64) -> Result<()> {
        let m = self.db.get_mod(old)?;
        let game_dir = PathBuf::from(&game.path);
        let files = self.db.mod_files(old)?;
        let own = self.own_folders_to_empty(game, &m, &files)?;
        let mut bin = Bin::new(&self.removed_root, &format!("{} (old version)", m.name));
        let mut new_own = Vec::new();
        for o in self.db.mods(game.id)?.into_iter().filter(|o| o.id != old) {
            new_own.extend(cleanup::own_paths(self.db.mod_files(o.id)?.iter().map(|f| f.rel_path.as_str())));
        }
        let mut tidy = || -> Result<()> {
            for (rel, sha) in self.db.kept_files(old)? {
                if let Some((backup, saved)) = self.db.backup(game.id, &rel)?
                    && saved == sha
                    && Path::new(&backup).is_file()
                {
                    bin.move_file(Path::new(&backup), &rel)?;
                    self.db.take_backup(game.id, &rel)?;
                } else if let Some(f) = files.iter().find(|f| f.rel_path == rel)
                    && !new_own.iter().any(|o| o.covers(&rel))
                {
                    self.take_out_changed(game, old, f, &sha, &mut bin, &mut UninstallReport::default())?;
                }
            }
            for o in &own {
                bin.take(&game_dir, &o.path, o.skip)?;
            }
            Ok(())
        };
        // The new version is in: a file that can't be moved stays where it is.
        if let Err(e) = tidy() {
            activity::record(Kind::Error, format!("Could not clear everything the old {} left: {e}", m.name));
        }
        self.forget(&m)
    }

    /// Take a mod out of the game but keep its staged copy so it can be
    /// switched back on. Returns files left in place because they changed
    /// after install.
    pub fn disable(&self, mod_id: i64) -> Result<Vec<String>> {
        let m = self.db.get_mod(mod_id)?;
        if !m.enabled() {
            return Ok(vec![]);
        }
        let game = self.db.game(m.game_id)?;
        // Mark it first so it no longer counts as an owner of its files.
        self.db.set_mod_status(mod_id, STATUS_DISABLED)?;
        match self.undeploy(&game, mod_id) {
            Ok(kept) => {
                self.db.set_kept_files(mod_id, &kept)?;
                for (rel, _) in &kept {
                    activity::record_path(Kind::Info, "Left in place: changed after install", &resolve_ci(Path::new(&game.path), rel));
                }
                let mut bin = Bin::new(&self.removed_root, &m.name);
                let cleared = self.db.mod_files(mod_id).and_then(|files| {
                    self.clear_generated(&game, mod_id, files.iter().map(|f| f.rel_path.as_str()), &mut bin)
                });
                if let Err(e) = cleared {
                    log::warn!("could not clear files generated for {}: {e}", m.name);
                }
                activity::record(Kind::Info, format!("Disabled {} ({} files left in place)", m.name, kept.len()));
                Ok(kept.into_iter().map(|(p, _)| p).collect())
            }
            Err(e) => {
                let _ = self.db.set_mod_status(mod_id, STATUS_ENABLED);
                Err(e)
            }
        }
    }

    /// Put a disabled mod back from its staged copy. Files it left behind
    /// when disabled are kept as they are, so changed settings survive.
    pub fn enable(&self, mod_id: i64, overwrite: bool) -> Result<EnableReport> {
        let m = self.db.get_mod(mod_id)?;
        let game = self.db.game(m.game_id)?;
        if m.enabled() {
            return Ok(EnableReport::default());
        }
        let game_dir = PathBuf::from(&game.path);
        let stage_dir = self.staging_root.join(mod_id.to_string());
        let kept: HashMap<String, String> = self.db.kept_files(mod_id)?.into_iter().collect();
        let mut plan = Plan { files: vec![], skipped: vec![], layout: String::new() };
        let mut kept_in_place = Vec::new();
        for f in self.db.mod_files(mod_id)? {
            // Check the stored copy before touching the game dir.
            let src = stage_dir.join(&f.staged_path);
            if !src.is_file() || hash::sha256_file(&src)? != f.sha256 {
                return Err(Error::Integrity(format!(
                    "the stored copy of {} is missing or changed; reinstall the mod",
                    f.rel_path
                )));
            }
            if let Some(sha) = kept.get(&f.rel_path) {
                let dst = resolve_ci(&game_dir, &f.rel_path);
                if dst.is_file() && hash::sha256_file(&dst)? == *sha {
                    kept_in_place.push(f.rel_path);
                    continue;
                }
            }
            plan.files.push(PlannedFile { staged: f.staged_path, target: f.rel_path });
        }
        let conflicts = self.conflicts(&game, &plan)?;
        if !conflicts.is_empty() && !overwrite {
            let list: Vec<String> =
                conflicts.iter().map(|c| format!("{} (from {})", c.path, c.other_mod_name)).collect();
            return Err(Error::Conflict(list.join(", ")));
        }
        match self.deploy(&game, &game_dir, mod_id, &stage_dir, &plan) {
            Ok(backed_up) => {
                self.db.set_mod_status(mod_id, STATUS_ENABLED)?;
                self.db.set_kept_files(mod_id, &[])?;
                activity::record(Kind::Info, format!("Enabled {} ({} files)", m.name, plan.files.len()));
                Ok(EnableReport {
                    files_deployed: plan.files.len(),
                    kept_in_place,
                    overwritten_mods: conflicts,
                    backed_up_game_files: backed_up,
                })
            }
            Err(e) => {
                let _ = self.undeploy(&game, mod_id);
                Err(e)
            }
        }
    }

    /// Compare what's on disk with what was recorded at install time.
    pub fn verify(&self, mod_id: i64) -> Result<VerifyReport> {
        let m = self.db.get_mod(mod_id)?;
        if !m.enabled() {
            return Err(Error::Other(format!("{} is disabled", m.name)));
        }
        let game = self.db.game(m.game_id)?;
        let game_dir = PathBuf::from(&game.path);
        let mut r = VerifyReport { ok: 0, missing: vec![], modified: vec![], overridden: vec![] };
        for f in self.db.mod_files(mod_id)? {
            let dst = resolve_ci(&game_dir, &f.rel_path);
            if !dst.is_file() {
                r.missing.push(f.rel_path);
                continue;
            }
            let cur = hash::sha256_file(&dst)?;
            if cur == f.sha256 {
                r.ok += 1;
            } else if self.db.owners_of(game.id, &f.rel_path, mod_id)?.iter().any(|o| o.sha256 == cur) {
                r.overridden.push(f.rel_path);
            } else {
                r.modified.push(f.rel_path);
            }
        }
        Ok(r)
    }
}

/// A mod name without version numbers or punctuation, so "ArchiveXL 1.2.3"
/// and "ArchiveXL-v1.3" compare equal.
fn base_name(name: &str) -> String {
    name.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|t| {
            let t = t.strip_prefix('v').unwrap_or(t);
            !t.is_empty() && !t.chars().all(|c| c.is_ascii_digit())
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::{GameInstall, Store};
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn plans_radio_stations_without_game_path() {
        let r = crate::radioext::RADIOS;
        let p = plan(&s(&["Pack/radios/A FM/metadata.json", "Pack/radios/A FM/x.mp3", "Pack/radios/Web/metadata.json", "Pack/readme.txt"]), "Pack").unwrap();
        assert_eq!(p.layout, "radioext-station");
        let t: Vec<&str> = p.files.iter().map(|f| f.target.as_str()).collect();
        assert_eq!(t, [format!("{r}/A FM/metadata.json"), format!("{r}/A FM/x.mp3"), format!("{r}/Web/metadata.json")]);
        assert_eq!(p.skipped, s(&["Pack/readme.txt"]));
        // Loose at the root: the mod name is the folder.
        let p = plan(&s(&["metadata.json", "song.ogg", "cover/icon.png"]), "Lo Fi").unwrap();
        assert_eq!(p.files[2].target, format!("{r}/Lo Fi/cover/icon.png"));
        // metadata.json without songs outside a radios folder isn't a station.
        assert!(plan(&s(&["Thing/metadata.json", "Thing/notes.txt"]), "Thing").is_err());
    }

    #[test]
    fn plans_common_layouts() {
        let p = plan(&s(&["MyMod/archive/pc/mod/x.archive", "MyMod/readme.txt"]), "My Mod").unwrap();
        assert_eq!(p.files[0].target, "archive/pc/mod/x.archive");
        assert_eq!(p.skipped, s(&["MyMod/readme.txt"]));

        let p = plan(&s(&["cool.archive", "cool.xl", "pic.png"]), "Cool").unwrap();
        assert_eq!(p.layout, "loose");
        assert_eq!(p.files.len(), 2);

        let p = plan(&s(&["Foo/info.json", "Foo/archives/a.archive"]), "Foo").unwrap();
        assert_eq!(p.layout, "redmod");
        assert_eq!(p.files[1].target, "mods/Foo/archives/a.archive");

        let p = plan(&s(&["bin/x64/plugins/cyber_engine_tweaks/mods/m/init.lua"]), "m").unwrap();
        assert_eq!(p.files[0].target, "bin/x64/plugins/cyber_engine_tweaks/mods/m/init.lua");

        let p = plan(&s(&["Better HUD/init.lua", "Better HUD/modules/ui.lua", "Better HUD.txt"]), "x").unwrap();
        assert_eq!(p.layout, "cet-mod");
        assert_eq!(p.files[1].target, "bin/x64/plugins/cyber_engine_tweaks/mods/Better HUD/modules/ui.lua");

        // A stray info.json without REDmod folders isn't REDmod.
        let p = plan(&s(&["info.json", "a.archive"]), "x").unwrap();
        assert_eq!(p.layout, "loose");

        // Engine config tweaks shipped as a bare user.ini (True next-gen shadows).
        let p = plan(&s(&["USER CFG/user.ini", "USER CFG/readme.txt"]), "x").unwrap();
        assert_eq!(p.layout, "engine-config");
        assert_eq!(p.files[0].target, "engine/config/platform/pc/user.ini");
        assert_eq!(p.skipped, s(&["USER CFG/readme.txt"]));
        // An .ini next to an archive mod stays out of the engine config.
        let p = plan(&s(&["a.archive", "settings.ini"]), "x").unwrap();
        assert_eq!(p.layout, "loose");
        assert_eq!(p.skipped, s(&["settings.ini"]));

        // ReShade presets go next to the exe, not into the engine config.
        let p = plan(&s(&["Preset v2/Main files/reshade-shaders/Shaders/CAS.fx", "Preset v2/Main files/ReShade.ini", "Preset v2/Main files/My Preset.ini", "Preset v2/readme.txt"]), "x").unwrap();
        assert_eq!(p.layout, "reshade");
        let t: Vec<&str> = p.files.iter().map(|f| f.target.as_str()).collect();
        assert_eq!(t, ["bin/x64/reshade-shaders/Shaders/CAS.fx", "bin/x64/ReShade.ini", "bin/x64/My Preset.ini"]);

        let e = |files: &[&str]| plan(&s(files), "x").unwrap_err().to_string();
        assert!(e(&["opus-tools/opusdec.exe", "WolvenKit.exe", "lib/texconv.dll", "photomode_npc_template.yaml"]).contains("standalone program (WolvenKit.exe)"));
        assert!(e(&["Command List.xlsx"]).contains("only has documents"));
        assert!(e(&["readme.md", "shot.png"]).contains("only has documents"));
        assert!(e(&["Tool/CP2077SaveEditor.exe", "Tool/kraken.dll", "Tool/config.json"]).contains("standalone program (CP2077SaveEditor.exe)"));
        assert!(e(&["Saves Backup.bat"]).contains("a script (Saves Backup.bat)"));
        assert!(e(&["data.bin"]).contains("unrecognised archive layout"));
    }

    struct Fixture {
        _tmp: tempfile::TempDir,
        root: PathBuf,
        db: Db,
        game: GameRow,
    }

    fn fixture() -> Fixture {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let game_dir = root.join("game");
        std::fs::create_dir_all(game_dir.join("bin/x64")).unwrap();
        std::fs::write(game_dir.join("bin/x64/Cyberpunk2077.exe"), b"exe").unwrap();
        std::fs::create_dir_all(game_dir.join("engine/config")).unwrap();
        std::fs::write(game_dir.join("engine/config/base.ini"), b"vanilla").unwrap();
        let db = Db::open_in_memory().unwrap();
        let gi = GameInstall {
            path: game_dir,
            store: Store::Manual,
            proton_prefix: None,
            build_id: Some("1".into()),
            exe_file_version: None,
            exe_product_version: Some("2.3".into()),
            frameworks: vec![],
            launch_options: None,
            warnings: vec![],
        };
        let id = db.upsert_game(&gi).unwrap();
        let game = db.game(id).unwrap();
        Fixture { _tmp: tmp, root, db, game }
    }

    fn zip_with(path: &Path, entries: &[(&str, &[u8])]) {
        let mut z = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        for (n, d) in entries {
            z.start_file(*n, SimpleFileOptions::default()).unwrap();
            z.write_all(d).unwrap();
        }
        z.finish().unwrap();
    }

    fn meta(name: &str) -> InstallOptions {
        InstallOptions { meta: NewMod { name: name.into(), source: "manual".into(), ..Default::default() }, ..Default::default() }
    }

    #[test]
    fn install_conflict_override_and_uninstall_restore() {
        let f = fixture();
        let inst = Installer {
            db: &f.db,
            staging_root: f.root.join("staging"),
            backups_root: f.root.join("backups"),
            removed_root: f.root.join("removed"),
            limits: Limits::default(),
        };
        let game_dir = PathBuf::from(&f.game.path);

        let a = f.root.join("a.zip");
        zip_with(&a, &[("A/archive/pc/mod/shared.archive", b"from-a"), ("A/Engine/Config/base.ini", b"mod-a-ini")]);
        let ra = inst.install(&f.game, &a, meta("A")).unwrap();
        assert_eq!(ra.files_installed, 2);
        assert_eq!(ra.backed_up_game_files, vec!["Engine/Config/base.ini".to_string()]);
        // Case-insensitive merge into the existing engine/config dir.
        assert_eq!(std::fs::read(game_dir.join("engine/config/base.ini")).unwrap(), b"mod-a-ini");
        // No second `Engine` folder (checked by name: Windows ignores case).
        let names: Vec<_> = std::fs::read_dir(&game_dir).unwrap().flatten().map(|e| e.file_name()).collect();
        assert!(!names.iter().any(|n| n == "Engine"), "{names:?}");
        // The debug terminal saw the extraction, the backup and both copies.
        let mine: Vec<_> = activity::since(0)
            .into_iter()
            .filter(|e| e.path.as_deref().is_some_and(|p| p.starts_with(&*f.root.to_string_lossy())))
            .map(|e| e.kind)
            .collect();
        for kind in [Kind::Verify, Kind::Extract, Kind::Backup, Kind::Copy, Kind::Move] {
            assert!(mine.contains(&kind), "{kind:?} missing from {mine:?}");
        }
        assert_eq!(mine.iter().filter(|k| **k == Kind::Copy).count(), 2);

        let b = f.root.join("b.zip");
        zip_with(&b, &[("archive/pc/mod/shared.archive", b"from-b")]);
        let err = inst.install(&f.game, &b, meta("B")).unwrap_err();
        assert!(matches!(err, Error::Conflict(_)), "{err}");

        let mut ob = meta("B");
        ob.overwrite = true;
        let rb = inst.install(&f.game, &b, ob).unwrap();
        assert_eq!(rb.overwritten_mods.len(), 1);
        assert_eq!(std::fs::read(game_dir.join("archive/pc/mod/shared.archive")).unwrap(), b"from-b");
        assert_eq!(inst.verify(ra.mod_id).unwrap().overridden.len(), 1);

        // Removing B brings A's copy back.
        inst.uninstall(rb.mod_id).unwrap();
        assert_eq!(std::fs::read(game_dir.join("archive/pc/mod/shared.archive")).unwrap(), b"from-a");

        // Removing A restores the vanilla ini and deletes its archive.
        inst.uninstall(ra.mod_id).unwrap();
        assert_eq!(std::fs::read(game_dir.join("engine/config/base.ini")).unwrap(), b"vanilla");
        assert!(!game_dir.join("archive").exists(), "empty dirs cleaned up");
        assert!(f.db.mods(f.game.id).unwrap().is_empty());
    }

    fn installer(f: &Fixture) -> Installer<'_> {
        Installer {
            db: &f.db,
            staging_root: f.root.join("staging"),
            backups_root: f.root.join("backups"),
            removed_root: f.root.join("removed"),
            limits: Limits::default(),
        }
    }

    fn add(inst: &Installer, f: &Fixture, name: &str, entries: &[(&str, &[u8])]) -> InstallReport {
        let zip = f.root.join(format!("{name}.zip"));
        zip_with(&zip, entries);
        let mut opts = meta(name);
        opts.overwrite = true;
        inst.install(&f.game, &zip, opts).unwrap()
    }

    fn put(f: &Fixture, rel: &str, data: &[u8]) {
        let p = PathBuf::from(&f.game.path).join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, data).unwrap();
    }

    fn read(f: &Fixture, rel: &str) -> Option<Vec<u8>> {
        std::fs::read(PathBuf::from(&f.game.path).join(rel)).ok()
    }

    /// The game dir's files, without the fixture's two vanilla ones.
    fn modded_files(f: &Fixture) -> Vec<String> {
        fn walk(dir: &Path, base: &Path, out: &mut Vec<String>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                if e.path().is_dir() {
                    walk(&e.path(), base, out);
                } else {
                    out.push(e.path().strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/"));
                }
            }
        }
        let base = PathBuf::from(&f.game.path);
        let mut out = Vec::new();
        walk(&base, &base, &mut out);
        out.retain(|p| p != "bin/x64/Cyberpunk2077.exe" && p != "engine/config/base.ini");
        out.sort();
        out
    }

    const CET: &str = "bin/x64/plugins/cyber_engine_tweaks/mods";

    #[test]
    fn uninstall_takes_out_what_the_mod_made_since() {
        let f = fixture();
        let inst = installer(&f);
        let r = add(&inst, &f, "HUD", &[
            (&format!("{CET}/HUD/init.lua"), b"lua"),
            (&format!("{CET}/HUD/settings.json"), b"default"),
            ("red4ext/plugins/HUD/HUD.dll", b"dll"),
        ]);
        put(&f, &format!("{CET}/HUD/settings.json"), b"edited");
        put(&f, &format!("{CET}/HUD/db.sqlite3"), b"db");
        put(&f, &format!("{CET}/HUD/data/cache.bin"), b"cache");
        put(&f, "red4ext/plugins/HUD/HUD.log", b"log");

        let u = inst.uninstall(r.mod_id).unwrap();
        assert_eq!(modded_files(&f), Vec::<String>::new());
        assert!(u.left.is_empty());
        assert_eq!(u.moved, 4);
        let kept = PathBuf::from(u.moved_to.unwrap());
        assert_eq!(std::fs::read(kept.join(format!("{CET}/HUD/settings.json"))).unwrap(), b"edited");
        assert!(kept.join("red4ext/plugins/HUD/HUD.log").is_file());
        assert!(kept.starts_with(f.root.join("removed")));
    }

    #[test]
    fn a_shared_folder_loses_only_the_mods_own_files() {
        let f = fixture();
        let inst = installer(&f);
        let host = add(&inst, &f, "Host", &[(&format!("{CET}/Host/init.lua"), b"host")]);
        let addon = add(&inst, &f, "Addon", &[(&format!("{CET}/Host/addons/a.lua"), b"addon")]);
        put(&f, &format!("{CET}/Host/db.sqlite3"), b"db");
        // The add-on doesn't own the folder it went into.
        inst.uninstall(addon.mod_id).unwrap();
        assert_eq!(modded_files(&f), [format!("{CET}/Host/db.sqlite3"), format!("{CET}/Host/init.lua")]);
        add(&inst, &f, "Addon", &[(&format!("{CET}/Host/addons/a.lua"), b"addon")]);
        // Nor is it emptied while another mod's files are in it.
        inst.uninstall(host.mod_id).unwrap();
        assert_eq!(modded_files(&f), [format!("{CET}/Host/addons/a.lua"), format!("{CET}/Host/db.sqlite3")]);
    }

    #[test]
    fn a_copy_installed_by_hand_does_not_come_back() {
        let f = fixture();
        let inst = installer(&f);
        put(&f, "archive/pc/mod/a.archive", b"same");
        put(&f, &format!("{CET}/M/init.lua"), b"lua");
        put(&f, &format!("{CET}/M/db.sqlite3"), b"db");
        let r = add(&inst, &f, "M", &[("archive/pc/mod/a.archive", b"same"), (&format!("{CET}/M/init.lua"), b"lua")]);
        assert!(r.backed_up_game_files.is_empty());
        inst.uninstall(r.mod_id).unwrap();
        assert_eq!(modded_files(&f), Vec::<String>::new());

        // A different copy is what the install replaced: it comes back, and
        // its folder is left as it was.
        put(&f, &format!("{CET}/M/init.lua"), b"older");
        put(&f, &format!("{CET}/M/db.sqlite3"), b"db");
        let r = add(&inst, &f, "M2", &[(&format!("{CET}/M/init.lua"), b"lua")]);
        inst.uninstall(r.mod_id).unwrap();
        assert_eq!(read(&f, &format!("{CET}/M/init.lua")).unwrap(), b"older");
        assert_eq!(read(&f, &format!("{CET}/M/db.sqlite3")).unwrap(), b"db");
    }

    #[test]
    fn input_loader_files_go_with_it_or_with_red4ext() {
        let f = fixture();
        let inst = installer(&f);
        let red4ext = add(&inst, &f, "RED4ext", &[("red4ext/RED4ext.dll", b"r4"), ("bin/x64/winmm.dll", b"w")]);
        let loader = add(&inst, &f, "Input Loader", &[("red4ext/plugins/input_loader/input_loader.dll", b"il")]);
        let generated = |f: &Fixture| {
            for p in cleanup::INPUT_LOADER_FILES {
                put(f, p, b"merged");
            }
        };
        // Switching RED4ext off leaves nothing to rebuild the merged files.
        generated(&f);
        inst.disable(red4ext.mod_id).unwrap();
        assert_eq!(modded_files(&f), ["red4ext/plugins/input_loader/input_loader.dll"]);
        inst.enable(red4ext.mod_id, false).unwrap();
        generated(&f);
        inst.uninstall(loader.mod_id).unwrap();
        assert_eq!(modded_files(&f), ["bin/x64/winmm.dll", "red4ext/RED4ext.dll"]);
        put(&f, "red4ext/logs/red4ext.log", b"log");
        inst.uninstall(red4ext.mod_id).unwrap();
        assert_eq!(modded_files(&f), Vec::<String>::new());
    }

    #[test]
    fn the_script_cache_goes_with_redscript_and_redmods() {
        let f = fixture();
        let inst = installer(&f);
        let a = add(&inst, &f, "A", &[("mods/A/info.json", b"a"), ("mods/A/scripts/a.script", b"s")]);
        let _b = add(&inst, &f, "B", &[("mods/B/info.json", b"b"), ("mods/B/scripts/b.script", b"s")]);
        let tweak = add(&inst, &f, "T", &[("r6/tweaks/T/t.yaml", b"t")]);
        put(&f, "r6/cache/modded/final.redscripts", b"compiled");
        inst.uninstall(tweak.mod_id).unwrap();
        assert!(read(&f, "r6/cache/modded/final.redscripts").is_some());
        inst.uninstall(a.mod_id).unwrap();
        assert!(read(&f, "r6/cache/modded/final.redscripts").is_none());
    }

    fn second_version_of_the_game(f: &Fixture) {
        // The fixture's backups and first version are in this same second.
        for e in std::fs::read_dir(f.root.join("backups").join(f.game.id.to_string()).join("engine/config")).unwrap().flatten() {
            let past = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
            std::fs::File::options().write(true).open(e.path()).unwrap().set_modified(past).unwrap();
        }
        assert!(f.db.record_game_version(f.game.id, Some("2.5"), Some("2")).unwrap());
    }

    #[test]
    fn a_game_update_does_not_bring_old_game_files_back() {
        let f = fixture();
        let inst = installer(&f);
        let a = add(&inst, &f, "A", &[("engine/config/base.ini", b"from-a")]);
        second_version_of_the_game(&f);
        // The update puts its own file over A's; then B goes on top.
        put(&f, "engine/config/base.ini", b"vanilla 2.5");
        let b = add(&inst, &f, "B", &[("engine/config/base.ini", b"from-b")]);
        assert_eq!(b.backed_up_game_files, ["engine/config/base.ini"]);
        inst.uninstall(b.mod_id).unwrap();
        inst.uninstall(a.mod_id).unwrap();
        assert_eq!(read(&f, "engine/config/base.ini").unwrap(), b"vanilla 2.5");
    }

    #[test]
    fn an_edited_game_file_keeps_the_saved_original() {
        let f = fixture();
        let inst = installer(&f);
        let a = add(&inst, &f, "A", &[("engine/config/base.ini", b"from-a")]);
        put(&f, "engine/config/base.ini", b"edited");
        let b = add(&inst, &f, "B", &[("engine/config/base.ini", b"from-b")]);
        assert!(b.backed_up_game_files.is_empty());
        let saved: Vec<_> = std::fs::read_dir(f.root.join("removed")).unwrap().flatten().collect();
        assert_eq!(std::fs::read(saved[0].path().join("engine/config/base.ini")).unwrap(), b"edited");
        inst.uninstall(b.mod_id).unwrap();
        inst.uninstall(a.mod_id).unwrap();
        assert_eq!(read(&f, "engine/config/base.ini").unwrap(), b"vanilla");

        // A changed file that may be the game's own stays.
        let c = add(&inst, &f, "C", &[("engine/config/base.ini", b"from-c")]);
        put(&f, "engine/config/base.ini", b"patched");
        let u = inst.uninstall(c.mod_id).unwrap();
        assert_eq!(u.left, ["engine/config/base.ini"]);
        assert_eq!(read(&f, "engine/config/base.ini").unwrap(), b"patched");
    }

    #[test]
    fn updating_then_uninstalling_leaves_nothing() {
        let f = fixture();
        let inst = installer(&f);
        let cfg = format!("{CET}/M/config.json");
        add(&inst, &f, "M 1.0", &[(&format!("{CET}/M/init.lua"), b"v1"), (&cfg, b"default"), ("r6/tweaks/M/old.yaml", b"o")]);
        put(&f, &cfg, b"mine");
        put(&f, "r6/tweaks/M/old.yaml", b"mine too");
        let zip = f.root.join("m2.zip");
        zip_with(&zip, &[(&format!("{CET}/M/init.lua"), b"v2"), (&cfg, b"default")]);
        let p = inst.prepare(&f.game, &zip).unwrap();
        let r = inst.finish_auto(&f.game, &p, meta("M 2.0")).unwrap();
        assert!(r.replaced.is_some());
        // The new version doesn't read the old tweak.
        assert!(read(&f, "r6/tweaks/M/old.yaml").is_none());
        inst.uninstall(r.mod_id).unwrap();
        assert_eq!(modded_files(&f), Vec::<String>::new());
    }

    #[test]
    fn uninstalling_a_disabled_mod_takes_its_leftovers_only() {
        let f = fixture();
        let inst = installer(&f);
        let r = add(&inst, &f, "M", &[(&format!("{CET}/M/init.lua"), b"lua")]);
        put(&f, &format!("{CET}/M/db.sqlite3"), b"db");
        inst.disable(r.mod_id).unwrap();
        assert_eq!(modded_files(&f), [format!("{CET}/M/db.sqlite3")]);
        // Put back by hand since: not this entry's to remove.
        put(&f, &format!("{CET}/M/init.lua"), b"by hand");
        inst.uninstall(r.mod_id).unwrap();
        assert_eq!(modded_files(&f).len(), 2);

        std::fs::remove_file(PathBuf::from(&f.game.path).join(format!("{CET}/M/init.lua"))).unwrap();
        let r = add(&inst, &f, "M", &[(&format!("{CET}/M/init.lua"), b"lua")]);
        inst.disable(r.mod_id).unwrap();
        inst.uninstall(r.mod_id).unwrap();
        assert_eq!(modded_files(&f), Vec::<String>::new());
    }

    #[test]
    fn installs_fomod_with_choices() {
        let f = fixture();
        let inst = Installer {
            db: &f.db,
            staging_root: f.root.join("staging"),
            backups_root: f.root.join("backups"),
            removed_root: f.root.join("removed"),
            limits: Limits::default(),
        };
        let xml = br#"<config><moduleName>Fancy Textures</moduleName>
          <installSteps order="Explicit"><installStep name="Pick">
            <optionalFileGroups><group name="Size" type="SelectExactlyOne"><plugins order="Explicit">
              <plugin name="Small"><description/><files><folder source="small" destination="archive\pc\mod"/></files>
                <typeDescriptor><type name="Recommended"/></typeDescriptor></plugin>
              <plugin name="Large"><description/><files><folder source="large" destination="archive\pc\mod"/></files>
                <typeDescriptor><type name="Optional"/></typeDescriptor></plugin>
            </plugins></group></optionalFileGroups>
          </installStep></installSteps></config>"#;
        let a = f.root.join("fomod.zip");
        zip_with(&a, &[
            ("Fancy/fomod/ModuleConfig.xml", xml),
            ("Fancy/small/tex.archive", b"small"),
            ("Fancy/large/tex.archive", b"large"),
        ]);
        let game = f.game.clone();
        let p = inst.prepare(&game, &a).unwrap();
        let fm = p.fomod.as_ref().expect("fomod detected");
        assert_eq!(fm.root, "Fancy/");
        assert_eq!(fm.defaults, vec![vec![vec![0]]]);
        let opts = InstallOptions { fomod_choices: Some(vec![vec![vec![1]]]), ..Default::default() };
        let r = inst.finish(&game, &p, opts).unwrap();
        assert_eq!(r.name, "Fancy Textures");
        assert_eq!(r.layout, "fomod");
        let game_dir = PathBuf::from(&game.path);
        assert_eq!(std::fs::read(game_dir.join("archive/pc/mod/tex.archive")).unwrap(), b"large");
        assert!(!p.dir.exists(), "prepared dir moved into mod staging");

        // Uninstall works from the staged copy like any other mod.
        inst.uninstall(r.mod_id).unwrap();
        assert!(!game_dir.join("archive/pc/mod/tex.archive").exists());
    }

    #[test]
    fn spots_loose_variants() {
        let names = |files: &[&str]| {
            variant_choice(&s(files)).map(|i| i.steps[0].groups[0].plugins.iter().map(|p| p.name.clone()).collect::<Vec<_>>())
        };
        // Universal Skin Tone: one archive per skin tone.
        assert_eq!(
            names(&["##_Arkhe_UniversalSkinTone_HEAD_PALE_Natural.archive", "##_Arkhe_UniversalSkinTone_HEAD_TAN_Natural.archive"]),
            Some(vec!["PALE".to_string(), "TAN".to_string()])
        );
        // Apartment Cats: one tweak per colour; an .xl stays with its archive.
        assert_eq!(names(&["CorpoCat_Red.yaml", "CorpoCat_Rose.yaml"]), Some(vec!["Red".to_string(), "Rose".to_string()]));
        let i = variant_choice(&s(&["Hair_A.archive", "Hair_A.archive.xl", "Hair_B.archive", "Hair_B.archive.xl"])).unwrap();
        assert_eq!(i.steps[0].groups[0].plugins[0].files.len(), 2);
        // Not variants: one file, a base plus its patch, unrelated names, game-root layouts.
        assert_eq!(names(&["Mod.archive", "Mod.archive.xl"]), None);
        assert_eq!(names(&["Mod.archive", "Mod_patch.archive"]), None);
        assert_eq!(names(&["alpha.archive", "beta.archive"]), None);
        assert_eq!(names(&["archive/pc/mod/Cat_Red.archive", "archive/pc/mod/Cat_Blue.archive"]), None);
    }

    #[test]
    fn installs_only_the_chosen_variants() {
        let f = fixture();
        let inst = Installer {
            db: &f.db,
            staging_root: f.root.join("staging"),
            backups_root: f.root.join("backups"),
            removed_root: f.root.join("removed"),
            limits: Limits::default(),
        };
        let a = f.root.join("tones.zip");
        zip_with(&a, &[("Tone_PALE.archive", b"pale"), ("Tone_TAN.archive", b"tan"), ("Tone_DARK.archive", b"dark"), ("readme.txt", b"hi")]);
        let game = f.game.clone();
        let p = inst.prepare(&game, &a).unwrap();
        let fm = p.fomod.as_ref().expect("variant step offered");
        assert!(fm.variants);
        assert_eq!(fm.defaults, vec![vec![vec![0, 1, 2]]], "all ticked by default");
        // Without choices everything installs, as before.
        let plan = inst.plan_prepared(&game, &p, "Tones", None).unwrap();
        assert_eq!(plan.files.len(), 3);
        let opts = InstallOptions { meta: NewMod { name: "Tones".into(), ..Default::default() }, fomod_choices: Some(vec![vec![vec![1]]]), ..Default::default() };
        let r = inst.finish(&game, &p, opts).unwrap();
        assert_eq!((r.name.as_str(), r.layout.as_str(), r.files_installed), ("Tones", "loose", 1));
        let game_dir = PathBuf::from(&game.path);
        assert_eq!(std::fs::read(game_dir.join("archive/pc/mod/Tone_TAN.archive")).unwrap(), b"tan");
        assert!(!game_dir.join("archive/pc/mod/Tone_PALE.archive").exists());
        assert!(r.skipped.iter().any(|s| s == "Tone_PALE.archive (not chosen)"), "{:?}", r.skipped);
    }

    #[test]
    fn analysis_flags_conflicting_mods() {
        let f = fixture();
        let inst = Installer {
            db: &f.db,
            staging_root: f.root.join("staging"),
            backups_root: f.root.join("backups"),
            removed_root: f.root.join("removed"),
            limits: Limits::default(),
        };
        let a = f.root.join("a.zip");
        zip_with(&a, &[("r6/scripts/a/a.reds", b"@replaceMethod(PlayerPuppet)\nfunc OnDeath() -> Bool { return false; }\n")]);
        let b = f.root.join("b.zip");
        zip_with(&b, &[("r6/scripts/b/b.reds", b"@replaceMethod(PlayerPuppet) func OnDeath() -> Bool { return true; }")]);
        inst.install(&f.game, &a, meta("Immortal")).unwrap();
        inst.install(&f.game, &b, meta("Hardcore")).unwrap();
        let r = crate::analysis::report_for_game(&f.db, &inst.staging_root, &f.game).unwrap();
        let hit = r.findings.iter().find(|x| x.key == "PlayerPuppet.OnDeath").expect("replace conflict found");
        assert_eq!(hit.severity, crate::analysis::Severity::Error);
        assert!(r.findings.iter().any(|x| x.key == "redscript"), "redscript isn't installed in the fixture");
    }

    #[test]
    fn disable_and_enable_restore_the_right_files() {
        let f = fixture();
        let inst = Installer {
            db: &f.db,
            staging_root: f.root.join("staging"),
            backups_root: f.root.join("backups"),
            removed_root: f.root.join("removed"),
            limits: Limits::default(),
        };
        let game_dir = PathBuf::from(&f.game.path);
        let shared = game_dir.join("archive/pc/mod/shared.archive");
        let ini = game_dir.join("engine/config/base.ini");
        let cfg = game_dir.join("bin/x64/plugins/cyber_engine_tweaks/mods/A/config.json");

        let a = f.root.join("a.zip");
        zip_with(
            &a,
            &[
                ("archive/pc/mod/shared.archive", b"from-a"),
                ("engine/config/base.ini", b"mod-a-ini"),
                ("bin/x64/plugins/cyber_engine_tweaks/mods/A/init.lua", b"-- a"),
                ("bin/x64/plugins/cyber_engine_tweaks/mods/A/config.json", b"{}"),
            ],
        );
        let ra = inst.install(&f.game, &a, meta("A")).unwrap();
        let b = f.root.join("b.zip");
        zip_with(&b, &[("archive/pc/mod/shared.archive", b"from-b")]);
        let mut ob = meta("B");
        ob.overwrite = true;
        let rb = inst.install(&f.game, &b, ob).unwrap();

        // Disabling B brings A's copy back; B's files are gone from the game.
        assert!(inst.disable(rb.mod_id).unwrap().is_empty());
        assert_eq!(std::fs::read(&shared).unwrap(), b"from-a");
        assert_eq!(f.db.get_mod(rb.mod_id).unwrap().status, "disabled");
        assert!(inst.verify(rb.mod_id).is_err());

        // The game rewrote A's config. Disabling A restores the vanilla ini,
        // removes its files but leaves the changed config alone.
        std::fs::write(&cfg, b"{\"fov\": 90}").unwrap();
        let kept = inst.disable(ra.mod_id).unwrap();
        assert_eq!(kept, vec!["bin/x64/plugins/cyber_engine_tweaks/mods/A/config.json".to_string()]);
        assert_eq!(std::fs::read(&ini).unwrap(), b"vanilla");
        assert!(!shared.exists());
        assert!(!game_dir.join("bin/x64/plugins/cyber_engine_tweaks/mods/A/init.lua").exists());
        assert_eq!(std::fs::read(&cfg).unwrap(), b"{\"fov\": 90}");

        // Disabled mods don't take part in the analysis.
        let r = crate::analysis::report_for_game(&f.db, &inst.staging_root, &f.game).unwrap();
        assert!(r.mods.is_empty());

        // Enabling A puts its files back, backs up the ini again and keeps
        // the changed config.
        let ea = inst.enable(ra.mod_id, false).unwrap();
        assert_eq!(ea.files_deployed, 3);
        assert_eq!(ea.kept_in_place, vec!["bin/x64/plugins/cyber_engine_tweaks/mods/A/config.json".to_string()]);
        assert_eq!(ea.backed_up_game_files, vec!["engine/config/base.ini".to_string()]);
        assert_eq!(std::fs::read(&ini).unwrap(), b"mod-a-ini");
        assert_eq!(std::fs::read(&shared).unwrap(), b"from-a");
        assert_eq!(std::fs::read(&cfg).unwrap(), b"{\"fov\": 90}");

        // Enabling B now clashes with A unless overwriting is allowed.
        assert!(matches!(inst.enable(rb.mod_id, false), Err(Error::Conflict(_))));
        assert_eq!(f.db.get_mod(rb.mod_id).unwrap().status, "disabled");
        let eb = inst.enable(rb.mod_id, true).unwrap();
        assert_eq!(eb.overwritten_mods.len(), 1);
        assert_eq!(std::fs::read(&shared).unwrap(), b"from-b");

        // A disabled mod's stored copy is checked before it goes back in.
        inst.disable(rb.mod_id).unwrap();
        let staged = inst.staging_root.join(rb.mod_id.to_string()).join(&f.db.mod_files(rb.mod_id).unwrap()[0].staged_path);
        std::fs::write(&staged, b"tampered").unwrap();
        assert!(matches!(inst.enable(rb.mod_id, true), Err(Error::Integrity(_))));
        assert_eq!(std::fs::read(&shared).unwrap(), b"from-a");

        // Uninstalling a disabled mod doesn't touch the game.
        inst.uninstall(rb.mod_id).unwrap();
        assert_eq!(std::fs::read(&shared).unwrap(), b"from-a");
        assert!(!inst.staging_root.join(rb.mod_id.to_string()).exists());
        inst.uninstall(ra.mod_id).unwrap();
        assert_eq!(std::fs::read(&ini).unwrap(), b"vanilla");
        assert!(!shared.exists());
    }

    #[test]
    fn update_replaces_the_old_version_or_rolls_back() {
        let f = fixture();
        let inst = Installer {
            db: &f.db,
            staging_root: f.root.join("staging"),
            backups_root: f.root.join("backups"),
            removed_root: f.root.join("removed"),
            limits: Limits::default(),
        };
        let game_dir = PathBuf::from(&f.game.path);
        let v1 = f.root.join("v1.zip");
        zip_with(&v1, &[("archive/pc/mod/x.archive", b"v1"), ("r6/scripts/m/old.reds", b"// old")]);
        let r1 = inst.install(&f.game, &v1, meta("Mod")).unwrap();

        let v2 = f.root.join("v2.zip");
        zip_with(&v2, &[("archive/pc/mod/x.archive", b"v2"), ("r6/scripts/m/new.reds", b"// new")]);
        let p = inst.prepare(&f.game, &v2).unwrap();
        let mut opts = meta("Mod");
        opts.meta.version = Some("2.0".into());
        let r2 = inst.finish_replacing(&f.game, &p, opts, r1.mod_id).unwrap();
        assert_eq!(std::fs::read(game_dir.join("archive/pc/mod/x.archive")).unwrap(), b"v2");
        assert!(!game_dir.join("r6/scripts/m/old.reds").exists(), "files the new version dropped are gone");
        assert!(game_dir.join("r6/scripts/m/new.reds").exists());
        let mods = f.db.mods(f.game.id).unwrap();
        assert_eq!(mods.len(), 1);
        assert_eq!(mods[0].id, r2.mod_id);
        assert_eq!(mods[0].version.as_deref(), Some("2.0"));

        // A failed update (here: a clash with another mod) puts v2 back.
        let other = f.root.join("other.zip");
        zip_with(&other, &[("r6/scripts/m/clash.reds", b"// other")]);
        inst.install(&f.game, &other, meta("Other")).unwrap();
        let v3 = f.root.join("v3.zip");
        zip_with(&v3, &[("archive/pc/mod/x.archive", b"v3"), ("r6/scripts/m/clash.reds", b"// v3")]);
        let p = inst.prepare(&f.game, &v3).unwrap();
        let err = inst.finish_replacing(&f.game, &p, meta("Mod"), r2.mod_id).unwrap_err();
        assert!(matches!(err, Error::Conflict(_)), "{err}");
        assert_eq!(std::fs::read(game_dir.join("archive/pc/mod/x.archive")).unwrap(), b"v2");
        assert!(f.db.get_mod(r2.mod_id).unwrap().enabled());
    }

    #[test]
    fn another_version_replaces_the_installed_one() {
        let f = fixture();
        let inst = Installer {
            db: &f.db,
            staging_root: f.root.join("staging"),
            backups_root: f.root.join("backups"),
            removed_root: f.root.join("removed"),
            limits: Limits::default(),
        };
        let game_dir = PathBuf::from(&f.game.path);
        let auto = |zip: &Path, opts: InstallOptions| {
            let p = inst.prepare(&f.game, zip).unwrap();
            inst.finish_auto(&f.game, &p, opts)
        };

        // A manual install of a newer archive replaces the older one by name.
        let v1 = f.root.join("v1.zip");
        zip_with(&v1, &[("archive/pc/mod/x.archive", b"v1"), ("r6/scripts/m/old.reds", b"// old")]);
        let r1 = auto(&v1, meta("Cool Mod 1.0")).unwrap();
        assert_eq!(r1.replaced, None);
        inst.disable(r1.mod_id).unwrap();
        let v2 = f.root.join("v2.zip");
        zip_with(&v2, &[("archive/pc/mod/x.archive", b"v2"), ("r6/scripts/m/new.reds", b"// new")]);
        let r2 = auto(&v2, meta("Cool-Mod-v1.1")).unwrap();
        assert_eq!(r2.replaced.as_deref(), Some("Cool Mod 1.0"));
        let mods = f.db.mods(f.game.id).unwrap();
        assert_eq!(mods.len(), 1);
        assert!(!mods[0].enabled(), "a disabled mod's new version stays disabled");
        inst.enable(r2.mod_id, false).unwrap();
        assert_eq!(std::fs::read(game_dir.join("archive/pc/mod/x.archive")).unwrap(), b"v2");
        assert!(!game_dir.join("r6/scripts/m/old.reds").exists());

        // An unrelated mod that clashes on one file of many is not a version.
        let big = f.root.join("big.zip");
        zip_with(&big, &[("archive/pc/mod/x.archive", b"big"), ("archive/pc/mod/b1.archive", b"1"), ("archive/pc/mod/b2.archive", b"2")]);
        let err = auto(&big, meta("Big Pack")).unwrap_err();
        assert!(matches!(err, Error::Conflict(_)), "{err}");

        // Nexus: a new main file of the same page replaces the old one, an
        // optional file that shares nothing is installed next to it.
        let nexus = |file: i64| InstallOptions {
            meta: NewMod { name: "Page Mod".into(), source: "nexus".into(), nexus_mod_id: Some(7), nexus_file_id: Some(file), ..Default::default() },
            ..Default::default()
        };
        let n1 = f.root.join("n1.zip");
        zip_with(&n1, &[("archive/pc/mod/n.archive", b"n1"), ("archive/pc/mod/n_extra.archive", b"e")]);
        auto(&n1, nexus(1)).unwrap();
        let opt = f.root.join("opt.zip");
        zip_with(&opt, &[("archive/pc/mod/n_addon.archive", b"addon")]);
        assert_eq!(auto(&opt, nexus(2)).unwrap().replaced, None);
        let n2 = f.root.join("n2.zip");
        zip_with(&n2, &[("archive/pc/mod/n.archive", b"n2")]);
        assert_eq!(auto(&n2, nexus(3)).unwrap().replaced.as_deref(), Some("Page Mod"));
        assert!(!game_dir.join("archive/pc/mod/n_extra.archive").exists());
        assert!(game_dir.join("archive/pc/mod/n_addon.archive").exists());
        assert_eq!(f.db.mods(f.game.id).unwrap().len(), 3);

        // GitHub: the same repository is the same mod even with new file names.
        let gh = |file: &str| InstallOptions {
            meta: NewMod { name: "Tool".into(), source: "github".into(), source_ref: Some("Owner/Tool".into()), source_file: Some(file.into()), ..Default::default() },
            ..Default::default()
        };
        let g1 = f.root.join("g1.zip");
        zip_with(&g1, &[("archive/pc/mod/tool_1.archive", b"1")]);
        auto(&g1, gh("a")).unwrap();
        let g2 = f.root.join("g2.zip");
        zip_with(&g2, &[("archive/pc/mod/tool_2.archive", b"2")]);
        assert_eq!(auto(&g2, gh("b")).unwrap().replaced.as_deref(), Some("Tool"));
        assert!(!game_dir.join("archive/pc/mod/tool_1.archive").exists());

        // A different file of the same release with no files in common is an
        // add-on; the next release of either file replaces only that one.
        let rel = |file: &str, tag: &str| InstallOptions {
            meta: NewMod { name: "View".into(), source: "github".into(), source_ref: Some("Owner/View".into()), source_file: Some(file.into()), version: Some(tag.into()), ..Default::default() },
            ..Default::default()
        };
        let main1 = f.root.join("view1.zip");
        zip_with(&main1, &[("archive/pc/mod/view.archive", b"1")]);
        auto(&main1, rel("View.zip", "v1")).unwrap();
        let add1 = f.root.join("height1.zip");
        zip_with(&add1, &[("archive/pc/mod/view_height.archive", b"1")]);
        assert_eq!(auto(&add1, rel("View.-.Height.zip", "v1")).unwrap().replaced, None);
        assert!(game_dir.join("archive/pc/mod/view.archive").exists());
        let main2 = f.root.join("view2.zip");
        zip_with(&main2, &[("archive/pc/mod/view.archive", b"2")]);
        assert!(auto(&main2, rel("View.zip", "v2")).unwrap().replaced.is_some());
        assert!(game_dir.join("archive/pc/mod/view_height.archive").exists());
        let add2 = f.root.join("height2.zip");
        zip_with(&add2, &[("archive/pc/mod/view_height.archive", b"2")]);
        assert!(auto(&add2, rel("View.-.Height.zip", "v2")).unwrap().replaced.is_some());
        assert_eq!(std::fs::read(game_dir.join("archive/pc/mod/view.archive")).unwrap(), b"2");
    }

    #[test]
    fn base_names_ignore_versions() {
        assert_eq!(base_name("ArchiveXL 1.2.3"), base_name("archivexl-v1.3"));
        assert_eq!(base_name("Cool_Mod_v2"), "cool mod");
        assert_ne!(base_name("Mod A"), base_name("Mod B"));
    }

    #[test]
    fn verify_detects_tampering() {
        let f = fixture();
        let inst = Installer {
            db: &f.db,
            staging_root: f.root.join("staging"),
            backups_root: f.root.join("backups"),
            removed_root: f.root.join("removed"),
            limits: Limits::default(),
        };
        let a = f.root.join("a.zip");
        zip_with(&a, &[("x.archive", b"one"), ("y.archive", b"two")]);
        let r = inst.install(&f.game, &a, meta("Loose")).unwrap();
        let game_dir = PathBuf::from(&f.game.path);
        std::fs::write(game_dir.join("archive/pc/mod/x.archive"), b"tampered").unwrap();
        std::fs::remove_file(game_dir.join("archive/pc/mod/y.archive")).unwrap();
        let v = inst.verify(r.mod_id).unwrap();
        assert_eq!(v.modified, vec!["archive/pc/mod/x.archive"]);
        assert_eq!(v.missing, vec!["archive/pc/mod/y.archive"]);
    }
}
