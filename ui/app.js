// UI for the mod manager. All data from Nexus, GitHub and other sources is
// untrusted, so nothing is ever inserted as HTML: elements are built with
// textContent only.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const dialog = window.__TAURI__.dialog;

const $ = (sel) => document.querySelector(sel);
let games = [];
let currentGame = null;
let nexusUser = null;

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) e.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

// Script errors go to the debug terminal's log, at most a few a second.
let uiErrors = 0;
window.reportUiError = (message) => {
  if (uiErrors >= 20) return;
  uiErrors++;
  setTimeout(() => uiErrors--, 1000);
  invoke("log_ui_error", { message: String(message) }).catch(() => {});
};
window.addEventListener("error", (e) => window.reportUiError(e.error?.stack || e.message));
window.addEventListener("unhandledrejection", (e) => window.reportUiError(e.reason?.stack || e.reason));

let toastTimer;
function toast(msg, isError = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = isError ? "error" : "";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), isError ? 9000 : 4500);
}

async function busy(button, fn) {
  if (button) button.disabled = true;
  try { return await fn(); }
  catch (e) { toast(String(e), true); }
  finally { if (button) button.disabled = false; }
}

// Row selection for a table, separate from per-row actions. Each row box
// carries the ids it stands for (a folder row stands for all its versions);
// shift-click sets every box between the last one clicked and this one; the
// header box covers every shown row. Hidden rows drop out of the selection.
function rowSelection(body, head, onChange) {
  const sel = { ids: new Set(), shown: [] };
  let last = null;
  const idsOf = (b) => b.dataset.ids.split(",").map(Number);
  const boxes = () => [...body.querySelectorAll("input.pick")];
  sel.sync = () => {
    for (const b of boxes()) {
      const n = idsOf(b).filter((x) => sel.ids.has(x)).length;
      b.checked = n > 0 && n === idsOf(b).length;
      b.indeterminate = n > 0 && !b.checked;
    }
    head.checked = sel.shown.length > 0 && sel.ids.size === sel.shown.length;
    head.indeterminate = sel.ids.size > 0 && !head.checked;
    onChange();
  };
  sel.box = (ids, label) => {
    const b = el("input", { type: "checkbox", class: "pick", "data-ids": ids.join(","), "aria-label": `Select ${label}` });
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      const all = boxes();
      const [i, j] = [all.indexOf(last), all.indexOf(b)];
      const span = e.shiftKey && i >= 0 ? all.slice(Math.min(i, j), Math.max(i, j) + 1) : [b];
      for (const x of span.flatMap(idsOf)) if (b.checked) sel.ids.add(x); else sel.ids.delete(x);
      last = b;
      sel.sync();
    });
    return b;
  };
  // Call after each render with the ids of every shown row.
  sel.render = (ids) => {
    sel.shown = ids;
    const keep = new Set(ids);
    for (const x of [...sel.ids]) if (!keep.has(x)) sel.ids.delete(x);
    last = null;
    sel.sync();
  };
  sel.clear = () => { sel.ids.clear(); sel.sync(); };
  head.addEventListener("change", () => {
    sel.ids = new Set(head.checked ? sel.shown : []);
    sel.sync();
  });
  return sel;
}

// "a, b, c and 4 more" for confirmations.
function nameList(names, max = 12) {
  return names.length > max ? `${names.slice(0, max).join("\n")}\n… and ${names.length - max} more` : names.join("\n");
}

// Per-viewer conveniences (sort order, last source). Storage may be missing.
function loadPref(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function savePref(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not kept */ }
}

function fmtSize(n) {
  if (!n) return "—";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

// ---- tabs ---------------------------------------------------------------
// Installed mods has sections (mod list, ReShade, OptiScaler, radio stations, Ultra+,
// patch notes) and Get mods holds Modpacks, each a collapsible submenu in
// the sidebar.
let modsSub = "list";
const MODS_TITLES = { list: "Installed mods", reshade: "ReShade", optiscaler: "OptiScaler FSR4.1.1 Lite", radio: "RadioEXT", ultraplus: "Ultra+ recommendations", patchnotes: "Patch-note cross-reference" };
document.querySelectorAll("nav button[data-tab]").forEach((b) =>
  b.addEventListener("click", () => showTab(b.dataset.tab, b.dataset.sub)));
const navOpen = loadPref("navOpen", { mods: true, nexus: true });
document.querySelectorAll("nav .nav-caret").forEach((c) => {
  const set = (open) => {
    navOpen[c.dataset.group] = open;
    c.setAttribute("aria-expanded", String(open));
    c.textContent = open ? "▾" : "▸";
    $(`#nav-sub-${c.dataset.group}`).classList.toggle("hidden", !open);
  };
  set(navOpen[c.dataset.group] !== false);
  c.addEventListener("click", () => { set(!navOpen[c.dataset.group]); savePref("navOpen", navOpen); });
});

function showModsSub(sub) {
  modsSub = MODS_TITLES[sub] ? sub : "list";
  $("#mods-title").textContent = MODS_TITLES[modsSub];
  document.querySelectorAll("#tab-mods .mods-sub").forEach((x) => x.classList.toggle("hidden", x.dataset.sub !== modsSub));
  if (modsSub === "patchnotes") loadPatchNotes().catch((e) => toast(String(e), true));
  window.netPanelSync?.();
}

// A section's menu entry shows once its card has something to show.
function syncModsSubs() {
  const shown = { reshade: mods.length > 0, optiscaler: !!currentGame, radio: !!currentGame, ultraplus: !$("#ultraplus").classList.contains("hidden"), patchnotes: mods.length > 0 };
  for (const [sub, on] of Object.entries(shown)) $(`#nav-sub-mods [data-sub="${sub}"]`).classList.toggle("hidden", !on);
  $("#tab-mods .ultraplus-none").classList.toggle("hidden", shown.ultraplus);
}
new MutationObserver(syncModsSubs).observe($("#ultraplus"), { attributes: true, attributeFilter: ["class"] });

function showTab(name, sub) {
  if (name === "mods") showModsSub(sub || "list");
  document.querySelectorAll("nav button[data-tab]").forEach((b) => b.classList.toggle("active",
    b.dataset.tab === name && !b.classList.contains("nav-parent") && (name !== "mods" || b.dataset.sub === modsSub)));
  document.querySelectorAll("nav .nav-group").forEach((g) => g.classList.toggle("active", g.dataset.tabs.split(" ").includes(name)));
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === `tab-${name}`));
  if (name === "downloads") busy(null, loadDownloads);
  if (name === "nexus") busy(null, () => selectSource(currentSource));
  if (name === "modpacks") busy(null, loadModpacks);
  if (name === "settings") refreshCacheInfo().catch(() => {});
  window.netPanelSync?.();
}

// ---- game ---------------------------------------------------------------
const gameVersionOf = (g) => g.install.exe_product_version || g.install.exe_file_version || "";

// The install list lives in Settings › Game installs; the sidebar shows a
// picker only when there is more than one, and the way to add one while
// none is found.
// Said once, when a detected install's game version changed.
function showGameUpdates(list) {
  for (const { update: u, install } of list) {
    if (!u) continue;
    const version = u.to || "a new build";
    const lines = [`${install.path}\nGame updated${u.from && u.from !== u.to ? ` from ${u.from}` : ""} to ${version}.`];
    if (u.moved.length) lines.push(`Moved out of the game folder, built for the old version (rebuilt at the next launch):\n${u.moved.join("\n")}\nNow in ${u.moved_to}`);
    if (u.errors.length) lines.push(`Not moved:\n${u.errors.join("\n")}`);
    if (u.frameworks.length) lines.push(`${u.frameworks.join(", ")}: need a release made for ${version}. Run Check for updates under Installed mods before starting the game, or switch mods off with Enabled.`);
    dialog.message(lines.join("\n\n"), { title: "Game updated", kind: "warning" });
  }
}

async function detect() {
  games = await invoke("detect_games");
  showGameUpdates(games);
  $("#game-select").replaceChildren(...games.map((g) =>
    el("option", { value: g.id }, `${g.install.store.toUpperCase()} · ${g.install.path}`)));
  $("#game-select-side").replaceChildren(...games.map((g) =>
    el("option", { value: g.id, title: g.install.path }, [g.install.store.toUpperCase(), gameVersionOf(g)].filter(Boolean).join(" · "))));
  $("#game-select-side").classList.toggle("hidden", games.length < 2);
  $("#game-none").classList.toggle("hidden", games.length > 0);
  $("#game-none-actions").classList.toggle("hidden", games.length > 0);
  if (!games.length) {
    $("#game-none").textContent = "No Cyberpunk 2077 install found. Add path… and select the folder that contains bin/x64/Cyberpunk2077.exe.";
    $("#game-info").textContent = "No Cyberpunk 2077 install found.";
    currentGame = null;
  } else {
    selectGame(currentGame?.id ?? games[0].id);
  }
}

function selectGame(id) {
  if (currentGame?.id !== Number(id)) { ribbonPick = null; gameVersions = []; profiles = []; profilePick = null; }
  currentGame = games.find((g) => g.id === Number(id)) || games[0];
  $("#game-select").value = currentGame.id;
  $("#game-select-side").value = currentGame.id;
  renderGame();
  loadMods();
}

// Framework list and launch option warnings change as mods go in and out,
// so they're re-read after every change rather than only at startup.
async function refreshGame() {
  if (!currentGame) return;
  const id = currentGame.id;
  games = await invoke("detect_games");
  showGameUpdates(games);
  const g = games.find((x) => x.id === id);
  if (!g || currentGame?.id !== id) return;
  currentGame = g;
  renderGame(false);
  await loadSetup(true);
}

// `note`: what to do with text that isn't a launch option (a shell command).
function copyLaunchOption(line, note = null) {
  return el("button", {
    title: note ? line : "Paste it in Steam: Cyberpunk 2077 › Properties › General › Launch options",
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(line);
        toast(note || "Copied. In Steam, open Cyberpunk 2077 › Properties › Launch options and paste it.");
      } catch {
        toast(note ? `Copy this:\n${line}` : `Copy this into Steam's launch options for Cyberpunk 2077:\n${line}`, true);
      }
    },
  }, "Copy");
}

function renderGame(withSetup = true) {
  const g = currentGame.install;
  $("#game-info").replaceChildren(...[
    el("div", {}, "Version: ", el("b", {}, g.exe_product_version || g.exe_file_version || "unknown")),
    g.build_id ? el("div", {}, "Steam build: ", el("span", { class: "mono" }, g.build_id)) : null,
    el("div", { class: "mono" }, "Folder: " + g.path),
    g.proton_prefix ? el("div", { class: "mono" }, "Prefix: " + g.proton_prefix) : null,
  ].filter(Boolean));
  renderWarnings();
  $("#frameworks").replaceChildren(...g.frameworks.map((f) =>
    el("li", { class: f.installed ? "on" : "", "data-id": f.id }, f.name)));
  $("#side-frameworks").classList.toggle("hidden", !coreMissing().length);
  renderRedmod();
  loadRedmod();
  renderChecklist();
  if (withSetup) loadSetup().catch(() => {});
}

// ---- REDmod switch (Game panel, next to REDmod) ------------------------------
// Replaces the REDprelauncher's Enable mods setting, which only adds -modded
// to the game's arguments. The app writes -modded into Steam's launch options
// (with --launcher-skip, so the REDprelauncher window is not shown).
let redmodState = null; // { game, ...state } of the last read

async function loadRedmod() {
  if (!currentGame) return;
  const id = currentGame.id;
  const r = await invoke("redmod_state", { gameId: id }).catch(() => null);
  if (currentGame?.id !== id) return;
  redmodState = r && { ...r, game: id };
  renderRedmod();
}

function renderRedmod() {
  const li = $("#frameworks li[data-id=redmod]");
  if (!li) return;
  li.querySelector(".redmod-switch")?.remove();
  const r = redmodState;
  if (!r || r.game !== currentGame.id) return;
  const count = `${r.mods} REDmod mod${r.mods === 1 ? "" : "s"} in mods/`;
  const sw = el("input", { type: "checkbox", class: "switch", "aria-label": "REDmod mods" });
  sw.checked = r.enabled;
  sw.disabled = !r.steam;
  const title = !r.steam
    ? `Launch options are written for Steam only. Add ${r.copy} to the game arguments in your launcher. ${count}.`
    : `${r.enabled ? "Enabled: -modded is in Steam's launch options" : "Disabled: no -modded in Steam's launch options"}. ${count}. `
      + "Click to switch. Requires Steam closed. Also sets --launcher-skip (no REDprelauncher window).";
  sw.addEventListener("change", () => {
    busy(sw, async () => {
      toast(await invoke("set_redmod", { gameId: currentGame.id, on: sw.checked }));
      await refreshGame();
    }).finally(loadRedmod);
  });
  li.append(el("label", { class: "redmod-switch", title }, sw,
    el("span", { class: "muted small" }, r.steam ? (r.enabled ? "enabled" : "disabled") : "not Steam")));
}

// ---- Linux setup (runtime, DLL overrides, -modded, folder spellings) -----
// Problems that need something changed outside the mod files are fixed by
// the app after one confirmation, and each fix can be undone.
let setupChecks = [];
let setupRunning = null; // { steam, game } from just before those checks
let setupSeen = null; // problem ids already shown for this game, this session
let setupGameId = null;

function renderWarnings() {
  const items = setupChecks.map(setupItem);
  items.push(...currentGame.install.warnings.map(warningItem));
  $("#game-warnings").replaceChildren(...items);
  // The heading stands over the install picker or the setup items, if any.
  $("#game-panel > h2").classList.toggle("hidden", !items.length && games.length === 1);
  renderChecklist();
  // The OptiScaler page shows its launch-option checks inline.
  if (!$("#optiscaler").classList.contains("hidden")) loadOptiScaler().catch(() => {});
  // Netrunner's summary lists the same problems.
  if (lastDiag && window.netPanelIsOpen?.()) renderProblems(lastDiag.analysis, lastDiag.crash);
}

function setupItem(c) {
  const ok = c.state === "ok";
  const buttons = [];
  if (c.fix) buttons.push(el("button", { class: "primary", title: c.fix.blocked || "", onclick: (e) => runSetup(e.target, c, "fix", "setup_fix") }, c.fix.label));
  if (c.alt) buttons.push(el("button", { title: c.alt.blocked || "", onclick: (e) => runSetup(e.target, c, "alt", "setup_fix", c.alt_id) }, c.alt.label));
  if (c.copy) buttons.push(copyLaunchOption(c.copy, c.copy_note));
  if (c.undo) buttons.push(el("button", { onclick: (e) => runSetup(e.target, c, "undo", "setup_undo") }, c.undo.label));
  return el("li", { class: ok ? "ok" : "" },
    el("b", {}, ok ? `✓ ${c.title}` : c.title), " ",
    ok && !c.undo ? null : c.detail,
    c.fix?.blocked ? el("div", { class: "muted" }, c.fix.blocked) : null,
    buttons.length ? el("div", { class: "row" }, ...buttons) : null);
}

// `kind`: which of the check's actions ("fix", "alt" or "undo").
async function runSetup(button, c, kind, command, id = c.id) {
  if (c[kind].blocked) {
    // As old as the last check: Steam or the game may have closed since.
    const now = await busy(button, () => invoke("setup_checks", { gameId: currentGame.id }));
    if (!now) return;
    c = now.find((x) => x.id === c.id);
    if (!c?.[kind]) return loadSetup();
    if (c[kind].blocked) return toast(c[kind].blocked, true);
  }
  const action = c[kind];
  const go = await dialog.ask(action.confirm, { title: c.title, kind: "warning" });
  if (!go) return;
  await busy(button, async () => {
    if (c.id === "vc-runtime" && command === "setup_fix") toast("Installing the Visual C++ runtime. This can take a few minutes…");
    if (c.id === "d3dcompiler" && command === "setup_fix") toast("Installing d3dcompiler_47. This can take a few minutes…");
    toast(await invoke(command, { gameId: currentGame.id, id }));
  });
  await loadSetup();
}

const openProblems = (checks) => checks.filter((c) => c.state === "problem" && c.fix && c.id !== "input-loader-stale");

// Re-read the checks and redraw what shows them.
async function readSetup() {
  if (!currentGame) return null;
  const id = currentGame.id;
  // Asked first: a change during the checks then shows as a difference later.
  const running = await invoke("running_state");
  const checks = await invoke("setup_checks", { gameId: id });
  if (currentGame?.id !== id) return null;
  setupRunning = running;
  setupChecks = checks;
  renderWarnings();
  window.loadLaunchExplain?.(); // a fix may have changed the launch options
  return checks;
}

async function loadSetup(offer = false) {
  const id = currentGame?.id;
  const checks = await readSetup();
  if (!checks) return;
  const problems = openProblems(checks);
  if (setupGameId !== id || !setupSeen) {
    setupGameId = id;
    setupSeen = new Set(problems.map((c) => c.id));
    return;
  }
  const fresh = problems.filter((c) => !setupSeen.has(c.id));
  // Mid-queue the offer waits until the queue finishes (finishItem).
  if (offer && fresh.length && queueBusy()) return;
  fresh.forEach((c) => setupSeen.add(c.id));
  if (offer && fresh.length) await offerSetup(fresh);
}

// Steam and the game block some buttons while they run, and quitting either
// sends the app no signal: compare on return to the window, and every few
// seconds while something shown is blocked. `readSetup`, not `loadSetup`, so
// a fix not yet offered after an install is still offered.
let rechecking = false;
async function recheckRunning() {
  if (rechecking || !currentGame || !setupRunning || document.hidden) return;
  rechecking = true;
  try {
    const now = await invoke("running_state");
    if (now.steam === setupRunning.steam && now.game === setupRunning.game) return;
    if (await readSetup()) await loadRedmod();
  } finally {
    rechecking = false;
  }
}
window.addEventListener("focus", () => recheckRunning().catch(() => {}));
setInterval(() => {
  if (setupChecks.some((c) => c.fix?.blocked || c.alt?.blocked || c.undo?.blocked)) recheckRunning().catch(() => {});
}, 3000);

// The checklist's Fix now. Re-read first: a block shown may be out of date.
async function fixNow() {
  const open = openProblems(await invoke("setup_checks", { gameId: currentGame.id }));
  if (!open.length) return loadSetup();
  await offerSetup(open);
}

// After a mod goes in, set up what it needs in one go.
async function offerSetup(list) {
  const ready = list.filter((c) => !c.fix.blocked);
  const lines = list.map((c) => `• ${c.title}: ${c.detail}${c.fix.blocked ? `\n  (Not yet: ${c.fix.blocked})` : ""}`);
  const ask = `The mods you installed need this set up on Linux:\n\n${lines.join("\n\n")}\n\n`
    + (ready.length ? `Fix ${ready.length > 1 ? "these" : "it"} now? Each one can be undone from the game panel.` : "Use the buttons in the game panel once that's done.");
  if (!ready.length) return dialog.message(ask, { title: "Linux setup", kind: "info" });
  if (!(await dialog.ask(ask, { title: "Linux setup", kind: "warning" }))) return;
  for (const c of ready) {
    if (c.id === "vc-runtime") toast("Installing the Visual C++ runtime. This can take a few minutes…");
    if (c.id === "d3dcompiler") toast("Installing d3dcompiler_47. This can take a few minutes…");
    try { toast(await invoke("setup_fix", { gameId: currentGame.id, id: c.id })); }
    catch (e) { toast(String(e), true); }
  }
  await loadSetup();
}

for (const id of ["#game-select", "#game-select-side"]) $(id).addEventListener("change", (e) => selectGame(e.target.value));
for (const id of ["#rescan", "#side-rescan"]) $(id).addEventListener("click", (e) => busy(e.target, detect));
for (const id of ["#add-path", "#side-add-path"]) $(id).addEventListener("click", (e) => busy(e.target, async () => {
  const path = await dialog.open({ directory: true, title: "Select the Cyberpunk 2077 folder" });
  if (!path) return;
  const g = await invoke("add_game_path", { path });
  await detect();
  selectGame(g.id);
}));
$("#side-frameworks").addEventListener("click", (e) => busy(e.target, () => installFrameworks()));

// The core frameworks from GitHub (REDmod ships with the game) not in the game folder.
const CORE_FRAMEWORKS = ["cet", "red4ext", "redscript", "archivexl", "tweakxl", "codeware"];
function coreMissing() {
  return currentGame ? currentGame.install.frameworks.filter((f) => CORE_FRAMEWORKS.includes(f.id) && !f.installed) : [];
}

// ---- first setup checklist (Installed mods) --------------------------------
// The first-run steps with their buttons, ticked as each is done, until all
// are done or the user hides it.
function renderChecklist() {
  const box = $("#setup-checklist");
  if (!currentGame) { box.classList.add("hidden"); return; }
  const fw = coreMissing();
  const setupOpen = openProblems(setupChecks);
  const steps = [
    { done: !fw.length, title: "Core frameworks",
      detail: fw.length ? `Missing: ${fw.map((f) => f.name).join(", ")}. Most mods require some of them.` : "CET, RED4ext, redscript, ArchiveXL, TweakXL and Codeware are in the game folder.",
      button: fw.length ? el("button", { class: "primary", onclick: (e) => busy(e.target, () => installFrameworks()) }, "Install missing frameworks") : null },
  ];
  if (!/Windows/i.test(navigator.userAgent)) steps.push({ done: !setupOpen.length, title: "Linux setup",
    detail: setupOpen.length ? `Open: ${setupOpen.map((c) => c.title).join(", ")}. Close Steam before Set launch options.` : "No open fixes for the installed frameworks.",
    button: setupOpen.length ? el("button", { onclick: (e) => busy(e.target, fixNow) }, "Fix now") : null });
  steps.push({ done: !!nexusUser, title: "Nexus account",
    detail: nexusUser ? `Connected: ${nexusUser.name} (${nexusUser.is_premium ? "Premium" : "Free"}).` : "Required to download from Nexus. API key from nexusmods.com › Site preferences › API Keys.",
    button: nexusUser ? null : el("button", { onclick: () => { showTab("nexus"); selectSource("nexus").catch(() => {}); } }, "Connect in Get mods") });
  const left = steps.filter((x) => !x.done).length;
  box.classList.toggle("hidden", !left || loadPref("checklistHidden", false) === true);
  box.replaceChildren(
    el("div", { class: "row" }, el("b", {}, "First setup"), el("span", { class: "muted small" }, `${steps.length - left} of ${steps.length} done`),
      el("span", { class: "spacer" }),
      el("button", { class: "link", title: "Hide the checklist; the same buttons stay in the Game panel and Get mods",
        onclick: () => { savePref("checklistHidden", true); box.classList.add("hidden"); } }, "Hide")),
    el("ol", { class: "checklist" }, ...steps.map((x) => el("li", { class: x.done ? "done" : "" },
      el("span", { class: "check-mark", "aria-hidden": "true" }, x.done ? "✓" : "○"),
      el("div", {}, el("b", {}, x.title), el("div", { class: "muted small" }, x.detail)),
      x.button))));
}

// ---- mods ---------------------------------------------------------------
let mods = [];
let updatesByMod = new Map(); // installed mod id -> update from check_updates
// The user's own tags and which installed mod has which (modpacks.js):
// { tags: [{ name, color }], mods: { modId: [tag names] } }.
let modTags = { tags: [], mods: {}, groups: [], suggest: true, suggestions: {} };
let modSort = loadPref("modSort", { key: "name", dir: 1 });
const NO_CATEGORY = "__none__";

function sourceLabel(m) {
  if (m.source === "nexus" && m.nexus_mod_id) return `Nexus #${m.nexus_mod_id}`;
  if (m.source === "reshade") return "reshade.me";
  if (m.source === "optiscaler") return `GitHub ${m.source_ref || "optiscaler/OptiScaler"}`;
  if (m.source === "radioext") return "Radio station";
  if (m.source === "adopted") return "Adopted";
  const info = sourceInfos.find((s) => s.id === m.source);
  if (info) return m.source_ref ? `${info.label} ${m.source_ref}` : info.label;
  return "Local";
}

// Logos for the source tiles and source badges.
const SOURCE_LOGOS = { nexus: "img/nexusmods.png", github: "img/github.svg", local: "img/local.svg" };

// The logo next to sourceLabel(m), if that source has one.
function sourceLogo(m) {
  if (m.source === "optiscaler") return SOURCE_LOGOS.github;
  if (sourceLabel(m) === "Local") return SOURCE_LOGOS.local;
  return SOURCE_LOGOS[m.source] || null;
}

