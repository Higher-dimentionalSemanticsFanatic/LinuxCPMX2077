// Commands for the Modpacks tab (Nexus collections the user follows, their
// own tags, mod list import/export) and the dependency view in the
// Installed mods tab. The logic lives in cp2077mm-core.

use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;

use cp2077mm_core::analysis;
use cp2077mm_core::db::Db;
use cp2077mm_core::dependencies::{self, ModDependencies};
use cp2077mm_core::modpacks::{self, CollectionModStatus, ImportReport, RevisionDiff, StatusCounts, Tag, TrackedCollection};
use cp2077mm_core::nexus_browse::{Collection, CollectionPage, CollectionSearch};
use cp2077mm_core::tag_set::{self, GroupState, Suggestion};
use cp2077mm_core::{Error, Result, paths};
use serde::Serialize;
use tauri::{AppHandle, Manager};

use super::{AppState, blocking, nexus_client, show_adult};

fn with_db<T>(app: &AppHandle, f: impl FnOnce(&Db) -> Result<T>) -> Result<T> {
    let state = app.state::<AppState>();
    let db = state.db.lock().unwrap();
    f(&db)
}

/// Search or list Nexus collections for the game.
#[tauri::command]
pub async fn nexus_collections(app: AppHandle, query: CollectionSearch) -> Result<CollectionPage> {
    blocking(move || nexus_client()?.search_collections(&query, show_adult(&app))).await
}

/// A followed collection with where each of its mods stands.
#[derive(Serialize)]
pub struct TrackedView {
    #[serde(flatten)]
    collection: TrackedCollection,
    mods: Vec<CollectionModStatus>,
    counts: StatusCounts,
    update_available: bool,
}

fn tracked_views(db: &Db, game_id: i64) -> Result<Vec<TrackedView>> {
    let installed = db.mods(game_id)?;
    Ok(modpacks::tracked(db, game_id)?
        .into_iter()
        .map(|c| {
            let mods = modpacks::status(&c.mods, &installed);
            TrackedView { counts: modpacks::counts(&mods), update_available: c.update_available(), mods, collection: c }
        })
        .collect())
}

#[tauri::command]
pub async fn tracked_collections(app: AppHandle, game_id: i64) -> Result<Vec<TrackedView>> {
    blocking(move || with_db(&app, |db| tracked_views(db, game_id))).await
}

/// Ask Nexus for the newest revision of every followed collection.
#[derive(Serialize)]
pub struct CollectionCheck {
    collections: Vec<TrackedView>,
    errors: Vec<String>,
}

#[tauri::command]
pub async fn check_collection_updates(app: AppHandle, game_id: i64) -> Result<CollectionCheck> {
    blocking(move || {
        let slugs: Vec<(String, String)> =
            with_db(&app, |db| Ok(modpacks::tracked(db, game_id)?.into_iter().map(|c| (c.slug, c.name)).collect()))?;
        let client = nexus_client()?;
        let mut errors = Vec::new();
        for (slug, name) in slugs {
            match client.collection(&slug, None) {
                Ok(c) => with_db(&app, |db| modpacks::set_latest_revision(db, game_id, &slug, c.revision))?,
                Err(e) => errors.push(format!("{name}: {e}")),
            }
        }
        Ok(CollectionCheck { collections: with_db(&app, |db| tracked_views(db, game_id))?, errors })
    })
    .await
}

/// A collection from Nexus with the state of each of its mods here and,
/// when the user follows it at another revision, what changed since.
#[derive(Serialize)]
pub struct CollectionView {
    collection: Collection,
    mods: Vec<CollectionModStatus>,
    counts: StatusCounts,
    /// The revision the user follows, if any.
    tracked_revision: Option<u32>,
    diff: Option<RevisionDiff>,
}

