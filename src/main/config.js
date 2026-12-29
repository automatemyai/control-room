"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// The user's private settings: ~/.control-room/config.json, never in any repo.
// Read at first use, then again whenever the file is saved (watchConfig): a few keys take effect at once, the rest
// show "Settings changed" with Restart (lib/configlive.js LIVE). Missing or broken → {} and whatever needs a setting stays quiet.
//   project          the repo the shared-repo pieces watch (flush queue, mail scripts, self-check self-tests)
//   sourceDir        Switchboard's source folder (self-check starts its throwaway sessions there: claude trusts it)
//   robotOwnersFile  the JSON owner rows for the Mac robots
//   appOrigin        the web app the Inbox reads (https://host, no path): the sidebar link's host, the desk, sidebar chat
//                    and Inbox routes. Unset → the Inbox is off and no link is taken.
//   uploadOrigin     the only place the app's upload tickets may point (https://host). Unset → no file is sent.
//   serverRobotsUrl  a page listing the server's own robots, linked under the Mac robots. Unset → no link.
//   roster           the user's agents, one row each: { key (its tmux window name), name, letter? (a lane: "A: Data Ingest"),
//                    desk?, muted? (muted until the user unmutes it) }. lib/agents.js parseRoster checks the rows.
//                    Unset → no agents.
//   linkRules        which Dia profile a link opens in: [{ host (that host or any subdomain), space (the profile's
//                    name) }]. lib/linkroute.js parseLinkRules checks the rows. Unset → links open plainly.
//   linkBrowser      the browser links open in on this Mac, by bundle id (the link router's parseLinkBrowser checks
//                    it; its helper reads it too). Unset → Safari. Profiles (linkRules) work only when it is Dia's.
//   linkApps         links that open in a Mac app here, ahead of the laptop switch: [{ host (exactly that host),
//                    app (the app's bundle id) }]. The link router's parseLinkApps checks the rows; its helper reads
//                    them too. Unset → no link is handed to an app.
//   watchdogDir      the lanes watchdog's folder: its manifest.json (when it last ran, each lane's launch markers) and
//                    the model switch's model-requests/ and model-results/. Unset → no model switch, no watchdog reads.
//   watchdogLogs     the folder of the watchdog's daily watchdog-<YYYY-MM-DD>.log files. Unset → no log line shown.
//   watchdogJob      the watchdog's launchd label, started at once when a model pick waits. Unset → never started.
//   parkedDirs       the account switch's parked Claude accounts: absolute folders, each signed in once with
//                    CLAUDE_CONFIG_DIR=<folder> claude /login. Unset → only the main sign-in, no switch.
//   phoneHost        the phone door's https name (a bare host, e.g. "mac.example.ts.net", proxied to the phone server):
//                    the passkeys' RP ID, the pages' origin, the alerts' contact, the mail sidebar's address.
//                    Unset → the phone door, its alerts and the mail sidebar are off.
//   addons           the add-ons turned on: names of folders under src/addons/ (e.g. ["robots"]). src/main/addons.js checks
//                    the names. Unset → none: core runs alone.
//   launchMarks      env names a Run carries over from its agent's launch (the watchdog manifest's env), e.g. a marker
//                    the project's hooks name an agent by. Unset → none.
//   launchSettings   the command that prints one agent's --settings file, as an argv: "{KEY}" becomes its roster key in
//                    upper case, e.g. ["node", "/path/profiles.mjs", "--path", "{KEY}"]. Empty output = no --settings; a
//                    failure launches without one (logged). A row's own `settings` wins. Roster rows may also carry `env`
//                    ({NAME: plain word}): markers every launch from here sets (SPEC "Start button" › Launch profile).
//   leanStart        { on, enforce, mockups }: lean start (SPEC "Lean start"). on → an agent with no row `settings` and
//                    no launchSettings launches with ~/.control-room/lean-settings.json (lean-mockups.json for a key
//                    in mockups); enforce (default on) → the restarter puts a drifted agent back on it. agents: { key:
//                    settings block } → that agent launches with lean-agent-<key>.json (base + extra + block). Unset → off.
//   selfTests        project scripts the Self-check runs with --self-test (SPEC "Self-check", Claude Code signals): paths
//                    relative to `project`, e.g. ["scripts/watchdog.mjs"]; a red exit code fails the check. Unset → none.
//   integrator       the integrator add-on's lead agent: a roster key (addons/integrator/main.js). Unset → no lead.
//   restarterTeam    the background restarter's team jobs while the integrator add-on is on: { lines: { lead, boot,
//                    profile }, registry, profileWakes } (addons/integrator/main.js teamFrom checks it; SPEC "Background
//                    restarter" › A team of agents). Unset → the core lines, no registry, no profile wakes.
//   restarterShadow  true: where watchdogDir is set, the background restarter's job runs anyway in plan-only mode (SPEC
//                    "Background restarter" › Shadow run): it reads the Mac and logs what it WOULD do, driving nothing.
//                    Anything else → no job beside the watchdog.
//   keeper           the agent that keeps Switchboard: a roster key. It owns Switchboard's own robot rows (the
//                    Self-check, Claude Code signals) and gets their "Have X fix it" asks. Unset → those rows have no owner.
//   browsersDir      the folder the project's browser launcher registers its held Chromes in (<pid>-<login>.json each,
//                    SPEC "Browser live view"); Switchboard's hand-over marks go under it too. Unset → no live view and
//                    no "Unlisted Chrome" rows.
//   userName         the user's first name, as agents read it in Switchboard's notes to them ("Sam ran your 2
//                    commands…", "Sam declined this…") and on the phone's passkey. Unset → "The user".
//   loginWords       how a browser login's parts are written: { "acme": "Acme", "homedepot": "Home Depot" } (a
//                    lower-cased part, or all of a login's parts joined). Unset → each part capitalized.
//   holdSends        the live sends the Hold message names, as one plain line ("email, texts, payments, pushes" when
//                    unset): the user's own services, e.g. "email, chat, texts, payments, pushes".
//   prompts          a team's own wording for Broadcast's saved messages and their card hints, by id (wrap, back, tidy,
//                    hold, context): { "wrap": { "text": "…", "hint": "…" } }, either part optional. A text is one line
//                    of at most 700 characters ({sends} and {lead} are filled in), a hint one line of at most 40
//                    (lib/broadcast.js promptsFrom checks it). Unset or bad → the built-in wording.
//   loginTrim        login parts dropped from either end of the name: a runner prefix, a company or agent suffix
//                    (["assistant", "acme"] turns "assistant-portal-acme" into "Portal"). Unset → none.
//   weatherStation   the National Weather Service station the aquarium's weather reads (4 letters/digits, e.g. "KORD";
//                    upper-cased). Unset → no weather watch: the tank draws plain.
//   robots           the robots add-on's catalog (robotsCatalog checks it): { prefix (the launchd label prefix listed,
//                    "com.example."), runDir (the robots' own run files, absolute), ownerKey (robotOwnersFile's key for a
//                    robot, "{label}" filled in), names, words, purposes, runLogs }. Unset → only Switchboard's own rows.
//   workflows        the workflows add-on's list (addons/workflows/lib.js parseWorkflows checks it): up to 12 of
//                    { id, name (the strip's words), dir (absolute: the folder the lead writes its run files in) }.
//   screenshotsDir   the user's screenshots folder (absolute; src/keeper/screenshots.md is how the keeper sets it up).
//                    Unset → Screenshots is off: no part, icon, phone tab, + menu row, Find action or folder read.
//   fish             the aquarium's creature per agent: { agent key: species id from lib/aquarium.js SPECIES } (e.g.
//                    { "A": "tang", "Fixer": "crab" }); lib/aquarium.js assignFrom checks it. Unset → each roster agent its own creature in roster order (defaultAssign).
//   groupNames       the sidebar's two headings (also the phone's Agents screen, Find's group and Broadcast's quick
//                    pick): { agents: the roster rows not on the desk, desk: the rows with desk true }, each a short
//                    plain name (letters, digits, spaces, ' and -; at most 24). Unset or bad → "Agents" and "Desk".
//                    Also { one, many }: the app's word for one agent and for several in its own sentences
//                    (Self-check's plain words); letters, spaces, ' and -; both or neither. Unset → "agent", "agents".
//   compactPrep      what the ring's Compact message asks an agent to do before it signs off, as one plain line that
//                    follows "Before you compact: " (e.g. "update NOTES.md for everything you changed this session").
//                    Unset → "save anything from this session that must not be lost, wherever this project keeps its notes".
//   dbWriteWords     the user's own script names that write to their database (["db-push", "_sql.mjs"]): Run's confirm
//                    flags a command naming one as "Writes to the database" (lib/shellcmd.js riskOf). Up to 20, each 3 to
//                    60 letters, digits, . _ or -. Unset → only the built-in signs (psql, supabase db, SQL write verbs).
//   appIdPrefix      the installed apps' bundle-id prefix ("com.example"), read only by the install (lib/appid.js).
//                    Unset or malformed → "local".
//   tmuxSession      the tmux session holding the agents' windows (letters, digits, _ and -, spaces inside; at most 40).
//                    Unset or anything else → "cc" (lib/agents.js TMUX_SESSION).
//   devServers       shared dev servers Switchboard runs outside every agent (SPEC "Dev servers"): [{ id (letters,
//                    digits, -), name (the project's own name), dir (absolute: the folder holding node_modules/next), port,
//                    readyPath ("/" when unset), stopLock (absolute: the build lock a stop takes first) }]. lib/devservers.js
//                    parseDevServers checks the rows. Unset → no Dev servers area and no lane command.
//   macName          what the user calls this Mac, shown under "Switchboard" on the phone's sign-in page ("Office
//                    Mac"): letters, digits, spaces, . ' -; at most 40. Unset or anything else → no line there.