function sourceBadge(m) {
  const logo = sourceLogo(m);
  return el("span", { class: "badge source-badge" },
    logo ? el("img", { src: logo, alt: "" }) : null, el("span", {}, sourceLabel(m)));
}

const SORT_KEYS = {
  name: (m) => m.name,
  // Your first tag, then Nexus' category.
  category: (m) => modTags.mods[m.id]?.[0] || m.category || "",
  version: (m) => m.version || "",
  source: (m) => sourceLabel(m),
  installed: (m) => m.installed_at || "",
};

function sortMods(list) {
  const key = SORT_KEYS[modSort.key] || SORT_KEYS.name;
  const cmp = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  return [...list].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    // Mods without a value stay at the bottom either way.
    if (!x !== !y) return x ? -1 : 1;
    return modSort.dir * cmp(x, y) || cmp(a.name, b.name);
  });
}

async function loadMods() {
  if (!currentGame) return;
  mods = await invoke("list_mods", { gameId: currentGame.id });
  // Uninstalled mods leave the update list and the Update all count.
  const ids = new Set(mods.map((m) => m.id));
  let pruned = false;
  for (const id of [...updatesByMod.keys()]) if (!ids.has(id)) pruned = updatesByMod.delete(id) || pruned;
  if (pruned) updatesChanged();
  // Tags and dependencies (modpacks.js).
  await loadModExtras().catch((e) => toast(String(e), true));
  await loadVersionRibbon().catch(() => {});
  renderMods();
  loadThumbs().catch(() => {});
  showLoadout().catch(() => {});
  loadProfiles().catch((e) => toast(String(e), true));
  loadUltraPlus().catch(() => {});
  loadPatchNotes().catch(() => {});
  loadReShade().catch(() => {});
  loadOptiScaler().catch(() => {});
  loadRadio().catch(() => {});
  loadUntracked().catch((e) => toast(String(e), true));
  refreshGame().catch(() => {});
}

// ---- mods not installed by CPMX2077 ----------------------------------------
let untracked = [];

async function loadUntracked() {
  if (!currentGame) return;
  untracked = await invoke("untracked_mods", { gameId: currentGame.id });
  renderUntracked();
}

function renderUntracked() {
  $("#untracked").classList.toggle("hidden", !untracked.length);
  $("#untracked-count").textContent = `(${untracked.length})`;
  $("#untracked-body").replaceChildren(...untracked.map((u) => el("tr", {},
    el("td", {}, el("b", {}, u.name)),
    el("td", {}, el("span", { class: "badge" }, UNTRACKED_KIND[u.kind] || u.kind)),
    el("td", { class: "mono small" }, u.key),
    el("td", {}, u.files.length),
    el("td", {}, fmtSize(u.size)),
    el("td", { class: "date" }, fmtDate(u.modified)),
    el("td", { class: "actions" },
      el("button", { title: "Open the folder that holds it",
        onclick: (e) => busy(e.target, () => invoke("open_game_folder", { gameId: currentGame.id, path: u.files.includes(u.key) ? u.key.split("/").slice(0, -1).join("/") : u.key })) }, "Open folder"), " ",
      el("button", { title: "Record its files and keep a stored copy, so Enabled, Verify and Uninstall work on it. The game folder is not changed",
        onclick: (e) => busy(e.target, () => adopt([u])) }, "Adopt")))));
}

const UNTRACKED_KIND = { archive: "Archive", redmod: "REDmod", cet: "CET", red4ext: "RED4ext plugin", redscript: "Redscript", tweak: "TweakXL" };

async function adopt(list) {
  if (!list.length) return;
  try {
    const ids = await invoke("adopt_mods", { gameId: currentGame.id, keys: list.map((u) => u.key) });
    toast(`Adopted ${plural(ids.length, "mod")}`);
  } finally {
    await loadMods();
  }
}

$("#untracked-adopt-all").addEventListener("click", (e) => busy(e.target, async () => {
  const ok = await dialog.ask(`Adopt ${plural(untracked.length, "mod")} found in the game folder?\n\n${nameList(untracked.map((u) => u.name))}\n\n`
    + "CPMX2077 records their files and keeps a stored copy of each, so Enabled, Verify and Uninstall work on them. The game folder is not changed.",
  { title: "Adopt mods", okLabel: "Adopt", cancelLabel: "Cancel" });
  if (ok) await adopt(untracked);
}));

invoke("stored_copies_dir").then((p) => { $("#stored-copy-path").textContent = p; }).catch(() => {});
invoke("removed_files_dir").then((p) => { $("#removed-files-path").textContent = p; }).catch(() => {});

