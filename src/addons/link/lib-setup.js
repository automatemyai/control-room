"use strict";
// Setting up a Mac nobody sits at (SPEC "Device-only mode" › The setup command): the fixed list of named steps
// setup-cli.js walks in that Mac's own Terminal, and what each one decides. Pure; setup-cli.js reads the Mac.
// Nothing here runs over the link (it takes reads and the user's message, nothing else): every step happens on the Mac being set up, on the user's own
// y at its terminal.

const { hostName, macNameFrom, tmuxName } = require("../../main/config");
const { TMUX_SESSION, looksLikeClaude } = require("../../lib/agents");

// The steps, in order. `id` is what a step is called everywhere (the command's own lines, the keeper's link.md).
const STEPS = [
  { id: "tailscale", title: "Tailscale is on and signed in" },
  { id: "serve", title: "This Mac's private https address reaches Control Room" },
  { id: "name", title: "What you call this Mac" },
  { id: "hooks", title: "Let Control Room see what each agent is doing" },
  { id: "agents", title: "Which agents on this Mac to show" },
  { id: "restarter", title: "Bring agents back when they stop or the Mac restarts" },
  { id: "config", title: "Save the settings (no window, linking on)" },
  { id: "start", title: "Start Control Room with no window, now and at every login" },
  { id: "pair", title: "Link to your other Mac" },
];

// `tailscale status --json` → { state, host }: BackendState, and this Mac's ts.net name ("" when it has none).
function tailnetOf(stdout) {
  let j = null;
  try { j = JSON.parse(String(stdout)); } catch { j = null; }
  if (!j || typeof j !== "object") return { state: null, host: "" };
  const dns = j.Self && typeof j.Self.DNSName === "string" ? j.Self.DNSName.replace(/\.$/, "") : "";
  return { state: typeof j.BackendState === "string" ? j.BackendState : null, host: hostName({ h: dns }, "h") };
}

// `tailscale serve status` → does https://<host> (the default port, no path) go to Control Room's port?
function serveOk(text, host) {
  if (!host) return false;
  const lines = String(text || "").split("\n");
  const at = lines.findIndex((l) => new RegExp(`^https://${host.replace(/\./g, "\\.")}(:443)?\\s`, "i").test(l.trim() + " "));
  if (at < 0) return false;
  for (let i = at + 1; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
    if (/^\s*\|--\s+\/\s+proxy\s+http:\/\/(127\.0\.0\.1|localhost):4180\/?\s*$/.test(lines[i])) return true;
  }
  return false;
}

// Something else already served at this Mac's https address: never replaced by this command.
const serveTaken = (text, host) => !!host && !serveOk(text, host) && new RegExp(`^https://${host.replace(/\./g, "\\.")}(:443)?\\s`, "im").test(String(text || "") + "\n");

const nameOf = (typed) => macNameFrom({ macName: typed });

// The agents step reads every tmux window on the Mac once: `tmux list-panes -a -F PANES`.
const PANES = "#{session_name}\t#{window_id}\t#{pane_id}\t#{window_name}\t#{automatic-rename}\t#{pane_current_command}\t#{pane_current_path}";
const KEY = /^[A-Za-z0-9_-]{1,32}$/;
const keyOk = (w) => KEY.test(w || "") && w !== "Inbox";
const rosterKeys = (roster) => (Array.isArray(roster) ? roster : []).map((r) => r && r.key).filter((k) => typeof k === "string");

// PANES lines → one entry per window, from its first pane (the agent's own): { session, pane, name, auto, claude, dir }.
// auto: tmux renames the window by itself (automatic-rename), so its name is no key until that is turned off.
function panesOf(text) {
  const out = [], seen = new Set();
  for (const line of String(text || "").split("\n")) {
    const [session, win, pane, name, auto, command, dir] = line.split("\t");
    if (!session || !/^@\d+$/.test(win || "") || !/^%\d+$/.test(pane || "") || seen.has(win)) continue;
    seen.add(win);
    out.push({ session, pane, name: name || "", auto: auto === "1", claude: looksLikeClaude(command), dir: dir || "" });
  }
  return out;
}

// The tmux sessions with an agent running, in tmux's order → { names: Control Room can watch them, odd: it can't
// (a name config tmuxSession refuses) }. An agent made before Control Room sits in whatever session its owner chose.
function sessionsOf(wins) {
  const names = [], odd = [];
  for (const w of wins) {
    if (!w.claude) continue;
    const to = tmuxName({ s: w.session }, "s") ? names : odd;
    if (!to.includes(w.session)) to.push(w.session);
  }
  return { names, odd };
}