//   deviceOnly       true: this Mac runs Switchboard with no window and no Dock icon (SPEC "Device-only mode"), for a
//                    Mac the user does not sit at. Read only with the link add-on on; anything else → a window as usual.
//   linkAgentMessages  Unset or true: this Mac's agents message agents on a linked Mac and take theirs, once a Mac is linked.
//                    false: they do not (on by default, his 2026-12-20 11:34 AM CST; the old key linkAgentSends, saved
//                    off that morning by a misread ask, is ignored) (live: read each time; the switch in Settings › Macs, or the menu bar
//                    icon of a Mac with no window, saves it)
//                    (hooks/cr-send.mjs; SPEC "Agents' messages across Macs"). Needed on both Macs.
//   phoneDirect      Unset or true: with a Tailscale phone address, the phone app another Mac of the tailnet served
//                    may call this Mac itself once the phone was paired here, or the Mac is linked (SPEC "One phone,
//                    every Mac directly"; on by default, his 2026-12-20 12:28 PM CST). false: off. Read at start.
//   phonePages       Unset or true: the phone app's neutral page (https://automatemyai.github.io/control-room/app/) may
//                    pair this Mac by QR and call it with a token (SPEC "Phone pairing redesign"; on by default, his
//                    2026-12-22). false: off.
//                    Read at start.
//   deviceRestarter  true: on a deviceOnly Mac, the background restarter is on (it has no Settings to turn it on in;
//                    addons/link/setup-cli.js asks and writes it). Read only in device-only mode.

