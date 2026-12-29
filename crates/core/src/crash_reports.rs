//! The game's own crash reports. REDengine's crash reporter leaves one folder
//! per crash in `%LOCALAPPDATA%\REDEngine\ReportQueue` (inside the Proton
//! prefix on Linux), named `Cyberpunk2077-<date>-<time>-<process>-<thread>`:
//!
//! - `stacktrace.txt`: `Error reason:`, `Expression:`, `Message:`, `File:`.
//! - `Cyberpunk2077.dmp`: a minidump. Its exception record and module list
//!   give the module the crash happened in and the plugins that were loaded.
//! - `attch/*.txt`: engine values (`"Gpu/Device/Name@1#TID=0": "…"`).
//! - `attch/metadata.*.json`: data from the loaded save (tracked quest step).
//!
//! All of it is untrusted input: sizes and counts are capped, and anything
//! unreadable is left out of the report rather than failing it.

use std::collections::{BTreeSet, HashMap};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::install::resolve_ci;
use crate::known_issues;

/// Newest report folders read; the reporter never removes old ones.
pub const MAX_REPORTS: usize = 100;
/// Largest text file read from a report.
const TEXT_CAP: u64 = 4 * 1024 * 1024;
/// Most files listed from one report folder.
const MAX_FILES: usize = 40;
const QUEUE: &str = "AppData/Local/REDEngine/ReportQueue";

/// What kind of code a module in the dump is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ModuleKind {
    Game,
    Framework,
    Plugin,
    Graphics,
    System,
}

/// The exception and the module it happened in, from the minidump.
#[derive(Debug, Clone, Serialize)]
pub struct Fault {
    /// Exception code as `0xC0000005`.
    pub code: String,
    pub code_name: Option<&'static str>,
    /// For access violations, e.g. `read of address 0x0`.
    pub access: Option<String>,
    pub module: Option<String>,
    pub kind: Option<ModuleKind>,
    /// Offset into the module, as `0x1a2b`.
    pub offset: Option<String>,
    pub version: Option<String>,
    /// Installed mods that own the module's file.
    pub mod_ids: Vec<i64>,
    pub mod_names: Vec<String>,
    /// What the module says, and doesn't say, about the cause.
    pub note: Option<String>,
}

/// One crash, from one report folder.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Report {
    pub folder: String,
    #[serde(skip)]
    pub path: PathBuf,
    pub time_unix: Option<u64>,
    pub reason: Option<String>,
    pub expression: Option<String>,
    pub message: Option<String>,
    /// The game source file named by an assert.
    pub source_file: Option<String>,
    /// Plain-language meaning, when it's a known message.
    pub meaning: Option<String>,
    pub fix: Option<String>,
    pub fault: Option<Fault>,
    pub game_patch: Option<String>,
    pub gpu: Option<String>,
    pub vram_used_mb: Option<u64>,
    pub vram_total_mb: Option<u64>,
    /// The engine flagged that it ran out of memory.
    pub out_of_memory: bool,
    /// Where the player was, as the engine wrote it.
    pub position: Option<String>,
    pub in_vehicle: Option<bool>,
    /// Tracked quest step in the loaded save.
    pub quest: Option<String>,
    /// Mod and framework plugins loaded when the game crashed.
    pub plugins: Vec<String>,
    /// Mods named by the faulting module or the error text.
    pub mod_ids: Vec<i64>,
    pub mod_names: Vec<String>,
    /// How many reports crashed at the same module and offset (this one
    /// included); 0 without a minidump.
    pub same_fault: usize,
    /// Written during the last game session.
    pub last_session: bool,
    /// Text files in the folder, by their name in the log list.
    pub files: Vec<String>,
    pub has_dump: bool,
}

impl Report {
    /// The error lines of the report, as they appear in `stacktrace.txt`.
    pub fn error_lines(&self) -> Vec<String> {
        [("Error reason", &self.reason), ("Expression", &self.expression), ("Message", &self.message)]
            .into_iter()
            .filter_map(|(k, v)| v.as_ref().map(|v| format!("{k}: {v}")))
            .collect()
    }
}