#[tauri::command]
pub async fn collection_view(app: AppHandle, game_id: i64, slug: String, revision: Option<u32>) -> Result<CollectionView> {
    blocking(move || {
        let c = nexus_client()?.collection(&slug, revision)?;
        with_db(&app, |db| {
            let tracked = modpacks::tracked_one(db, game_id, &c.slug)?;
            if let Some(t) = &tracked
                && revision.is_none()
            {
                modpacks::set_latest_revision(db, game_id, &t.slug, c.revision.max(t.latest_revision))?;
            }
            let mods = modpacks::status(&c.mods, &db.mods(game_id)?);
            let diff = tracked.as_ref().filter(|t| t.revision != c.revision).map(|t| modpacks::diff(&t.mods, &c.mods));
            Ok(CollectionView { counts: modpacks::counts(&mods), mods, tracked_revision: tracked.and_then(|t| t.revision), diff, collection: c })
        })
    })
    .await
}

/// Follow a collection at `revision` (the latest when none), or move a
/// followed one to it. Called when the user installs from it.
#[tauri::command]
pub async fn track_collection(app: AppHandle, game_id: i64, slug: String, revision: Option<u32>) -> Result<()> {
    blocking(move || {
        let c = nexus_client()?.collection(&slug, revision)?;
        with_db(&app, |db| modpacks::track(db, game_id, &c))
    })
    .await
}

/// Stop following a collection. Its mods stay installed.
#[tauri::command]
pub async fn untrack_collection(app: AppHandle, game_id: i64, slug: String) -> Result<()> {
    blocking(move || with_db(&app, |db| modpacks::untrack(db, game_id, &slug))).await
}

// ---- the user's own tags ---------------------------------------------------

#[derive(Serialize)]
pub struct ModTags {
    tags: Vec<Tag>,
    /// Installed mod id -> its tags, in the order of the tag list.
    mods: HashMap<i64, Vec<String>>,
    /// Predefined tag set groups, for labelling grouped tags.
    groups: Vec<TagGroup>,
    /// Whether tag suggestions are switched on.
    suggest: bool,
    /// Installed mod id -> tags suggested for it (empty when switched off).
    suggestions: HashMap<i64, Vec<Suggestion>>,
}

#[derive(Serialize)]
struct TagGroup {
    id: String,
    name: String,
}

fn mod_tags_for(db: &Db, game_id: i64) -> Result<ModTags> {
    let mut by_key = modpacks::mod_tags(db)?;
    let mods = db.mods(game_id)?.into_iter().filter_map(|m| Some((m.id, by_key.remove(&modpacks::mod_key(&m))?))).collect();
    let suggest = tag_set::suggestions_on(db)?;
    Ok(ModTags {
        tags: modpacks::tags(db)?,
        mods,
        groups: tag_set::groups().iter().map(|g| TagGroup { id: g.id.clone(), name: g.name.clone() }).collect(),
        suggest,
        suggestions: if suggest { tag_set::suggestions(db, game_id)? } else { HashMap::new() },
    })
}

#[tauri::command]
pub async fn mod_tags(app: AppHandle, game_id: i64) -> Result<ModTags> {
    blocking(move || with_db(&app, |db| mod_tags_for(db, game_id))).await
}

#[tauri::command]
pub async fn add_tag(app: AppHandle, name: String, color: Option<String>) -> Result<String> {
    blocking(move || with_db(&app, |db| modpacks::add_tag(db, &name, color.as_deref()))).await
}

#[tauri::command]
pub async fn edit_tag(app: AppHandle, name: String, new_name: String, color: Option<String>) -> Result<()> {
    blocking(move || with_db(&app, |db| modpacks::edit_tag(db, &name, &new_name, color.as_deref()))).await
}

#[tauri::command]
pub async fn delete_tag(app: AppHandle, name: String) -> Result<()> {
    blocking(move || with_db(&app, |db| modpacks::delete_tag(db, &name))).await
}

/// Give an installed mod exactly these tags.
#[tauri::command]
pub async fn set_mod_tags(app: AppHandle, mod_id: i64, tags: Vec<String>) -> Result<()> {
    blocking(move || {
        with_db(&app, |db| {
            let m = db.get_mod(mod_id)?;
            modpacks::set_mod_tags(db, &modpacks::mod_key(&m), &tags)
        })
    })
    .await
}