const fs = require("fs");
const os = require("os");
const path = require("path");

const FILE = path.join(crHome(os.homedir()), "config.json");

function parseConfig(text) {
  try {
    const c = JSON.parse(text);
    return c && typeof c === "object" && !Array.isArray(c) ? c : {};
  } catch { return {}; }
}

let cached = null;
function config() {
  if (!cached) {
    let text = "";
    try { text = fs.readFileSync(FILE, "utf8"); } catch { /* none yet */ }
    cached = parseConfig(text);
  }
  return cached;
}

// A saved file's text: a JSON object → the new settings, else null (half-written, broken or missing: the old ones stay).
function strictConfig(text) {
  if (typeof text !== "string") return null;
  try { const c = JSON.parse(text); return c && typeof c === "object" && !Array.isArray(c) ? c : null; } catch { return null; }
}

// One key saved by the app itself (a switch in Settings): every other setting is kept as it is, the file stays
// private (0600) and is replaced whole (a temp file beside it, then a rename), so the watch below reads it as any
// other save. A file that does not read as settings is left alone. → { ok: true } | { ok: false, error }
const saveKey = (key, value, file = FILE) => editKey(key, () => value, file);
// The same save for a key whose new value comes from the one in the FILE now (never the cache, which trails a save by
// the watch's debounce: two quick edits would lose the first). fn(value now) → the new value, or undefined to change
// nothing ({ ok: false, error: "refused" }).
function editKey(key, fn, file = FILE) {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { /* none yet */ }
  const c = text.trim() ? strictConfig(text) : {};
  if (!c) return { ok: false, error: "config.json doesn't read as settings, so nothing was changed." };
  const value = fn(c[key]);
  if (value === undefined) return { ok: false, error: "refused" };
  c[key] = value;
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.cr-${process.pid}-${Date.now().toString(36)}.tmp`);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, JSON.stringify(c, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) { try { fs.unlinkSync(tmp); } catch { /* not made */ } return { ok: false, error: `Couldn't save the setting (${(e && e.code) || "error"}).` }; }
  return { ok: true };
}