function renderMods() {
  const sel = $("#mods-category");
  const keep = sel.value;
  const cats = [...new Set(mods.map((m) => m.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const own = modTags.tags;
  sel.replaceChildren(el("option", { value: "" }, "All tags and categories"),
    ...(own.length ? tagOptions(own, { prefix: "tag:", ownLabel: "Your tags", extra: [el("option", { value: `tag:${NO_CATEGORY}` }, "No tags")] }) : []),
    el("optgroup", { label: "Nexus categories" },
      ...cats.map((c) => el("option", { value: c }, c)),
      cats.length && mods.some((m) => !m.category) ? el("option", { value: NO_CATEGORY }, "No category") : null));
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : "";
  const f = sel.value;
  const tagsOf = (m) => modTags.mods[m.id] || [];
  const q = $("#mods-filter").value.trim().toLowerCase();
  const named = (m) => !q || m.name.toLowerCase().includes(q) || (m.archive_name || "").toLowerCase().includes(q);
  const shown = missingFirst(sortMods(mods.filter((m) => named(m) && (!f
    || (f.startsWith("tag:") ? (f === `tag:${NO_CATEGORY}` ? !tagsOf(m).length : tagsOf(m).includes(f.slice(4)))
      : f === NO_CATEGORY ? !m.category : m.category === f)) && ribbonFilter(m))));
  document.querySelectorAll("#tab-mods th.sortable").forEach((th) => {
    th.classList.toggle("asc", th.dataset.sort === modSort.key && modSort.dir > 0);
    th.classList.toggle("desc", th.dataset.sort === modSort.key && modSort.dir < 0);
  });
  $("#mods-empty").classList.toggle("hidden", mods.length > 0);
  $("#mods-none-shown").classList.toggle("hidden", !mods.length || shown.length > 0);
  renderBulkTags();
  syncModsSubs();
  $("#mods-body").replaceChildren(...deficitRows(), ...shown.flatMap((m) => [modRow(m), ...dependencyRows(m)]));
  modSel.render(shown.map((m) => m.id));
  renderModsCanvas(shown);
  window.netDecorate?.();
}

// The mod's page in Get mods (Nexus or another source); none for manual installs.
function modPageButton(m) {
  const nexus = m.source === "nexus" && m.nexus_mod_id;
  if (!nexus && !(m.source_ref && sourceInfos.some((s) => s.id === m.source))) return null;
  return el("button", {
    class: "mod-page",
    title: "Open this mod's page in Get mods: description, files and requirements",
    onclick: (e) => busy(e.target, async () => {
      await selectSource(nexus ? "nexus" : m.source, false);
      showTab("nexus");
      if (nexus) await showMod(m.nexus_mod_id);
      else await showSourceDetails(m.source, m.source_ref);
    }),
  }, "Mod page");
}

// The game was patched since the mod went in: red when an update or the
// patch-note cross-reference names the mod, plain otherwise.
function staleBadge(m, up) {
  const age = patchAges.get(m.id);
  const flagged = up || (age && (age.patches_since.length || age.notes.length));
  return el("div", { class: `badge${flagged ? " bad" : ""}`,
    title: `Installed on build ${m.game_build_id}; the game is now build ${currentGame.install.build_id}. `
      + (flagged ? "An update or the patch-note cross-reference names this mod." : "No update; last update after every installed game patch.") },
  "game updated since");
}

function modRow(m) {
  const stale = m.game_build_id && currentGame.install.build_id && m.game_build_id !== currentGame.install.build_id;
  const on = m.status === "installed";
  const up = updatesByMod.get(m.id);
  const sw = el("input", { type: "checkbox", class: "switch", "aria-label": `${m.name} enabled`,
    title: on ? "Enabled: files are in the game folder. Click to disable: files are removed from the game, the stored copy is kept, game files it replaced are restored, its settings files stay"
      : "Disabled: files are removed from the game folder; the stored copy is kept in CPMX2077's storage. Click to enable: files go back from the stored copy" });
  sw.checked = on;
  sw.addEventListener("change", () => busy(sw, () => setEnabled(m, sw.checked)).finally(loadMods));
  return el("tr", { class: on ? "" : "off", "data-mod-id": m.id },
    el("td", {}, modSel.box([m.id], m.name)),
    el("td", { class: "thumb-col" }, modThumb(m)),
    el("td", {}, el("b", {}, m.name), on ? null : el("span", { class: "badge" }, "disabled"),
      el("div", { class: "muted mono" }, m.archive_name)),
    el("td", {}, tagEditor(m), m.category
      ? el("div", { class: "muted small nx-cat", title: "Nexus Mods category, from the mod's Nexus page. Tags above are CPMX2077 tags." },
        el("img", { class: "nx-src", src: "img/nexusmods.png", alt: "Nexus Mods category:" }), m.category)
      : null),
    el("td", {}, m.version || "—", up ? el("div", { class: "badge ok" }, `${up.to_stable ? "stable " : ""}${up.latest} available`) : null),
    el("td", {}, sourceBadge(m)),
    el("td", {}, m.file_count),
    el("td", { class: "date", title: m.installed_at ? `${fmtDbTime(m.installed_at)} (${m.installed_at} UTC)` : "" }, fmtDbDate(m.installed_at)),
    el("td", {}, m.game_version || "—",
      stale ? staleBadge(m, up) : null,
      patchBadge(m)),
    el("td", { class: "actions" },
      up ? el("button", {
        class: "update",
        title: up.to_stable ? `${m.version} is a pre-release (a test build). ${up.latest} is the release most mods are built against.` : "",
        onclick: (e) => busy(e.target, () => applyUpdate(up)),
      }, up.to_stable ? `Switch to stable ${up.latest}` : `Update to ${up.latest}`) : null, " ",
      modPageButton(m), " ",
      on ? el("button", { onclick: (e) => busy(e.target, () => verify(m)) }, "Verify")
        : el("button", { title: "Open the folder with this mod's stored copy, the files Enabled puts back",
          onclick: (e) => busy(e.target, () => invoke("open_stored_copy", { modId: m.id })) }, "Open stored copy")),
    el("td", { class: "enabled-col" }, sw),
    el("td", { class: "actions" },
      el("button", { class: "danger", title: "Remove its files and stored copy; restore game files it replaced. A download in Downloads is kept",
        onclick: (e) => busy(e.target, () => uninstall(m)) }, "Uninstall")),
  );
}

// ---- thumbnails -------------------------------------------------------------
// Nexus mod id -> data: URL, or null when the mod page has no picture.
const thumbs = new Map();
let thumbsLoading = false;

function modThumb(m) {
  const src = m.nexus_mod_id && thumbs.get(m.nexus_mod_id);
  if (src) return el("img", { class: "mod-thumb", src, alt: "" });
  return el("div", { class: "mod-thumb noimg",
    title: m.nexus_mod_id ? (thumbs.has(m.nexus_mod_id) ? "No picture on its Nexus page" : "Picture loading") : "No Nexus page: no picture" });
}

// Fetch the pictures not loaded yet (saved on disk after the first time).
async function loadThumbs() {
  const ids = [...new Set(mods.map((m) => m.nexus_mod_id).filter((id) => id && !thumbs.has(id)))];
  if (!ids.length || thumbsLoading) return;
  thumbsLoading = true;
  try {
    const got = await invoke("mod_thumbnails", { nexusIds: ids });
    for (const id of ids) thumbs.set(id, got[id] || null);
  } finally {
    thumbsLoading = false;
  }
  renderMods();
}

document.querySelectorAll("#tab-mods th.sortable").forEach((th) => th.addEventListener("click", () => {
  // Dates start newest first.
  const first = th.dataset.sort === "installed" ? -1 : 1;
  modSort = { key: th.dataset.sort, dir: modSort.key === th.dataset.sort ? -modSort.dir : first };
  savePref("modSort", modSort);
  renderMods();
}));
$("#mods-category").addEventListener("change", renderMods);
$("#mods-filter").addEventListener("input", renderMods);

// ---- selection and bulk actions --------------------------------------------
const modSel = rowSelection($("#mods-body"), $("#mods-select-all"), () => {
  const n = modSel.ids.size;
  $("#mods-bulk").classList.toggle("hidden", !n);
  $("#mods-bulk-count").textContent = `${n} selected`;
  window.netScopeChanged?.();
});
const selectedMods = () => mods.filter((m) => modSel.ids.has(m.id));

// Runs `fn` on each mod in turn; returns the failures as "name: error".
async function eachMod(list, fn) {
  const failed = [];
  for (const m of list) {
    try { await fn(m); } catch (e) { failed.push(`${m.name}: ${e}`); }
  }
  return failed;
}

function bulkReport(done, failed, extra = []) {
  toast([done, ...extra, ...(failed.length ? [`Failed (${failed.length}):`, ...failed.slice(0, 8)] : [])].join("\n"), failed.length > 0);
}

$("#mods-bulk-disable").addEventListener("click", (e) => busy(e.target, async () => {
  const list = selectedMods().filter((m) => m.status === "installed");
  if (!list.length) throw "All selected mods are already disabled";
  const kept = [];
  const failed = await eachMod(list, async (m) => {
    const k = await invoke("disable_mod", { modId: m.id });
    if (k.length) kept.push(`${m.name}: ${k.join(", ")}`);
  });
  bulkReport(`Disabled ${list.length - failed.length} of ${list.length}`, failed,
    kept.length ? ["Left in place because they changed after install:", ...kept.slice(0, 8)] : []);
}).finally(loadMods));

$("#mods-bulk-enable").addEventListener("click", (e) => busy(e.target, async () => {
  const list = selectedMods().filter((m) => m.status !== "installed");
  if (!list.length) throw "All selected mods are already enabled";
  const conflicts = [];
  let deployed = 0;
  const failed = await eachMod(list, async (m) => {
    try {
      deployed += (await invoke("enable_mod", { modId: m.id, overwrite: false })).files_deployed;
    } catch (err) {
      // Choosing which mod wins a file is a per-mod decision: leave it off.
      if (!String(err).startsWith("file conflict:")) throw err;
      conflicts.push(m.name);
    }
  });
  const ok = list.length - failed.length - conflicts.length;
  bulkReport(`Enabled ${ok} of ${list.length}: ${deployed} file${deployed === 1 ? "" : "s"} put back`, failed,
    conflicts.length ? [`Not enabled, files conflict with enabled mods (enable one at a time to choose): ${conflicts.join(", ")}`] : []);
}).finally(loadMods));

$("#mods-bulk-uninstall").addEventListener("click", (e) => busy(e.target, async () => {
  const list = sortMods(selectedMods());
  if (!list.length) return;
  const kept = await keptDownloads(list);
  const withDl = list.filter((m) => kept.get(m.id)).length;
  const ok = await dialog.ask(await neededWarning(list.map((m) => m.id))
    + `Uninstall ${list.length} mod${list.length === 1 ? "" : "s"}?\n\n${nameList(list.map((m) => m.name))}\n\n`
    + "Their files are removed and game files they replaced are restored. Settings, logs and other files made or changed in the game since install are moved to CPMX2077's removed-files folder.\n\n"
    + (withDl ? `Downloads kept for ${withDl} of ${list.length}: Downloads › Install reinstalls them.`
      : "None of their archives are in Downloads: reinstall with Install from archive… or download them again."),
  { title: "Uninstall mods", kind: "warning", okLabel: "Uninstall", cancelLabel: "Cancel" });
  if (!ok) return;
  // Newest install first, so files one mod overrode go back in order.
  const reports = [];
  const failed = await eachMod([...list].sort((a, b) => b.id - a.id), async (m) => reports.push(await invoke("uninstall_mod", { modId: m.id })));
  bulkReport(`Uninstalled ${list.length - failed.length} of ${list.length}`, failed, leftoverLines(reports));
}).finally(loadMods));

$("#mods-bulk-clear").addEventListener("click", () => modSel.clear());

// Add or remove one of the user's tags on every selected mod.
function renderBulkTags() {
  for (const [id, label] of [["#mods-bulk-tag-add", "Add tag…"], ["#mods-bulk-tag-remove", "Remove tag…"]]) {
    $(id).replaceChildren(el("option", { value: "" }, label), ...tagOptions(modTags.tags));
    $(id).classList.toggle("hidden", !modTags.tags.length);
  }
}
for (const [id, add] of [["#mods-bulk-tag-add", true], ["#mods-bulk-tag-remove", false]]) {
  $(id).addEventListener("change", (e) => busy(e.target, async () => {
    const tag = e.target.value;
    e.target.value = "";
    if (!tag) return;
    const list = selectedMods().filter((m) => (modTags.mods[m.id] || []).includes(tag) !== add);
    const failed = await eachMod(list, (m) => {
      const cur = modTags.mods[m.id] || [];
      return setModTags(m, add ? [...cur, tag] : cur.filter((t) => t !== tag));
    });
    bulkReport(`${add ? "Added" : "Removed"} ${tag} ${add ? "to" : "from"} ${list.length - failed.length} mod${list.length === 1 ? "" : "s"}`, failed);
  }));
}

// ---- updates ------------------------------------------------------------
async function checkUpdates(quiet = false) {
  if (!currentGame) return;
  const gameId = currentGame.id;
  $("#updates-note").textContent = "Checking for updates…";
  let r;
  try {
    r = await invoke("check_updates", { gameId });
  } catch (e) {
    $("#updates-note").textContent = "";
    throw e;
  }
  if (currentGame?.id !== gameId) return;
  updatesByMod = new Map(r.updates.map((u) => [u.mod_id, u]));
  lastCheck = r;
  lastCheckAt = Date.now();
  lastCheckGame = gameId;
  const note = updatesChanged();
  if ($("#tab-downloads").classList.contains("active")) loadDownloads().catch(() => {});
  if (!quiet) toast([note, ...r.errors.slice(0, 5)].join("\n"), r.errors.length > 0 && !r.updates.length);
}

let lastCheck = null;
let lastCheckAt = 0;
let lastCheckGame = null;

// Redraw what depends on the known updates; returns the summary line.
function updatesChanged() {
  if (!lastCheck) return "";
  const n = updatesByMod.size;
  const parts = [n ? `${n} update${n === 1 ? "" : "s"} available`
    : lastCheck.checked ? `All ${lastCheck.checked} mod${lastCheck.checked === 1 ? "" : "s"} from Nexus or GitHub are up to date`
    : "No mods from Nexus or GitHub to check"];
  if (!nexusUser && mods.some((m) => m.source === "nexus")) parts.push("connect Nexus to check Nexus mods");
  if (lastCheck.errors.length) parts.push(`${lastCheck.errors.length} couldn't be checked`);
  $("#updates-note").textContent = parts.join(" · ");
  $("#updates-note").title = lastCheck.errors.join("\n");
  $("#update-all").textContent = n ? `Update all (${n})` : "Update all";
  renderMods();
  return parts.join(" · ");
}
$("#check-updates").addEventListener("click", (e) => busy(e.target, () => checkUpdates()));
$("#update-all").addEventListener("click", (e) => busy(e.target, () => updateAll()));

// Check (unless just checked), list what would change, then queue it all.
async function updateAll() {
  if (!currentGame) throw "Select a game first";
  if (lastCheckGame !== currentGame.id || Date.now() - lastCheckAt > 10 * 60 * 1000) await checkUpdates(true);
  const list = sortMods(mods.filter((m) => updatesByMod.has(m.id))).map((m) => [m, updatesByMod.get(m.id)]);
  if (!list.length) {
    toast($("#updates-note").textContent || "No updates available");
    return;
  }
  const lines = list.map(([m, u]) => `${m.name}: ${m.version || "?"} → ${u.to_stable ? "stable " : ""}${u.latest}`);
  const viaWindow = !nexusUser?.is_premium && list.some(([, u]) => u.source === "nexus");
  const ok = await dialog.ask(`Update ${list.length} mod${list.length === 1 ? "" : "s"}?\n\n${nameList(lines, 20)}\n\n`
    + "Each update is downloaded and replaces the installed version; its tags are kept. "
    + (viaWindow ? "Nexus files: free account, one “Slow download” click each in the Nexus window. " : "")
    + "Progress shows in the download queue.",
  { title: "Update all", kind: "info", okLabel: "Proceed", cancelLabel: "Cancel" });
  if (!ok) return;
  enqueue(list.map(([, u]) => updateSeed(u)));
}

// A queue entry that replaces the installed mod with its update.
function updateSeed(u) {
  return u.source === "nexus"
    ? { kind: "nexus", name: u.name, modId: u.nexus_mod_id, fileId: u.nexus_file_id, replaces: u.mod_id }
    : { kind: "source", name: u.name, source: u.source, ref: u.source_ref, file: u.file || undefined, replaces: u.mod_id };
}

async function applyUpdate(u) {
  if (!currentGame) throw "Select a game first";
  if (u.source === "nexus") {
    if (nexusUser?.is_premium) {
      await download(u.nexus_mod_id, u.nexus_file_id, null, null, u.mod_id);
      return;
    }
    // Free account: one click in the Nexus window, through the queue.
    enqueue([updateSeed(u)]);
    return;
  }
  if (u.file) {
    await sourceDownload(u.source, u.source_ref, u.file, u.mod_id);
    return;
  }
  // The new version has several files: let the user pick the right one.
  await selectSource(u.source, false);
  showTab("nexus");
  await showSourceDetails(u.source, u.source_ref, { modId: u.mod_id, name: u.name });
}

async function setEnabled(m, on) {
  if (!on) {
    const kept = await invoke("disable_mod", { modId: m.id });
    const lines = [`Disabled ${m.name}. Its files are out of the game until you turn it back on.`];
    if (kept.length) lines.push(`Left in place because they changed after install: ${kept.join(", ")}`);
    toast(lines.join("\n"));
    return;
  }
  let r;
  try {
    r = await invoke("enable_mod", { modId: m.id, overwrite: false });
  } catch (e) {
    const msg = String(e);
    if (!msg.startsWith("file conflict:")) throw e;
    const ok = await dialog.ask(`Other enabled mods install the same files as “${m.name}”:\n\n${msg.slice(15).trim().split(", ").join("\n")}\n\nLet “${m.name}” replace them? Turning it off again puts their copies back.`,
      { title: "Enable mod", kind: "warning" });
    if (!ok) return;
    r = await invoke("enable_mod", { modId: m.id, overwrite: true });
  }
  const lines = [`Enabled ${m.name}: ${r.files_deployed} file${r.files_deployed === 1 ? "" : "s"} put back`];
  if (r.kept_in_place.length) lines.push(`Kept your changed copies of: ${r.kept_in_place.join(", ")}`);
  if (r.overwritten_mods.length) lines.push(`Overrode files from: ${[...new Set(r.overwritten_mods.map((c) => c.other_mod_name))].join(", ")}`);
  toast(lines.join("\n"));
}

async function verify(m) {
  const r = await invoke("verify_mod", { modId: m.id });
  const lines = [`${m.name}: ${r.ok} files OK`];
  if (r.missing.length) lines.push(`Missing: ${r.missing.join(", ")}`);
  if (r.modified.length) lines.push(`Changed on disk: ${r.modified.join(", ")}`);
  if (r.overridden.length) lines.push(`Overridden by other mods: ${r.overridden.join(", ")}`);
  toast(lines.join("\n"), r.missing.length + r.modified.length > 0);
}

// Downloads (on disk) holding the archive each mod was installed from.
async function keptDownloads(mods) {
  const groups = await invoke("list_download_groups").catch(() => []);
  const bySha = new Map(groups.flatMap((g) => g.entries).filter((d) => d.on_disk).map((d) => [d.sha256, d]));
  return new Map(mods.map((m) => [m.id, bySha.get(m.archive_sha256)]));
}

// The warning for mods that stop working without the ones being removed.
async function neededWarning(ids) {
  const names = await invoke("needed_by", { gameId: currentGame.id, modIds: ids }).catch(() => []);
  if (!names.length) return "";
  return `Needed by ${names.length} enabled mod${names.length === 1 ? "" : "s"} not being removed; ${names.length === 1 ? "it stops" : "they stop"} working:\n${nameList(names, 8)}\n\n`;
}

// What an uninstall moved out of, or left in, the game folder.
function leftoverLines(reports) {
  const moved = reports.reduce((n, r) => n + r.moved, 0);
  const left = reports.flatMap((r) => r.left);
  const dirs = reports.map((r) => r.moved_to).filter(Boolean);
  const lines = [];
  if (moved) lines.push(`${moved} file${moved === 1 ? "" : "s"} made or changed since install moved to ${dirs.length === 1 ? dirs[0] : dirs[0].replace(/[\\/][^\\/]*$/, "")}`);
  if (left.length) lines.push(`Left in the game (changed since install, may be the game's own): ${left.slice(0, 5).join(", ")}${left.length > 5 ? "…" : ""}`);
  return lines;
}

async function uninstall(m) {
  const d = (await keptDownloads([m])).get(m.id);
  const kept = d ? `The download ${d.file_name} is kept: Downloads › Install reinstalls it.`
    : m.source === "adopted" ? "Adopted from the game folder: no archive exists, so the files can't be reinstalled from CPMX2077."
      : "No download of this archive in Downloads: reinstall with Install from archive… or download it again.";
  const ok = await dialog.ask(await neededWarning([m.id])
    + `Uninstall “${m.name}”? Its files and stored copy are removed and any game files it replaced are restored. Settings, logs and other files made or changed in the game since install are moved to CPMX2077's removed-files folder.\n\n${kept}\n\n`
    + "To keep the mod installed but out of the game, switch Enabled off instead.",
  { title: "Uninstall mod", kind: "warning", okLabel: "Uninstall", cancelLabel: "Cancel" });
  if (!ok) return;
  const report = await invoke("uninstall_mod", { modId: m.id });
  toast([d ? `Uninstalled ${m.name}. Download kept: Downloads › Install reinstalls it.` : `Uninstalled ${m.name}`,
    ...leftoverLines([report])].join("\n"));
  loadMods();
}

function reportInstall(r, note) {
  const lines = [`Installed ${r.name}: ${r.files_installed} files (${r.layout})`];
  if (r.replaced) lines.push(`Replaced the installed ${r.replaced}`);
  if (r.overwritten_mods.length) lines.push(`Overrode files from: ${[...new Set(r.overwritten_mods.map((c) => c.other_mod_name))].join(", ")}`);
  if (r.backed_up_game_files.length) lines.push(`Backed up ${r.backed_up_game_files.length} original game files`);
  if (r.skipped.length) lines.push(`Skipped: ${r.skipped.slice(0, 5).join(", ")}${r.skipped.length > 5 ? "…" : ""}`);
  if (note) lines.push(note);
  toast(lines.join("\n"));
}

// Installed mods and Get mods › Local archive both install from disk.
async function installFromArchive() {
  if (!currentGame) throw "Select a game first";
  const path = await dialog.open({ title: "Choose a mod archive", filters: [{ name: "Archives", extensions: ["zip", "7z", "rar"] }] });
  if (!path) return;
  const r = await invoke("install_archive", { gameId: currentGame.id, path, name: null, overwrite: $("#overwrite").checked });
  await handleOutcome(r);
  loadMods();
}
$("#install-file").addEventListener("click", (e) => busy(e.target, installFromArchive));
$("#local-install").addEventListener("click", (e) => busy(e.target, installFromArchive));
// One setting, shown in both places.
for (const [box, other] of [["#overwrite", "#local-overwrite"], ["#local-overwrite", "#overwrite"]]) {
  $(box).addEventListener("change", () => { $(other).checked = $(box).checked; });
}

// ---- compatibility ------------------------------------------------------
const FRAMEWORK_NAMES = { cet: "CET", red4ext: "RED4ext", redscript: "redscript", archivexl: "ArchiveXL", tweakxl: "TweakXL", codeware: "Codeware", redmod: "REDmod" };

// Overview and diagnosis in one tab (Netrunner): a summary of what needs
// attention, the file map, the graph, the compatibility findings and the
// crash/log check. A finding or a
// crash suspect can be shown in the graph with the mods it names lit up.
let lastDiag = null; // { analysis, crash } of the last check, for redrawing the summary

async function runDiagnostics() {
  if (!currentGame) return;
  lastDiag = null;
  $("#diag-problems").replaceChildren(el("p", { class: "muted" }, "Checking…"));
  await loadSetup().catch(() => {});
  window.graphPending();
  window.loadFileTree();
  window.loadWolvenKit();
  const [analysis, crash] = await Promise.allSettled([
    invoke("analyze_game", { gameId: currentGame.id }),
    invoke("crash_analysis", { gameId: currentGame.id }),
  ]);
  if (analysis.status === "fulfilled") {
    window.showGraph(analysis.value, crash.value);
    renderCompat(analysis.value);
  } else {
    window.graphError(String(analysis.reason));
  }
  if (crash.status === "fulfilled") renderCrash(crash.value);
  lastDiag = { analysis: analysis.value, crash: crash.value };
  renderProblems(analysis.value, crash.value);
  window.netPanelChecked?.();
  const failed = [analysis, crash].filter((r) => r.status === "rejected").map((r) => String(r.reason));
  if (failed.length) toast(failed.join("\n"), true);
}
$("#run-diagnostics").addEventListener("click", (e) => busy(e.target, runDiagnostics));

// An expandable list of exactly what a finding or graph connection covers,
// grouped by mod or file. Built when first opened: a texture pack can list
// thousands of resources.
function affectedDetails(groups, { hashes = false, label = "Show what's affected" } = {}) {
  if (!groups?.length) return null;
  const total = groups.reduce((a, g) => a + g.items.length + g.more, 0);
  if (!total) return null;
  const d = el("details", { class: "affected" }, el("summary", {}, `${label} (${total})`));
  d.addEventListener("toggle", () => {
    if (!d.open || d.dataset.filled) return;
    d.dataset.filled = "1";
    if (hashes) d.append(el("p", {}, "Game archives store each resource as a hash of its path, so resources are listed by hash under the mod archive that contains them. Modding tools such as WolvenKit can turn a hash back into a path."));
    for (const g of groups) {
      if (g.title) d.append(el("div", { class: "affected-title" }, g.title, el("span", { class: "muted" }, ` (${g.items.length + g.more})`)));
      d.append(el("ul", { class: "affected-items mono" }, ...g.items.map((i) => el("li", {}, i)),
        g.more ? el("li", { class: "muted" }, `and ${g.more} more`) : null));
    }
  });
  return d;
}

function showInGraph(modIds, label) {
  window.netPanelShow("graph");
  window.highlightGraph(modIds, label);
}
function graphButton(modIds, label) {
  return modIds.length ? el("button", { class: "link inline", title: "Light up these mods in the graph",
    onclick: () => showInGraph(modIds, label) }, "Show in graph") : null;
}

// Mod ids of every log line that names a suspect, by suspect name.
function suspectIds(crash) {
  const ids = new Map();
  for (const i of [...crash.issues, ...crash.crash_reports]) i.mod_names.forEach((n, k) => {
    if (!ids.has(n)) ids.set(n, new Set());
    if (i.mod_ids[k] !== undefined) ids.get(n).add(i.mod_ids[k]);
  });
  return ids;
}

// A framework problem from game detection ("archivexl is installed but
// red4ext is missing"), with the button that installs what is missing.
function warningItem(w) {
  const named = Object.keys(FRAMEWORK_NAMES).filter((id) => new RegExp(`\\b${id}\\b`, "i").test(w));
  const text = named.reduce((t, id) => t.replace(new RegExp(`\\b${id}\\b`, "gi"), FRAMEWORK_NAMES[id]), w);
  return el("li", {}, text, named.length ? el("div", { class: "row" }, el("button", { class: "primary",
    title: "Download and install every core framework this game is missing, from GitHub",
    onclick: (e) => busy(e.target, () => installFrameworks()) }, "Install missing frameworks")) : null);
}

function renderProblems(analysis, crash) {
  const items = [];
  // Linux setup problems (with their fix buttons) and framework problems.
  const setup = setupChecks.filter((c) => c.state === "problem").map(setupItem);
  const warnings = currentGame.install.warnings.map(warningItem);
  if (setup.length || warnings.length) items.push(el("div", { class: "card finding warning" },
    el("h3", {}, "Game setup"), el("ul", { class: "warnings plain" }, ...setup, ...warnings)));
  if (crash) {
    const errors = crash.issues.filter((i) => i.level === "error" && i.last_session).length;
    const ids = suspectIds(crash);
    const lines = [];
    const first = crash.timeline.find((s) => s.first_problem);
    if (first) lines.push(el("li", {}, el("b", {}, "Start here: "), `${first.title}: ${first.summary} `,
      el("button", { class: "link inline", onclick: () => window.netPanelShow("crashes", "crash-timeline") }, "See the startup steps")));
    const newest = crash.crash_reports[0];
    if (newest && (crash.session?.crashed || !crash.session)) lines.push(el("li", {},
      crash.session ? `The game crashed in the last session (${fmtTime(newest.time_unix)}): ` : `Latest crash report (${fmtTime(newest.time_unix)}): `,
      el("b", {}, crashHeadline(newest)), " ",
      el("button", { class: "link inline", onclick: () => window.netPanelShow("crashes", "crash-reports") }, "See the crash report")));
    if (errors) lines.push(el("li", {}, `${errors} error${errors === 1 ? "" : "s"} in the logs${crash.session ? " from the last session" : ""}`));
    const known = crash.known_issues.filter((k) => k.severity !== "info");
    if (known.length) lines.push(el("li", {}, `${known.length} known problem${known.length === 1 ? "" : "s"}: `, known.map((k) => k.title).join("; "), " ",
      el("button", { class: "link inline", onclick: () => window.netPanelShow("crashes", "crash-known") }, "See what to do")));
    for (const [name, n] of crash.suspects.slice(0, 8)) {
      const m = [...(ids.get(name) || [])];
      lines.push(el("li", {}, el("b", {}, name), ` is named in ${n} error${n === 1 ? "" : "s"} `, graphButton(m, `${name}: named in log errors`)));
    }
    if (lines.length) items.push(el("div", { class: "card finding error" }, el("h3", {}, "Crashes and errors"), el("ul", {}, ...lines)));
  }
  if (analysis) {
    const count = (sev) => analysis.findings.filter((f) => f.severity === sev);
    const errs = count("error"), warns = count("warning");
    if (errs.length || warns.length) {
      const all = [...errs, ...warns];
      const mods = [...new Set(all.flatMap((f) => f.mod_ids))];
      items.push(el("div", { class: "card finding " + (errs.length ? "error" : "warning") },
        el("h3", {}, "Compatibility"),
        el("ul", {},
          errs.length ? el("li", {}, `${errs.length} problem${errs.length === 1 ? "" : "s"}, such as a missing framework or two mods replacing the same resource or method`) : null,
          warns.length ? el("li", {}, `${warns.length} overlap${warns.length === 1 ? "" : "s"} to check`) : null),
        el("div", { class: "row" },
          el("button", { class: "link", onclick: () => window.netPanelShow("conflicts") }, "See the list"),
          graphButton(mods, "Mods with compatibility findings"))));
    }
  }
  $("#diag-problems").replaceChildren(...(items.length ? items
    : [el("div", { class: "card finding ok" }, analysis && crash ? "Nothing needs attention: no crashes, log errors or conflicts found." : "Some checks failed; see the message.")]));
}

// Limited to the mods selected in Installed mods, when there are any.
function scopeNote(box, scope, shown, total, what) {
  box.classList.toggle("hidden", !scope);
  if (!scope) return;
  const names = [...scope].map((id) => mods.find((m) => m.id === id)?.name || `Mod ${id}`);
  box.replaceChildren(`${shown} of ${total} ${what} name ${names.length === 1 ? names[0] : `the ${names.length} selected mods`}. `,
    el("button", { class: "link inline", onclick: () => window.netSelectMod(null, "clear") }, "Show all"));
}

function renderCompat(r) {
  const sev = { error: "Problems", warning: "Overlaps to check", info: "Shared hooks (chained, all run)" };
  const scope = window.netScope?.() || null;
  const named = scope ? r.findings.filter((f) => f.mod_ids.some((id) => scope.has(id))) : r.findings;
  scopeNote($("#compat-scope"), scope, named.length, r.findings.length, "findings");
  const groups = ["error", "warning", "info"].map((s) => {
    const items = named.filter((f) => f.severity === s);
    if (!items.length) return null;
    return el("div", { class: `card finding ${s}` },
      el("h3", {}, `${sev[s]} (${items.length})`),
      el("ul", {}, ...items.map((f) => el("li", {}, f.message, " ", el("span", { class: "muted mono" }, f.key), " ", graphButton(f.mod_ids, f.message),
        affectedDetails(f.affected, { hashes: f.kind === "resource" })))));
  }).filter(Boolean);
  $("#findings").replaceChildren(...(groups.length ? groups
    : [el("div", { class: "card finding ok" }, scope ? "No findings name the selected mods." : r.mods.length ? "No conflicts found between your installed mods." : "No mods installed yet.")]));
  const n = (m, ...kinds) => kinds.reduce((a, k) => a + (m.counts[k] || 0), 0) || "—";
  $("#mod-summary").replaceChildren(...r.mods.filter((m) => !scope || scope.has(m.mod_id)).map((m) => el("tr", {},
    el("td", {}, m.name),
    el("td", {}, n(m, "resource")),
    el("td", {}, m.base_overrides || "—"),
    el("td", {}, n(m, "reds_replace_method", "reds_wrap_method", "reds_add_method", "reds_add_field", "reds_replace_global", "cet_override", "cet_observe")),
    el("td", {}, n(m, "tweak_property", "xl_patch")),
    el("td", {}, m.requires.map((x) => FRAMEWORK_NAMES[x] || x).join(", ") || "—"))));
}

// ---- crashes & logs -----------------------------------------------------
function fmtTime(unix) {
  return unix ? new Date(unix * 1000).toLocaleString() : "—";
}

const STEP_ICON = { ok: "✓", warning: "!", failed: "✗", not_run: "–", not_installed: "○", unknown: "?" };

// One line for a crash report: what the game reported and where.
function crashHeadline(c) {
  const code = c.expression?.match(/EXCEPTION_\w+/)?.[0];
  const what = /gpu crash/i.test(c.message || "") ? "GPU crash"
    : [c.reason, code].filter(Boolean).join(": ") || c.fault?.code_name || (c.has_dump ? "Crash dump only" : "No error text");
  return c.fault?.module ? `${what} in ${c.fault.module}` : what;
}

const SHOWN_REPORTS = 5;

function crashReportCard(c, sessionKnown, open) {
  const f = c.fault;
  const row = (label, ...value) => value.some(Boolean) ? [el("dt", {}, label), el("dd", {}, ...value)] : [];
  const gb = (mb) => `${(mb / 1024).toFixed(1)} GB`;
  const files = c.files.map((name) => el("button", { class: "link inline", title: "Show this file",
    onclick: (e) => busy(e.target, () => showLog(name)) }, name.split("/").slice(2).join("/")));
  return el("details", { class: "card finding crash-report " + (c.last_session && sessionKnown ? "error" : "info"), ...(open ? { open: "" } : {}) },
    el("summary", {},
      el("b", {}, fmtTime(c.time_unix)), " · ", crashHeadline(c),
      c.mod_names.length ? [" · ", el("b", {}, c.mod_names.join(", "))] : null,
      sessionKnown && c.last_session ? el("span", { class: "step-badge" }, "Last session") : null,
      c.same_fault > 1 ? el("span", { class: "muted" }, ` · same spot in ${c.same_fault} reports`) : null),
    el("dl", { class: "crash-facts" },
      ...row("Error reason", c.reason),
      ...row("Expression", c.expression && el("span", { class: "mono" }, c.expression)),
      ...row("Message", c.message && el("span", { class: "mono" }, c.message)),
      ...row("Source file", c.source_file && el("span", { class: "mono" }, c.source_file)),
      ...row("Meaning", c.meaning),
      ...row("What to do", c.fix),
      ...row("Faulting module", f?.module && el("span", { class: "mono" }, `${f.module} +${f.offset}`), f?.module && f.version ? ` (version ${f.version})` : null,
        f?.note && el("div", {}, f.note)),
      ...row("Exception", f && [f.code, f.code_name, f.access].filter(Boolean).join(", ")),
      ...row("Mods named", c.mod_names.length ? el("span", {}, el("b", {}, c.mod_names.join(", ")), " ", graphButton(c.mod_ids, `Crash report ${fmtTime(c.time_unix)}`)) : null),
      ...row("Game patch", c.game_patch),
      ...row("GPU", [c.gpu, c.vram_used_mb && c.vram_total_mb ? `${gb(c.vram_used_mb)} of ${gb(c.vram_total_mb)} video memory in use` : null].filter(Boolean).join(", ")),
      ...row("Memory", c.out_of_memory ? "The engine reported that it ran out of memory." : null),
      ...row("Quest step", c.quest && el("span", { class: "mono" }, c.quest)),
      ...row("Position", c.position && `${c.position}${c.in_vehicle ? ", in a vehicle" : ""}`),
      ...row("Plugins loaded", c.plugins.length ? el("span", { class: "mono" }, c.plugins.join(", ")) : null),
      ...row("Files", ...files.flatMap((b, i) => [i ? " " : "", b])),
    ),
    el("p", { class: "muted mono" }, c.folder),
    el("div", { class: "row" },
      el("button", { onclick: (e) => busy(e.target, () => invoke("open_crash_report", { gameId: currentGame.id, folder: c.folder })) }, "Open folder")));
}

function renderCrashReports(reports, sessionKnown) {
  if (!reports.length) return $("#crash-reports").replaceChildren();
  // The newest report starts open when it is from the last session.
  const card = (c, i) => crashReportCard(c, sessionKnown, i === 0 && sessionKnown && c.last_session);
  const older = reports.slice(SHOWN_REPORTS);
  $("#crash-reports").replaceChildren(el("h3", {}, `Crash reports (${reports.length})`), ...reports.slice(0, SHOWN_REPORTS).map(card),
    ...(older.length ? [el("details", {}, el("summary", {}, `Older crash reports (${older.length})`), ...older.map((c) => crashReportCard(c, sessionKnown, false)))] : []));
}

// Known problem mods and messages from the modding wiki.
function knownIssueCard(k) {
  return el("div", { class: `card finding ${k.severity}` },
    el("h3", {}, k.title),
    el("p", {}, k.explanation),
    el("p", {}, el("b", {}, "What to do: "), k.fix),
    el("div", { class: "row" },
      k.mod_names.length ? el("span", { class: "muted" }, "Mods: " + k.mod_names.join(", ")) : null,
      graphButton(k.mod_ids, k.title),
      docLink(k.link, [k.id.startsWith("ultraplus-") ? "Read more on the Ultra+ page" : "Read more on the modding wiki"])));
}

function renderTimeline(steps) {
  $("#crash-timeline").replaceChildren(...steps.map((s) => el("li", { class: `step ${s.status}` + (s.first_problem ? " first" : "") },
    el("span", { class: "step-icon", "aria-hidden": "true" }, STEP_ICON[s.status] || "?"),
    el("div", { class: "step-body" },
      el("div", {}, el("b", {}, s.title), s.version ? el("span", { class: "muted" }, ` ${s.version}`) : null,
        s.first_problem ? el("span", { class: "step-badge" }, "Start here") : null),
      el("div", {}, s.summary),
      s.mod_names.length ? el("div", {}, "Mods: ", el("b", {}, s.mod_names.join(", ")), " ", graphButton(s.mod_ids, `${s.title}: ${s.summary}`)) : null,
      s.fix ? el("div", { class: "step-fix" }, el("b", {}, "What to do: "), s.fix) : null,
      s.details.length ? el("details", {}, el("summary", {}, "Log lines"),
        el("ul", { class: "affected-items mono" }, ...s.details.map((d) => el("li", {}, d)))) : null))));
}

function issueList(items) {
  return el("ul", {}, ...items.slice(0, 200).map((i) => el("li", {},
    i.mod_names.length ? el("b", {}, i.mod_names.join(", ") + ": ") : null,
    el("span", { class: "mono" }, i.line), " ",
    el("span", { class: "muted" }, "· " + i.log + (i.time_unix ? " · " + fmtTime(i.time_unix) : "")), " ",
    graphButton(i.mod_ids, `${i.mod_names.join(", ")}: ${i.log}`),
    i.meaning ? el("div", { class: "issue-hint" }, i.meaning, i.fix ? el("span", {}, " ", el("b", {}, "What to do: "), i.fix) : null) : null)));
}

function renderCrash(r) {
  const ids = suspectIds(r);
  const scope = window.netScope?.() || null;
  const issues = scope ? r.issues.filter((i) => i.mod_ids.some((id) => scope.has(id))) : r.issues;
  const reports = scope ? r.crash_reports.filter((c) => c.mod_ids.some((id) => scope.has(id))) : r.crash_reports;
  scopeNote($("#crash-scope"), scope, issues.length + reports.length, r.issues.length + r.crash_reports.length, "log lines and crash reports");
  const current = issues.filter((i) => i.last_session);
  const earlier = issues.filter((i) => !i.last_session);
  const errors = current.filter((i) => i.level === "error");
  const warnings = current.filter((i) => i.level === "warning");
  const s = r.session;
  $("#crash-summary").replaceChildren(el("div", { class: "card finding " + (errors.length || s?.crashed ? "error" : "ok") },
    s ? el("p", {}, "Last game session: started ", el("b", {}, fmtTime(s.started_unix)), ", last log written ", el("b", {}, fmtTime(s.last_write_unix)),
      s.crashed ? el("span", {}, ", and the game ", el("b", {}, "crashed"), ".") : ".")
      : el("p", { class: "muted" }, "No launch log with a start time found, so the last session can't be separated: errors from all sessions are listed together."),
    r.crash_reports.length
      ? el("p", {}, "Latest crash report: ", el("b", {}, fmtTime(r.crash_reports[0].time_unix)))
      : el("p", {}, "No crash reports found", r.report_queues.length
        ? [" in ", ...r.report_queues.flatMap((q, i) => [i ? " or " : "", el("span", { class: "mono" }, q)]), "."]
        : ": no ReportQueue folder exists yet."),
    r.suspects.length
      ? el("p", {}, "Mods named in errors: ", ...r.suspects.flatMap(([name, n], i) => [i ? ", " : "", el("b", {}, name), ` (${n})`]), " ",
        graphButton([...new Set(r.suspects.flatMap(([name]) => [...(ids.get(name) || [])]))], "Mods named in errors and crash reports"))
      : el("p", { class: "muted" }, errors.length || s?.crashed ? "None of the errors name an installed mod." : "No errors in the logs from the last session."),
  ));
  renderCrashReports(reports, !!s);
  renderTimeline(r.timeline);
  $("#crash-known").replaceChildren(...(r.known_issues.length ? [el("h3", {}, "Known problems"), ...r.known_issues.map(knownIssueCard)] : []));
  const group = (title, items, cls) => items.length ? el("div", { class: `card finding ${cls}` },
    el("h3", {}, `${title} (${items.length})`), issueList(items)) : null;
  const label = s ? "from the last session" : "";
  const older = earlier.length ? el("details", { class: "card finding info" },
    el("summary", {}, `Errors and warnings from earlier sessions (${earlier.length})`),
    el("p", { class: "muted" }, "Written before the last game start. Not reproduced in the last session, so they may already be resolved."),
    issueList(earlier)) : null;
  $("#crash-issues").replaceChildren(...[group(`Errors ${label}`.trim(), errors, "error"), group(`Warnings ${label}`.trim(), warnings, "warning"), older].filter(Boolean));
  // Crash report files are listed under their report.
  $("#crash-logs").replaceChildren(...r.logs.filter((l) => !l.name.startsWith("crash-report/")).map((l) => el("tr", {},
    el("td", { class: "mono" }, el("button", { class: "link", style: "margin: 0", title: "Show this log", onclick: (e) => busy(e.target, () => showLog(l.name)) }, l.name)),
    el("td", {}, fmtSize(l.size)), el("td", {}, fmtTime(l.modified_unix)),
    el("td", { class: "actions" },
      el("button", { onclick: (e) => busy(e.target, () => showLog(l.name)) }, "View"), " ",
      el("button", { onclick: (e) => busy(e.target, () => invoke("open_log_folder", { gameId: currentGame.id, name: l.name })) }, "Open folder")))));
}

// The end of a log (the last 5000 lines), to read or copy into a bug report.
let shownLog = null;
async function showLog(name) {
  const text = await invoke("read_log", { gameId: currentGame.id, name });
  shownLog = name;
  $("#log-title").textContent = name;
  $("#log-note").textContent = text.split("\n").length >= 5000 ? "last 5000 lines" : "";
  $("#log-text").textContent = text || "(empty)";
  $("#log-viewer").classList.remove("hidden");
  $("#log-text").scrollTop = $("#log-text").scrollHeight;
}
$("#log-close").addEventListener("click", () => $("#log-viewer").classList.add("hidden"));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") $("#log-viewer").classList.add("hidden");
});
$("#log-folder").addEventListener("click", (e) => busy(e.target, () => invoke("open_log_folder", { gameId: currentGame.id, name: shownLog })));
$("#log-copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#log-text").textContent); toast("Log copied"); }
  catch { toast("Select the text and copy it manually", true); }
});