/// An installed mod, as far as a report can name it.
pub struct ModFiles {
    pub id: i64,
    pub name: String,
    /// Paths relative to the game folder.
    pub files: Vec<String>,
}

/// The ReportQueue folders checked for this install, existing or not: in the
/// Steam Proton prefix or Heroic's Wine prefix, or the user's own
/// `%LOCALAPPDATA%` when the game runs on Windows. The flag is true where the
/// queue can only hold this game's reports.
fn queues(game_dir: &Path) -> Vec<(PathBuf, bool)> {
    let mut out: Vec<(PathBuf, bool)> = crate::winsys::crash_report_queue().into_iter().map(|q| (q, false)).collect();
    let mut prefixes: Vec<(PathBuf, bool)> = crate::crash::proton_prefix(game_dir).into_iter().map(|p| (p, true)).collect();
    if let Some(p) = dirs::home_dir().and_then(|home| crate::game::heroic_game(&home, game_dir)).and_then(|h| h.prefix) {
        prefixes.push((p, false));
    }
    for (pfx, own) in prefixes {
        let Ok(users) = std::fs::read_dir(pfx.join("drive_c/users")) else { continue };
        for user in users.flatten() {
            let q = resolve_ci(&user.path(), QUEUE);
            if !out.iter().any(|(p, _)| *p == q) {
                out.push((q, own));
            }
        }
    }
    out
}

/// The queue folders that exist, for showing what was checked.
pub fn queue_dirs(game_dir: &Path) -> Vec<PathBuf> {
    queues(game_dir).into_iter().map(|(q, _)| q).filter(|q| q.is_dir()).collect()
}

fn modified_unix(path: &Path) -> Option<u64> {
    let t = std::fs::symlink_metadata(path).ok()?.modified().ok()?;
    t.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_secs())
}

/// Plain files and folders in `dir`; symlinks are skipped.
fn entries(dir: &Path) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let (mut files, mut dirs) = (Vec::new(), Vec::new());
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        match e.file_type() {
            Ok(t) if t.is_file() => files.push(e.path()),
            Ok(t) if t.is_dir() => dirs.push(e.path()),
            _ => {}
        }
    }
    files.sort();
    dirs.sort();
    (files, dirs)
}

fn file_name(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn has_ext(p: &Path, exts: &[&str]) -> bool {
    p.extension().is_some_and(|x| exts.iter().any(|e| x.eq_ignore_ascii_case(e)))
}

/// Report folders for this install, newest first, with the time of the crash.
pub fn folders(game_dir: &Path) -> Vec<(PathBuf, Option<u64>)> {
    let mut out = Vec::new();
    for (queue, own) in queues(game_dir) {
        for dir in entries(&queue).1 {
            // A shared queue also holds other REDengine games' reports.
            if !own && !file_name(&dir).to_ascii_lowercase().starts_with("cyberpunk2077") {
                continue;
            }
            let files = entries(&dir).0;
            let time = files
                .iter()
                .find(|f| file_name(f).eq_ignore_ascii_case("stacktrace.txt"))
                .or_else(|| files.iter().find(|f| has_ext(f, &["dmp"])))
                .and_then(|f| modified_unix(f))
                .or_else(|| modified_unix(&dir));
            out.push((dir, time));
        }
    }
    out.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.0.cmp(&a.0)));
    out.truncate(MAX_REPORTS);
    out
}

/// The text files of a report folder and its subfolders, as
/// `(path inside the folder, file)`.
pub fn text_files(dir: &Path) -> Vec<(String, PathBuf)> {
    let (files, subdirs) = entries(dir);
    let mut out: Vec<(String, PathBuf)> = files.into_iter().map(|p| (file_name(&p), p)).collect();
    for sub in subdirs {
        let folder = file_name(&sub);
        out.extend(entries(&sub).0.into_iter().map(|p| (format!("{folder}/{}", file_name(&p)), p)));
    }
    out.retain(|(_, p)| has_ext(p, &["txt", "log", "json", "xml"]));
    out.truncate(MAX_FILES);
    out
}