// Live settings (SPEC "Settings take effect"): watch the file's FOLDER (an editor or the keeper's python saves by
// replacing the file, which ends a watch on the file itself) and, debounceMs after the last event naming it, read it
// again. A good read replaces the cache and calls onChange(old, next); a bad one keeps the cache and says nothing.
// file / get / set are for tests (a temp file, a private cache). Returns stop().
function watchConfig(onChange, { file = FILE, debounceMs = 300, get = config, set = (c) => { cached = c; } } = {}) {
  const dir = path.dirname(file), base = path.basename(file);
  let timer = null, watcher = null;
  const read = () => {
    timer = null;
    let text = null;
    try { text = fs.readFileSync(file, "utf8"); } catch { return; }
    const next = strictConfig(text);
    if (!next) return;
    const old = get();
    set(next);
    try { onChange(old, next); } catch { /* a listener's fault never stops the watch */ }
  };
  try {
    watcher = fs.watch(dir, (_ev, name) => {
      if (name && String(name) !== base) return;
      clearTimeout(timer);
      timer = setTimeout(read, debounceMs);
    });
    watcher.on("error", () => { try { watcher.close(); } catch { /* gone */ } });
  } catch { return () => {}; } // no folder yet: settings stay as read
  return () => { clearTimeout(timer); try { watcher.close(); } catch { /* gone */ } };
}

// An absolute path setting, else "" (never a relative path: it would resolve against whatever folder the app runs in).
function absPath(c, key) {
  const v = c && c[key];
  return typeof v === "string" && path.isAbsolute(v) ? v : "";
}

// An https origin setting ("https://host[:port]", nothing after it), else "".
function httpsOrigin(c, key) {
  const v = c && c[key];
  if (typeof v !== "string") return "";
  let u;
  try { u = new URL(v); } catch { return ""; }
  const bare = (u.pathname === "/" || u.pathname === "") && !u.search && !u.hash && !u.username && !u.password;
  return u.protocol === "https:" && bare && v.replace(/\/$/, "") === u.origin ? u.origin : "";
}

// An https link setting, else "".
function httpsUrl(c, key) {
  const v = c && c[key];
  if (typeof v !== "string") return "";
  try { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password ? u.toString() : ""; } catch { return ""; }
}

// A list of absolute paths, each kept once; anything else in the list is dropped.
function absPaths(c, key) {
  const v = c && c[key];
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((p) => typeof p === "string" && path.isAbsolute(p)).map((p) => path.resolve(p)))];
}

// A bare DNS host name ("mac.example.ts.net": letters, digits, hyphens, at least one dot; no scheme, port or path),
// lower-cased, else "".
function hostName(c, key) {
  const v = c && c[key];
  if (typeof v !== "string" || v.length > 253) return "";
  const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
  const h = v.toLowerCase();
  return new RegExp(`^${label}(?:\\.${label})+$`).test(h) ? h : "";
}