// ---- FOMOD wizard ------------------------------------------------------
// `note` is added to the install report (e.g. that the file is unverified).
async function handleOutcome(outcome, note) {
  if (outcome.status === "installed") {
    reportInstall(outcome.report, note);
  } else if (outcome.status === "needs_choices") {
    const report = await runWizard(outcome);
    if (report) reportInstall(report, note);
  }
  loadMods();
}

const KIND_HINT = {
  SelectExactlyOne: "Pick one",
  SelectAtMostOne: "Pick one or none",
  SelectAtLeastOne: "Pick at least one",
  SelectAll: "All included",
  SelectAny: "Pick any",
};

// Resolves with an InstallReport, or null if the user cancels.
function runWizard({ token, name, fomod }) {
  const inst = fomod.installer;
  let sel = JSON.parse(JSON.stringify(fomod.defaults));
  let evaln = null;
  let pos = 0; // index into visible steps
  const imgCache = new Map();

  const modal = $("#wizard");
  modal.classList.remove("hidden");
  $("#wiz-title").textContent = name;

  return new Promise((resolve) => {
    const close = (result) => {
      modal.classList.add("hidden");
      $("#wiz-body").replaceChildren();
      resolve(result);
    };

    const visibleSteps = () => evaln.visible.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);

    async function showImage(path) {
      const box = $("#wiz-image");
      if (!path) { box.replaceChildren(); return; }
      if (!imgCache.has(path)) imgCache.set(path, await invoke("fomod_image", { token, path }).catch(() => null));
      const url = imgCache.get(path);
      box.replaceChildren(url ? el("img", { src: url, alt: "" }) : "");
    }

    function describe(plugin) {
      $("#wiz-desc").textContent = plugin.description || "No description.";
      showImage(plugin.image);
    }

    async function refresh() {
      evaln = await invoke("fomod_evaluate", { token, selections: sel });
      // Drop choices that became unusable, add ones that became required.
      evaln.plugin_types.forEach((step, si) => step.forEach((types, gi) => {
        sel[si][gi] = sel[si][gi].filter((pi) => types[pi] !== "NotUsable");
        types.forEach((t, pi) => { if (t === "Required" && !sel[si][gi].includes(pi)) sel[si][gi].push(pi); });
      }));
      render();
    }

    function render() {
      const steps = visibleSteps();
      pos = Math.min(pos, steps.length - 1);
      const si = steps[pos];
      $("#wiz-steps").replaceChildren(...steps.map((s, i) =>
        el("span", { class: i === pos ? "active" : "" }, inst.steps[s].name || `Step ${i + 1}`)));
      const step = inst.steps[si];
      $("#wiz-body").replaceChildren(...(step ? step.groups.map((g, gi) => {
        const types = evaln.plugin_types[si][gi];
        const single = g.kind === "SelectExactlyOne" || g.kind === "SelectAtMostOne";
        const inputName = `g-${si}-${gi}`;
        const rows = g.plugins.map((p, pi) => {
          const t = types[pi];
          const checked = sel[si][gi].includes(pi);
          const locked = t === "NotUsable" || t === "Required" || g.kind === "SelectAll";
          const input = el("input", { type: single ? "radio" : "checkbox", name: inputName });
          input.checked = checked;
          input.disabled = locked;
          input.addEventListener("change", () => {
            if (single) sel[si][gi] = [pi];
            else if (input.checked) sel[si][gi] = [...sel[si][gi], pi];
            else sel[si][gi] = sel[si][gi].filter((x) => x !== pi);
            refresh();
          });
          const label = el("label", { class: "plugin" + (t === "NotUsable" ? " unusable" : "") },
            input, " ", p.name,
            t === "Recommended" ? el("span", { class: "badge ok" }, "recommended") : null,
            t === "Required" ? el("span", { class: "badge" }, "required") : null,
            t === "NotUsable" ? el("span", { class: "badge bad" }, "not usable") : null);
          label.addEventListener("mouseenter", () => describe(p));
          label.addEventListener("focusin", () => describe(p));
          return label;
        });
        if (g.kind === "SelectAtMostOne") {
          const none = el("input", { type: "radio", name: inputName });
          none.checked = sel[si][gi].length === 0;
          none.addEventListener("change", () => { sel[si][gi] = []; refresh(); });
          rows.push(el("label", { class: "plugin muted" }, none, " None"));
        }
        return el("fieldset", {}, el("legend", {}, g.name, " ", el("span", { class: "muted" }, KIND_HINT[g.kind] || "")), ...rows);
      }) : [el("p", {}, "This installer has no options.")]));
      const first = step?.groups[0]?.plugins[0];
      if (first) describe(first); else { $("#wiz-desc").textContent = ""; showImage(null); }
      $("#wiz-back").disabled = pos === 0;
      const last = pos >= steps.length - 1;
      $("#wiz-next").classList.toggle("hidden", last);
      $("#wiz-install").classList.toggle("hidden", !last);
    }

    $("#wiz-back").onclick = () => { pos--; render(); };
    $("#wiz-next").onclick = () => { pos++; render(); };
    $("#wiz-cancel").onclick = async () => {
      await invoke("cancel_install", { token }).catch(() => {});
      close(null);
    };
    $("#wiz-install").onclick = (e) => busy(e.target, async () => {
      const report = await invoke("finish_install", { token, selections: sel, overwrite: $("#overwrite").checked });
      close(report);
    });

    refresh().catch((e) => { toast(String(e), true); close(null); });
  });
}

// ---- nexus --------------------------------------------------------------
async function refreshNexus() {
  const s = await invoke("nexus_status");
  nexusUser = s.user;
  renderChecklist();
  $("#nexus-login").classList.toggle("hidden", !!s.user);
  $("#nexus-browse").classList.toggle("hidden", !s.user);
  const box = $("#nexus-user");
  box.classList.toggle("hidden", !s.user);
  if (s.user) {
    // replaceChildren would show a null as the text "null".
    box.replaceChildren(
      el("b", {}, s.user.name), " ",
      el("span", { class: "badge" }, s.user.is_premium ? "Premium" : "Free account"),
      el("div", { id: "nexus-note", class: "row hidden" }),
    );
    loadCategories().catch(() => {});
  }
  refreshNxmStatus().catch(() => {});
  if (s.error) toast(`Nexus: ${s.error}`, true);
}

$("#save-key").addEventListener("click", (e) => busy(e.target, async () => {
  await invoke("nexus_set_key", { key: $("#api-key").value });
  $("#api-key").value = "";
  await refreshNexus();
  toast("Connected to Nexus Mods");
  if (currentSource === "nexus" && !browse) await runBrowse(startList());
}));
async function refreshSso() {
  const slug = await invoke("nexus_sso_slug");
  $("#sso-slug").value = slug || "";
  // Browser sign-in needs a Nexus-issued application slug; until one is
  // set, the API key is the only way in, so the option is not shown.
  $("#sso-block").classList.toggle("hidden", !slug);
}

$("#open-api-keys").addEventListener("click", (e) => busy(e.target, () =>
  invoke("open_web_link", { url: "https://www.nexusmods.com/users/myaccount?tab=api" })));

$("#sso-login").addEventListener("click", (e) => busy(e.target, async () => {
  $("#sso-cancel").classList.remove("hidden");
  $("#sso-note").textContent = "Approve the request in your browser…";
  try {
    await invoke("nexus_sso_login");
    await refreshNexus();
    toast("Signed in to Nexus Mods");
  } finally {
    $("#sso-cancel").classList.add("hidden");
    $("#sso-note").textContent = "";
  }
}));
$("#sso-cancel").addEventListener("click", () => invoke("nexus_sso_cancel"));
$("#save-slug").addEventListener("click", (e) => busy(e.target, async () => {
  await invoke("set_nexus_sso_slug", { slug: $("#sso-slug").value });
  await refreshSso();
  toast("Saved");
}));

$("#clear-key").addEventListener("click", (e) => busy(e.target, async () => {
  await invoke("nexus_clear_key");
  await refreshNexus();
  toast("API key removed");
}));
// ---- nxm:// links from the user's browser ----------------------------------
async function refreshNxmStatus() {
  const st = await invoke("nxm_status");
  $("#nxm-status").textContent = st.registered ? "CPMX2077 handles nxm:// links."
    : st.handler ? `Right now they go to ${st.handler}.` : "No app handles nxm:// links right now.";
  $("#register-nxm").textContent = st.registered ? "Set up again" : "Handle nxm:// links";
  renderNexusNote(st);
  return st;
}

// Free accounts: one line on how downloads work, with the nxm:// handler
// button while browser downloads don't reach the app. "Hide" keeps it hidden.
function renderNexusNote(st) {
  const note = $("#nexus-note");
  if (!note) return;
  const show = nexusUser && !nexusUser.is_premium && !loadPref("nexusNoteHidden", false);
  note.classList.toggle("hidden", !show);
  if (!show) return;
  const nxm = !st.registered;
  note.replaceChildren(...[
    el("span", { class: "muted" }, "Free account: “Get from Nexus” opens the file page in a CPMX2077 window; "
      + "“Slow download” there starts the download, check and install."
      + (nxm ? " Downloads started in the system browser are not sent to CPMX2077." : "")),
    nxm ? el("button", { onclick: (e) => busy(e.target, registerNxm) }, "Send Nexus downloads to CPMX2077") : null,
    el("button", { class: "link", title: "Hide this note", onclick: () => {
      savePref("nexusNoteHidden", true);
      note.classList.add("hidden");
    } }, "Hide"),
  ].filter(Boolean));
}

async function registerNxm() {
  const st = await invoke("register_nxm_handler");
  await refreshNxmStatus();
  if (!st.registered) throw `Your desktop still sends nxm:// links to ${st.handler || "no app"}. Set CPMX2077 as their handler in your desktop's default-apps settings.`;
  toast("Nexus downloads from your browser now come to CPMX2077");
}

$("#register-nxm").addEventListener("click", (e) => busy(e.target, registerNxm));

// Free accounts: the file's Nexus page in a CPMX2077 window, which catches
// the nxm:// link itself.
// A file already in the downloads is installed from there instead. Returns
// whether the Nexus window was opened.
async function getFromNexus(modId, fileId) {
  if (fileId && (await invoke("find_download", { key: { kind: "nexus", mod_id: modId, file_id: fileId } }))) {
    await download(modId, fileId);
    return false;
  }
  await invoke("nexus_open_in_app", { modId, fileId });
  singleWindow = true;
  toast("Sign in to Nexus in the new window if it asks, then click “Slow download”. CPMX2077 downloads and installs the file by itself.");
  return true;
}

// The Nexus window was opened for one download (not by the queue): it
// closes once that download's link arrives, so progress shows here.
let singleWindow = false;
listen("nexus-window-closed", () => { singleWindow = false; });

// ---- requirements before a download -----------------------------------------
// Required Nexus mods (from the mod's page) that this game doesn't have.
async function missingRequirements(modId) {
  const d = await invoke("nexus_mod_details", { modId, refresh: false });
  const req = (d.requirements?.nexus || []).filter((q) => !q.optional && q.mod_id && q.mod_id !== modId);
  if (!req.length || !currentGame) return { name: d.info.name, missing: [], off: [] };
  const st = await invoke("requirement_states", { gameId: currentGame.id, nexusIds: req.map((q) => q.mod_id) });
  const named = (s) => ({ ...s, name: req.find((q) => q.mod_id === s.nexus_mod_id)?.name || `Mod ${s.nexus_mod_id}` });
  return {
    name: d.info.name,
    missing: st.mods.filter((s) => s.state === "missing").map(named),
    off: st.mods.filter((s) => s.state === "disabled").map(named),
  };
}

// Before a Nexus download: when required mods are missing, offer to queue
// them ahead of this file. True when it was queued that way (the caller
// stops); false to go on and download it now.
async function requirementsGate(modId, fileId) {
  if (!currentGame) return false;
  let r;
  try { r = await missingRequirements(modId); } catch { return false; } // the page is a nicety
  if (!r.missing.length && !r.off.length) return false;
  const lines = [];
  if (r.missing.length) lines.push(`Not installed (${r.missing.length}):`, nameList(r.missing.map((m) => m.name), 10));
  if (r.off.length) lines.push(`Installed but disabled (${r.off.length}):`, nameList(r.off.map((m) => m.name), 10));
  const ask = `${r.name} requires mods this game is missing.\n\n${lines.join("\n")}\n\n`
    + (r.missing.length ? `Queue the missing requirements first? The queue installs them, then ${r.name}.` : "Enable them in Installed mods.");
  const first = r.missing.length && await dialog.ask(ask, { title: "Missing requirements", kind: "warning",
    okLabel: "Queue requirements first", cancelLabel: "Install without them" });
  if (!r.missing.length) await dialog.message(ask, { title: "Missing requirements", kind: "warning" });
  if (first) {
    await getMissingDeps(r.missing);
    enqueue([{ kind: "nexus", name: r.name, modId, fileId }]);
    return true;
  }
  // Installed anyway: the missing requirements show on top of Installed mods.
  if (!depsOn.deps) {
    depsOn.deps = true;
    savePref("depsShowDeps", true);
    $("#show-deps").checked = true;
    $("#deps-top-wrap").classList.remove("hidden");
  }
  return false;
}

// The fallback: the user's normal browser, which needs the nxm:// handler.
async function openInBrowser(modId, fileId) {
  const st = await invoke("nxm_status");
  if (!st.registered) {
    const ok = await dialog.ask(
      `Your browser sends Nexus downloads to ${st.handler ? `“${st.handler}”` : "no app"} right now, so they wouldn't reach CPMX2077. `
      + "Make CPMX2077 handle them?\n\nCPMX2077's own Nexus window works without this.",
      { title: "Nexus downloads", kind: "info" });
    if (ok) await registerNxm();
  }
  await invoke("nexus_open_page", { modId, fileId });
}

$("#nexus-go").addEventListener("click", (e) => busy(e.target, async () => {
  const q = $("#nexus-query").value;
  const nexusRef = await invoke("nexus_resolve", { input: q });
  if (nexusRef?.kind === "mod") return showMod(nexusRef.mod_id);
  if (nexusRef?.kind === "collection") return showCollection(nexusRef.slug, nexusRef.revision);
  if (q.trim().startsWith("nxm://")) return handleNxm(q.trim());
  const ref = await invoke("source_resolve", { input: q });
  if (!ref) throw "Enter a Cyberpunk 2077 mod or collection link, a mod ID, or a GitHub repository link";
  await selectSource(ref.source, false);
  await showSourceDetails(ref.source, ref.id);
}));

// ---- nexus browsing -----------------------------------------------------
// Nexus answers at most 80 mods per request and pages up to offset 100,000.
const PER_PAGE_CHOICES = [10, 20, 40, 80];
const MAX_OFFSET = 100000;
let perPage = PER_PAGE_CHOICES.includes(loadPref("nexusPerPage", 20)) ? loadPref("nexusPerPage", 20) : 20;
let browse = null; // { text, sort, offset, category, uploaderId, uploaderName }
let browseReq = 0;

function startList() {
  return { text: "", sort: "trending", offset: 0, category: selectedCategory() };
}