/// The whole of a text file up to the cap. Handles a UTF-16 byte order mark.
fn read_text(path: &Path) -> String {
    let mut buf = Vec::new();
    if std::fs::File::open(path).and_then(|f| f.take(TEXT_CAP).read_to_end(&mut buf)).is_err() {
        return String::new();
    }
    match buf.strip_prefix(&[0xFF, 0xFE]) {
        Some(wide) => utf16(wide),
        None => String::from_utf8_lossy(&buf).into_owned(),
    }
}

fn utf16(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect();
    String::from_utf16_lossy(&units)
}

fn clip(s: &str) -> String {
    s.chars().take(600).collect()
}

fn parse_stacktrace(text: &str, r: &mut Report) {
    const KEYS: [&str; 4] = ["Error reason:", "Expression:", "Message:", "File:"];
    let lines: Vec<&str> = text.lines().map(|l| l.trim().trim_start_matches('\u{feff}')).collect();
    for (i, line) in lines.iter().enumerate() {
        for key in KEYS {
            let Some(value) = line.strip_prefix(key) else { continue };
            let slot = match key {
                "Error reason:" => &mut r.reason,
                "Expression:" => &mut r.expression,
                "Message:" => &mut r.message,
                _ => &mut r.source_file,
            };
            if slot.is_some() {
                continue;
            }
            let mut value = value.trim().to_string();
            // A message can run over a few lines.
            if key == "Message:" {
                for more in lines[i + 1..].iter().take(3) {
                    if more.is_empty() || KEYS.iter().any(|k| more.starts_with(k)) {
                        break;
                    }
                    value.push(' ');
                    value.push_str(more);
                }
            }
            if !value.is_empty() {
                *slot = Some(clip(value.trim()));
            }
        }
    }
}

/// The value of `"key": "value"` or `"key@<n>#TID=<n>": "value"`, unescaped.
fn json_string(text: &str, key: &str) -> Option<String> {
    let open = format!("\"{key}");
    for (at, _) in text.match_indices(&open) {
        let after = &text[at + open.len()..];
        if !after.starts_with(['"', '@']) {
            continue;
        }
        let Some(close) = after.find('"') else { continue };
        let Some(rest) = after[close + 1..].trim_start().strip_prefix(':') else { continue };
        let Some(rest) = rest.trim_start().strip_prefix('"') else { continue };
        let mut value = String::new();
        let mut chars = rest.chars();
        while let Some(c) = chars.next() {
            match c {
                '"' => break,
                '\\' => value.extend(chars.next()),
                c => value.push(c),
            }
            if value.len() >= 600 {
                break;
            }
        }
        let value = value.trim();
        return (!value.is_empty()).then(|| value.to_string());
    }
    None
}

/// Engine values and save data from the report's attachment folder.
fn read_attachments(dir: &Path, r: &mut Report) {
    let attached: Vec<PathBuf> = entries(dir).1.iter().flat_map(|d| entries(d).0).collect();
    let mut texts: Vec<(u64, &PathBuf)> = attached
        .iter()
        .filter(|p| has_ext(p, &["txt"]))
        .map(|p| (p.metadata().map(|m| m.len()).unwrap_or(0), p))
        .collect();
    // The engine's values are in the largest text file.
    texts.sort_by_key(|(size, _)| std::cmp::Reverse(*size));
    for (_, path) in texts.into_iter().take(4) {
        let text = read_text(path);
        let get = |key: &str| json_string(&text, key);
        r.gpu = r.gpu.take().or_else(|| get("Gpu/Device/Name"));
        r.vram_used_mb = r.vram_used_mb.or_else(|| get("Gpu/Device/UsedMemoryMB")?.parse().ok());
        r.vram_total_mb = r.vram_total_mb.or_else(|| get("Gpu/Device/TotalMemoryMB")?.parse().ok());
        r.game_patch = r.game_patch.take().or_else(|| get("Game/Patch"));
        r.position = r.position.take().or_else(|| get("Streaming/LastObserverPosition"));
        r.in_vehicle = r.in_vehicle.or_else(|| get("Streaming/MountState").map(|s| s.eq_ignore_ascii_case("mounted")));
        r.out_of_memory |= get("Engine/OOM").is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"));
    }
    let metadata = attached
        .iter()
        .filter(|p| {
            let n = file_name(p).to_ascii_lowercase();
            n.starts_with("metadata") && n.ends_with(".json")
        })
        .max_by_key(|p| modified_unix(p));
    if let Some(p) = metadata {
        r.quest = json_string(&read_text(p), "trackedQuestEntry").map(|q| q.replace('\\', "/"));
    }
}