// A short display name (letters, spaces, . ' -; at most 40), trimmed, else "".
function displayName(c, key) {
  const v = c && c[key];
  if (typeof v !== "string") return "";
  const t = v.trim();
  return t.length <= 40 && /^\p{L}[\p{L} .'-]*$/u.test(t) ? t : "";
}

// A launchd label ("com.example.job"), else "".
function launchdLabel(c, key) {
  const v = c && c[key];
  return typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v) ? v : "";
}

// A path inside the project, or "" when no project is set.
function projectPath(...parts) {
  const dir = absPath(config(), "project");
  return dir ? path.join(dir, ...parts) : "";
}

// The browser login names (lib/activity.js shortLogin): loginWords' keys lower-case letters and digits, values short
// plain words; loginTrim's parts lower-case letters and digits. Anything else is dropped.
function loginNames(c) {
  const w = c && c.loginWords, t = c && c.loginTrim, part = (k) => typeof k === "string" && /^[a-z0-9]{1,40}$/.test(k);
  const words = {};
  if (w && typeof w === "object" && !Array.isArray(w)) {
    for (const [k, v] of Object.entries(w)) if (part(k) && typeof v === "string" && /^[\p{L}\p{N}][\p{L}\p{N} .&'-]{0,39}$/u.test(v)) words[k] = v;
  }
  return { words, trim: Array.isArray(t) ? [...new Set(t.filter(part))] : [] };
}

const appOrigin = () => httpsOrigin(config(), "appOrigin");
const uploadOrigin = () => httpsOrigin(config(), "uploadOrigin");
const serverRobotsUrl = () => httpsUrl(config(), "serverRobotsUrl");
const rosterRows = () => (Array.isArray(config().roster) ? config().roster : []);
const watchdogDir = () => absPath(config(), "watchdogDir");
const restarterShadow = () => config().restarterShadow === true;
const deviceOnly = () => config().deviceOnly === true;
const deviceRestarter = () => config().deviceRestarter === true;
// Agents' messages across linked Macs (SPEC "Agents' messages across Macs"): on once a Mac is linked, unless the user
// turned it off here (`false`). Unset is on; it does nothing without the link add-on and a linked Mac.
const agentSendsOn = (c) => !(c && c.linkAgentMessages === false); // pure, for the test. On unless set false (his 2026-12-20 11:34 AM CST).
const linkAgentSends = () => agentSendsOn(config()); // config key linkAgentMessages
// One phone app, every Mac directly (SPEC "One phone, every Mac directly"): off unless the user set this on a Mac.
// true / false as set, null unset (on by default: phone/direct.js mode).
const phoneDirect = () => (config().phoneDirect === true ? true : config().phoneDirect === false ? false : null);
// The neutral phone page (SPEC "Phone pairing redesign"): off unless set true here.
const phonePages = () => config().phonePages !== false;
const browsersDir = () => absPath(config(), "browsersDir");
const watchdogLogs = () => absPath(config(), "watchdogLogs");
const watchdogJob = () => launchdLabel(config(), "watchdogJob");
const parkedDirs = () => absPaths(config(), "parkedDirs");
const phoneHost = () => hostName(config(), "phoneHost");
const phoneOrigin = () => (phoneHost() ? "https://" + phoneHost() : "");
const userName = () => displayName(config(), "userName");
const keeper = () => (typeof config().keeper === "string" && config().keeper ? config().keeper : null);
const addons = () => require("./addons").parseAddonNames(config().addons);
const loginNamesNow = () => loginNames(config());
// One short plain line (letters, digits, spaces, , . & ' -; at most 120), trimmed, else "".
function plainLine(c, key) {
  const v = c && c[key];
  if (typeof v !== "string") return "";
  const t = v.trim();
  return t.length <= 120 && /^[\p{L}\p{N}][\p{L}\p{N} ,.&'-]*$/u.test(t) ? t : "";
}
const holdSends = () => plainLine(config(), "holdSends");
const prompts = () => require("../lib/broadcast").promptsFrom(config().prompts);
// The sidebar's two headings: each part a short plain name, else its default.
function groupNamesFrom(c) {
  const g = c && c.groupNames, o = g && typeof g === "object" && !Array.isArray(g) ? g : {};
  const name = (v, d) => (typeof v === "string" && /^[\p{L}\p{N}][\p{L}\p{N} '-]{0,23}$/u.test(v.trim()) ? v.trim() : d);
  return { agents: name(o.agents, "Agents"), desk: name(o.desk, "Desk") };
}
// The app's word for one agent and for several, in its own sentences (Self-check): two short lowercase-or-not plain words, both or neither.
function agentWordsFrom(c) {
  const g = c && c.groupNames, o = g && typeof g === "object" && !Array.isArray(g) ? g : {};
  const ok = (v) => typeof v === "string" && /^\p{L}[\p{L} '-]{0,23}$/u.test(v.trim());
  return ok(o.one) && ok(o.many) ? { one: o.one.trim(), many: o.many.trim() } : { one: "agent", many: "agents" };
}
const groupNames = () => ({ ...groupNamesFrom(config()), ...agentWordsFrom(config()) });
const compactPrep = () => plainLine(config(), "compactPrep");
// selfClear: { on, clearAt } (lib/selfclear.js settings; SPEC "Self-clear"). Unset = off.
const selfClear = () => require("../lib/selfclear").settings(config());
// leanStart: { on, enforce, mockups, agents } (lib/leanstart.js settingsOf; SPEC "Lean start"). Unset = off. Live.
const leanStart = () => require("../lib/leanstart").settingsOf(config());
// What the user calls this Mac (letters, digits, spaces, . ' -; at most 40), trimmed, else "".
const macNameFrom = (c) => { const v = c && c.macName, t = typeof v === "string" ? v.trim() : ""; return /^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,39}$/u.test(t) ? t : ""; };
const macName = () => macNameFrom(config());
// A National Weather Service station id (4 letters or digits), upper-cased, else "".
function stationId(c, key) {
  const v = c && c[key];
  return typeof v === "string" && /^[A-Za-z0-9]{4}$/.test(v) ? v.toUpperCase() : "";
}
const weatherStation = () => stationId(config(), "weatherStation");
// The robots add-on's catalog (addons/robots/lib.js setCatalog). Each part checked on its own; a bad part is dropped.
const ROBOT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const shortText = (v, max) => typeof v === "string" && v.length <= max && v.trim() === v && v.length > 0 && !/[\u0000-\u001f\u007f]/.test(v);
function textMap(o, keyOk, valOk) {
  const out = {};
  if (o && typeof o === "object" && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) if (keyOk(k) && valOk(v)) out[k] = v;
  return out;
}
function robotsCatalog(c) {
  const r = c && c.robots;
  if (!r || typeof r !== "object" || Array.isArray(r)) return { prefix: "", runDir: "", ownerKey: "", names: {}, words: {}, purposes: {}, runLogs: {} };
  const id = (k) => ROBOT_ID.test(k);
  const prefix = typeof r.prefix === "string" && /^[A-Za-z0-9][A-Za-z0-9.-]{0,60}\.$/.test(r.prefix) ? r.prefix : "";
  const ownerKey = typeof r.ownerKey === "string" && r.ownerKey.length <= 200 && r.ownerKey.split("{label}").length === 2 &&
    /^[A-Za-z0-9._/{}-]+$/.test(r.ownerKey) && !r.ownerKey.split("/").includes("..") ? r.ownerKey : "";
  const logPart = (x) => typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(x);
  return { prefix, runDir: absPath(r, "runDir"), ownerKey,
    names: textMap(r.names, id, (v) => shortText(v, 60)),
    words: textMap(r.words, (k) => /^[a-z0-9]{1,40}$/.test(k), (v) => shortText(v, 40)),
    purposes: textMap(r.purposes, id, (v) => shortText(v, 200)),
    runLogs: textMap(r.runLogs, id, (v) => Array.isArray(v) && v.length > 0 && v.length <= 8 && v.every(logPart)) };
}
const robots = () => robotsCatalog(config());
// launchSettings: 1–8 strings, each one line, ≤1024 chars; anything else → none.
const launchSettingsFrom = (c) => { const v = c && c.launchSettings; return Array.isArray(v) && v.length >= 1 && v.length <= 8
  && v.every((a) => typeof a === "string" && a.length && a.length <= 1024 && !/[\0\r\n]/.test(a)) ? v.slice() : null; };
const launchSettings = () => launchSettingsFrom(config());
const launchMarks = () => (Array.isArray(config().launchMarks) ? config().launchMarks.filter((k) => typeof k === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k)) : []);
// selfTests: up to 8 project-relative .js/.mjs paths, no "..", no leading "/"; anything else is dropped.
const selfTestsFrom = (cfg) => (Array.isArray(cfg && cfg.selfTests) ? cfg.selfTests.filter((p) => typeof p === "string"
  && /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}\.m?js$/.test(p) && !p.split("/").includes("..")).slice(0, 8) : []);
const selfTests = () => selfTestsFrom(config());
const screenshotsDir = () => absPath(config(), "screenshotsDir");
// A tmux session name (letters, digits, _ and -, not starting with -; spaces inside, never first or last: a session
// made before Switchboard keeps its own name; tmux itself forbids . and :), else "".
const TMUX_NAME_RE = /^[A-Za-z0-9_](?:[A-Za-z0-9_ -]{0,38}[A-Za-z0-9_-])?$/;
function tmuxName(c, key) {
  const v = c && c[key];
  return typeof v === "string" && TMUX_NAME_RE.test(v) ? v : "";
}
const tmuxSession = () => tmuxName(config(), "tmuxSession");
// dbWriteWords: up to 20 script names (3 to 60 of letters, digits, . _ -); anything else is dropped.
const dbWriteWordsFrom = (cfg) => (Array.isArray(cfg && cfg.dbWriteWords) ? [...new Set(cfg.dbWriteWords.filter((w) => typeof w === "string"
  && /^[A-Za-z0-9_][A-Za-z0-9._-]{2,59}$/.test(w)))].slice(0, 20) : []);
const dbWriteWords = () => dbWriteWordsFrom(config());
// The set table; when none is set (a new install), every roster agent its own creature in roster order.
function fish() {
  const A = require("../lib/aquarium"), set = A.assignFrom(config().fish);
  return Object.keys(set).length ? set : A.defaultAssign(rosterRows().map((r) => r && r.key));
}

const workflows = () => require("../addons/workflows/lib").parseWorkflows(config().workflows);
const devServers = () => require("../lib/devservers").parseDevServers(config().devServers);

// The release feed a copy installed from a disk image reads for updates (main/release.js), over the one its build names.
function updateFeed() { return httpsUrl(config(), "updateFeed"); }

// Settings offers this Mac the move to its new identity (main/movedoor.js). Off unless exactly true.
function moveOffered() { return config().moveToSwitchboard === true; }

module.exports = { agentSendsOn, FILE, updateFeed, moveOffered, strictConfig, saveKey, editKey, watchConfig, agentWordsFrom, parseConfig, config, absPath, absPaths, hostName, displayName, httpsOrigin, httpsUrl, launchdLabel, projectPath, watchdogDir, restarterShadow, deviceOnly, deviceRestarter, linkAgentSends, phoneDirect, phonePages, browsersDir, watchdogLogs, watchdogJob, parkedDirs, phoneHost, phoneOrigin, appOrigin, uploadOrigin, serverRobotsUrl, rosterRows, addons, launchMarks, launchSettingsFrom, launchSettings, selfTestsFrom, selfTests, userName, keeper, holdSends, prompts, plainLine, groupNamesFrom, groupNames, compactPrep, selfClear, leanStart, stationId, weatherStation, robotsCatalog, robots, loginNames, loginNamesNow, fish, screenshotsDir, TMUX_NAME_RE, tmuxName, tmuxSession, dbWriteWordsFrom, dbWriteWords, macNameFrom, macName, devServers, workflows };