function fmtAgo(unix) {
  const s = Math.max(0, Math.round(Date.now() / 1000 - unix));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

// "Saved copy" / "updated 3 min ago" next to a list or mod page.
function freshness(fetchedAt, saved) {
  if (!fetchedAt) return "";
  return saved ? `Nexus couldn't be reached: saved copy from ${fmtAgo(fetchedAt)}` : `from Nexus ${fmtAgo(fetchedAt)}`;
}

function fmtCount(n) {
  if (n === null || n === undefined) return "—";
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  return n.toLocaleString();
}

function fmtDate(unix) {
  return unix ? new Date(unix * 1000).toLocaleDateString() : "—";
}

// Only Nexus' image CDNs are allowed (the CSP enforces the same).
function nexusImage(url, cls) {
  const ok = typeof url === "string" && ["https://staticdelivery.nexusmods.com/", "https://media.nexusmods.com/"].some((h) => url.startsWith(h));
  if (!ok) return el("div", { class: `${cls} noimg` });
  return el("img", { class: cls, src: url, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
}

async function installedNexusIds() {
  if (!currentGame) return new Set();
  const mods = await invoke("list_mods", { gameId: currentGame.id }).catch(() => []);
  return new Set(mods.filter((m) => m.nexus_mod_id).map((m) => m.nexus_mod_id));
}

async function refreshQuota() {
  const r = await invoke("nexus_rate");
  const left = Math.max(r.hourly_remaining ?? -1, r.daily_remaining ?? -1);
  $("#nexus-quota").textContent = left >= 0 ? `${left.toLocaleString()} API requests left` : "";
  $("#nexus-quota").title = r.daily_remaining !== null && r.daily_remaining !== undefined
    ? `Daily: ${r.daily_remaining}/${r.daily_limit}, hourly: ${r.hourly_remaining}/${r.hourly_limit}` : "";
}

// Nexus categories: id -> { category_id, name, parent }.
let categoriesById = new Map();

async function loadCategories() {
  if (categoriesById.size) return;
  const cats = await invoke("nexus_categories");
  categoriesById = new Map(cats.map((c) => [c.category_id, c]));
  // Nexus files every category under one catch-all named after the game.
  const roots = cats.filter((c) => !c.parent);
  const umbrella = roots.length === 1 ? roots[0].category_id : null;
  const top = cats.filter((c) => c.category_id !== umbrella && (!c.parent || c.parent === umbrella || !categoriesById.has(c.parent)));
  const sel = $("#nexus-category");
  const keep = sel.value;
  sel.replaceChildren(el("option", { value: "" }, "All categories"), ...top.flatMap((c) => [
    el("option", { value: c.category_id }, c.name),
    ...cats.filter((k) => k.parent === c.category_id).map((k) => el("option", { value: k.category_id }, `   ${k.name}`)),
  ]));
  sel.value = keep;
}

// The selected category and its subcategories.
function categoryIds(id) {
  if (!id) return null;
  return new Set([id, ...[...categoriesById.values()].filter((c) => c.parent === id).map((c) => c.category_id)]);
}

const SORT_TITLES = {
  trending: "Trending: most downloaded of the mods added in the last two weeks",
  endorsements: "Most endorsed", downloads: "Most downloaded",
  updated: "Latest updated", created: "Latest added", relevance: "Best match",
};

async function runBrowse(next, refresh = false) {
  browse = next;
  const req = ++browseReq;
  document.querySelectorAll("#nexus-browse .chips button").forEach((b) =>
    b.classList.toggle("active", !next.uploaderId && b.dataset.sort === next.sort));
  if (!next.uploaderId) $("#author-head").classList.add("hidden");
  $("#nexus-result").classList.add("hidden");
  $("#nexus-list").classList.remove("hidden");
  $("#nexus-list-title").textContent = "Loading…";
  $("#nexus-fresh").textContent = "";
  try {
    const category = categoriesById.get(next.category);
    const [page, installed, author] = await Promise.all([
      invoke("nexus_search", { query: {
        text: next.text, sort: next.sort, offset: next.offset, count: perPage, category: category?.name ?? null,
        uploader_id: next.uploaderId ?? null, refresh,
      } }),
      installedNexusIds(),
      next.uploaderId ? invoke("nexus_author", { memberId: next.uploaderId }).catch(() => null) : null,
    ]);
    if (req !== browseReq) return;
    if (next.uploaderId) renderAuthorHead(author, next.uploaderName, page.total);
    renderPage(page, installed);
  } catch (e) {
    if (req === browseReq) $("#nexus-list-title").textContent = "";
    throw e;
  } finally {
    refreshQuota().catch(() => {});
    refreshDebug().catch(() => {});
  }
}

// The last page Nexus will hand out for this list.
function lastOffset(total) {
  return Math.min(MAX_OFFSET, Math.max(0, Math.ceil(total / perPage) - 1) * perPage);
}

function renderPage(page, installed) {
  let title = browse.uploaderId ? `Mods by ${browse.uploaderName || "this author"}, ${SORT_TITLES[browse.sort].toLowerCase()} first`
    : browse.text ? `Results for “${browse.text}”` : SORT_TITLES[browse.sort];
  const category = categoriesById.get(browse.category);
  if (category) title += ` in ${category.name}`;
  if (page.total !== null && page.total !== undefined) title += ` · ${page.total.toLocaleString()} mods`;
  if (page.hidden_adult) title += ` · ${page.hidden_adult} adult ${page.hidden_adult === 1 ? "mod" : "mods"} hidden (Settings)`;
  $("#nexus-list-title").textContent = title;
  $("#nexus-fresh").textContent = freshness(page.fetched_at, page.saved_copy);
  $("#nexus-fresh").classList.toggle("warn", !!page.saved_copy);
  $("#nexus-refresh").classList.remove("hidden");
  $("#nexus-grid").replaceChildren(...page.mods.map((m) => modCard(m, installed.has(m.mod_id))));
  if (!page.mods.length) $("#nexus-grid").append(el("p", { class: "muted" }, "No mods found."));
  const paged = page.total !== null && page.total !== undefined && page.total > perPage;
  $("#nexus-pager").classList.toggle("hidden", !paged);
  if (paged) {
    const pageNo = Math.floor(page.offset / perPage) + 1;
    const pages = Math.floor(lastOffset(page.total) / perPage) + 1;
    $("#nexus-page-input").value = pageNo;
    $("#nexus-page-input").max = pages;
    $("#nexus-page").textContent = `of ${pages.toLocaleString()}`;
    $("#nexus-page").title = pages * perPage < page.total ? `Nexus only pages through the first ${MAX_OFFSET.toLocaleString()} mods of a list` : "";
    $("#nexus-first").disabled = $("#nexus-prev").disabled = page.offset <= 0;
    $("#nexus-next").disabled = $("#nexus-last").disabled = page.offset >= lastOffset(page.total);
    browse.total = page.total;
  }
}

function goToPage(n) {
  const offset = Math.min(lastOffset(browse.total ?? 0), Math.max(0, (Math.round(n) - 1) * perPage));
  return runBrowse({ ...browse, offset });
}

function modCard(m, isInstalled) {
  const seed = { kind: "nexus", name: m.name, modId: m.mod_id };
  const card = el("div", { class: cardClass(seed), title: m.name, role: "button", tabindex: "0",
    onclick: () => selectMode ? toggleSelected(seed, card) : busy(null, () => showMod(m.mod_id)),
    onkeydown: (e) => {
      if (e.target === card && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); card.click(); }
    } },
    el("div", { class: "thumb-wrap" },
      nexusImage(m.picture_url, "thumb"),
      el("button", { class: "quick-dl", title: "Download: pick one of the mod's main files", "aria-label": "Download options",
        onclick: (e) => { e.stopPropagation(); busy(e.currentTarget, () => toggleQuickMenu(m, card)); } }, "⬇")),
    el("div", { class: "mod-card-body" },
      el("div", { class: "mod-card-title" }, m.name),
      el("div", { class: "muted small" }, "by ", authorLink(m.author || m.uploader, m.uploader_id, m.uploader),
        m.version ? ` · v${m.version}` : ""),
      el("div", { class: "summary" }, m.summary || ""),
      el("div", { class: "stats" },
        el("span", { title: "Endorsements" }, `♥ ${fmtCount(m.endorsements)}`),
        el("span", { title: "Downloads" }, `⬇ ${fmtCount(m.downloads)}`),
        el("span", { title: "Last updated" }, fmtDate(m.updated)),
        categoriesById.has(m.category_id) ? el("span", { class: "badge" }, categoriesById.get(m.category_id).name) : null,
        isInstalled ? el("span", { class: "badge ok" }, "installed") : null,
        m.adult ? el("span", { class: "badge bad" }, "adult") : null)));
  // A download from this card that is still running when the page is drawn again.
  for (const [key, bar] of cardBars) if (key.startsWith(`${m.mod_id}:`)) card.querySelector(".thumb-wrap").append(bar);
  return card;
}

// "by <author>": opens every mod the uploader has on Nexus.
function authorLink(label, memberId, uploader) {
  if (!memberId) return label || "unknown";
  const name = uploader || label;
  return el("button", { class: "link author", title: `All mods by ${name}`, onclick: (e) => {
    e.stopPropagation();
    busy(null, () => showAuthor(memberId, name));
  } }, label || name);
}

function showAuthor(memberId, name) {
  $("#nexus-search").value = "";
  const sort = ["relevance", "trending"].includes(browse?.sort) || !browse ? "downloads" : browse.sort;
  return runBrowse({ text: "", sort, offset: 0, category: null, uploaderId: memberId, uploaderName: name });
}

function renderAuthorHead(a, name, total) {
  const head = $("#author-head");
  const facts = [
    total !== null && total !== undefined ? `${total.toLocaleString()} Cyberpunk 2077 mod${total === 1 ? "" : "s"}` : null,
    a?.mod_count ? `${a.mod_count.toLocaleString()} on all of Nexus` : null,
    a?.unique_downloads ? `${fmtCount(a.unique_downloads)} unique downloads` : null,
    a?.joined ? `joined ${fmtDate(a.joined)}` : null,
  ].filter(Boolean).join(" · ");
  head.replaceChildren(
    el("h3", {}, `Mods by ${a?.name || name || "this author"}`),
    a?.recognized ? el("span", { class: "badge ok", title: "Nexus' Recognised author mark" }, "recognised author") : null,
    el("span", { class: "muted small" }, facts),
    el("span", { class: "spacer" }),
    el("label", { class: "muted small" }, "Sort ",
      el("select", { class: "inline", onchange: (e) => busy(null, () => runBrowse({ ...browse, sort: e.target.value, offset: 0 })) },
        ...[["downloads", "Most downloaded"], ["endorsements", "Most endorsed"], ["updated", "Latest updated"], ["created", "Latest added"]]
          .map(([v, l]) => el("option", { value: v, selected: browse.sort === v ? "" : null }, l)))),
    el("button", { onclick: (e) => busy(e.target, () => runBrowse(startList())) }, "Back to all mods"));
  head.classList.remove("hidden");
}

// ---- downloading straight from Get mods -----------------------------------
// Downloads started on this page stay on it: a bar on the mod's card and one
// at the top of the page show how far they've got.
const cardBars = new Map(); // "modId:fileId" -> the bar on that mod's card
const fromCard = new Set(); // "modId:fileId" opened in the Nexus window from a card

// Every Nexus file in the downloads that is still on disk, as "modId:fileId".
async function downloadedNexusFiles() {
  const groups = await invoke("list_download_groups").catch(() => []);
  return new Set(groups.flatMap((g) => g.entries)
    .filter((e) => e.on_disk && e.nexus_mod_id && e.nexus_file_id).map((e) => `${e.nexus_mod_id}:${e.nexus_file_id}`));
}

async function toggleQuickMenu(m, card) {
  const wrap = card.querySelector(".thumb-wrap");
  const open = wrap.querySelector(".quick-menu");
  if (open) return open.remove();
  document.querySelectorAll(".quick-menu").forEach((x) => x.remove());
  const [files, have] = await Promise.all([invoke("nexus_quick_files", { modId: m.mod_id }), downloadedNexusFiles()]);
  refreshQuota().catch(() => {});
  refreshDebug().catch(() => {});
  const label = nexusUser?.is_premium ? "Download & install" : "Get from Nexus";
  const menu = el("div", { class: "quick-menu", onclick: (e) => e.stopPropagation(), onkeydown: (e) => e.stopPropagation() },
    ...files.map((f) => el("button", { title: `${label}: ${f.file_name}`, onclick: (e) => {
      menu.remove();
      busy(null, () => quickDownload(m, f, card));
    } },
      el("b", {}, f.name || f.file_name),
      el("span", { class: "muted small" }, [f.version && `v${f.version}`, f.size_in_bytes && fmtSize(f.size_in_bytes),
        fmtDate(f.uploaded_timestamp), have.has(`${m.mod_id}:${f.file_id}`) ? "already downloaded" : null].filter(Boolean).join(" · ")))),
    files.length ? null : el("p", { class: "muted small" }, "No main files. Open the mod to pick one."),
    el("button", { class: "link small", onclick: () => { menu.remove(); busy(null, () => showMod(m.mod_id)); } }, "All files…"));
  wrap.append(menu);
}

async function quickDownload(m, f, card) {
  if (!currentGame) throw "Select a game first";
  const key = `${m.mod_id}:${f.file_id}`;
  if (cardBars.has(key)) throw `${f.name || f.file_name} is already downloading`;
  if (await requirementsGate(m.mod_id, f.file_id)) return;
  const bar = el("div", { class: "card-progress", onclick: (e) => e.stopPropagation() }, el("div", { class: "progress-bar" }), el("span", { class: "progress-text" }, "Starting…"));
  card.querySelector(".thumb-wrap").append(bar);
  cardBars.set(key, bar);
  if (nexusUser?.is_premium) return download(m.mod_id, f.file_id);
  bar.querySelector(".progress-text").textContent = "Waiting for “Slow download” in the Nexus window";
  fromCard.add(key);
  let opened = false;
  try {
    opened = await getFromNexus(m.mod_id, f.file_id);
  } finally {
    if (!opened) {
      fromCard.delete(key);
      endCardBar(key);
    }
  }
}

// The Nexus window closed without a download: drop the waiting bars.
listen("nexus-window-closed", () => {
  for (const key of fromCard) endCardBar(key);
  fromCard.clear();
});
document.addEventListener("click", () => document.querySelectorAll(".quick-menu").forEach((x) => x.remove()));

function endCardBar(key) {
  cardBars.get(key)?.remove();
  cardBars.delete(key);
}

function selectedCategory() {
  return Number($("#nexus-category").value) || null;
}

// The list for what is in the search box. Newly typed text, and Search or Enter
// (`rank`), order by best match; otherwise the order on screen stays. Without
// text, best match is most endorsed.
function searchFromInputs(rank = false) {
  const text = $("#nexus-search").value.trim();
  let sort = text && (rank || text !== browse?.text) ? "relevance" : browse?.sort ?? "relevance";
  if (!text && sort === "relevance") sort = "endorsements";
  return { text, sort, offset: 0, category: selectedCategory() };
}

$("#nexus-search-go").addEventListener("click", (e) => busy(e.target, () => runBrowse(searchFromInputs(true))));
$("#nexus-search").addEventListener("keydown", (e) => {
  if (e.key === "Enter") busy(null, () => runBrowse(searchFromInputs(true)));
});
// Sort buttons: they order the results for the text in the search box, or all
// mods when it is empty.
document.querySelectorAll("#nexus-browse .chips button").forEach((b) => b.addEventListener("click", () => busy(b, () =>
  runBrowse({ text: $("#nexus-search").value.trim(), sort: b.dataset.sort, offset: 0, category: selectedCategory() }))));
$("#nexus-category").addEventListener("change", () => busy(null, () => runBrowse(searchFromInputs())));
$("#nexus-first").addEventListener("click", (e) => busy(e.target, () => goToPage(1)));
$("#nexus-prev").addEventListener("click", (e) => busy(e.target, () => goToPage(browse.offset / perPage)));
$("#nexus-next").addEventListener("click", (e) => busy(e.target, () => goToPage(browse.offset / perPage + 2)));
$("#nexus-last").addEventListener("click", (e) => busy(e.target, () => goToPage(Infinity)));
$("#nexus-page-input").addEventListener("change", (e) => {
  const n = Number(e.target.value);
  if (Number.isFinite(n) && n >= 1) busy(null, () => goToPage(n));
});
$("#nexus-refresh").addEventListener("click", (e) => busy(e.target, () => runBrowse(browse, true)));
$("#nexus-per-page").value = String(perPage);
$("#nexus-per-page").addEventListener("change", (e) => {
  const first = browse ? browse.offset : 0;
  perPage = Number(e.target.value) || 20;
  savePref("nexusPerPage", perPage);
  // Stay around the same mods: the page that holds the first one shown.
  if (browse) busy(null, () => runBrowse({ ...browse, offset: Math.floor(first / perPage) * perPage }));
});

$("#show-adult").addEventListener("change", (e) => busy(null, async () => {
  await invoke("set_nexus_show_adult", { show: e.target.checked });
  if (browse) await runBrowse(browse);
}));

// ---- debug view: every Nexus API request --------------------------------
let debugMode = loadPref("nexusDebug", false) === true;
let debugRequests = []; // newest last
let debugTimer = null;
const SERVED_LABELS = { network: "Nexus", cache: "cache", saved: "saved copy", held: "held back" };

async function refreshDebug() {
  if (!debugMode) return;
  const after = debugRequests.length ? debugRequests[debugRequests.length - 1].id : 0;
  const fresh = await invoke("nexus_requests", { after });
  if (!fresh.length && debugRequests.length) return;
  debugRequests = debugRequests.concat(fresh).slice(-300);
  renderDebug();
}

function renderDebug() {
  const reqs = debugRequests;
  const sent = reqs.filter((r) => r.served === "network");
  const avg = sent.length ? Math.round(sent.reduce((a, r) => a + r.duration_ms, 0) / sent.length) : 0;
  const counts = Object.keys(SERVED_LABELS).map((k) => [k, reqs.filter((r) => r.served === k).length]).filter(([, n]) => n);
  $("#nexus-debug-summary").textContent = reqs.length
    ? `· ${counts.map(([k, n]) => `${n} ${SERVED_LABELS[k]}`).join(", ")}${sent.length ? ` · ${avg} ms average` : ""}`
    : "· none yet";
  const slowest = Math.max(1000, ...reqs.map((r) => r.duration_ms));
  $("#nexus-debug-list").replaceChildren(...reqs.slice().reverse().map((r) => {
    const failed = r.error || (r.status && r.status >= 400);
    const bar = el("div", { class: "req-bar" });
    bar.style.width = `${Math.max(2, (100 * r.duration_ms) / slowest)}%`;
    const quota = [r.hourly_remaining, r.daily_remaining].filter((n) => n !== null && n !== undefined);
    return el("details", { class: `req ${r.served}${failed ? " failed" : ""}` },
      el("summary", {},
        el("span", { class: "mono muted" }, new Date(r.at_ms).toLocaleTimeString()),
        el("span", { class: `badge req-${r.served}` }, SERVED_LABELS[r.served] || r.served),
        el("span", { class: "mono" }, `${r.method} ${r.label?.split(" · ")[0] || r.endpoint}`),
        el("span", { class: "req-time" }, bar, el("span", { class: "muted small" }, r.served === "network" ? `${r.duration_ms} ms` : "")),
        el("span", { class: failed ? "badge bad" : "muted small" }, r.status ? String(r.status) : r.error ? "error" : "")),
      el("dl", { class: "req-detail" },
        ...[
          ["Endpoint", r.endpoint],
          ["What", r.label],
          ["Answered by", SERVED_LABELS[r.served] || r.served],
          ["Priority", r.priority === "browse" ? "browsing (pauses when the quota runs low)" : "essential (downloads, sign-in)"],
          ["Status", r.status],
          ["Time", r.served === "network" ? `${r.duration_ms} ms` : null],
          ["Size", r.bytes ? fmtSize(r.bytes) : null],
          ["Requests left", quota.length ? `hourly ${r.hourly_remaining ?? "?"}, daily ${r.daily_remaining ?? "?"}` : null],
          ["Error", r.error],
        ].filter(([, v]) => v !== null && v !== undefined && v !== "").flatMap(([k, v]) => [el("dt", {}, k), el("dd", { class: "mono" }, String(v))])));
  }));
}

function setDebugMode(on) {
  debugMode = on;
  savePref("nexusDebug", on);
  $("#nexus-debug-mode").checked = on;
  $("#nexus-debug").classList.toggle("hidden", !on);
  $("#debug-terminal-side").classList.toggle("hidden", !on);
  if (!on) showDock(false);
  clearInterval(debugTimer);
  debugTimer = null;
  if (on) {
    // Downloads and update checks call Nexus too; pick those up as they happen.
    debugTimer = setInterval(() => {
      if ($("#nexus-debug").open && !document.hidden) refreshDebug().catch(() => {});
    }, 2000);
    refreshDebug().catch(() => {});
  }
}

// ---- debug terminal: docked in the sidebar (default) or its own window ---
let debugPlace = loadPref("debugPlace", "dock") === "window" ? "window" : "dock";
let dockOpen = false;

function showDock(on) {
  dockOpen = on;
  const box = $("#debug-dock");
  box.classList.toggle("hidden", !on);
  $("#sidebar").classList.toggle("has-dock", on);
  $("#debug-terminal-side").classList.toggle("on", on);
  // A fresh frame reads the whole log again; a hidden one isn't kept polling.
  if (on && !box.querySelector("iframe")) box.append(el("iframe", { src: "debug.html?docked", title: "Terminal", allow: "clipboard-write" }));
  if (!on) box.replaceChildren();
}

async function popOutDebugTerminal() {
  try {
    await invoke("open_debug_terminal");
    showDock(false);
  } catch (e) {
    toast(String(e), true);
  }
}

function openDebugTerminal() {
  if (debugPlace === "window") popOutDebugTerminal();
  else {
    showDock(true);
    savePref("debugDockHidden", false);
  }
}

// Called by the docked terminal's Pop out and Hide buttons.
window.cpmxDebugTerminal = {
  popOut: popOutDebugTerminal,
  hide: () => {
    showDock(false);
    savePref("debugDockHidden", true);
  },
};
listen("debug-dock", () => {
  showDock(true);
  savePref("debugDockHidden", false);
});

$("#nexus-debug-mode").addEventListener("change", (e) => {
  setDebugMode(e.target.checked);
  if (e.target.checked) openDebugTerminal();
});
$("#debug-place").value = debugPlace;
$("#debug-place").addEventListener("change", (e) => {
  debugPlace = e.target.value;
  savePref("debugPlace", debugPlace);
});
for (const b of document.querySelectorAll("button.debug-open")) b.addEventListener("click", openDebugTerminal);
$("#debug-terminal-side").addEventListener("click", () => {
  if (debugPlace === "dock" && dockOpen) window.cpmxDebugTerminal.hide();
  else openDebugTerminal();
});
$("#nexus-debug-clear").addEventListener("click", (e) => busy(e.target, async () => {
  await invoke("nexus_clear_requests");
  debugRequests = [];
  renderDebug();
}));
setDebugMode(debugMode);
if (debugMode && debugPlace === "dock" && loadPref("debugDockHidden", false) !== true) showDock(true);

async function refreshCacheInfo() {
  const c = await invoke("nexus_cache_info");
  $("#nexus-cache-info").textContent = c.files ? `${c.files.toLocaleString()} saved, ${fmtSize(c.bytes)}` : "Nothing saved yet";
}
$("#nexus-cache-clear").addEventListener("click", (e) => busy(e.target, async () => {
  await invoke("nexus_clear_cache");
  await refreshCacheInfo();
  toast("Saved Nexus pages cleared");
}));

const FILE_GROUPS = [
  ["MAIN", "Main files"], ["UPDATE", "Updates"], ["OPTIONAL", "Optional files"],
  ["MISCELLANEOUS", "Miscellaneous"], ["OLD_VERSION", "Old versions"],
];

// ---- mod descriptions -------------------------------------------------------
// The core turns Nexus' BBCode into a tree of known elements; this builds it
// with createElement, checking every tag again. Nothing is parsed as HTML.
const DOC_TAGS = {
  b: "b", i: "i", u: "u", s: "s", sup: "sup", sub: "sub", h2: "h3", h3: "h4", h4: "h5", quote: "blockquote",
  code: "pre", ul: "ul", ol: "ol", li: "li", p: "p", div: "div", span: "span", table: "table", tr: "tr", td: "td", th: "th",
};
const SAFE_COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20})$/;

function renderDoc(nodes, depth = 0) {
  if (!Array.isArray(nodes) || depth > 60) return [];
  return nodes.map((n) => renderDocNode(n, depth)).filter(Boolean);
}

function renderDocNode(n, depth) {
  switch (n?.t) {
    case "text": return document.createTextNode(String(n.text));
    case "br": return el("br");
    case "hr": return el("hr");
    case "link": return docLink(n.href, renderDoc(n.children, depth + 1));
    case "video": return docLink(n.url, ["▶ Video on YouTube"]);
    case "image": return docImage(n);
    case "el": {
      const kids = renderDoc(n.children, depth + 1);
      if (n.tag === "spoiler") return el("details", { class: "spoiler" }, el("summary", {}, "Spoiler"), ...kids);
      if (n.tag === "center" || n.tag === "right") return el("div", { class: `align-${n.tag}` }, ...kids);
      if (n.tag === "size") return el("span", { class: `size-${Math.min(7, Math.max(1, Number(n.size) | 0))}` }, ...kids);
      if (n.tag === "color") {
        const span = el("span", {}, ...kids);
        if (typeof n.color === "string" && SAFE_COLOR.test(n.color)) span.style.color = n.color;
        return span;
      }
      return el(DOC_TAGS[n.tag] || "span", {}, ...kids);
    }
    default: return null;
  }
}

// Links to Nexus mods and collections open here; anything else in the
// user's browser.
function docLink(href, children) {
  if (typeof href !== "string") return el("span", {}, ...children);
  return el("a", { href: "#", class: "ext", title: href, onclick: (e) => {
    e.preventDefault();
    busy(null, () => openDocLink(href));
  } }, ...(children.length ? children : [href]));
}

async function openDocLink(href) {
  const ref = await invoke("nexus_resolve", { input: href });
  if (ref?.kind === "mod") return showMod(ref.mod_id);
  if (ref?.kind === "collection") return showCollection(ref.slug, ref.revision);
  await invoke("open_web_link", { url: href });
  toast(`Opened ${new URL(href).host} in your browser`);
}

// Only Nexus' own image host is loaded (the CSP allows nothing else); other
// pictures are a button that opens them in the browser.
function docImage(n) {
  if (n.inline) {
    const img = nexusImage(n.src, "desc-img");
    if (img.tagName === "IMG") return img;
  }
  return el("button", { class: "img-placeholder", title: n.src, onclick: (e) => {
    e.preventDefault();
    busy(null, () => openDocLink(n.src));
  } }, `🖼 Picture on ${n.host}: open in browser`);
}

// The mod page's requirements, each marked with whether the user has it
// (filled in once the installed mods are checked) and how to get it.
function requirementsSection(modId, r) {
  if (!r) return null;
  const total = r.nexus.length + r.external.length + r.dlc.length;
  const statusCells = new Map(); // nexus mod id -> [status td, action td]
  const reqRow = (q, nexus) => {
    const cells = [el("td", { class: "req-state" }), el("td", { class: "actions" })];
    if (nexus && q.mod_id) statusCells.set(q.mod_id, cells);
    return el("tr", { class: q.optional ? "rec" : "" },
      el("td", {}, nexus && q.mod_id
        ? el("a", { href: "#", onclick: (e) => { e.preventDefault(); busy(null, () => showMod(q.mod_id)); } }, q.name)
        : q.url ? docLink(q.url, [q.name]) : q.name,
        q.optional ? el("span", { class: "badge rec-badge", title: "The author's note marks it optional or recommended" }, "recommended") : null),
      el("td", { class: "muted" }, q.notes || ""),
      ...(nexus ? cells : []));
  };
  const dlcLine = el("p", {}, "DLC: ", r.dlc.join(", "));
  const getMissing = el("button", { class: "hidden" }, "Get missing");
  const summary = el("p", { class: "muted small req-summary" });
  const section = el("details", { class: "requirements", open: total ? "" : null },
    el("summary", {}, total ? `Requirements (${total})` : "Requirements: none listed"),
    r.dlc.length ? dlcLine : null,
    r.nexus.length ? el("div", { class: "row" }, summary, getMissing) : null,
    r.nexus.length ? el("table", { class: "req-table" },
      el("thead", {}, el("tr", {}, el("th", {}, "Nexus requirements"), el("th", {}, "Notes"), el("th", {}, "You have"), el("th", {}))),
      el("tbody", {}, ...r.nexus.map((q) => reqRow(q, true)))) : null,
    r.external.length ? el("table", { class: "req-table" },
      el("thead", {}, el("tr", {}, el("th", {}, "Off-site requirements"), el("th", {}, "Notes"))),
      el("tbody", {}, ...r.external.map((q) => reqRow(q, false)))) : null,
    r.required_by ? el("p", { class: "muted" }, `${r.required_by.toLocaleString()} mods list this one as a requirement.`) : null);
  if (currentGame && (statusCells.size || r.dlc.length)) {
    invoke("requirement_states", { gameId: currentGame.id, nexusIds: [...statusCells.keys()] }).then((st) => {
      const deps = st.mods.map((s) => ({ ...s, name: r.nexus.find((q) => q.mod_id === s.nexus_mod_id)?.name || `Mod ${s.nexus_mod_id}` }));
      for (const d of deps) {
        const [cls, label] = DEP_STATE[d.state] || DEP_STATE.unknown;
        const [state, action] = statusCells.get(d.nexus_mod_id);
        state.replaceChildren(el("span", { class: `badge ${cls}` }, label));
        action.replaceChildren(dependencyAction(d, () => loadMods().then(() => showMod(modId))) || "");
      }
      const optional = new Set(r.nexus.filter((q) => q.optional).map((q) => q.mod_id));
      const required = deps.filter((d) => !optional.has(d.nexus_mod_id));
      const missing = required.filter((d) => d.state === "missing");
      const recMissing = deps.filter((d) => optional.has(d.nexus_mod_id) && d.state === "missing").length;
      summary.textContent = [
        missing.length ? `Missing ${missing.length} of ${required.length} required.` : required.length ? "All required present." : "",
        recMissing ? `${recMissing} recommended not installed.` : "",
      ].filter(Boolean).join(" ");
      if (missing.length > 1) {
        getMissing.classList.remove("hidden");
        getMissing.onclick = (e) => busy(e.target, () => getMissingDeps(missing));
      }
      if (r.dlc.some((n) => /phantom liberty/i.test(n))) {
        dlcLine.append(" ", el("span", { class: `badge ${st.phantom_liberty ? "ok" : "bad"}` },
          st.phantom_liberty ? "in the game folder" : "missing"));
      }
    }).catch((e) => { summary.textContent = `Couldn't check your installed mods: ${e}`; });
  }
  return section;
}