#[derive(Debug, Clone)]
struct Module {
    base: u64,
    size: u32,
    /// Full path, with forward slashes.
    path: String,
    version: Option<String>,
}

#[derive(Debug)]
struct Exception {
    code: u32,
    address: u64,
    /// For access violations: the access kind and the address accessed.
    access: Option<(u64, u64)>,
}

#[derive(Debug)]
struct Dump {
    exception: Option<Exception>,
    modules: Vec<Module>,
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

fn u64_at(b: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_le_bytes(b.get(at..at + 8)?.try_into().ok()?))
}

fn read_at(f: &mut std::fs::File, at: u64, len: usize) -> Option<Vec<u8>> {
    f.seek(SeekFrom::Start(at)).ok()?;
    let mut buf = vec![0; len];
    f.read_exact(&mut buf).ok()?;
    Some(buf)
}

/// The exception record and module list of a minidump. Only those parts of
/// the file are read, so a large dump costs no more than a small one.
fn read_dump(path: &Path) -> Option<Dump> {
    const EXCEPTION_STREAM: u32 = 6;
    const MODULE_LIST_STREAM: u32 = 4;
    const MODULE_LEN: usize = 108;
    let mut f = std::fs::File::open(path).ok()?;
    let header = read_at(&mut f, 0, 16)?;
    if &header[..4] != b"MDMP" {
        return None;
    }
    let streams = u32_at(&header, 8)? as usize;
    if streams > 4096 {
        return None;
    }
    let directory = read_at(&mut f, u32_at(&header, 12)?.into(), streams * 12)?;
    let stream = |kind: u32| directory.as_chunks::<12>().0.iter().find(|e| u32_at(*e, 0) == Some(kind)).and_then(|e| u32_at(e, 8));

    let exception = stream(EXCEPTION_STREAM).and_then(|at| {
        let e = read_at(&mut f, at.into(), 56)?;
        let code = u32_at(&e, 8)?;
        let access = (u32_at(&e, 32)? >= 2).then(|| Some((u64_at(&e, 40)?, u64_at(&e, 48)?))).flatten();
        Some(Exception { code, address: u64_at(&e, 24)?, access })
    });

    let mut modules = Vec::new();
    if let Some(at) = stream(MODULE_LIST_STREAM) {
        let count = read_at(&mut f, at.into(), 4).and_then(|b| u32_at(&b, 0)).unwrap_or(0).min(2048) as usize;
        let list = read_at(&mut f, u64::from(at) + 4, count * MODULE_LEN).unwrap_or_default();
        for m in list.as_chunks::<MODULE_LEN>().0 {
            let (Some(base), Some(size), Some(name_at)) = (u64_at(m, 0), u32_at(m, 8), u32_at(m, 20)) else { continue };
            let name = read_at(&mut f, name_at.into(), 4)
                .and_then(|b| u32_at(&b, 0))
                .filter(|len| *len <= 2048)
                .and_then(|len| read_at(&mut f, u64::from(name_at) + 4, len as usize))
                .map(|b| utf16(&b));
            let Some(name) = name else { continue };
            // VS_FIXEDFILEINFO at offset 24: signature, structure version,
            // then the file version.
            let version = match (u32_at(m, 32), u32_at(m, 36)) {
                (Some(hi), Some(lo)) if hi != 0 || lo != 0 => Some(format!("{}.{}.{}.{}", hi >> 16, hi & 0xFFFF, lo >> 16, lo & 0xFFFF)),
                _ => None,
            };
            modules.push(Module { base, size, path: name.replace('\\', "/"), version });
        }
    }
    Some(Dump { exception, modules })
}

