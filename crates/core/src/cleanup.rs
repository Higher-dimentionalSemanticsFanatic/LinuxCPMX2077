//! What a mod leaves in the game folder besides the files it installed:
//! settings and logs written there since, and files a framework generates for
//! the game to read. Uninstall, disable and game updates use this so nothing
//! left behind still takes effect.
//!
//! Nothing here is deleted: files go to the removed-files folder, under the
//! paths they had in the game folder.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use crate::activity::{self, Kind};
use crate::install::resolve_ci;
use crate::{Result, game};

/// Folders of the game dir that hold only what mods put there: the game
/// ships no files in them.
const MOD_ONLY: &[&str] =
    &["archive/pc/mod/", "bin/x64/plugins/", "red4ext/", "r6/scripts/", "r6/tweaks/", "r6/input/", "mods/"];

const CET_DIR: &str = "bin/x64/plugins/cyber_engine_tweaks";

/// Whether nothing at `rel` (a path in the game dir) can be the game's own.
pub fn is_mod_only(rel: &str) -> bool {
    let rel = rel.to_ascii_lowercase();
    MOD_ONLY.iter().any(|d| rel.starts_with(d))
}

pub fn is_settings_file(rel: &str) -> bool {
    let ext = Path::new(rel).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    matches!(ext.as_str(), "ini" | "json" | "toml" | "xml" | "yaml" | "yml" | "cfg" | "txt" | "log")
}

/// A file or folder that belongs to one mod, so whatever else turns up in it
/// (settings, databases, logs) is that mod's too.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnPath {
    /// Path in the game dir.
    pub path: String,
    /// The mod's file that makes it the owner (`init.lua`, the plugin DLL).
    pub marker: String,
    /// A subfolder that holds other mods (CET's `mods`).
    pub skip: Option<&'static str>,
}

impl OwnPath {
    /// Whether `rel` is inside this path (and not in its skipped subfolder).
    pub fn covers(&self, rel: &str) -> bool {
        let rel = rel.to_ascii_lowercase();
        let own = self.path.to_ascii_lowercase();
        let Some(rest) = rel.strip_prefix(&own) else { return false };
        if rest.is_empty() {
            return true;
        }
        let Some(rest) = rest.strip_prefix('/') else { return false };
        self.skip.is_none_or(|s| rest.split('/').next() != Some(s))
    }
}

/// The paths a mod with these files owns. Only the mod that ships the thing
/// itself (a CET mod's `init.lua`, a plugin's DLL) owns its folder: a mod
/// that adds a file to someone else's folder doesn't.
pub fn own_paths<'a>(files: impl IntoIterator<Item = &'a str>) -> Vec<OwnPath> {
    let radios = format!("{}/", crate::radioext::RADIOS.to_ascii_lowercase());
    let cet_mods = format!("{CET_DIR}/mods/");
    let mut out: Vec<OwnPath> = Vec::new();
    for file in files {
        let low = file.to_ascii_lowercase();
        let parts: Vec<&str> = file.split('/').collect();
        let low_parts: Vec<&str> = low.split('/').collect();
        let folder = |n: usize| parts[..n].join("/");
        let mut add = |path: String, skip: Option<&'static str>| {
            if !out.iter().any(|o| o.path.eq_ignore_ascii_case(&path)) {
                out.push(OwnPath { path, marker: file.to_string(), skip });
            }
        };
        let name = low_parts.last().copied().unwrap_or_default();
        if low.starts_with(&cet_mods) && low_parts.len() == 7 && name == "init.lua" {
            add(folder(6), None);
        } else if low.starts_with(&radios) && name == crate::radioext::METADATA && low_parts.len() == radios.matches('/').count() + 2 {
            add(folder(parts.len() - 1), None);
        } else if low.starts_with("red4ext/plugins/") && low_parts.len() == 4 && name.ends_with(".dll") {
            add(folder(3), None);
        } else if low.starts_with("mods/") && low_parts.len() == 3 && name == "info.json" {
            add(folder(2), None);
        } else if low == "bin/x64/plugins/cyber_engine_tweaks.asi" {
            add(CET_DIR.to_string(), Some("mods"));
        } else if low == "red4ext/red4ext.dll" {
            add("red4ext/logs".to_string(), None);
            add("red4ext/config.ini".to_string(), None);
        }
    }
    out
}

/// Input Loader merges mods' button files into these at each launch and
/// points the game at them. Left behind, the game keeps reading the old
/// merge, even after a game update changed its own button files.
pub const INPUT_LOADER_FILES: &[&str] =
    &["engine/config/platform/pc/input_loader.ini", "r6/cache/inputContexts.xml", "r6/cache/inputUserMappings.xml"];

