//! Core logic for the CP2077 Linux mod manager: game detection, mod database,
//! safe archive installation and the Nexus Mods API client. The Tauri app is a
//! thin shell over this crate so everything here is testable without a GUI.

pub mod activity;
pub mod analysis;
pub mod app_update;
pub mod archive;
pub mod cleanup;
pub mod crash;
pub mod crash_reports;
pub mod db;
pub mod dependencies;
pub mod desktop;
pub mod downloads;
pub mod error;
pub mod figure;
pub mod file_tree;
pub mod fomod;
pub mod game;
pub mod game_versions;
pub mod hash;
pub mod hdr;
pub mod hidraw;
pub mod inkicon;
pub mod install;
pub mod known_issues;
pub mod launch_explain;
pub mod linux_setup;
pub mod load_order;
pub mod mcp;
pub mod modpacks;
pub mod nexus;
pub mod nexus_browse;
pub mod nexus_cache;
pub mod nexus_markup;
pub mod optiscaler;
pub mod patch_notes;
pub mod paths;
pub mod profiles;
pub mod radioext;
pub mod reshade;
pub mod secrets;
pub mod sources;
pub mod sso;
pub mod startup;
pub mod tag_set;
#[cfg(test)]
mod testutil;
pub mod thumbnails;
pub mod ultraplus;
pub mod untracked;
pub mod updates;
pub mod vdf;
pub mod winsys;
pub mod wolvenkit;

pub use error::{Error, Result};

/// Steam app id of Cyberpunk 2077.
pub const STEAM_APP_ID: &str = "1091500";
/// Nexus Mods game domain.
pub const NEXUS_GAME_DOMAIN: &str = "cyberpunk2077";
pub const APP_NAME: &str = "cp2077-modmanager";
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