fn code_name(code: u32) -> Option<&'static str> {
    Some(match code {
        0xC000_0005 => "access violation",
        0xC000_0006 => "page could not be read from disk",
        0xC000_001D => "illegal instruction",
        0xC000_0094 => "integer division by zero",
        0xC000_00FD => "stack overflow",
        0xC000_0374 => "heap corruption",
        0xC000_0409 => "stopped by a safety check",
        0x8000_0003 => "breakpoint (assert)",
        0xE06D_7363 => "unhandled C++ exception",
        _ => return None,
    })
}

fn base_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn module_kind(path: &str) -> ModuleKind {
    const FRAMEWORKS: &[&str] = &["red4ext.dll", "cyber_engine_tweaks.asi", "archivexl.dll", "tweakxl.dll", "codeware.dll"];
    const GRAPHICS: &[&str] = &[
        "d3d11", "d3d12", "dxgi", "nvwgf2", "nvoglv", "nvapi", "nvngx", "_nvngx", "nvlddm", "amdxc", "amdxx", "amdvlk", "atidxx", "igd",
        "vulkan-1", "winevulkan", "sl.", "amd_fidelityfx", "ffx_", "libxess", "gfsdk", "optiscaler", "reshade",
    ];
    let lower = path.to_ascii_lowercase();
    let name = base_name(&lower);
    if name == "cyberpunk2077.exe" {
        ModuleKind::Game
    } else if FRAMEWORKS.contains(&name) || (lower.ends_with("/bin/x64/version.dll") || lower.ends_with("/bin/x64/winmm.dll")) {
        ModuleKind::Framework
    } else if lower.contains("/red4ext/plugins/") || lower.contains("/bin/x64/plugins/") {
        ModuleKind::Plugin
    } else if GRAPHICS.iter().any(|g| name.starts_with(g)) {
        ModuleKind::Graphics
    } else {
        ModuleKind::System
    }
}

/// Mods that installed the file at `module`, a full path from the dump.
fn owners(module: &str, mods: &[ModFiles]) -> (Vec<i64>, Vec<String>) {
    let module = module.to_lowercase();
    let owned = |m: &&ModFiles| {
        m.files.iter().any(|f| {
            let f = f.to_lowercase();
            (f.ends_with(".dll") || f.ends_with(".asi")) && module.ends_with(&format!("/{f}"))
        })
    };
    mods.iter().filter(owned).map(|m| (m.id, m.name.clone())).unzip()
}

fn fault_from(dump: &Dump, mods: &[ModFiles]) -> Option<Fault> {
    let &Exception { code, address, access } = dump.exception.as_ref()?;
    let module = dump.modules.iter().find(|m| address >= m.base && address - m.base < u64::from(m.size));
    let kind = module.map(|m| module_kind(&m.path));
    let (mod_ids, mod_names) = module.map(|m| owners(&m.path, mods)).unwrap_or_default();
    let access = (code == 0xC000_0005).then_some(access).flatten().map(|(how, target)| {
        let how = match how {
            0 => "read of",
            1 => "write to",
            8 => "execution of",
            _ => "access to",
        };
        format!("{how} address 0x{target:X}")
    });
    let note = module.zip(kind).map(|(m, kind)| {
        let name = base_name(&m.path);
        match kind {
            ModuleKind::Game => "Crashed in the game's own code. The module alone does not identify a mod.".into(),
            ModuleKind::Framework => format!("Crashed inside {name}, a modding framework. It processes other mods' files, so another mod can be the cause."),
            ModuleKind::Plugin if mod_names.is_empty() => format!("Crashed inside the plugin {name}, which CPMX2077 did not install."),
            ModuleKind::Plugin => format!("Crashed inside {name}, a plugin of an installed mod."),
            ModuleKind::Graphics => "Crashed in graphics code (driver, DirectX or Vulkan layer, upscaler).".into(),
            ModuleKind::System => format!("Crashed in {name}, outside the game and its plugins."),
        }
    });
    Some(Fault {
        code: format!("0x{code:08X}"),
        code_name: code_name(code),
        access,
        module: module.map(|m| base_name(&m.path).to_string()),
        kind,
        offset: module.map(|m| format!("0x{:x}", address - m.base)),
        version: module.and_then(|m| m.version.clone()),
        mod_ids,
        mod_names,
        note,
    })
}