/// Scripts and game data compiled with mods in them (redscript, REDmod).
pub const SCRIPT_CACHE: &str = "r6/cache/modded";

/// Something that generates files: which mod file shows a mod is it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Generator {
    InputLoader,
    /// Input Loader can't run without it.
    Red4ext,
    Redscript,
    Redmod,
}

impl Generator {
    fn of(rel: &str) -> Option<Self> {
        let low = rel.to_ascii_lowercase();
        let parts: Vec<&str> = low.split('/').collect();
        match parts.as_slice() {
            ["red4ext", "plugins", "input_loader", name] if name.ends_with(".dll") => Some(Self::InputLoader),
            ["red4ext", "red4ext.dll"] => Some(Self::Red4ext),
            ["engine", "tools", "scc.exe"] => Some(Self::Redscript),
            ["mods", _, "info.json"] => Some(Self::Redmod),
            _ => None,
        }
    }

    /// The generators a mod with these files is.
    pub fn in_files<'a>(files: impl IntoIterator<Item = &'a str>) -> BTreeSet<Self> {
        files.into_iter().filter_map(Self::of).collect()
    }

    /// What it leaves behind.
    pub fn files(self) -> &'static [&'static str] {
        match self {
            Self::InputLoader | Self::Red4ext => INPUT_LOADER_FILES,
            Self::Redscript | Self::Redmod => &[SCRIPT_CACHE],
        }
    }

    /// Whether removing one copy changes nothing while another is enabled.
    /// Every REDmod mod is compiled into the cache, so each one counts.
    pub fn shared(self) -> bool {
        self != Self::Redmod
    }
}

/// Whether Input Loader's merged files are active with nothing to rebuild
/// them: RED4ext or Input Loader itself was removed, by hand or otherwise.
pub fn input_loader_stale(game_dir: &Path) -> bool {
    game::exists_ci(game_dir, INPUT_LOADER_FILES[0])
        && !(game::exists_ci(game_dir, "red4ext/RED4ext.dll")
            && game::exists_ci(game_dir, "red4ext/plugins/input_loader/input_loader.dll"))
}

/// The folder one operation's removed files go to, made on first use.
pub struct Bin {
    root: PathBuf,
    label: String,
    dir: Option<PathBuf>,
    /// Files moved or copied in.
    pub count: usize,
}

impl Bin {
    pub fn new(root: &Path, label: &str) -> Self {
        let label: String = label
            .chars()
            .map(|c| if c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | ' ') { c } else { '_' })
            .take(80)
            .collect();
        Bin { root: root.to_path_buf(), label: label.trim().trim_matches('.').to_string(), dir: None, count: 0 }
    }

    /// Where the files went; `None` while nothing has.
    pub fn dir(&self) -> Option<&Path> {
        self.dir.as_deref()
    }

    /// `<date> <label>`, numbered when that exists.
    fn new_dir(&self) -> Result<PathBuf> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
        let base = format!("{} {}", crate::reshade::ymd(now), self.label);
        std::fs::create_dir_all(&self.root)?;
        let mut n = 1;
        loop {
            let dir = self.root.join(if n == 1 { base.clone() } else { format!("{base} ({n})") });
            match std::fs::create_dir(&dir) {
                Ok(()) => return Ok(dir),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => n += 1,
                Err(e) => return Err(e.into()),
            }
        }
    }

    fn slot(&mut self, rel: &str) -> Result<PathBuf> {
        let dir = match &self.dir {
            Some(d) => d.clone(),
            None => {
                let d = self.new_dir()?;
                self.dir = Some(d.clone());
                d
            }
        };
        let mut dst = dir.join(rel);
        let mut n = 2;
        while dst.exists() {
            dst = dir.join(format!("{rel}.{n}"));
            n += 1;
        }
        if let Some(parent) = dst.parent() {
            std::fs::create_dir_all(parent)?;
        }
        Ok(dst)
    }

    /// Keep a copy of `src` as `rel`.
    pub fn copy(&mut self, src: &Path, rel: &str) -> Result<()> {
        let dst = self.slot(rel)?;
        std::fs::copy(src, &dst)?;
        self.count += 1;
        activity::record_path(Kind::Backup, format!("Saved a copy of {rel} to"), &dst);
        Ok(())
    }

    /// Move the file `src` into the bin as `rel`.
    pub fn move_file(&mut self, src: &Path, rel: &str) -> Result<()> {
        let dst = self.slot(rel)?;
        // Across filesystems (a game library on another drive) rename fails.
        if std::fs::rename(src, &dst).is_err() {
            std::fs::copy(src, &dst)?;
            std::fs::remove_file(src)?;
        }
        self.count += 1;
        activity::record_path(Kind::Move, format!("Moved {rel} out of the game folder to"), &dst);
        Ok(())
    }

    /// Move a file, or everything in a folder but its `skip` subfolder, out of
    /// the game dir, and remove the folders that leaves empty. Symlinks are
    /// not followed or moved.
    pub fn take(&mut self, game_dir: &Path, rel: &str, skip: Option<&str>) -> Result<()> {
        let top = resolve_ci(game_dir, rel);
        let Ok(meta) = top.symlink_metadata() else { return Ok(()) };
        if !top.starts_with(game_dir) || meta.file_type().is_symlink() || !inside(game_dir, &top) {
            return Ok(());
        }
        if meta.is_file() {
            self.move_file(&top, rel)?;
        } else {
            let mut stack = vec![(top.clone(), rel.to_string())];
            while let Some((dir, rel_dir)) = stack.pop() {
                for e in std::fs::read_dir(&dir)? {
                    let e = e?;
                    let name = e.file_name().to_string_lossy().into_owned();
                    let kind = e.file_type()?;
                    if dir == top && skip.is_some_and(|s| name.eq_ignore_ascii_case(s)) {
                        continue;
                    }
                    let rel = format!("{rel_dir}/{name}");
                    if kind.is_dir() {
                        stack.push((e.path(), rel));
                    } else if kind.is_file() {
                        self.move_file(&e.path(), &rel)?;
                    }
                }
            }
            remove_empty_tree(&top, skip);
        }
        prune_parents(&top, game_dir);
        Ok(())
    }
}