async function showMod(modId, highlightFile, refresh = false) {
  const [d, installed, have] = await Promise.all([invoke("nexus_mod_details", { modId, refresh }), installedNexusIds(), downloadedNexusFiles()]);
  refreshQuota().catch(() => {});
  refreshDebug().catch(() => {});
  const { info, files } = d;
  const sorted = [...files].sort((a, b) => (b.uploaded_timestamp || 0) - (a.uploaded_timestamp || 0));
  const groups = FILE_GROUPS.map(([cat, label]) => {
    const fs = sorted.filter((f) => (f.category_name || "MISCELLANEOUS") === cat
      || (cat === "MISCELLANEOUS" && !FILE_GROUPS.some(([c]) => c === f.category_name) && f.category_name !== "ARCHIVED" && f.category_name !== "DELETED"));
    if (!fs.length) return null;
    const body = fs.map((f) => fileRow(modId, f, highlightFile, have.has(`${modId}:${f.file_id}`)));
    return cat === "OLD_VERSION"
      ? el("details", {}, el("summary", {}, `${label} (${fs.length})`), ...body)
      : el("div", {}, el("h3", {}, label), ...body);
  });
  const shownFiles = groups.filter(Boolean).length;
  const doc = renderDoc(d.description);
  const description = el("div", { class: "bbcode" }, ...(doc.length ? doc : [d.description_text || info.summary || ""]));
  const tabs = [["description", "Description"], ["files", `Files (${files.filter((f) => f.category_name !== "ARCHIVED" && f.category_name !== "DELETED").length})`]];
  const panes = {
    description: el("div", { class: "tab-pane" },
      info.summary ? el("p", { class: "about" }, info.summary) : null,
      d.tags.length ? el("div", { class: "row tags" }, ...d.tags.map((t) => el("span", { class: "badge" }, t))) : null,
      requirementsSection(modId, d.requirements),
      description),
    files: el("div", { class: "tab-pane" },
      nexusUser?.is_premium ? null : el("p", { class: "muted" },
        "Free account: “Get from Nexus” opens the file in a CPMX2077 window. Click “Slow download” there and the file downloads and installs here by itself. "
        + "Prefer your own browser? Use “or use your browser”."),
      ...groups,
      shownFiles ? null : el("p", { class: "muted" }, "No files to download.")),
  };
  const tabBar = el("div", { class: "mod-tabs" }, ...tabs.map(([key, label]) =>
    el("button", { "data-pane": key, onclick: () => pick(key) }, label)));
  const pick = (key) => {
    tabBar.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.pane === key));
    Object.entries(panes).forEach(([k, p]) => p.classList.toggle("hidden", k !== key));
  };
  pick(highlightFile ? "files" : "description");
  const stat = (label, value) => el("div", { class: "stat" }, el("div", { class: "muted small" }, label), el("b", {}, value));
  $("#nexus-list").classList.toggle("hidden", !!browse);
  $("#nexus-result").classList.remove("hidden");
  $("#nexus-result").replaceChildren(el("div", { class: "card mod-detail" },
    el("div", { class: "row" },
      browse ? el("button", { onclick: () => {
        $("#nexus-result").classList.add("hidden");
        $("#nexus-list").classList.remove("hidden");
      } }, "← Back to results") : null,
      el("span", { class: "spacer" }),
      el("span", { class: `muted small${d.saved_copy ? " warn" : ""}` }, freshness(d.fetched_at, d.saved_copy)),
      el("button", { title: "Ask Nexus again instead of using the saved copy",
        onclick: (e) => busy(e.target, () => showMod(modId, highlightFile, true)) }, "Refresh"),
      el("button", { onclick: (e) => busy(e.target, () => invoke("nexus_open_page", { modId, fileId: null })) }, "Open on nexusmods.com")),
    el("div", { class: "mod-head" },
      nexusImage(info.picture_url, "hero"),
      el("div", {},
        el("h2", {}, info.name || `Mod ${modId}`),
        el("p", { class: "muted" }, "by ", authorLink(info.author || info.uploaded_by, info.user?.member_id, info.user?.name || info.uploaded_by),
          info.uploaded_by && info.uploaded_by !== info.author ? ` · uploaded by ${info.uploaded_by}` : ""),
        el("div", { class: "row" },
          categoriesById.has(info.category_id) ? el("span", { class: "badge" }, categoriesById.get(info.category_id).name) : null,
          installed.has(modId) ? el("span", { class: "badge ok" }, "installed") : null,
          info.contains_adult_content ? el("span", { class: "badge bad" }, "adult") : null))),
    el("div", { class: "stat-bar" },
      stat("Endorsements", fmtCount(info.endorsement_count)),
      stat("Unique DLs", fmtCount(info.mod_unique_downloads)),
      stat("Total DLs", fmtCount(info.mod_downloads)),
      stat("Version", info.version || "?"),
      stat("Last updated", fmtDate(info.updated_timestamp)),
      stat("Original upload", fmtDate(info.created_timestamp))),
    tabBar,
    panes.description,
    panes.files));
  $("main").scrollTop = 0;
}

function fileRow(modId, f, highlightFile, downloaded = false) {
  return el("div", { class: "file" },
    el("div", {},
      el("b", {}, f.name || f.file_name), " ",
      f.is_primary ? el("span", { class: "badge ok" }, "primary") : null, " ",
      f.file_id === highlightFile ? el("span", { class: "badge ok" }, "from link") : null, " ",
      downloaded ? el("span", { class: "badge", title: "This file is in your downloads, so it isn't downloaded again" }, "downloaded") : null,
      el("div", { class: "muted mono" }, `${f.file_name} · ${fmtSize(f.size_in_bytes)} · v${f.version || "?"} · ${fmtDate(f.uploaded_timestamp)}`)),
    el("div", { class: "actions" },
      nexusUser?.is_premium
        ? el("button", { class: "primary", onclick: (e) => busy(e.target, async () => {
          if (!(await requirementsGate(modId, f.file_id))) await download(modId, f.file_id);
        }) }, "Download & install")
        : el("div", {},
          el("button", { class: "primary", onclick: (e) => busy(e.target, async () => {
            if (!(await requirementsGate(modId, f.file_id))) await getFromNexus(modId, f.file_id);
          }) }, "Get from Nexus"),
          el("div", {}, el("button", { class: "link small", title: "Opens the file in your normal browser",
            onclick: (e) => busy(e.target, () => openInBrowser(modId, f.file_id)) }, "or use your browser")))));
}

async function download(modId, fileId, key = null, expires = null, replaces = null) {
  if (!currentGame) throw "Select a game first";
  const tk = nexusKey(modId, fileId);
  transferStart(tk);
  let end = "failed";
  try {
    const r = await invoke("nexus_download", {
      modId, fileId, key, expires, installTo: currentGame.id, overwrite: $("#overwrite").checked, replaces,
    });
    end = r.already_had ? "had" : "done";
    transferEnd(tk, end);
    const note = [r.already_had ? ALREADY_HAD : null,
      r.download.verified ? null : "Nexus' checksum lookup was unreachable, so the file is unverified."].filter(Boolean).join("\n") || null;
    if (r.install) await handleOutcome(r.install, note);
    else if (note) toast(note, !r.already_had);
    if (replaces && updatesByMod.delete(replaces)) updatesChanged();
  } finally {
    transferEnd(tk, end);
    endCardBar(tk);
    loadDownloads().catch(() => {});
    loadMods().catch(() => {});
  }
}

async function handleNxm(url) {
  // "Download collection" on Nexus opens a collection nxm:// link.
  const ref = await invoke("nexus_resolve", { input: url });
  if (ref?.kind === "collection") return showCollection(ref.slug, ref.revision);
  const link = await invoke("parse_nxm", { url });
  if (!nexusUser) { showTab("nexus"); throw "Connect your Nexus account first, then click the link again"; }
  if (link.expires && link.expires * 1000 < Date.now()) throw "This download link has expired; click it on Nexus again";
  // The update for an installed mod replaces the old version.
  const replaces = [...updatesByMod.values()].find((u) => u.nexus_mod_id === link.mod_id && u.nexus_file_id === link.file_id)?.mod_id ?? null;
  // Started from a mod's card: stay on the list, the card shows the progress.
  if (fromCard.delete(`${link.mod_id}:${link.file_id}`)) return download(link.mod_id, link.file_id, link.key, link.expires, replaces);
  await selectSource("nexus", false);
  showTab("nexus");
  // The page is a nicety; the download must not depend on it.
  await showMod(link.mod_id, link.file_id).catch(() => {});
  await download(link.mod_id, link.file_id, link.key, link.expires, replaces);
}

const ALREADY_HAD = "Already in your downloads, so the copy you have was used instead of downloading it again.";

// ---- files downloading ----------------------------------------------------
// One entry per file in flight, keyed "modId:fileId" for Nexus (the same key
// as the mod card's bar) and "source:id:fileId" for other sources. Each gets
// a bar in the popup at the top (side by side), on its row in Downloads and
// on its mod card in Get mods.
const transfers = new Map(); // key -> { key, name, file, done, total, state }
const transferBars = new Map(); // key -> bar in the popup
const transferRows = new Map(); // key -> row in Downloads
let transfersClearTimer = null;
let transfersFrame = 0;

const nexusKey = (modId, fileId) => `${modId}:${fileId}`;
const sourceKey = (source, id, fileId) => `${source}:${id}:${fileId}`;
const transfersActive = () => [...transfers.values()].some((t) => t.state === "downloading");

function transferStart(key, name = "", file = "") {
  clearTimeout(transfersClearTimer);
  const t = transfers.get(key);
  if (t?.state === "downloading") return t;
  // A key that finished earlier keeps its place in the row of bars.
  const n = { key, name: name || t?.name || "", file: file || t?.file || "", done: 0, total: 0, state: "downloading" };
  transfers.set(key, n);
  transfersChanged();
  return n;
}

function transferProgress(key, done, total, name, file) {
  const t = transfers.get(key) || transferStart(key);
  if (t.state !== "downloading") return;
  Object.assign(t, { done, total });
  if (name) t.name = name;
  if (file) t.file = file;
  if (!transfersFrame) transfersFrame = requestAnimationFrame(() => { transfersFrame = 0; renderTransfers(); });
}

// state: "done", "had" (already in the downloads) or "failed".
function transferEnd(key, state) {
  const t = transfers.get(key);
  if (!t || t.state !== "downloading") return;
  t.state = state;
  if (state === "done" && t.total) t.done = t.total;
  // Finished bars stay in place until every file is finished, so the
  // running ones don't move; then they clear together.
  if (!transfersActive()) {
    clearTimeout(transfersClearTimer);
    transfersClearTimer = setTimeout(() => {
      if (transfersActive()) return;
      transfers.clear();
      transfersChanged();
    }, 8000);
  }
  transfersChanged();
}

// A file started or finished: rows in Downloads and the popup change.
function transfersChanged() {
  for (const [k, b] of transferBars) if (!transfers.has(k)) { b.remove(); transferBars.delete(k); }
  renderTransfers();
  renderDownloads();
  renderQueue();
}

function transferText(t) {
  if (t.state === "done") return t.total ? `downloaded · ${fmtSize(t.total)}` : "downloaded";
  if (t.state === "had") return "already in downloads";
  if (t.state === "failed") return "failed";
  if (!t.done) return "starting";
  return `${t.total ? Math.round((100 * t.done) / t.total) + "% · " : ""}${fmtSize(t.done)}${t.total ? " of " + fmtSize(t.total) : ""}`;
}

const transferWidth = (t) => t.state === "downloading" ? (t.total ? `${(100 * t.done) / t.total}%` : "0") : "100%";
const transferName = (t) => t.name || t.file || `File ${t.key}`;

function renderTransfers() {
  const strip = $("#transfers");
  strip.querySelector(".transfers-none")?.remove();
  for (const t of transfers.values()) {
    let b = transferBars.get(t.key);
    if (!b) {
      b = el("div", { class: "transfer" }, el("div", { class: "progress-bar" }),
        el("span", { class: "transfer-name" }), el("span", { class: "transfer-state" }));
      transferBars.set(t.key, b);
      strip.append(b);
    }
    b.className = `transfer ${t.state}`;
    b.querySelector(".progress-bar").style.width = transferWidth(t);
    b.querySelector(".transfer-name").textContent = transferName(t);
    b.querySelector(".transfer-state").textContent = transferText(t);
    b.title = [t.name, t.file, transferText(t)].filter(Boolean).join("\n");
    const row = transferRows.get(t.key);
    if (row) {
      row.querySelector(".progress-bar").style.width = transferWidth(t);
      row.querySelector(".progress-text").textContent = transferText(t);
      row.querySelector(".transfer-row-name").textContent = transferName(t);
      row.querySelector(".transfer-row-file").textContent = t.name ? t.file : "";
    }
    const card = cardBars.get(t.key);
    if (card && t.state === "downloading") {
      card.querySelector(".progress-bar").style.width = transferWidth(t);
      card.querySelector(".progress-text").textContent = transferText(t);
    }
  }
  // The strip keeps its height with no file in flight (queue waiting on a click).
  if (!transfers.size) strip.append(el("span", { class: "transfers-none muted small" }, "No file downloading"));
}
renderTransfers();

listen("nxm-link", (e) => busy(null, async () => {
  const ref = await invoke("nexus_resolve", { input: e.payload });
  if (ref?.kind !== "collection" && queueTakeNxm(await invoke("parse_nxm", { url: e.payload }))) return;
  if (singleWindow && !queue.usedWindow) {
    singleWindow = false;
    invoke("nexus_window_close").catch(() => {});
  }
  await handleNxm(e.payload);
}));
listen("download-progress", (e) => {
  const { mod_id, file_id, name, file_name, done, total } = e.payload;
  transferProgress(nexusKey(mod_id, file_id), done, total, name, file_name);
  queueProgress((q) => q.kind === "nexus" && q.modId === mod_id && q.fileId === file_id, done, total);
});
listen("source-progress", (e) => {
  const { source, id, file_id, name, file_name, done, total } = e.payload;
  transferProgress(sourceKey(source, id, file_id), done, total, name, file_name);
  queueProgress((q) => q.kind === "source" && q.source === source && q.ref === id && q.file?.id === file_id, done, total);
});

// ---- other sources (GitHub, …) --------------------------------------------
let sourceInfos = []; // from source_list
let currentSource = "nexus";
const sourceQueries = {}; // source id -> { text, page } shown in its list
let sourceReq = 0;

async function loadSources() {
  sourceInfos = await invoke("source_list");
  const tile = (id, name, note, title = note) => el("button", { "data-source": id, role: "tab", title },
    SOURCE_LOGOS[id] ? el("span", { class: "source-logo" }, el("img", { src: SOURCE_LOGOS[id], alt: "" })) : null,
    el("span", { class: "source-text" },
      el("span", { class: "source-name" }, name),
      el("span", { class: "source-note" }, note)),
    el("span", { class: "source-mark" }, "Selected"));
  const notes = { github: "Frameworks and mods from releases" };
  $("#source-switch").replaceChildren(
    tile("nexus", "Nexus Mods", "Search and browse nexusmods.com"),
    ...sourceInfos.map((s) => tile(s.id, s.label, notes[s.id] || s.description, s.description)),
    tile("local", "Local archive", "A .zip, .7z or .rar on this computer"));
  document.querySelectorAll("#source-switch button").forEach((b) =>
    b.addEventListener("click", () => busy(null, () => selectSource(b.dataset.source))));
  const saved = loadPref("source", "nexus");
  await selectSource(sourceInfos.some((s) => s.id === saved) ? saved : "nexus", false);
}

async function selectSource(id, load = true) {
  currentSource = id;
  // Not saved for the local archive: the next start opens on a list of mods.
  if (id !== "local") savePref("source", id);
  document.querySelectorAll("#source-switch button").forEach((b) => {
    b.classList.toggle("active", b.dataset.source === id);
    b.setAttribute("aria-selected", String(b.dataset.source === id));
  });
  $("#source-nexus").classList.toggle("hidden", id !== "nexus");
  $("#source-other").classList.toggle("hidden", id === "nexus" || id === "local");
  $("#source-local").classList.toggle("hidden", id !== "local");
  renderSelectBar();
  if (id === "local") return;
  if (id === "nexus") {
    if (load && nexusUser && !browse) await runBrowse(startList());
    return;
  }
  const info = sourceInfos.find((s) => s.id === id);
  $("#source-desc").textContent = info.description;
  $("#source-search").placeholder = info.search_hint;
  if (load && !sourceQueries[id]) await runSourceList(id, { text: "", page: 1 });
}

async function installedRefs(source) {
  if (!currentGame) return new Set();
  const ms = await invoke("list_mods", { gameId: currentGame.id }).catch(() => []);
  return new Set(ms.filter((m) => m.source === source && m.source_ref).map((m) => m.source_ref.toLowerCase()));
}

async function runSourceList(id, q) {
  sourceQueries[id] = q;
  const req = ++sourceReq;
  const info = sourceInfos.find((s) => s.id === id);
  $("#source-result").classList.add("hidden");
  $("#source-list").classList.remove("hidden");
  $("#source-pager").classList.add("hidden");
  $("#source-list-title").textContent = "Loading…";
  try {
    let page = null;
    let listings;
    if (q.text) {
      page = await invoke("source_search", { source: id, query: { text: q.text, page: q.page } });
      listings = page.listings;
    } else {
      listings = await invoke("source_featured", { source: id });
    }
    const installed = await installedRefs(id);
    if (req !== sourceReq) return;
    $("#source-list-title").textContent = q.text
      ? `Results for “${q.text}” on ${info.label}${page.total != null ? ` · ${page.total.toLocaleString()} found` : ""}`
      : `Featured on ${info.label}`;
    $("#install-frameworks").classList.toggle("hidden", !!q.text || !listings.some((l) => l.category === "Framework"));
    $("#source-grid").replaceChildren(...listings.map((l) => listingCard(l, info, installed.has(l.id.toLowerCase()))));
    if (!listings.length) $("#source-grid").append(el("p", { class: "muted" }, "Nothing found."));
    const paged = page && (page.page > 1 || page.has_more);
    $("#source-pager").classList.toggle("hidden", !paged);
    if (paged) {
      $("#source-page").textContent = `Page ${page.page}`;
      $("#source-prev").disabled = page.page <= 1;
      $("#source-next").disabled = !page.has_more;
    }
  } catch (e) {
    if (req === sourceReq) $("#source-list-title").textContent = "";
    throw e;
  }
}

function listingCard(l, info, isInstalled) {
  const seed = { kind: "source", name: l.name, source: l.source, ref: l.id };
  return el("button", { class: cardClass(seed), title: l.name,
    onclick: (e) => selectMode ? toggleSelected(seed, e.currentTarget) : busy(null, () => showSourceDetails(l.source, l.id)) },
    el("div", { class: "mod-card-body" },
      el("div", { class: "mod-card-title" }, l.name),
      el("div", { class: "muted small" }, [l.author && `by ${l.author}`, l.version].filter(Boolean).join(" · ") || l.id),
      el("div", { class: "summary" }, l.summary || ""),
      el("div", { class: "stats" },
        l.popularity != null ? el("span", { title: info.popularity_label }, `★ ${fmtCount(l.popularity)}`) : null,
        l.downloads != null ? el("span", { title: "Downloads" }, `⬇ ${fmtCount(l.downloads)}`) : null,
        l.updated ? el("span", { title: "Last updated" }, fmtDate(l.updated)) : null,
        l.category ? el("span", { class: "badge" }, l.category) : null,
        isInstalled ? el("span", { class: "badge ok" }, "installed") : null)));
}

async function searchSource() {
  const text = $("#source-search").value.trim();
  if (text) {
    const ref = await invoke("source_resolve", { input: text });
    if (ref) {
      if (ref.source !== currentSource) await selectSource(ref.source, false);
      return showSourceDetails(ref.source, ref.id);
    }
  }
  await runSourceList(currentSource, { text, page: 1 });
}