// The windows of `session` not in the roster yet, as what the step offers:
//   { key, name, dir }  a window whose name is a key already and stays put: added as it is;
//   { pane, was, dir }  an agent whose window name can't be a key or changes by itself (tmux names it after the
//                       running program, "2.1.336" one week and the next version the week after): offered with a
//                       rename, which leaves the agent running.
// Any other window (no agent in it and no usable name, or no folder) is left out.
function windowsOf(wins, session, roster) {
  const have = new Set(rosterKeys(roster));
  const out = [];
  for (const w of Array.isArray(wins) ? wins : []) {
    if (w.session !== session || !/^\//.test(w.dir)) continue;
    const named = keyOk(w.name);
    if (named && have.has(w.name)) continue;
    if (named && !w.auto) { have.add(w.name); out.push({ key: w.name, name: w.name, dir: w.dir }); continue; }
    if (w.claude) out.push({ pane: w.pane, was: w.name, dir: w.dir });
  }
  return out;
}

// The names a renamed window may not take: the roster's keys and the session's windows whose names stay put.
const takenOf = (wins, session, roster) => new Set([...rosterKeys(roster), ...(Array.isArray(wins) ? wins : []).filter((w) => w.session === session && !w.auto).map((w) => w.name)]);

// Why a typed window name can't be a key, in words; "" = it can.
function keyRefusal(typed, taken) {
  if (!KEY.test(typed || "")) return "Letters, digits, _ and - only; at most 32.";
  if (typed === "Inbox") return "Inbox is Control Room's own name.";
  if (taken && taken.has(typed)) return `"${typed}" is taken here.`;
  return "";
}

// A name to offer for a { pane, was, dir } window: its own when that can be a key and is not a version number, else
// its folder's; "" when neither can.
function suggestKey(row, taken) {
  const folder = String(row.dir || "").split("/").filter(Boolean).pop() || "";
  const tries = [row.was, folder.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32)];
  return tries.find((t) => t && !/^\d+([.-]\d+)*$/.test(t) && !keyRefusal(t, taken)) || "";
}

// A name from tmux, safe to print in a terminal.
const plain = (s) => String(s || "").replace(/[^\x20-\x7e]/g, "?").slice(0, 60);

// The config after setup. Only these keys are touched; every other key the user has stays as it is.
function mergeConfig(cfg, { host, name, restarter, rows, session }) {
  const c = cfg && typeof cfg === "object" && !Array.isArray(cfg) ? { ...cfg } : {};
  const addons = Array.isArray(c.addons) ? c.addons.filter((a) => typeof a === "string") : [];
  c.addons = addons.includes("link") ? addons : [...addons, "link"];
  c.deviceOnly = true;
  c.phoneHost = host;
  c.macName = name;
  c.deviceRestarter = restarter === true;
  if (session && session !== (tmuxName(c, "tmuxSession") || TMUX_SESSION)) c.tmuxSession = session;
  if (Array.isArray(rows) && rows.length) c.roster = [...(Array.isArray(c.roster) ? c.roster : []), ...rows];
  return c;
}

// What stops setup before anything is written, in words; "" = go on.
function refusal(cfg) {
  if (cfg && typeof cfg === "object" && typeof cfg.watchdogDir === "string" && cfg.watchdogDir) return "This Mac has its own program that restarts agents (config watchdogDir). Set it up from its Control Room window instead.";
  return "";
}

// The app's oldest macOS (its Info.plist's LSMinimumSystemVersion, "26.0") against this Mac's (`sw_vers
// -productVersion`, "15.7.3") → one sentence when the Mac is older, else "". Either one unreadable: "" (go on; the
// start step still says when the app didn't start).
function tooOld(min, have) {
  const parts = (v) => { const m = /^\s*(\d+)(?:\.(\d+))?/.exec(String(v == null ? "" : v)); return m ? [Number(m[1]), Number(m[2] || 0)] : null; };
  const a = parts(min), b = parts(have);
  if (!a || !b || b[0] > a[0] || (b[0] === a[0] && b[1] >= a[1])) return "";
  return `Control Room needs macOS ${a[1] ? `${a[0]}.${a[1]}` : a[0]} or newer. This Mac has macOS ${plain(String(have).trim()).slice(0, 20)}. Nothing was changed.`;
}

// ---- The first-open page's "This Mac only runs agents" (SPEC "First open" › The question; main/onboard.js) ----
// The same checks and choices as the command above, read once for a page instead of asked one line at a time.

// What stops the page's setup before anything is offered, as one sentence; "" = go on.
// { bundle (bundleOf), temp (runs from a disk image), cfg, ts (Tailscale's binary, "" = none), net (tailnetOf),
//   serve (`tailscale serve status`) }
function problemOf({ bundle, temp, cfg, ts, net, serve }) {
  if (!bundle || temp) return "Drag Control Room to Applications, then open it from there.";
  if (cfg && typeof cfg === "object" && typeof cfg.watchdogDir === "string" && cfg.watchdogDir) return "This Mac has its own program that restarts agents (config watchdogDir), so it keeps its window.";
  if (!ts) return "Tailscale isn't on this Mac. Install it and sign in to the same Tailscale account as your other Mac.";
  const n = net || {};
  if (n.state === "NeedsLogin") return "Tailscale is signed out. Sign in from its menu.";
  if (n.state !== "Running") return "Tailscale is off. Turn it on from its menu.";
  if (!n.host) return "This Mac has no private https name yet. Turn on MagicDNS and HTTPS certificates in Tailscale's admin page.";
  if (serveTaken(serve, n.host)) return `https://${n.host} already goes somewhere else on this Mac, so Control Room can't use it.`;
  return "";
}