/// `path` reaches its place without leaving the game dir through a symlinked
/// folder above it.
fn inside(game_dir: &Path, path: &Path) -> bool {
    match (game_dir.canonicalize(), path.parent().map(Path::canonicalize)) {
        (Ok(g), Some(Ok(p))) => p.starts_with(g),
        _ => false,
    }
}

/// Remove `dir` and the folders in it that hold no files, leaving its `skip`
/// subfolder alone.
fn remove_empty_tree(dir: &Path, skip: Option<&str>) {
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let skipped = skip.is_some_and(|s| e.file_name().to_string_lossy().eq_ignore_ascii_case(s));
            if !skipped && e.file_type().is_ok_and(|t| t.is_dir()) {
                remove_empty_tree(&e.path(), None);
            }
        }
    }
    let _ = std::fs::remove_dir(dir);
}

/// Remove the empty folders above `file`, up to `stop`.
pub(crate) fn prune_parents(file: &Path, stop: &Path) {
    let mut dir = file.parent();
    while let Some(d) = dir {
        if d == stop || !d.starts_with(stop) {
            break;
        }
        // Only removes empty dirs; stops at the first non-empty one.
        if std::fs::remove_dir(d).is_err() {
            break;
        }
        dir = d.parent();
    }
}

/// What was done, and is left to do, after the game updated.
#[derive(Debug, Clone, Default, Serialize)]
pub struct GameUpdate {
    pub from: Option<String>,
    pub to: Option<String>,
    /// Generated files moved out of the game folder.
    pub moved: Vec<String>,
    pub moved_to: Option<String>,
    /// Installed frameworks, which need a release made for the new version.
    pub frameworks: Vec<String>,
    /// What couldn't be moved.
    pub errors: Vec<String>,
}