// "a", "a and b", "a, b and c".
function listNames(names) {
  return names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

// Queue frameworks (GitHub ids; none = every missing one) with whatever they
// need first. The queue installs in order, so requirements land first.
async function installFrameworks(wanted = []) {
  if (!currentGame) throw "Select a game first";
  const plan = await invoke("framework_plan", { gameId: currentGame.id, wanted });
  if (!plan.length) return toast("All core frameworks are already installed");
  enqueue(plan.map((f) => ({ kind: "source", name: f.name, source: f.source, ref: f.id })));
}

$("#install-frameworks").addEventListener("click", (e) => busy(e.target, () => installFrameworks()));
$("#source-search-go").addEventListener("click", (e) => busy(e.target, searchSource));
$("#source-search").addEventListener("keydown", (e) => {
  if (e.key === "Enter") busy(null, searchSource);
});
$("#source-prev").addEventListener("click", (e) => busy(e.target, () => {
  const q = sourceQueries[currentSource];
  return runSourceList(currentSource, { ...q, page: Math.max(1, q.page - 1) });
}));
$("#source-next").addEventListener("click", (e) => busy(e.target, () => {
  const q = sourceQueries[currentSource];
  return runSourceList(currentSource, { ...q, page: q.page + 1 });
}));

// `replacing`: { modId, name } when the user is picking the file that
// updates an installed mod.
async function showSourceDetails(source, id, replacing = null) {
  const info = sourceInfos.find((s) => s.id === source);
  const [d, installed] = await Promise.all([invoke("source_details", { source, id }), installedRefs(source)]);
  const l = d.listing;
  const groups = [];
  for (const f of d.files) {
    let g = groups.find((x) => x.name === f.group);
    if (!g) groups.push((g = { name: f.group, files: [] }));
    g.files.push(f);
  }
  const files = groups.map((g, i) => {
    const rows = g.files.map((f) => sourceFileRow(info, l, f, replacing));
    return i < 2 ? el("div", {}, el("h3", {}, g.name), ...rows)
      : el("details", {}, el("summary", {}, `${g.name} (${g.files.length})`), ...rows);
  });
  const desc = el("div", { class: "description collapsed" }, d.description);
  const more = el("button", { class: "link", onclick: () => {
    desc.classList.toggle("collapsed");
    more.textContent = desc.classList.contains("collapsed") ? "Show all" : "Show less";
  } }, "Show all");
  const back = () => {
    if (!sourceQueries[source]) return busy(null, () => runSourceList(source, { text: "", page: 1 }));
    $("#source-result").classList.add("hidden");
    $("#source-list").classList.remove("hidden");
  };
  $("#source-list").classList.add("hidden");
  $("#source-result").classList.remove("hidden");
  $("#source-result").replaceChildren(el("div", { class: "card mod-detail" },
    el("div", { class: "row" },
      el("button", { onclick: back }, "← Back to the list"),
      el("span", { class: "spacer" }),
      el("button", { onclick: (e) => busy(e.target, () => invoke("open_url", { url: l.url })) }, `Open on ${info.label}`)),
    el("div", { class: "mod-head" },
      el("div", {},
        el("h2", {}, l.name),
        el("p", { class: "muted" }, [l.author && `by ${l.author}`, l.version && `latest ${l.version}`, l.id].filter(Boolean).join(" · ")),
        el("div", { class: "stats" },
          l.popularity != null ? el("span", {}, `★ ${fmtCount(l.popularity)} ${info.popularity_label}`) : null,
          l.updated ? el("span", {}, `Updated ${fmtDate(l.updated)}`) : null,
          l.category ? el("span", { class: "badge" }, l.category) : null,
          installed.has(l.id.toLowerCase()) ? el("span", { class: "badge ok" }, "installed") : null),
        el("p", {}, l.summary || ""),
        l.requires.length ? el("p", { class: "muted" }, `Needs ${listNames(l.requires)} to load.`) : null,
        l.requires.length && !replacing ? el("button", {
          title: `Queue ${l.name} after whatever it needs that this game doesn't have yet`,
          onclick: (e) => busy(e.target, () => installFrameworks([l.id])),
        }, "Install with what it needs") : null)),
    replacing ? el("div", { class: "card notice" },
      `The new version has several files. Pick the one that updates ${replacing.name}; the installed version is replaced once it installs.`) : null,
    d.description ? el("h3", {}, "Latest release notes") : null,
    d.description ? desc : null,
    d.description.length > 600 ? more : null,
    ...(files.length ? files : [el("p", { class: "muted" }, `${l.name} has no downloadable files on ${info.label}.`)])));
  $("main").scrollTop = 0;
}

function sourceFileRow(info, l, f, replacing) {
  const meta = [fmtSize(f.size), f.version, f.uploaded ? fmtDate(f.uploaded) : null,
    f.downloads != null ? `${fmtCount(f.downloads)} downloads` : null].filter(Boolean).join(" · ");
  return el("div", { class: "file" },
    el("div", {},
      el("b", {}, f.file_name), " ",
      f.prerelease ? el("span", { class: "badge bad" }, "pre-release") : null, " ",
      f.verifiable ? el("span", { class: "badge ok", title: `Checked against the SHA-256 checksum ${info.label} publishes` }, "checksum") : null,
      el("div", { class: "muted mono" }, meta)),
    el("div", { class: "actions" },
      f.installable
        ? el("button", { class: "primary", onclick: (e) => busy(e.target, () => sourceDownload(l.source, l.id, f, replacing?.modId ?? null)) },
          replacing ? "Update with this" : "Download & install")
        : el("button", { title: "Not an archive the installer can take: it's saved to Downloads only",
          onclick: (e) => busy(e.target, () => sourceDownload(l.source, l.id, f, null, false)) }, "Download")));
}

async function sourceDownload(source, id, f, replaces = null, install = true) {
  if (install && !currentGame) throw "Select a game first";
  const tk = sourceKey(source, id, f.id);
  transferStart(tk, "", f.file_name);
  let end = "failed";
  try {
    const r = await invoke("source_download", {
      source, id, fileId: f.id, installTo: install ? currentGame.id : null, overwrite: $("#overwrite").checked, replaces,
    });
    end = r.already_had ? "had" : "done";
    transferEnd(tk, end);
    const note = [r.already_had ? ALREADY_HAD : null, r.download.verified ? null : `${r.download.check}, so the file is unverified.`]
      .filter(Boolean).join("\n") || null;
    if (r.install) await handleOutcome(r.install, note);
    else toast([r.already_had ? null : `Downloaded ${r.download.file_name}`, note].filter(Boolean).join("\n"));
    if (replaces && updatesByMod.delete(replaces)) updatesChanged();
  } finally {
    transferEnd(tk, end);
    loadDownloads().catch(() => {});
    loadMods().catch(() => {});
  }
}

// ---- picking several mods -------------------------------------------------
let selectMode = false;
const selection = new Map(); // "nexus:107" or "github:owner/repo" -> queue seed

const seedKey = (s) => s.kind === "nexus" ? `nexus:${s.modId}` : `${s.source}:${s.ref.toLowerCase()}`;
const cardClass = (seed) => selection.has(seedKey(seed)) ? "mod-card selected" : "mod-card";

function setSelectMode(on) {
  selectMode = on;
  document.querySelectorAll(".select-mode").forEach((b) => {
    b.classList.toggle("active", on);
    b.textContent = on ? "Done selecting" : "Select several";
  });
  renderSelectBar();
}

function toggleSelected(seed, card) {
  const k = seedKey(seed);
  if (selection.has(k)) selection.delete(k); else selection.set(k, seed);
  card.classList.toggle("selected", selection.has(k));
  renderSelectBar();
}

function renderSelectBar() {
  const n = selection.size;
  $("#select-bar").classList.toggle("hidden", !n && (!selectMode || currentSource === "local"));
  $("#select-count").textContent = n ? `${n} mod${n === 1 ? "" : "s"} selected` : "Click mods to select them";
  $("#select-note").textContent = n && !nexusUser?.is_premium && [...selection.values()].some((s) => s.kind === "nexus")
    ? "Nexus mods open one by one in the Nexus window." : "";
  $("#select-queue").disabled = !n;
}

document.querySelectorAll(".select-mode").forEach((b) => b.addEventListener("click", () => setSelectMode(!selectMode)));
$("#select-clear").addEventListener("click", () => {
  selection.clear();
  document.querySelectorAll(".mod-card.selected").forEach((c) => c.classList.remove("selected"));
  renderSelectBar();
});
$("#select-queue").addEventListener("click", (e) => busy(e.target, async () => {
  if (!currentGame) throw "Select a game first";
  const seeds = [...selection.values()];
  const nexusInstalled = await installedNexusIds();
  const refs = {};
  for (const s of seeds) if (s.kind === "source" && !refs[s.source]) refs[s.source] = await installedRefs(s.source);
  const isInstalled = (s) => s.kind === "nexus" ? nexusInstalled.has(s.modId) : refs[s.source].has(s.ref.toLowerCase());
  const fresh = seeds.filter((s) => !isInstalled(s));
  const skipped = seeds.length - fresh.length;
  if (fresh.length) enqueue(fresh);
  selection.clear();
  document.querySelectorAll(".mod-card.selected").forEach((c) => c.classList.remove("selected"));
  setSelectMode(false);
  if (skipped) toast(`Left out ${skipped} already installed mod${skipped === 1 ? "" : "s"}. Use Check for updates in Installed mods to update them.`);
}));

// ---- download queue ---------------------------------------------------------
// Many mods in one go. Premium Nexus files and GitHub files download straight
// away. With a free Nexus account, one Nexus window steps through the file
// pages: the user starts each download there, and the window moves on to the
// next mod as soon as that download's nxm:// link arrives. Downloads run one
// at a time, and installs one at a time after them.
const queue = { items: [], clickItem: null, paused: false, usedWindow: false, showList: false };
let queueSeq = 0;
let downloadLane = Promise.resolve();
let installLane = Promise.resolve();

const FINISHED = new Set(["done", "downloaded", "skipped", "failed", "cancelled", "pick"]);
// Installed when everything else is done: FOMOD selections come last.
const AWAITING = new Set(["choices-wait"]);
const Q_LABEL = {
  queued: "waiting", resolving: "looking up its files", "ready-click": "waiting for the Nexus window",
  click: "in the Nexus window", "ready-download": "waiting to download", downloading: "downloading",
  "ready-install": "waiting to install", installing: "installing", choices: "FOMOD selections open",
  "choices-wait": "waiting for FOMOD selections", picking: "select the file to install",
  done: "installed", downloaded: "downloaded", skipped: "skipped", failed: "failed", cancelled: "cancelled", pick: "pick a file",
};

// Something in the queue still runs (or waits for the user).
function queueBusy() {
  return queue.items.some((q) => !FINISHED.has(q.state));
}

function enqueue(seeds) {
  if (!currentGame) throw "Select a game first";
  // Start a fresh list once everything before has finished.
  if (queue.items.every((q) => FINISHED.has(q.state))) queue.items = [];
  const added = [];
  for (const s of seeds) {
    if ([...queue.items, ...added].some((q) => !FINISHED.has(q.state) && seedKey(q) === seedKey(s))) continue;
    added.push({ ...s, id: ++queueSeq, state: "queued", note: "", progress: null, gameId: currentGame.id });
  }
  // All in the list first, so "mod 2 of 5" counts are right from the start.
  queue.items.push(...added);
  queue.paused = false;
  renderQueue();
  added.forEach(startItem);
  if (added.length) toast(`Added ${added.length} mod${added.length === 1 ? "" : "s"} to the download queue`);
}

// The one obvious file of a mod, or null when the user has to choose.
function pickNexusFile(files) {
  const main = files.filter((f) => f.category_name === "MAIN");
  return main.find((f) => f.is_primary) || (main.length === 1 ? main[0] : null);
}
// A repository with pre-releases only (CyberHID 0.x): its newest pre-release.
function pickSourceFile(files) {
  const installable = files.filter((f) => f.installable);
  const stable = installable.filter((f) => !f.prerelease);
  const pool = stable.length ? stable : installable;
  const newest = pool.filter((f) => f.group === pool[0]?.group);
  return newest.length === 1 ? newest[0] : null;
}

// A mod with several files to choose from: ask which one, one dialog at a
// time. False when the user skipped it.
let pickLane = Promise.resolve();
function pickFile(it) {
  const run = async () => {
    if (it.state === "cancelled") return false;
    it.state = "picking";
    renderQueue();
    let options;
    try {
      options = it.kind === "nexus"
        ? (await invoke("nexus_mod_details", { modId: it.modId })).files
          .filter((f) => ["MAIN", "OPTIONAL", "UPDATE"].includes(f.category_name))
          .map((f) => ({ value: f.file_id, label: f.name || f.file_name,
            sub: [f.category_name === "MAIN" ? "main file" : f.category_name.toLowerCase(), f.version && `v${f.version}`, fmtSize(f.size_in_bytes), fmtDate(f.uploaded_timestamp)].filter(Boolean).join(" · ") }))
        : (await invoke("source_details", { source: it.source, id: it.ref })).files.filter((f) => f.installable)
          .map((f) => ({ value: f, label: f.file_name, sub: [f.group, f.prerelease ? "pre-release" : null, fmtSize(f.size)].filter(Boolean).join(" · ") }));
    } catch (e) {
      finishItem(it, "failed", String(e));
      return false;
    }
    if (it.state === "cancelled") return false;
    if (!options.length) { finishItem(it, "failed", "no installable files"); return false; }
    const choice = await chooseDialog({
      title: "Several files: select the file to install",
      text: `${it.name} has ${options.length} files. Select the one to install; the others are not downloaded.`,
      options, okLabel: "Install this file", cancelLabel: "Skip this mod",
    });
    if (it.state === "cancelled") return false;
    if (choice === null) { finishItem(it, "skipped", "no file selected"); return false; }
    if (it.kind === "nexus") it.fileId = choice; else it.file = choice;
    return true;
  };
  const p = pickLane.then(run);
  pickLane = p.catch(() => false);
  return p;
}

let pickerClose = null; // closes an open chooseDialog as cancelled
// A list of options in a dialog; resolves with the picked option's value,
// or null when cancelled.
function chooseDialog({ title, text, options, okLabel = "OK", cancelLabel = "Cancel" }) {
  const box = $("#picker");
  $("#picker-title").textContent = title;
  $("#picker-text").textContent = text;
  let picked = 0;
  $("#picker-list").replaceChildren(...options.map((o, i) => {
    const input = el("input", { type: "radio", name: "picker-choice" });
    input.checked = i === 0;
    input.addEventListener("change", () => { picked = i; });
    return el("label", { class: "plugin" }, input, " ", el("b", {}, o.label), o.sub ? el("div", { class: "muted small" }, o.sub) : null);
  }));
  $("#picker-ok").textContent = okLabel;
  $("#picker-cancel").textContent = cancelLabel;
  box.classList.remove("hidden");
  return new Promise((resolve) => {
    const close = (v) => { box.classList.add("hidden"); pickerClose = null; resolve(v); };
    pickerClose = () => close(null);
    $("#picker-ok").onclick = () => close(options[picked].value);
    $("#picker-cancel").onclick = () => close(null);
  });
}

async function startItem(it) {
  try {
    if (it.kind === "nexus" && it.fileId === undefined) {
      it.state = "resolving";
      renderQueue();
      const d = await invoke("nexus_mod_details", { modId: it.modId });
      it.name = d.info.name || it.name;
      // No obvious file: the window opens the Files tab and takes whichever
      // file the user downloads.
      it.fileId = pickNexusFile(d.files)?.file_id ?? null;
    }
    if (it.kind === "source" && it.file === undefined) {
      it.state = "resolving";
      renderQueue();
      const d = await invoke("source_details", { source: it.source, id: it.ref });
      it.name = d.listing.name;
      it.file = pickSourceFile(d.files);
    }
  } catch (e) {
    return finishItem(it, "failed", String(e));
  }
  if (it.state === "cancelled") return;
  if (it.kind === "source") {
    if (!it.file && !(await pickFile(it))) return;
    return scheduleDownload(it);
  }
  if (it.kind === "nexus" && nexusUser?.is_premium) {
    if (!it.fileId && !(await pickFile(it))) return;
    return scheduleDownload(it);
  }
  if (it.kind === "nexus" && !nexusUser) return finishItem(it, "failed", "connect your Nexus account first");
  // Already downloaded: no need to click for it again.
  const have = it.fileId && await invoke("find_download", { key: { kind: "nexus", mod_id: it.modId, file_id: it.fileId } }).catch(() => null);
  if (it.state === "cancelled") return;
  if (have) return scheduleDownload(it);
  it.state = "ready-click";
  advanceClick();
}

function queueStep(it) {
  return { position: queue.items.indexOf(it) + 1, total: queue.items.length, name: it.name };
}

// Show the next mod waiting for a click in the Nexus window, in queue order.
function advanceClick() {
  renderQueue();
  if (queue.clickItem || queue.paused) return;
  const next = queue.items.find((q) => q.state === "ready-click");
  if (!next) {
    // Nothing left to click: the window has done its job.
    const more = queue.items.some((q) => q.state === "queued" || q.state === "resolving");
    if (!more && queue.usedWindow) {
      queue.usedWindow = false;
      invoke("nexus_window_close").catch(() => {});
    }
    return;
  }
  queue.clickItem = next;
  queue.usedWindow = true;
  next.state = "click";
  renderQueue();
  invoke("nexus_open_in_app", { modId: next.modId, fileId: next.fileId, queue: queueStep(next) }).catch((e) => {
    if (queue.clickItem === next) queue.clickItem = null;
    finishItem(next, "failed", String(e));
    advanceClick();
  });
}

// An nxm:// link for a queued Nexus file: queue its download and move the
// Nexus window on. False for links the queue isn't waiting for.
function queueTakeNxm(link) {
  const waiting = (q) => (q.state === "click" || q.state === "ready-click") && q.kind === "nexus"
    && q.modId === link.mod_id && (!q.fileId || q.fileId === link.file_id);
  const it = queue.clickItem && waiting(queue.clickItem) ? queue.clickItem : queue.items.find(waiting);
  if (!it) return false;
  if (link.expires && link.expires * 1000 < Date.now()) return false;
  it.fileId = link.file_id;
  it.link = link;
  if (queue.clickItem === it) queue.clickItem = null;
  scheduleDownload(it);
  advanceClick();
  return true;
}

function scheduleDownload(it) {
  it.state = "ready-download";
  renderQueue();
  downloadLane = downloadLane.then(() => runDownload(it));
}

async function runDownload(it) {
  if (it.state !== "ready-download") return;
  it.state = "downloading";
  renderQueue();
  const tk = it.kind === "nexus" ? nexusKey(it.modId, it.fileId) : sourceKey(it.source, it.ref, it.file.id);
  transferStart(tk, it.name, it.kind === "nexus" ? "" : it.file.file_name);
  let end = "failed";
  try {
    const r = it.kind === "nexus"
      ? await invoke("nexus_download", { modId: it.modId, fileId: it.fileId, key: it.link?.key ?? null, expires: it.link?.expires ?? null,
        installTo: null, overwrite: false, replaces: null })
      : await invoke("source_download", { source: it.source, id: it.ref, fileId: it.file.id, installTo: null, overwrite: false, replaces: null });
    it.downloadId = r.download_id;
    end = r.already_had ? "had" : "done";
    if (r.already_had) it.note = "already downloaded";
    if (!r.download.verified) it.note = it.kind === "nexus" ? "unverified: Nexus checksum lookup failed" : r.download.check;
  } catch (e) {
    return finishItem(it, "failed", String(e));
  } finally {
    transferEnd(tk, end);
    loadDownloads().catch(() => {});
  }
  if (it.kind === "source" && !it.file.installable) return finishItem(it, "downloaded", it.note);
  it.state = "ready-install";
  renderQueue();
  installLane = installLane.then(() => runInstall(it));
}

async function runInstall(it) {
  it.state = "installing";
  renderQueue();
  try {
    const outcome = await invoke("install_download", { downloadId: it.downloadId, gameId: it.gameId, overwrite: $("#overwrite").checked, replaces: it.replaces ?? null });
    if (outcome.status === "needs_choices") {
      // The FOMOD selections wait until every other mod is in.
      it.state = "choices-wait";
      it.outcome = outcome;
      renderQueue();
      return;
    }
    if (it.replaces && updatesByMod.delete(it.replaces)) updatesChanged();
    finishItem(it, "done", it.note);
  } catch (e) {
    finishItem(it, "failed", String(e));
  } finally {
    loadMods().catch(() => {});
    runChoices();
  }
}

// Once nothing else is left to download or install, open the waiting FOMOD
// installers one after another.
let choicesOpen = false;
async function runChoices() {
  if (choicesOpen) return;
  const pending = queue.items.filter((q) => !FINISHED.has(q.state) && !AWAITING.has(q.state));
  const next = queue.items.find((q) => q.state === "choices-wait");
  if (pending.length || !next) return;
  choicesOpen = true;
  next.state = "choices";
  renderQueue();
  try {
    const report = await runWizard(next.outcome);
    next.outcome = null;
    if (!report) finishItem(next, "downloaded", "FOMOD installer cancelled; the archive is in Downloads");
    else {
      if (next.replaces && updatesByMod.delete(next.replaces)) updatesChanged();
      finishItem(next, "done", next.note);
    }
  } catch (e) {
    finishItem(next, "failed", String(e));
  } finally {
    choicesOpen = false;
    loadMods().catch(() => {});
  }
  runChoices();
}

// A Nexus mod's state in the download queue ("failed: …"), or "".
function queueNote(modId) {
  const it = [...queue.items].reverse().find((q) => q.kind === "nexus" && q.modId === modId);
  return it ? `${Q_LABEL[it.state]}${it.note ? `: ${it.note}` : ""}` : "";
}

let queueClearTimer = null;
function finishItem(it, state, note = "") {
  it.state = state;
  it.note = note || "";
  it.progress = null;
  renderQueue();
  window.collectionQueueTick?.();
  runChoices();
  if (queue.items.length && queue.items.every((q) => FINISHED.has(q.state))) {
    const c = (s) => queue.items.filter((q) => q.state === s).length;
    const attention = c("failed") + c("pick") > 0;
    toast(`Download queue finished: ${queueSummary()}`, attention);
    loadDownloads().catch(() => {});
    // Linux setup the new mods need, offered once the queue is done.
    loadSetup(true).catch(() => {});
    // Failures stay listed; a clean run clears itself.
    clearTimeout(queueClearTimer);
    if (attention) { queue.showList = true; renderQueue(); }
    else {
      const finished = queue.items;
      queueClearTimer = setTimeout(() => {
        if (queue.items === finished && !queueBusy()) { queue.items = []; renderQueue(); }
      }, 10000);
    }
  }
}

function queueSummary() {
  const n = (s) => queue.items.filter((q) => q.state === s).length;
  return [[n("done"), "installed"], [n("downloaded"), "downloaded only"], [n("skipped"), "skipped"],
    [n("pick"), "need you to pick a file"], [n("failed"), "failed"], [n("cancelled"), "cancelled"]]
    .filter(([k]) => k).map(([k, w]) => `${k} ${w}`).join(", ");
}

function queueSkip() {
  const it = queue.clickItem;
  if (!it) return;
  queue.clickItem = null;
  finishItem(it, "skipped");
  advanceClick();
}

function queueCancel() {
  queue.clickItem = null;
  queue.paused = false;
  // Downloads the user already started in the Nexus window still finish.
  for (const q of queue.items) {
    if (["queued", "resolving", "ready-click", "click", "picking"].includes(q.state) || (q.state === "ready-download" && !q.link)) {
      finishItem(q, "cancelled");
    } else if (q.state === "choices-wait") {
      invoke("cancel_install", { token: q.outcome.token }).catch(() => {});
      finishItem(q, "downloaded", "cancelled before the FOMOD selections; the archive is in Downloads");
    }
  }
  pickerClose?.();
  queue.usedWindow = false;
  invoke("nexus_window_close").catch(() => {});
  renderQueue();
}

// The user closed the Nexus window mid-queue: wait until they resume.
function queueWindowClosed() {
  const it = queue.clickItem;
  if (!it) return;
  queue.clickItem = null;
  queue.paused = true;
  it.state = "ready-click";
  renderQueue();
}

let progressFrame = 0;
function queueProgress(match, done, total) {
  const it = queue.items.find((q) => q.state === "downloading" && match(q));
  if (!it) return;
  it.progress = total ? done / total : null;
  if (!progressFrame) progressFrame = requestAnimationFrame(() => { progressFrame = 0; renderQueue(); });
}

// The downloads panel floats at the bottom of the page area. While it is
// shown, the page gets that much empty space at its end, so nothing stays
// hidden under it; nothing above moves when it opens, grows or closes.
function placePopup() {
  const pop = $("#queue");
  const main = $("main");
  const root = document.documentElement.style;
  if (pop.classList.contains("hidden")) {
    main.style.paddingBottom = "";
    root.removeProperty("--popup-h");
    return;
  }
  const r = main.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(main).paddingLeft) || 0;
  pop.style.left = `${r.left + pad}px`;
  pop.style.width = `${main.clientWidth - 2 * pad}px`;
  main.style.paddingBottom = `${pop.offsetHeight + 24}px`;
  // Toasts sit above the panel.
  root.setProperty("--popup-h", `${pop.offsetHeight + 12}px`);
}
const popupObserver = new ResizeObserver(placePopup);
popupObserver.observe($("main"));
popupObserver.observe($("#queue"));

function setPopupShown(show) {
  const pop = $("#queue");
  if (pop.classList.contains("hidden") !== show) return;
  pop.classList.toggle("hidden", !show);
  placePopup();
}

// The popup when only single downloads run (no queue).
function renderTransfersOnly() {
  const all = [...transfers.values()];
  const running = all.filter((t) => t.state === "downloading").length;
  const failed = all.filter((t) => t.state === "failed").length;
  $("#queue-title").textContent = running
    ? `Downloading ${running} file${running === 1 ? "" : "s"}`
    : `Downloads finished: ${all.length - failed} done${failed ? `, ${failed} failed` : ""}`;
  $("#queue-now").textContent = "";
  $("#queue-bar").style.width = `${(100 * (all.length - running)) / all.length}%`;
  for (const id of ["#queue-show", "#queue-skip", "#queue-cancel", "#queue-toggle", "#queue-items"]) $(id).classList.add("hidden");
  $("#queue-clear").classList.toggle("hidden", !!running);
}

function renderQueue() {
  const items = queue.items;
  setPopupShown(items.length > 0 || transfers.size > 0);
  if (!items.length) {
    if (transfers.size) renderTransfersOnly();
    return;
  }
  $("#queue-toggle").classList.remove("hidden");
  const finished = items.filter((q) => FINISHED.has(q.state)).length;
  const active = finished < items.length;
  const c = queue.clickItem;
  const busyItem = items.find((q) => q.state === "downloading") || items.find((q) => ["installing", "choices", "picking"].includes(q.state));
  const waiting = items.filter((q) => q.state === "choices-wait");
  $("#queue-title").textContent = active ? `Download queue: ${finished} of ${items.length} done` : `Download queue finished: ${queueSummary()}`;
  $("#queue-bar").style.width = `${(100 * finished) / items.length}%`;
  $("#queue-now").textContent = queue.paused ? "Paused because the Nexus window was closed."
    : c ? `In the Nexus window: click “Slow download” for ${c.name}${c.fileId ? "" : " (pick the file you want)"}.`
    : busyItem ? `${Q_LABEL[busyItem.state][0].toUpperCase()}${Q_LABEL[busyItem.state].slice(1)}: ${busyItem.name}`
    : waiting.length ? `Waiting for FOMOD selections: ${waiting.map((q) => q.name).join(", ")}. The installers open after the other mods are installed.` : "";
  $("#queue-show").classList.toggle("hidden", !c && !queue.paused);
  $("#queue-show").textContent = queue.paused ? "Resume" : "Show Nexus window";
  $("#queue-skip").classList.toggle("hidden", !c);
  $("#queue-cancel").classList.toggle("hidden", !active);
  $("#queue-clear").classList.toggle("hidden", active);
  $("#queue-toggle").textContent = queue.showList ? "Hide list" : "Show list";
  $("#queue-items").classList.toggle("hidden", !queue.showList);
  if (!queue.showList) return;
  const badge = { done: "badge ok", failed: "badge bad", pick: "badge bad", cancelled: "badge", skipped: "badge", "choices-wait": "badge warn" };
  $("#queue-items").replaceChildren(...items.map((q) => el("li", {},
    el("span", { class: "q-name", title: q.name }, q.name),
    q.note ? el("span", { class: "muted small q-note" }, q.note) : null,
    el("span", { class: badge[q.state] || "badge" },
      q.state === "downloading" && q.progress != null ? `downloading ${Math.round(q.progress * 100)}%` : Q_LABEL[q.state]))));
}

$("#queue-skip").addEventListener("click", queueSkip);
$("#queue-cancel").addEventListener("click", queueCancel);
$("#queue-clear").addEventListener("click", () => {
  clearTimeout(queueClearTimer);
  queue.items = [];
  // Finished bars go too; files still downloading keep theirs.
  for (const [k, t] of transfers) if (t.state !== "downloading") transfers.delete(k);
  transfersChanged();
});
$("#queue-toggle").addEventListener("click", () => { queue.showList = !queue.showList; renderQueue(); });
$("#queue-show").addEventListener("click", (e) => busy(e.target, async () => {
  if (queue.paused) {
    queue.paused = false;
    advanceClick();
  } else if (queue.clickItem) {
    await invoke("nexus_open_in_app", { modId: queue.clickItem.modId, fileId: queue.clickItem.fileId, queue: queueStep(queue.clickItem) });
  }
}));
listen("queue-control", (e) => (e.payload === "skip" ? queueSkip() : queueCancel()));
listen("nexus-window-closed", queueWindowClosed);

// ---- downloads ------------------------------------------------------------
// One row per mod; a mod with several downloaded versions is a folder that
// opens to show them, newest first, like in a file manager.
let openFolders = new Set(loadPref("downloadsOpen", []));
let downloadGroups = [];
let downloadsInstalled = [];
const CHANNEL_TITLE = {
  stable: "A regular release",
  beta: "A test build (beta, alpha, release candidate or preview): newer features, more likely to break",
  nightly: "An automatic development build: the newest changes, least tested",
};

function channelBadge(ch) {
  return el("span", { class: `badge channel ${ch}`, title: CHANNEL_TITLE[ch] || "" }, ch);
}

function channelShown(ch) {
  const f = $("#downloads-channel").value;
  return !f || (f === "stable" ? ch === "stable" : ch !== "stable");
}

async function loadDownloads() {
  const [groups, installed, where] = await Promise.all([
    invoke("list_download_groups"),
    currentGame ? invoke("list_mods", { gameId: currentGame.id }).catch(() => []) : [],
    invoke("downloads_location").catch(() => null),
  ]);
  downloadGroups = groups;
  downloadsInstalled = installed;
  if (where) $("#downloads-where").textContent = where.path;
  renderDownloads();
}