// Which tmux session the agents step reads: the one the settings name, else `cc` when the roster already lists
// agents, else wherever agents run now. → { session (the first offered), names (to pick from when several), odd }
function sessionChoice(cfg, wins) {
  const c = cfg && typeof cfg === "object" && !Array.isArray(cfg) ? cfg : {};
  const set = tmuxName(c, "tmuxSession") || (Array.isArray(c.roster) && c.roster.length ? TMUX_SESSION : "");
  if (set) return { session: set, names: [set], odd: [] };
  const ss = sessionsOf(Array.isArray(wins) ? wins : []);
  return { session: ss.names[0] || TMUX_SESSION, names: ss.names.length ? ss.names : [TMUX_SESSION], odd: ss.odd };
}

// windowsOf as the page's checklist: { id, key, dir, rename, on, was? }. id: "k:<key>" for a window added as it is,
// the pane id for one that gets a new name (key: the name offered, "" when none can be). on: ticked to start with
// (an agent runs there).
function offersOf(wins, session, roster) {
  const all = Array.isArray(wins) ? wins : [], taken = takenOf(all, session, roster);
  return windowsOf(all, session, roster).map((r) => (r.key
    ? { id: `k:${r.key}`, key: r.key, dir: r.dir, rename: false, on: all.some((w) => w.session === session && w.name === r.key && w.claude) }
    : { id: r.pane, key: suggestKey(r, taken), was: plain(r.was), dir: r.dir, rename: true, on: true }));
}

// The page's ticks against what the Mac shows now → { rows (added as they are), renames: [{ pane, key, dir }] } or
// { error }. picks: [{ id, key }] (key: the typed window name of a rename row).
function picksOf(wins, session, roster, picks) {
  const offers = offersOf(wins, session, roster), taken = takenOf(wins, session, roster);
  const rows = [], renames = [], seen = new Set();
  for (const p of Array.isArray(picks) ? picks : []) {
    const o = p && offers.find((x) => x.id === p.id);
    if (!o) return { error: "The agents on this Mac changed. Look at the list again, then click Set Up." };
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    if (!o.rename) { rows.push({ key: o.key, name: o.key, dir: o.dir }); continue; }
    const key = String(p.key || "").trim(), why = keyRefusal(key, taken);
    if (why) return { error: `The agent in ${o.dir} needs another window name. ${why}` };
    taken.add(key);
    renames.push({ pane: o.id, key, dir: o.dir });
  }
  return { rows, renames };
}

// The start-at-login job (main/loginjob.js): it opens the app, hidden, once at each login. launchd keeps nothing
// alive: a Control Room the user quit stays quit until the next login.
const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// flags: what `open` is given before -a (the default opens hidden, for a Mac with no window).
function loginPlist({ label, bundle, flags = ["-g", "-j"] }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array><string>/usr/bin/open</string>${flags.map((f) => `<string>${xml(f)}</string>`).join("")}<string>-a</string><string>${xml(bundle)}</string></array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
`;
}

// <app>/Contents/Resources/app → <app>; "" when the code does not sit inside an app bundle (a source folder).
const bundleOf = (appDir) => { const m = /^(\/.+\.app)\/Contents\/Resources\/app\/?$/.exec(String(appDir || "")); return m ? m[1] : ""; };

// `ps -A -o pid=,args=` → the pids of the app itself running from `bundle`: its own binary with no script after it
// (a hook, the restarter and this command run the same binary as node, with a script path as the first argument).
function appPids(text, bundle) {
  const dir = `${bundle}/Contents/MacOS/`, out = [];
  for (const line of String(text || "").split("\n")) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!m || !m[2].startsWith(dir)) continue;
    const rest = m[2].slice(dir.length), sp = rest.indexOf(" ");
    if (rest.slice(0, sp < 0 ? rest.length : sp).includes("/")) continue;
    const args = sp < 0 ? "" : rest.slice(sp + 1).trim();
    if (!args || args.startsWith("-")) out.push(Number(m[1]));
  }
  return out;
}

module.exports = { STEPS, tailnetOf, serveOk, serveTaken, nameOf, PANES, panesOf, sessionsOf, windowsOf, takenOf, keyRefusal, suggestKey, plain, mergeConfig, refusal, tooOld, problemOf, sessionChoice, offersOf, picksOf, loginPlist, bundleOf, appPids, KEY };