/// The game moved to a new version: take out what was generated for the old
/// one. The game and the frameworks rebuild it at the next launch. `None`
/// when the install has nothing modded to report.
pub fn after_game_update(game_dir: &Path, from: Option<String>, to: Option<String>, removed_root: &Path) -> Option<GameUpdate> {
    let mut out = GameUpdate { from, to, ..Default::default() };
    let mut bin = Bin::new(removed_root, "game update");
    for rel in INPUT_LOADER_FILES.iter().chain([&SCRIPT_CACHE]) {
        if !game::exists_ci(game_dir, rel) {
            continue;
        }
        match bin.take(game_dir, rel, None) {
            Ok(()) => out.moved.push(rel.to_string()),
            Err(e) => out.errors.push(format!("{rel}: {e}")),
        }
    }
    out.moved_to = bin.dir().map(|d| d.to_string_lossy().into_owned());
    out.frameworks = game::detect_frameworks(game_dir)
        .into_iter()
        .filter(|f| f.installed && f.id != "redmod")
        .map(|f| f.name)
        .collect();
    (!out.moved.is_empty() || !out.errors.is_empty() || !out.frameworks.is_empty()).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(dir: &Path, rel: &str) {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, b"x").unwrap();
    }

    #[test]
    fn only_the_mod_that_ships_the_thing_owns_its_folder() {
        let own = |f: &[&str]| own_paths(f.iter().copied()).into_iter().map(|o| o.path).collect::<Vec<_>>();
        let cet = "bin/x64/plugins/cyber_engine_tweaks/mods";
        assert_eq!(own(&[&format!("{cet}/AMM/init.lua"), &format!("{cet}/AMM/modules/init.lua")]), [format!("{cet}/AMM")]);
        assert_eq!(own(&["red4ext/plugins/Foo/Foo.dll", "red4ext/plugins/Foo/data/x.json"]), ["red4ext/plugins/Foo"]);
        assert_eq!(own(&["mods/Bar/info.json", "mods/Bar/archives/a.archive"]), ["mods/Bar"]);
        let radios = crate::radioext::RADIOS;
        assert_eq!(own(&[&format!("{radios}/A FM/metadata.json")]), [format!("{radios}/A FM")]);
        // A file added to another mod's folder, and loose files, own nothing.
        assert!(own(&["red4ext/plugins/mod_settings/preset.ini", "r6/scripts/X/a.reds", "archive/pc/mod/a.archive"]).is_empty());

        let cet_core = own_paths(["bin/x64/plugins/cyber_engine_tweaks.asi"]).remove(0);
        assert!(cet_core.covers("bin/x64/plugins/cyber_engine_tweaks/config.json"));
        assert!(!cet_core.covers("bin/x64/plugins/cyber_engine_tweaks/mods/AMM/init.lua"));
        assert!(!cet_core.covers("bin/x64/plugins/cyber_engine_tweaks_other/a"));
    }

    #[test]
    fn a_game_update_moves_generated_files_out() {
        let tmp = tempfile::tempdir().unwrap();
        let (game, removed) = (tmp.path().join("game"), tmp.path().join("removed"));
        put(&game, "r6/cache/final.redscripts");
        assert!(after_game_update(&game, None, None, &removed).is_none(), "vanilla: nothing to say");

        put(&game, "r6/cache/modded/final.redscripts");
        put(&game, "engine/config/platform/pc/input_loader.ini");
        put(&game, "r6/cache/inputContexts.xml");
        put(&game, "red4ext/RED4ext.dll");
        let u = after_game_update(&game, Some("2.31".into()), Some("2.5".into()), &removed).unwrap();
        assert_eq!(u.moved, ["engine/config/platform/pc/input_loader.ini", "r6/cache/inputContexts.xml", SCRIPT_CACHE]);
        assert_eq!(u.frameworks, ["RED4ext"]);
        assert!(u.errors.is_empty());
        assert!(!game.join("r6/cache/modded").exists());
        assert!(!game.join("engine/config/platform/pc/input_loader.ini").exists());
        assert!(game.join("r6/cache/final.redscripts").exists(), "the game's own cache stays");
        let kept = PathBuf::from(u.moved_to.unwrap());
        assert!(kept.join("r6/cache/modded/final.redscripts").is_file());
    }

    #[test]
    fn input_loader_files_are_stale_without_their_loader() {
        let tmp = tempfile::tempdir().unwrap();
        put(tmp.path(), INPUT_LOADER_FILES[0]);
        assert!(input_loader_stale(tmp.path()));
        put(tmp.path(), "red4ext/plugins/input_loader/input_loader.dll");
        assert!(input_loader_stale(tmp.path()), "still no RED4ext");
        put(tmp.path(), "red4ext/RED4ext.dll");
        assert!(!input_loader_stale(tmp.path()));
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_folders_are_left_alone() {
        let tmp = tempfile::tempdir().unwrap();
        let (game, outside) = (tmp.path().join("game"), tmp.path().join("outside"));
        put(&outside, "keep.txt");
        put(&game, "red4ext/plugins/Foo/log.txt");
        std::os::unix::fs::symlink(&outside, game.join("red4ext/plugins/Foo/link")).unwrap();
        std::os::unix::fs::symlink(&outside, game.join("red4ext/plugins/Linked")).unwrap();
        let mut bin = Bin::new(&tmp.path().join("removed"), "t");
        bin.take(&game, "red4ext/plugins/Foo", None).unwrap();
        bin.take(&game, "red4ext/plugins/Linked", None).unwrap();
        bin.take(&game, "red4ext/plugins/Linked/keep.txt", None).unwrap();
        assert_eq!(bin.count, 1);
        assert!(outside.join("keep.txt").is_file());
    }
}