// SQLite datetime('now') text (UTC) as local date and time.
function fmtDbTime(s) {
  if (!s) return "—";
  const d = new Date(s.includes("T") ? s : `${s.replace(" ", "T")}Z`);
  return isNaN(d) ? s : d.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

function fmtDbDate(s) {
  if (!s) return "—";
  const d = new Date(s.includes("T") ? s : `${s.replace(" ", "T")}Z`);
  return isNaN(d) ? s : d.toLocaleDateString(undefined, { dateStyle: "short" });
}

const dateCell = (s) => el("td", { class: "date", title: s ? `${s} UTC` : "" }, fmtDbTime(s));

// Sorting: a column's value for one download. Folders sort by their newest
// version, by the latest date, or by their total size.
let dlSort = loadPref("downloadsSort", { key: "downloaded", dir: -1 });
const DL_SORT = {
  name: (d) => d.title || d.mod_name || d.file_name,
  version: (d) => d.version || "",
  game_version: (d) => d.game_version || "",
  source: (d) => sourceLabel({ ...d, source: d.source || "nexus" }),
  size: (d) => d.size,
  downloaded: (d) => d.downloaded_at || "",
  installed: (d) => installedFor(d)?.installed_at || "",
};
// Columns that start newest or largest first.
const DL_DESC_FIRST = new Set(["size", "downloaded", "installed"]);

function groupSortValue(g, entries) {
  const key = DL_SORT[dlSort.key] || DL_SORT.downloaded;
  if (dlSort.key === "name") return g.name;
  if (dlSort.key === "size") return entries.reduce((n, e) => n + e.size, 0);
  if (dlSort.key === "downloaded" || dlSort.key === "installed") return entries.map(key).sort().pop() || "";
  return key(entries[0]);
}

function downloadMatches(d, q) {
  return [d.title, d.mod_name, d.file_name, d.version, d.game_version, d.channel, sourceLabel({ ...d, source: d.source || "nexus" })]
    .filter(Boolean).join(" ").toLowerCase().includes(q);
}

// A file still downloading: a row with its progress bar on top of the list.
function transferRow(t) {
  const row = el("tr", { class: "downloading", "data-key": `t:${t.key}` },
    el("td", {}),
    el("td", {}, el("b", { class: "transfer-row-name" }, transferName(t)), el("div", { class: "muted mono transfer-row-file" }, t.name ? t.file : "")),
    el("td", { colspan: 8 }, el("div", { class: "progress row-progress" },
      el("div", { class: "progress-bar", style: `width: ${transferWidth(t)}` }), el("span", { class: "progress-text" }, transferText(t)))));
  transferRows.set(t.key, row);
  return row;
}

function renderDownloads() {
  const rows = [];
  const shownIds = [];
  let shownAny = false;
  const q = $("#downloads-filter").value.trim().toLowerCase();
  transferRows.clear();
  for (const t of transfers.values()) if (t.state === "downloading") rows.push(transferRow(t));
  const shown = [];
  for (const g of downloadGroups) {
    let entries = g.entries.filter((e) => channelShown(e.channel));
    if (q && !`${g.name} ${g.mod_name || ""}`.toLowerCase().includes(q)) entries = entries.filter((e) => downloadMatches(e, q));
    if (entries.length) shown.push({ g, entries, v: groupSortValue(g, entries) });
  }
  const cmp = (a, b) => typeof a === "number" ? a - b : a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  shown.sort((a, b) => {
    // Downloads without a value stay at the bottom either way.
    if (!a.v !== !b.v) return a.v ? -1 : 1;
    return dlSort.dir * cmp(a.v, b.v) || cmp(a.g.name, b.g.name);
  });
  for (const { g, entries } of shown) {
    shownAny = true;
    shownIds.push(...entries.map((e) => e.id));
    if (entries.length === 1) {
      rows.push(downloadRow(entries[0], 0));
      continue;
    }
    // A search opens the folders it found something in.
    const open = openFolders.has(g.key) || !!q;
    const installedEntry = entries.find((e) => installedFor(e));
    const newest = entries[0];
    const toggle = () => {
      if (openFolders.has(g.key)) openFolders.delete(g.key); else openFolders.add(g.key);
      savePref("downloadsOpen", [...openFolders]);
      renderDownloads();
    };
    const channels = ["stable", "beta", "nightly"].filter((c) => entries.some((e) => e.channel === c));
    rows.push(el("tr", { class: "folder", "data-key": `g:${g.key}`, onclick: (e) => { if (e.target.tagName !== "BUTTON" || e.target.classList.contains("twisty")) toggle(); } },
      el("td", {}, dlSel.box(entries.map((e) => e.id), `all ${entries.length} versions of ${g.name}`)),
      el("td", {},
        el("button", { class: "twisty", "aria-expanded": String(open), title: open ? "Hide versions" : "Show versions" }, open ? "▾" : "▸"),
        el("span", { class: "folder-icon", "aria-hidden": "true" }, "📁"),
        el("b", {}, g.name),
        g.mod_name ? el("span", { class: "muted small" }, ` from ${g.mod_name}`) : null,
        el("span", { class: "muted small" }, ` · ${entries.length} versions`),
        installedEntry ? el("span", { class: "badge ok" }, `${installedEntry.version || "one"} ${installedFor(installedEntry).status === "installed" ? "installed" : "installed, off"}`) : null),
      el("td", {}, newest.version || "—", " ", newest.channel === "stable" ? null : channelBadge(newest.channel),
        channels.length > 1 ? el("div", { class: "muted small" }, channels.join(", ")) : null),
      el("td", {}, [...new Set(entries.map((e) => e.game_version).filter(Boolean))].join(", ") || "—"),
      el("td", {}, ...sourcesOf(entries).flatMap((m) => [sourceBadge(m), " "])),
      el("td", {}, fmtSize(entries.reduce((n, e) => n + e.size, 0))),
      dateCell(entries.map((e) => e.downloaded_at).sort().pop()),
      dateCell(installedEntry && installedFor(installedEntry).installed_at),
      el("td", {}),
      el("td", {})));
    if (open) rows.push(...entries.map((e) => downloadRow(e, 1, sourcesOf(g.entries).length > 1)));
  }
  $("#downloads-empty").textContent = downloadGroups.length ? "Nothing matches this filter." : "Nothing downloaded yet.";
  $("#downloads-empty").classList.toggle("hidden", shownAny || transferRows.size > 0);
  document.querySelectorAll("#tab-downloads th.sortable").forEach((th) => {
    th.classList.toggle("asc", th.dataset.sort === dlSort.key && dlSort.dir > 0);
    th.classList.toggle("desc", th.dataset.sort === dlSort.key && dlSort.dir < 0);
  });
  // Rows added or removed above the visible part (a download starting or
  // finishing) don't move the rows on screen: the first visible row keeps
  // its place.
  const main = $("main");
  const top = main.getBoundingClientRect().top;
  const anchor = main.scrollTop > 0 ? [...$("#downloads-body").children].find((r) => r.getBoundingClientRect().bottom > top) : null;
  const before = anchor?.getBoundingClientRect().top;
  $("#downloads-body").replaceChildren(...rows);
  const again = anchor && rows.find((r) => r.dataset.key === anchor.dataset.key);
  if (again) main.scrollTop += again.getBoundingClientRect().top - before;
  dlSel.render(shownIds);
}

function installedFor(d) {
  return downloadsInstalled.find((x) => x.archive_sha256 && x.archive_sha256 === d.sha256);
}

// One entry per source an item's files came from, for its badges.
const sourcesOf = (entries) => [...new Map(entries.map((e) => ({ ...e, source: e.source || "nexus" })).map((e) => [sourceLabel(e), e])).values()];

// `mixed`: the folder holds files from several sources, so each row names its own.
function downloadRow(d, depth, mixed = false) {
  const m = installedFor(d);
  const up = m && updatesByMod.get(m.id);
  const checked = d.checked || (d.verified ? "MD5 matches Nexus" : "unverified");
  return el("tr", { class: depth ? "child" : "", "data-key": `d:${d.id}` },
    el("td", {}, dlSel.box([d.id], d.file_name)),
    el("td", {}, el("div", { class: depth ? "indent" : "" },
      depth ? null : el("b", {}, d.title || d.mod_name || d.file_name),
      depth || !d.title || d.title === d.mod_name || !d.mod_name ? null : el("span", { class: "muted small" }, ` from ${d.mod_name} `),
      m ? el("span", { class: "badge ok" }, m.status === "installed" ? "installed" : "installed, off")
        : d.on_disk ? el("span", { class: "badge", title: "Not installed in the selected game. Install puts it in." }, "not installed") : null,
      d.on_disk ? null : el("span", { class: "badge bad", title: d.path }, "file missing"),
      el("div", { class: "muted mono", title: d.path }, d.file_name))),
    el("td", {}, d.version || "—", " ", channelBadge(d.channel),
      up ? el("div", { class: "badge ok" }, `${up.latest} available`) : null),
    el("td", {}, d.game_version || "—"),
    el("td", {}, depth && !mixed ? null : sourceBadge({ ...d, source: d.source || "nexus" })),
    el("td", {}, fmtSize(d.size)),
    dateCell(d.downloaded_at),
    dateCell(m?.installed_at),
    el("td", {}, el("span", { class: d.verified ? "badge ok" : "badge bad", title: `SHA-256 ${d.sha256}` }, checked)),
    el("td", { class: "actions" },
      up ? el("button", {
        class: "update",
        title: up.to_stable ? `${m.version} is a pre-release (a test build). ${up.latest} is the release most mods are built against.` : "",
        onclick: (e) => busy(e.target, () => applyUpdate(up)),
      }, up.to_stable ? `Switch to stable ${up.latest}` : `Update to ${up.latest}`) : null, " ",
      m || !d.on_disk ? null : el("button", {
        onclick: (e) => busy(e.target, async () => {
          if (!currentGame) throw "Select a game first";
          // Another version of this mod is installed: switch to this one.
          let other = downloadsInstalled.find((x) => sameMod(x, d));
          if (other && !(await dialog.ask(`${other.name} ${other.version || ""} (${other.archive_name}) is installed. Replace it with ${d.version || d.file_name}?`,
            { title: "Switch version", kind: "info", okLabel: "Replace it", cancelLabel: "No" }))) {
            // A Nexus mod can have several files meant to go in together.
            if (!(await dialog.ask(`Install ${d.file_name} next to ${other.archive_name} instead?`, { title: "Switch version", kind: "info" }))) return;
            other = null;
          }
          const r = await invoke("install_download", { downloadId: d.id, gameId: currentGame.id, overwrite: $("#overwrite").checked, replaces: other?.id ?? null });
          await handleOutcome(r);
          loadDownloads().catch(() => {});
        }),
      }, downloadsInstalled.some((x) => sameMod(x, d)) ? "Switch to this" : "Install"), " ",
      el("button", {
        class: "danger",
        title: m ? "The installed mod keeps working; only the downloaded archive is deleted" : "",
        onclick: (e) => busy(e.target, async () => {
          if (!(await dialog.ask(`Delete ${d.file_name}${d.version ? ` (${d.version})` : ""} from your downloads?`, { title: "Delete download", kind: "warning" }))) return;
          await invoke("delete_download", { downloadId: d.id });
          loadDownloads().catch(() => {});
        }),
      }, "Delete")));
}

// Whether an installed mod is another version of a download: the two are in
// one Downloads item. Separate files of one Nexus page (add-on packs, optional
// files) are separate items; a featured GitHub mod shares its Nexus page's.
function sameMod(m, d) {
  if (m.archive_sha256 === d.sha256) return false;
  const groupOf = (pred) => downloadGroups.find((g) => g.entries.some(pred));
  const mine = groupOf((e) => e.id === d.id);
  const theirs = groupOf((e) => e.sha256 === m.archive_sha256 || (m.nexus_file_id && e.nexus_file_id === m.nexus_file_id));
  if (mine && theirs) return mine === theirs;
  // The installed version's download was deleted: compare where it came from.
  const from = (e) => m.nexus_mod_id ? e.nexus_mod_id === m.nexus_mod_id
    : !!m.source_ref && e.source === m.source && e.source_ref?.toLowerCase() === m.source_ref.toLowerCase();
  return !!mine?.entries.some(from) && (!m.nexus_mod_id || m.name === mine.name);
}

const dlSel = rowSelection($("#downloads-body"), $("#downloads-select-all"), () => {
  const list = selectedDownloads();
  $("#downloads-bulk").classList.toggle("hidden", !list.length);
  $("#downloads-bulk-count").textContent = `${list.length} selected · ${fmtSize(list.reduce((n, d) => n + d.size, 0))}`;
});
const selectedDownloads = () => downloadGroups.flatMap((g) => g.entries).filter((d) => dlSel.ids.has(d.id));

$("#downloads-bulk-delete").addEventListener("click", (e) => busy(e.target, async () => {
  const list = selectedDownloads();
  if (!list.length) return;
  const installed = list.filter((d) => installedFor(d)).length;
  const ok = await dialog.ask(`Delete ${list.length} download${list.length === 1 ? "" : "s"} (${fmtSize(list.reduce((n, d) => n + d.size, 0))})?\n\n`
    + `${nameList(list.map((d) => `${d.file_name}${d.version ? ` (${d.version})` : ""}`))}`
    + (installed ? `\n\n${installed} of them installed: those mods stay installed; only the archives are deleted.` : ""),
  { title: "Delete downloads", kind: "warning", okLabel: "Delete", cancelLabel: "Cancel" });
  if (!ok) return;
  // Entries sharing one file go together on the first delete.
  const byPath = [...new Map(list.map((d) => [d.path, d])).values()];
  const failed = [];
  for (const d of byPath) {
    try { await invoke("delete_download", { downloadId: d.id }); } catch (err) { failed.push(`${d.file_name}: ${err}`); }
  }
  bulkReport(`Deleted ${byPath.length - failed.length} of ${byPath.length}`, failed);
}).finally(() => loadDownloads().catch(() => {})));
$("#downloads-bulk-clear").addEventListener("click", () => dlSel.clear());

document.querySelectorAll("#tab-downloads th.sortable").forEach((th) => th.addEventListener("click", () => {
  const key = th.dataset.sort;
  dlSort = { key, dir: dlSort.key === key ? -dlSort.dir : DL_DESC_FIRST.has(key) ? -1 : 1 };
  savePref("downloadsSort", dlSort);
  renderDownloads();
}));
$("#downloads-filter").addEventListener("input", renderDownloads);
$("#downloads-channel").value = loadPref("downloadsChannel", "");
$("#downloads-channel").addEventListener("change", () => {
  savePref("downloadsChannel", $("#downloads-channel").value);
  renderDownloads();
});
$("#downloads-expand").addEventListener("click", () => {
  const folders = downloadGroups.filter((g) => g.entries.length > 1).map((g) => g.key);
  const allOpen = folders.every((k) => openFolders.has(k));
  openFolders = allOpen ? new Set() : new Set(folders);
  $("#downloads-expand").textContent = allOpen ? "Open all folders" : "Close all folders";
  savePref("downloadsOpen", [...openFolders]);
  renderDownloads();
});
document.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.goto)));

// ---- download location (Settings) ----------------------------------------
async function refreshLocation() {
  const loc = await invoke("downloads_location");
  $("#dl-location").textContent = loc.path;
  $("#dl-location-default").classList.toggle("hidden", !loc.is_default);
  $("#dl-reset").classList.toggle("hidden", loc.is_default);
  $("#downloads-where").textContent = loc.path;
}

function moveSummary(r) {
  const lines = [`Moved ${r.moved} file${r.moved === 1 ? "" : "s"}.`];
  if (r.missing.length) lines.push(`${r.missing.length} listed file${r.missing.length === 1 ? " was" : "s were"} already gone.`);
  if (r.failed.length) lines.push(`Couldn't move ${r.failed.length}; they stay where they were:`, ...r.failed.slice(0, 4));
  return lines.join("\n");
}

async function changeLocation(path) {
  const count = (await invoke("list_downloads")).length;
  let move = false;
  if (count) {
    move = await dialog.ask(
      `Move the ${count} file${count === 1 ? "" : "s"} you've already downloaded to the new folder too? They're sorted into one folder per mod.\n\n`
      + "If you leave them, they stay where they are and keep working from there.",
      { title: "Download location", kind: "info", okLabel: "Move them", cancelLabel: "Leave them" });
  }
  const r = await invoke("set_downloads_location", { path, moveFiles: move });
  await refreshLocation();
  toast(move ? `Download location changed.\n${moveSummary(r)}` : "Download location changed. New downloads go there.", r.failed.length > 0);
  if ($("#tab-downloads").classList.contains("active")) loadDownloads().catch(() => {});
}

$("#dl-change").addEventListener("click", (e) => busy(e.target, async () => {
  const path = await dialog.open({ directory: true, title: "Where should downloads be saved?" });
  if (path) await changeLocation(path);
}));
$("#dl-reset").addEventListener("click", (e) => busy(e.target, () => changeLocation(null)));
$("#dl-organize").addEventListener("click", (e) => busy(e.target, async () => {
  const r = await invoke("organize_downloads");
  toast(r.moved || r.failed.length ? moveSummary(r) : "Everything is already in its mod's folder.", r.failed.length > 0);
}));

// ---- game versions (Installed mods) --------------------------------------
// A ribbon of every game version seen, newest on the right. Picking one
// shows the mods installed on it and, for an older version, what changed in
// the mod list since the game moved on.
let gameVersions = [];
let ribbonPick = null; // index into gameVersions, or null for all

function versionLabel(v) {
  return v.version || (v.build_id ? `build ${v.build_id}` : "unknown");
}

async function loadVersionRibbon() {
  if (!currentGame) return;
  const gameId = currentGame.id;
  const list = await invoke("game_version_history", { gameId });
  if (currentGame?.id !== gameId) return;
  const before = ribbonPick != null ? gameVersions[ribbonPick] : null;
  gameVersions = list;
  ribbonPick = before ? list.findIndex((v) => v.id === before.id && v.version === before.version) : null;
  if (ribbonPick === -1) ribbonPick = null;
  renderVersionRibbon();
}

// The version filter next to the tag filter, and the ribbon of versions
// with their mod profiles (profiles.js).
function renderVersionRibbon() {
  const sel = $("#mods-version");
  sel.classList.toggle("hidden", gameVersions.length < 2);
  // Two versions with one exe version (a Steam hotfix) are told apart by build.
  const dupe = (v) => gameVersions.filter((x) => x.version === v.version).length > 1;
  sel.replaceChildren(el("option", { value: "" }, `All game versions (${mods.length} mods)`),
    ...gameVersions.map((v, i) => el("option", { value: String(i) },
      `Installed on ${versionLabel(v)}${dupe(v) && v.build_id ? ` · ${v.build_id}` : ""}${v.current ? " (current)" : ""}: ${v.mod_ids.length}`)));
  sel.value = ribbonPick == null ? "" : String(ribbonPick);
  renderProfiles();
}
$("#mods-version").addEventListener("change", (e) => {
  ribbonPick = e.target.value === "" ? null : Number(e.target.value);
  renderMods();
  showLoadout().catch((err) => toast(String(err), true));
});

// Filter for the installed list: mods installed on the picked version.
function ribbonFilter(m) {
  if (ribbonPick == null) return true;
  return gameVersions[ribbonPick]?.mod_ids.includes(m.id) ?? true;
}

async function showLoadout() {
  const box = $("#version-loadout");
  const v = ribbonPick != null ? gameVersions[ribbonPick] : null;
  if (!v || v.current) {
    box.classList.toggle("hidden", !v);
    if (v) box.replaceChildren(el("p", { class: "muted" },
      `Showing the ${v.mod_ids.length} mods installed or updated since the game became ${versionLabel(v)}. `
      + "Mods from older versions are still installed; pick an older version to see them."));
    return;
  }
  if (v.id == null || !v.snapshot_count) {
    box.classList.remove("hidden");
    box.replaceChildren(el("p", { class: "muted" },
      `Showing the mods installed while the game was ${versionLabel(v)}. They may need an update for the current version. `
      + "CPMX2077 hadn't recorded your full mod list for this version yet."));
    return;
  }
  const l = await invoke("game_version_loadout", { gameId: currentGame.id, id: v.id });
  const n = (c) => l.mods.filter((m) => m.change === c).length;
  const LABEL = { same: "unchanged", updated: "updated since", disabled: "turned off since", enabled: "turned on since", removed: "removed since" };
  const summary = ["same", "updated", "disabled", "enabled", "removed"].filter((c) => n(c)).map((c) => `${n(c)} ${LABEL[c]}`);
  if (l.added.length) summary.push(`${l.added.length} added since`);
  box.classList.remove("hidden");
  box.replaceChildren(
    el("p", {}, `When the game updated from ${versionLabel(v)}${l.left_at ? ` on ${l.left_at.slice(0, 10)}` : ""}, you had `,
      el("b", {}, `${l.mods.length} mods`), `: ${summary.join(", ")}.`),
    el("p", { class: "muted small" }, "The list below shows the mods still installed that were installed on that version; they may need an update for the current one."),
    el("details", {},
      el("summary", {}, "Mod list on that version"),
      el("table", {},
        el("thead", {}, el("tr", {}, el("th", {}, "Mod"), el("th", {}, "Version then"), el("th", {}, "Now"))),
        el("tbody", {}, ...l.mods.map((m) => el("tr", { class: m.change === "removed" ? "off" : "" },
          el("td", {}, el("b", {}, m.name), m.enabled ? null : el("span", { class: "badge" }, "was off"),
            el("div", { class: "muted mono" }, m.archive_name)),
          el("td", {}, m.version || "—"),
          el("td", {}, el("span", { class: `badge${m.change === "removed" ? " bad" : m.change === "same" ? "" : " ok"}` },
            m.change === "updated" ? `updated to ${m.now_version || "another file"}` : LABEL[m.change]))))))));
}

// ---- sidebar width ------------------------------------------------------
// Drag the divider to resize the left menu; double-click resets it. A
// dragged width is kept between launches; the docked debug terminal fills
// whatever width the menu has.
const SIDEBAR_MIN = 220, SIDEBAR_MAX = 640;
function clampSidebar(px) {
  // Leave the main area at least 360px however wide the menu is dragged.
  const max = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, window.innerWidth - 360));
  return Math.round(Math.min(max, Math.max(SIDEBAR_MIN, px)));
}
// null clears the user width, so the stylesheet default applies again.
function setSidebarWidth(px, save = true) {
  const root = document.documentElement.style;
  if (px == null) root.removeProperty("--sidebar-width");
  else root.setProperty("--sidebar-width", `${clampSidebar(px)}px`);
  if (save) savePref("sidebarWidth", px == null ? null : clampSidebar(px));
  $("#sidebar-resizer").setAttribute("aria-valuenow", Math.round($("#sidebar").getBoundingClientRect().width));
}
(() => {
  const handle = $("#sidebar-resizer");
  const current = () => $("#sidebar").getBoundingClientRect().width;
  const saved = () => Number(loadPref("sidebarWidth", null)) || null;
  handle.setAttribute("aria-valuemin", SIDEBAR_MIN);
  handle.setAttribute("aria-valuemax", SIDEBAR_MAX);
  setSidebarWidth(saved(), false);
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX, startW = current();
    document.body.classList.add("resizing");
    const move = (ev) => setSidebarWidth(startW + ev.clientX - startX, false);
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing");
      savePref("sidebarWidth", Math.round(current()));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  handle.addEventListener("dblclick", () => setSidebarWidth(null));
  handle.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 50 : 10;
    if (e.key === "ArrowLeft") setSidebarWidth(current() - step);
    else if (e.key === "ArrowRight") setSidebarWidth(current() + step);
    else if (e.key === "Home") setSidebarWidth(null);
    else return;
    e.preventDefault();
  });
  // A smaller window shrinks the menu if needed; the saved width is kept.
  window.addEventListener("resize", () => setSidebarWidth(saved(), false));
})();

// ---- agent access ------------------------------------------------------
$("#copy-mcp").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#mcp-cmd").textContent); toast("Copied"); }
  catch { toast("Select the command and copy it manually", true); }
});

// ---- boot ---------------------------------------------------------------
// After every script has run: modpacks.js and graph.js add to the mod list
// and diagnostics.
window.addEventListener("DOMContentLoaded", async () => {
  await busy(null, loadSources);
  await busy(null, detect);
  await busy(null, refreshNexus);
  await busy(null, refreshSso);
  $("#show-adult").checked = await invoke("nexus_show_adult");
  await busy(null, refreshLocation);
  $("#mcp-cmd").textContent = await invoke("mcp_command");
  firstRunTour();
  const links = await invoke("startup_links");
  for (const l of links) await busy(null, () => handleNxm(l));
  // Quietly, so a slow or rate-limited source doesn't hold up the window.
  checkUpdates(true).catch(() => { $("#updates-note").textContent = ""; });
});