/// The predefined tag set, with which groups are switched on.
#[tauri::command]
pub async fn tag_set_groups(app: AppHandle) -> Result<Vec<GroupState>> {
    blocking(move || with_db(&app, tag_set::group_states)).await
}

/// Switch a group of the predefined tag set on (adds its tags) or off
/// (removes its tags from the list and every mod).
#[tauri::command]
pub async fn tag_set_toggle(app: AppHandle, group: String, on: bool) -> Result<()> {
    blocking(move || with_db(&app, |db| if on { tag_set::enable_group(db, &group) } else { tag_set::disable_group(db, &group) })).await
}

/// Mods that carry one of the group's tags, for the confirmation.
#[tauri::command]
pub async fn tag_set_usage(app: AppHandle, group: String) -> Result<usize> {
    blocking(move || with_db(&app, |db| tag_set::group_usage(db, &group))).await
}

#[tauri::command]
pub async fn set_tag_suggestions(app: AppHandle, on: bool) -> Result<()> {
    blocking(move || with_db(&app, |db| tag_set::set_suggestions_on(db, on))).await
}

/// Fetch the Nexus page tags of installed Nexus mods that have none saved
/// or older than a week; they feed tag suggestions. Returns how many mods
/// were asked about (0 without a Nexus API key).
#[tauri::command]
pub async fn refresh_nexus_tags(app: AppHandle, game_id: i64) -> Result<usize> {
    blocking(move || {
        let ids = with_db(&app, |db| tag_set::stale_nexus_ids(db, game_id))?;
        if ids.is_empty() {
            return Ok(0);
        }
        let Ok(client) = nexus_client() else { return Ok(0) };
        let tags = client.mod_page_tags(&ids)?;
        with_db(&app, |db| tag_set::store_nexus_tags(db, &ids, &tags))?;
        Ok(ids.len())
    })
    .await
}

/// Stop suggesting `tag` for an installed mod.
#[tauri::command]
pub async fn dismiss_tag_suggestion(app: AppHandle, mod_id: i64, tag: String) -> Result<()> {
    blocking(move || {
        with_db(&app, |db| {
            let m = db.get_mod(mod_id)?;
            tag_set::dismiss(db, &modpacks::mod_key(&m), &tag)
        })
    })
    .await
}

// ---- mod lists ---------------------------------------------------------------

/// Write the game's mod list, tags and followed collections to `path`.
#[tauri::command]
pub async fn export_modlist(app: AppHandle, game_id: i64, path: String) -> Result<usize> {
    blocking(move || {
        let list = with_db(&app, |db| modpacks::export(db, game_id))?;
        let mut path = PathBuf::from(path);
        if path.extension().is_none() {
            path.set_extension("json");
        }
        std::fs::write(&path, serde_json::to_vec_pretty(&list)?)?;
        cp2077mm_core::activity::record_path(cp2077mm_core::activity::Kind::Setup, "Exported the mod list to", &path);
        Ok(list.mods.len())
    })
    .await
}

/// Read a mod list from `path` and apply its tags. Mods it lists that
/// aren't installed are returned for the UI to offer, not downloaded.
#[tauri::command]
pub async fn import_modlist(app: AppHandle, game_id: i64, path: String) -> Result<ImportReport> {
    blocking(move || {
        let path = PathBuf::from(path);
        let size = std::fs::metadata(&path)?.len();
        if size > modpacks::MAX_MODLIST_BYTES as u64 {
            return Err(Error::Other("that file is too big to be a CPMX2077 mod list".into()));
        }
        let list = modpacks::parse_modlist(&std::fs::read(&path)?)?;
        with_db(&app, |db| modpacks::import(db, game_id, &list))
    })
    .await
}

// ---- dependencies --------------------------------------------------------------

#[derive(Serialize)]
pub struct DependencyView {
    mods: Vec<ModDependencies>,
    /// Why Nexus requirements may be missing or old, if they are.
    note: Option<String>,
}