fn add_mods(r: &mut Report, ids: &[i64], names: &[String]) {
    for (id, name) in ids.iter().zip(names) {
        if !r.mod_ids.contains(id) {
            r.mod_ids.push(*id);
            r.mod_names.push(name.clone());
        }
    }
}

fn read_one(dir: &Path, time_unix: Option<u64>, mods: &[ModFiles], needles: &[(i64, String, BTreeSet<String>)]) -> Report {
    let folder = file_name(dir);
    let mut r = Report { folder: folder.clone(), path: dir.to_path_buf(), time_unix, ..Default::default() };
    let files = text_files(dir);
    r.files = files.iter().map(|(rel, _)| format!("crash-report/{folder}/{rel}")).collect();
    // `stacktrace.txt` first, then any other top-level text that has the lines.
    let mut top: Vec<&(String, PathBuf)> = files.iter().filter(|(rel, p)| !rel.contains('/') && has_ext(p, &["txt"])).collect();
    top.sort_by_key(|(rel, _)| !rel.eq_ignore_ascii_case("stacktrace.txt"));
    for (_, path) in top {
        parse_stacktrace(&read_text(path), &mut r);
        if r.reason.is_some() || r.expression.is_some() {
            break;
        }
    }
    read_attachments(dir, &mut r);

    let top_files = entries(dir).0;
    let dump = top_files
        .iter()
        .find(|p| file_name(p).eq_ignore_ascii_case("Cyberpunk2077.dmp"))
        .or_else(|| top_files.iter().find(|p| has_ext(p, &["dmp"])));
    r.has_dump = dump.is_some();
    if let Some(dump) = dump.and_then(|p| read_dump(p)) {
        r.fault = fault_from(&dump, mods);
        let plugins: BTreeSet<String> = dump
            .modules
            .iter()
            .filter(|m| matches!(module_kind(&m.path), ModuleKind::Plugin | ModuleKind::Framework))
            .map(|m| base_name(&m.path).to_string())
            .collect();
        r.plugins = plugins.into_iter().collect();
    }

    if let Some(f) = &r.fault {
        let (ids, names) = (f.mod_ids.clone(), f.mod_names.clone());
        add_mods(&mut r, &ids, &names);
    }
    let error_text = r.error_lines().join("\n");
    let (ids, names) = crate::crash::mods_in(&error_text, needles);
    add_mods(&mut r, &ids, &names);
    if let Some(hint) = known_issues::explain(&error_text) {
        r.meaning = Some(hint.meaning.clone());
        r.fix = Some(hint.fix.clone());
    }
    r
}

/// Every crash report for this install, newest first.
pub(crate) fn read_all(game_dir: &Path, mods: &[ModFiles], needles: &[(i64, String, BTreeSet<String>)]) -> Vec<Report> {
    let mut out: Vec<Report> = folders(game_dir).into_iter().map(|(dir, time)| read_one(&dir, time, mods, needles)).collect();
    let spot = |r: &Report| r.fault.as_ref().and_then(|f| Some((f.module.clone()?.to_ascii_lowercase(), f.offset.clone()?)));
    let mut seen: HashMap<(String, String), usize> = HashMap::new();
    for r in &out {
        if let Some(k) = spot(r) {
            *seen.entry(k).or_default() += 1;
        }
    }
    for r in &mut out {
        r.same_fault = spot(r).and_then(|k| seen.get(&k).copied()).unwrap_or(0);
    }
    out
}