/// What each installed mod needs. Nexus requirements are cached for a day;
/// `refresh` asks Nexus again for all of them.
#[tauri::command]
pub async fn mod_dependencies(app: AppHandle, game_id: i64, refresh: bool) -> Result<DependencyView> {
    blocking(move || {
        let staging = paths::staging_dir()?;
        let (mods, game_dir, mut cached, stale) = with_db(&app, |db| {
            let mods = db.mods(game_id)?;
            // Index mods the compatibility check hasn't seen yet, so their
            // framework needs are known.
            for m in &mods {
                if db.index_version(m.id)? != Some(analysis::SCANNER_VERSION) {
                    analysis::index_mod(db, &staging, m.id)?;
                }
            }
            let ids: Vec<i64> = mods.iter().filter_map(|m| m.nexus_mod_id).collect();
            let (cached, stale) = dependencies::cached_requirements(db, &ids)?;
            let stale = if refresh { ids } else { stale };
            Ok((mods, PathBuf::from(db.game(game_id)?.path), cached, stale))
        })?;
        let mut note = None;
        if !stale.is_empty() {
            match nexus_client().and_then(|c| c.requirements(&stale)) {
                Ok(fresh) => with_db(&app, |db| {
                    let answered: BTreeSet<i64> = fresh.iter().map(|(id, _)| *id).collect();
                    for (id, list) in &fresh {
                        dependencies::store_requirements(db, *id, list)?;
                        cached.insert(*id, list.clone());
                    }
                    // Mods Nexus no longer has: remember there's nothing to list.
                    for id in stale.iter().filter(|i| !answered.contains(i)) {
                        dependencies::store_requirements(db, *id, &[])?;
                    }
                    Ok(())
                })?,
                Err(e) => note = Some(format!("Couldn't ask Nexus what mods need ({e}); showing what was saved before.")),
            }
        }
        let detected = with_db(&app, |db| dependencies::detected_frameworks(db, &mods))?;
        let has = dependencies::game_has(&game_dir);
        Ok(DependencyView { mods: dependencies::resolve(&mods, &cached, &detected, &has), note })
    })
    .await
}

/// The enabled mods that need one of `mod_ids`, to warn before uninstalling.
/// Uses what is on disk and the saved Nexus requirements: no network.
#[tauri::command]
pub async fn needed_by(app: AppHandle, game_id: i64, mod_ids: Vec<i64>) -> Result<Vec<String>> {
    blocking(move || {
        let staging = paths::staging_dir()?;
        with_db(&app, |db| {
            let mods = db.mods(game_id)?;
            for m in &mods {
                if db.index_version(m.id)? != Some(analysis::SCANNER_VERSION) {
                    analysis::index_mod(db, &staging, m.id)?;
                }
            }
            let ids: Vec<i64> = mods.iter().filter_map(|m| m.nexus_mod_id).collect();
            let (requirements, _) = dependencies::cached_requirements(db, &ids)?;
            let detected = dependencies::detected_frameworks(db, &mods)?;
            let has = dependencies::game_has(&PathBuf::from(db.game(game_id)?.path));
            let resolved = dependencies::resolve(&mods, &requirements, &detected, &has);
            Ok(dependencies::needed_by(&mods, &resolved, &mod_ids))
        })
    })
    .await
}

/// Whether the user has each Nexus mod a mod page lists as a requirement.
#[tauri::command]
pub async fn requirement_states(app: AppHandle, game_id: i64, nexus_ids: Vec<i64>) -> Result<RequirementStates> {
    blocking(move || {
        let (mods, game_dir) = with_db(&app, |db| Ok((db.mods(game_id)?, PathBuf::from(db.game(game_id)?.path))))?;
        let has = dependencies::game_has(&game_dir);
        Ok(RequirementStates {
            mods: dependencies::requirement_states(&mods, &has, &nexus_ids),
            phantom_liberty: has.phantom_liberty,
        })
    })
    .await
}

#[derive(Serialize)]
pub struct RequirementStates {
    mods: Vec<dependencies::RequirementState>,
    phantom_liberty: bool,
}