/// The folder of one report, by its name. Only folders [`folders`] lists can
/// be opened, never a path from the caller.
pub fn folder(game_dir: &Path, name: &str) -> crate::Result<PathBuf> {
    folders(game_dir)
        .into_iter()
        .map(|(dir, _)| dir)
        .find(|d| file_name(d) == name)
        .ok_or_else(|| crate::Error::Other(format!("unknown crash report `{name}`")))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A minidump with these modules (`base`, `size`, path) and an access
    /// violation (read of 0x10) at `address`.
    pub(crate) fn minidump(address: u64, modules: &[(u64, u32, &str)]) -> Vec<u8> {
        let header = 32u32;
        let exception_at = header + 2 * 12;
        let list_at = exception_at + 168;
        let names_at = list_at + 4 + 108 * modules.len() as u32;
        let mut out = b"MDMP".to_vec();
        for v in [0xA793u32, 2, header, 0, 0, 0, 0] {
            out.extend(v.to_le_bytes());
        }
        for v in [6u32, 168, exception_at, 4, names_at - list_at, list_at] {
            out.extend(v.to_le_bytes());
        }
        let mut e = vec![0u8; 168];
        e[8..12].copy_from_slice(&0xC000_0005u32.to_le_bytes());
        e[24..32].copy_from_slice(&address.to_le_bytes());
        e[32..36].copy_from_slice(&2u32.to_le_bytes());
        e[48..56].copy_from_slice(&0x10u64.to_le_bytes());
        out.extend(e);
        out.extend((modules.len() as u32).to_le_bytes());
        let mut names = Vec::new();
        for (base, size, path) in modules {
            let mut m = vec![0u8; 108];
            m[..8].copy_from_slice(&base.to_le_bytes());
            m[8..12].copy_from_slice(&size.to_le_bytes());
            m[20..24].copy_from_slice(&(names_at + names.len() as u32).to_le_bytes());
            m[32..36].copy_from_slice(&0x0001_001Du32.to_le_bytes());
            out.extend(m);
            let wide: Vec<u8> = path.encode_utf16().flat_map(u16::to_le_bytes).collect();
            names.extend((wide.len() as u32).to_le_bytes());
            names.extend(wide);
            names.extend([0, 0]);
        }
        out.extend(names);
        out
    }

    fn mods() -> Vec<ModFiles> {
        vec![
            ModFiles { id: 1, name: "Super Plugin".into(), files: vec!["red4ext/plugins/SuperPlugin/SuperPlugin.dll".into()] },
            ModFiles { id: 2, name: "ReShade".into(), files: vec!["bin/x64/dxgi.dll".into()] },
        ]
    }

    #[test]
    fn finds_the_faulting_module_and_its_mod() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("Cyberpunk2077.dmp");
        let modules: &[(u64, u32, &str)] = &[
            (0x1000, 0x1000, r"S:\common\Cyberpunk 2077\bin\x64\Cyberpunk2077.exe"),
            (0x8000, 0x1000, r"S:\common\Cyberpunk 2077\red4ext\plugins\SuperPlugin\SuperPlugin.dll"),
            (0x9000, 0x1000, r"C:\windows\system32\dxgi.dll"),
        ];
        std::fs::write(&path, minidump(0x8042, modules)).unwrap();
        let dump = read_dump(&path).unwrap();
        let f = fault_from(&dump, &mods()).unwrap();
        assert_eq!(f.code, "0xC0000005");
        assert_eq!(f.code_name, Some("access violation"));
        assert_eq!(f.access.as_deref(), Some("read of address 0x10"));
        assert_eq!(f.module.as_deref(), Some("SuperPlugin.dll"));
        assert_eq!(f.offset.as_deref(), Some("0x42"));
        assert_eq!(f.version.as_deref(), Some("1.29.0.0"));
        assert_eq!(f.kind, Some(ModuleKind::Plugin));
        assert_eq!(f.mod_ids, vec![1]);
        // The system's dxgi.dll is not the one a mod put in bin/x64.
        std::fs::write(&path, minidump(0x9001, modules)).unwrap();
        let f = fault_from(&read_dump(&path).unwrap(), &mods()).unwrap();
        assert_eq!(f.kind, Some(ModuleKind::Graphics));
        assert!(f.mod_ids.is_empty());
        // An address outside every module.
        std::fs::write(&path, minidump(0x20, modules)).unwrap();
        let f = fault_from(&read_dump(&path).unwrap(), &mods()).unwrap();
        assert!(f.module.is_none() && f.note.is_none());
    }

    #[test]
    fn survives_damaged_dumps() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("x.dmp");
        let good = minidump(0x8042, &[(0x8000, 0x1000, r"C:\a.dll")]);
        for len in 0..good.len() {
            std::fs::write(&path, &good[..len]).unwrap();
            read_dump(&path);
        }
        std::fs::write(&path, b"MDMP\0\0\0\0\xff\xff\xff\xff\0\0\0\0").unwrap();
        assert!(read_dump(&path).is_none());
    }

    #[test]
    fn reads_a_report_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Cyberpunk2077-20261227-120000-100-200");
        std::fs::create_dir_all(dir.join("attch")).unwrap();
        std::fs::write(
            dir.join("stacktrace.txt"),
            "Error reason: Assert\r\nExpression: false\r\nMessage: Gpu Crash for unknown reasons!\r\nCheck if Breadcrumbs logged anything.\r\nFile: E:\\dev\\src\\gpuApi\\error.cpp(42)\r\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("attch/state.txt"),
            r#"{"Gpu/Device/Name@12#TID=0": "AMD Radeon RX 7900 XTX", "Gpu/Device/UsedMemoryMB@13#TID=0": "9000",
"Gpu/Device/TotalMemoryMB@14#TID=0": "24000", "Game/Patch@2#TID=0": "2.31", "Engine/OOM@3#TID=0": "",
"Streaming/LastObserverPosition@4#TID=0": "[-652, 484, 22]", "Streaming/MountState@5#TID=0": "Mounted"}"#,
        )
        .unwrap();
        std::fs::write(dir.join("attch/metadata.9.json"), r#"{"trackedQuestEntry": "quests\\main\\q101"}"#).unwrap();
        std::fs::write(dir.join("Cyberpunk2077.dmp"), minidump(0x8042, &[(0x8000, 0x1000, r"S:\g\red4ext\plugins\SuperPlugin\SuperPlugin.dll")])).unwrap();

        let r = read_one(&dir, Some(5), &mods(), &[]);
        assert_eq!(r.reason.as_deref(), Some("Assert"));
        assert_eq!(r.message.as_deref(), Some("Gpu Crash for unknown reasons! Check if Breadcrumbs logged anything."));
        assert_eq!(r.source_file.as_deref(), Some(r"E:\dev\src\gpuApi\error.cpp(42)"));
        assert!(r.meaning.as_deref().unwrap().contains("graphics card"), "{:?}", r.meaning);
        assert_eq!(r.gpu.as_deref(), Some("AMD Radeon RX 7900 XTX"));
        assert_eq!((r.vram_used_mb, r.vram_total_mb), (Some(9000), Some(24000)));
        assert_eq!(r.game_patch.as_deref(), Some("2.31"));
        assert!(!r.out_of_memory);
        assert_eq!(r.position.as_deref(), Some("[-652, 484, 22]"));
        assert_eq!(r.in_vehicle, Some(true));
        assert_eq!(r.quest.as_deref(), Some("quests/main/q101"));
        assert_eq!(r.plugins, vec!["SuperPlugin.dll"]);
        assert_eq!(r.mod_names, vec!["Super Plugin"]);
        assert!(r.has_dump);
        assert_eq!(
            r.files,
            vec![
                "crash-report/Cyberpunk2077-20261227-120000-100-200/stacktrace.txt",
                "crash-report/Cyberpunk2077-20261227-120000-100-200/attch/metadata.9.json",
                "crash-report/Cyberpunk2077-20261227-120000-100-200/attch/state.txt",
            ]
        );
    }
}
