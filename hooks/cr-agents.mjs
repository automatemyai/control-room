#!/usr/bin/env node
// cr-agents: which agent is which Claude Code session, right now (SPEC § Agent lookup). For an agent or the keeper
// about to SendMessage: ListAgents lists every session the account has ever had on any Mac, names repeat, and a name
// changes with a restart or a clear. The link that holds is the tmux window: a roster row's key is its window's name,
// and each live session's own file names its pane. Read fresh on every run; nothing is stored.
//
//   cr-agents list                     every roster agent: its session name, tmux address and busy / idle, or "not running";
//                                      then each linked Mac's agents, addressed <agent>@<Mac>, where the app shares them
//   cr-agents resolve <agent>          one agent, by key, letter or name ("hymnal", "H", "H: Hymnal"); "<agent>@<Mac>" names
//                                      the Mac too: a linked Mac's agent answers with its state and how to message it
//   cr-agents resolve --session <id>   the agent whose live session has this session id (what a hook is handed)
//   cr-agents resolve --pid <n>        the agent whose live session is this process
//   cr-agents who                      the agent this runs in
//   --json on any of them              the same answer for a script: one object (list: an array) with key, letter,
//                                      name, label, running, session, sessionId, pid, tmux, pane, cwd, status, shared,
//                                      mac, local (a linked Mac's row: local false, and only key, letter, name, label,
//                                      running, status and mac are known; running null = that Mac is offline)
//
// Other Macs are asked of the running app over ~/.control-room/link-send.sock, which it serves only where the user
// set up linking; off, it says so (the switch: Settings › Devices or a no-window Mac's menu bar icon, config linkAgentMessages: false). Asked on every run: nothing is
// stored. No answer: this Mac only.
//
// Exit 0: found, printed. Otherwise nothing on stdout and the reason on stderr:
// 1 usage · 2 the settings file or tmux could not be read · 3 the agent is not running · 4 no such agent (or this
// session, id or pid is no roster agent's) · 5 two agents match · 6 the agent is on another Mac that is not linked, no
// longer linked, or cannot be read from here. A linked Mac that is offline is 3: a message would reach no one.
// Tests: CR_CONFIG_FILE, CR_SESSIONS_DIR, CR_TMUX, CR_SEND_SOCK, CR_PS_OUT (ps's answer).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire as homeRequire } from "node:module";
const { crHome } = homeRequire(import.meta.url)("../src/lib/home.js"); // the app's home folder (src/lib/home.js)

const require = createRequire(import.meta.url);
const { parseRoster, TMUX_SESSION } = require("../src/lib/agents.js");
const { pidsFromSessionFiles, pidsFromPanePids, parseTmuxField } = require("../src/lib/sessions.js");

const TMUX_BINS = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux", "/Applications/Control Room.app/Contents/Helpers/tmux"];
const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

// tmux's "session|window name|pane index|pane id" lines → Map(pane id -> key) for the first pane of each window of
// `session` whose name is a roster key (agents.md: a window with several panes is one agent; its first pane is its own).
export function panesToKeys(lines, session, keys) {
  const first = new Map(); // window name -> { idx, pane }
  for (const line of String(lines || "").split("\n")) {
    const [sess, name, idx, pane] = line.split("|");
    if (sess !== session || !keys.has(name) || !/^%\d+$/.test(pane || "")) continue;
    const i = Number(idx), cur = first.get(name);
    if (!cur || i < cur.idx) first.set(name, { idx: i, pane });
  }
  return new Map([...first].map(([name, v]) => [v.pane, name]));
}
// The same lines' 5th and 6th fields → Map(pane id -> { pid: the pane's process, window: "@7" }) for `session`.
export function paneFacts(lines, session) {
  const out = new Map();
  for (const line of String(lines || "").split("\n")) {
    const p = line.split("|");
    if (p[0] !== session || !/^%\d+$/.test(p[3] || "")) continue;
    out.set(p[3], { pid: /^\d+$/.test(p[4] || "") ? Number(p[4]) : null, window: /^@\d+$/.test(p[5] || "") ? p[5] : null });
  }
  return out;
}

// Roster rows joined to their live sessions. → [{ key, letter, name, label, live, session, tmux, status, sessionId, pid, cwd, shared }]
// (label: "H: Hymnal" or the name; session: the session's own name, null when it has none; shared: another live row
// here carries the same session name).
// facts: paneFacts' map; ps: () => `ps -A -o pid=,ppid=`, read only when a pane's agent is named by no session file
// (a file without the `tmux` field: a report, 2026-12-28, the laptop's keeper read "not running" after a restart).
export function lookup(roster, paneToKey, session, sessionsDir, alive, { facts = new Map(), ps = null } = {}) {
  const pidToKey = pidsFromSessionFiles(sessionsDir, paneToKey, session, alive);
  const named = new Set(pidToKey.values()), keyToPane = new Map([...paneToKey].map(([pane, key]) => [key, pane]));
  const unnamed = new Map(); // pane pid -> key
  for (const [pane, key] of paneToKey) { const f = facts.get(pane); if (!named.has(key) && f && f.pid) unnamed.set(f.pid, key); }
  if (unnamed.size && ps) {
    let out = "";
    try { out = ps(); } catch { /* no ps: those agents stay unnamed */ }
    for (const [pid, key] of pidsFromPanePids(sessionsDir, unnamed, out, alive)) pidToKey.set(pid, key);
  }
  const byKey = new Map();
  for (const [pid, key] of pidToKey) {
    let s;
    try { s = JSON.parse(readFileSync(join(sessionsDir, `${pid}.json`), "utf8")); } catch { continue; }
    let t = parseTmuxField(s.tmux);
    if (!t) { const pane = keyToPane.get(key), f = facts.get(pane); if (pane && f && f.window) t = { session, window: f.window, pane }; }
    const name = typeof s.name === "string" && s.name.trim() && s.name.length <= 120 ? s.name.trim() : null;
    byKey.set(key, { session: name, tmux: t ? `${t.session}:${t.window}.${t.pane}` : null, status: typeof s.status === "string" ? s.status : null,
      sessionId: typeof s.sessionId === "string" ? s.sessionId : null, pid, cwd: typeof s.cwd === "string" ? s.cwd : null });
  }
  const rows = roster.filter((r) => !r.remote).map((r) => {
    const s = byKey.get(r.key);
    return { key: r.key, letter: r.letter, name: r.name, label: r.letter ? `${r.letter}: ${r.name}` : r.name, live: !!s,
      session: s ? s.session : null, tmux: s ? s.tmux : null, status: s ? s.status : null, sessionId: s ? s.sessionId : null,
      pid: s ? s.pid : null, cwd: s ? s.cwd : null, shared: false };
  });
  for (const r of rows) r.shared = !!r.session && rows.some((o) => o !== r && o.session === r.session);
  return rows;
}

// The rows a word names: a key first (exact, then any case), then a session name or label, then a letter, then a
// name; the first rule with a hit decides, so "H" never also means the agent whose name starts with h.
// exact: no "part of a name" rule (the SendMessage hook: a peer called "a" is not every agent with an a in its name).
export function match(rows, word, { exact = false } = {}) {
  const w = norm(word).replace(/\s*\[[^\]\n]{1,40}\]$/, "");
  if (!w) return [];
  const rules = [(r) => r.key === String(word).trim(), (r) => norm(r.key) === w, (r) => norm(r.session) === w || norm(r.label) === w,
    (r) => !!r.letter && norm(r.letter) === w.replace(/:$/, ""), (r) => norm(r.name) === w, (r) => norm(r.name).includes(w)];
  if (exact) rules.pop();
  for (const rule of rules) { const hit = rows.filter(rule); if (hit.length) return hit; }
  return [];
}

// One row as the line an agent reads.
export function line(r) {
  if (!r.live) return `${r.key} (${r.label}): not running on this Mac. A message to it would reach no one.`;
  const at = `tmux ${r.tmux}${r.status ? " · " + r.status : ""}`;
  if (!r.session) return `${r.key} (${r.label}): its session has no name. In ListAgents it is the row marked ${at.split(" · ")[0]}; send to that row's name.`;
  return `${r.key}: send to "${r.session}" · ${at}` + (r.shared ? ` · another agent here shares that name: add the [ref] of the ListAgents row marked tmux ${r.tmux}` : "");
}
export const HINT = "If ListAgents shows that name on more than one row, the right row is the one marked with this tmux address: add its [ref].";

// One row as the object a script reads (--json). Every field is always present; null = not known or not running.
export function asJson(r) {
  return { key: r.key, letter: r.letter || null, name: r.name, label: r.label, running: r.live, session: r.session, sessionId: r.sessionId,
    pid: r.pid, tmux: r.tmux, pane: r.tmux ? r.tmux.slice(r.tmux.lastIndexOf(".") + 1) : null, cwd: r.cwd, status: r.status, shared: r.shared,
    mac: r.mac ?? null, local: r.local !== false };
}

// ---- other Macs ----
// The linked Macs and their agents, asked of the running app. → { me, macs: [{ name, online, lastSeen, update, gone,
// agents }] } (addons/link/lib-agentsend.js macRow); { off: true } when the app itself says agents' messages are off on
// this Mac; null: nothing answered (no app running, linking not set up, or a build that cannot answer).
export function askApp(env, ms = 1500) {
  return new Promise((resolve) => {
    let buf = "", done = false, t = null;
    const c = net.createConnection(env.CR_SEND_SOCK || join(crHome(homedir()), "link-send.sock"));
    const end = (v) => { if (done) return; done = true; clearTimeout(t); c.destroy(); resolve(v); };
    t = setTimeout(() => end(null), ms);
    c.setEncoding("utf8");
    c.on("error", () => end(null));
    c.on("connect", () => c.write('{"list":true}\n'));
    c.on("data", (d) => { buf += d; if (buf.length > 4 << 20) end(null); });
    c.on("close", () => {
      let r = null;
      try { r = JSON.parse(buf.split("\n")[0]); } catch { r = null; }
      if (r && r.ok === false && r.off === true) { end({ off: true, me: "", macs: [] }); return; }
      const ok = r && r.ok === true && Array.isArray(r.macs);
      end(ok ? { me: String(r.me ?? ""), macs: r.macs.filter((m) => m && typeof m.name === "string" && m.name && Array.isArray(m.agents)) } : null);
    });
  });
}
// A linked Mac's agents as rows (asJson's shape; what only that Mac knows is null).
export function farRows(m) {
  return m.agents.filter((a) => a && typeof a.key === "string" && a.key).map((a) => {
    const name = typeof a.name === "string" ? a.name : a.key, letter = typeof a.letter === "string" && a.letter ? a.letter : "";
    const running = m.online && !m.gone ? a.running === true : null;
    return { key: a.key, letter, name, label: letter ? `${letter}: ${name}` : name, live: running, session: null, tmux: null, sessionId: null, pid: null, cwd: null, shared: false,
      status: running && (a.status === "busy" || a.status === "idle") ? a.status : null, mac: m.name, local: false };
  });
}
// "On Laptop · online", "· offline since 7:12 AM", "· needs update", "· update available", "· no longer linked to this Mac".
export function macHeading(m, clock) {
  if (m.gone) return `On ${m.name} · no longer linked to this Mac`;
  const state = m.online ? "online" : Number.isFinite(m.lastSeen) ? `offline since ${clock(m.lastSeen)}` : "offline";
  return `On ${m.name} · ${state}${m.update ? " · needs update" : m.updateReady ? " · update available" : ""}`;
}
// One linked agent as the line an agent reads. A row of an offline Mac carries no state.
export const farLine = (r) => `${r.key}@${r.mac} (${r.label})${r.live === null ? "" : r.live ? `: ${r.status || "running"}` : ": not running"}`;
export const SEND_HINT = 'To message an agent on another Mac: node <source folder>/hooks/cr-send.mjs "<agent>@<Mac>" --file <text file>. A working agent takes it mid-turn; one not running, offline or waiting on the user to answer refuses it at once, and nothing is queued.';
export const NOT_SHOWN = "Other Macs are not shown: Control Room did not answer on this Mac (it is not running, or linking is not set up here).";
export const OFF_HERE = "Other Macs are not shown: agents' messages to other Macs are off on this Mac. Its user turns that on (Settings › Devices).";

export const EXIT = { usage: 1, unreadable: 2, notRunning: 3, unknown: 4, ambiguous: 5, otherMac: 6 };

// The name this Mac goes by in an address: the settings' macName (config.js macNameFrom's rule), else the host name.
export function deviceName(cfg, host = hostname()) {
  const v = cfg && typeof cfg.macName === "string" ? cfg.macName.trim() : "";
  return /^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,39}$/u.test(v) ? v : String(host || "").replace(/\.local$/, "");
}

// "<agent>@<Mac>" → { word, mac } (mac null when none is named). A trailing " [ref]" is dropped first.
export function splitAddress(to) {
  const s = String(to ?? "").replace(/\s*\[[^\]\n]{1,40}\]\s*$/, "").trim();
  const at = s.lastIndexOf("@");
  return at > 0 && at < s.length - 1 ? { word: s.slice(0, at).trim(), mac: s.slice(at + 1).trim() } : { word: s, mac: null };
}

// Of several rows a word names, the one to use: the only live one when exactly one runs (the local live session wins,
// never the newest; the Integrator's condition 2026-12-10). → the rows left.
export function preferLive(hit) {
  const live = hit.filter((r) => r.live);
  return hit.length > 1 && live.length === 1 ? live : hit;
}

export class LookupError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

// The settings file and tmux, read fresh → { rows, device }. Throws LookupError(unreadable) when either cannot be read.
export function readRows(env) {
  const cfgFile = env.CR_CONFIG_FILE || join(crHome(homedir()), "config.json");
  let cfg;
  try { cfg = JSON.parse(readFileSync(cfgFile, "utf8")); } catch { throw new LookupError(EXIT.unreadable, `Could not read ${cfgFile}.`); }
  const roster = parseRoster(cfg.roster);
  const session = typeof cfg.tmuxSession === "string" && /^[A-Za-z0-9_](?:[A-Za-z0-9_ -]{0,38}[A-Za-z0-9_-])?$/.test(cfg.tmuxSession) ? cfg.tmuxSession : TMUX_SESSION;
  const tmux = env.CR_TMUX || TMUX_BINS.find((p) => existsSync(p)) || "tmux";
  let panes = "";
  try { panes = execFileSync(tmux, ["list-panes", "-a", "-F", "#{session_name}|#{window_name}|#{pane_index}|#{pane_id}|#{pane_pid}|#{window_id}"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }); }
  catch (e) { if (!e || e.status !== 1) throw new LookupError(EXIT.unreadable, "tmux did not answer."); } // exit 1: no tmux server, so no agent runs
  const rows = lookup(roster, panesToKeys(panes, session, new Set(roster.map((r) => r.key))), session, env.CR_SESSIONS_DIR || join(homedir(), ".claude", "sessions"), undefined,
    { facts: paneFacts(panes, session), ps: () => env.CR_PS_OUT ?? execFileSync("/bin/ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8", timeout: 10000 }) });
  const device = deviceName(cfg, env.CR_HOSTNAME || hostname());
  for (const r of rows) { r.mac = device; r.local = true; }
  return { rows, device };
}

function fail(code, msg) { process.stderr.write(msg + "\n"); process.exit(code); }

async function main(argv, env) {
  const json = argv.includes("--json");
  const [verb, ...rest] = argv.filter((a) => a !== "--json");
  const USAGE = "usage: cr-agents list | resolve <agent>[@<Mac>] | resolve --session <id> | resolve --pid <n> | who   (add --json for a script)";
  if (!["list", "resolve", "who"].includes(verb || "") || (verb === "resolve") !== (rest.length > 0)) fail(EXIT.usage, USAGE);
  const by = verb === "resolve" && /^--/.test(rest[0]) ? rest[0] : null; // a reverse lookup
  if (by && (!["--session", "--pid"].includes(by) || rest.length !== 2 || !(by === "--pid" ? /^[1-9]\d{0,9}$/ : /^[\w-]{1,100}$/).test(rest[1]))) fail(EXIT.usage, USAGE);
  const print = (r, prose) => process.stdout.write(json ? JSON.stringify(Array.isArray(r) ? r.map(asJson) : asJson(r)) + "\n" : prose);
  let rows, device;
  try { ({ rows, device } = readRows(env)); } catch (e) { fail(e instanceof LookupError ? e.code : EXIT.unreadable, e.message); }

  const clock = (ms) => require("../src/lib/central.js").timeOrDate(ms);
  if (verb === "list") {
    const app = await askApp(env), macs = app ? app.macs : [], far = macs.flatMap(farRows);
    if (!rows.length && !far.length) fail(EXIT.unknown, "The roster has no agents on this Mac.");
    const here = rows.map(line).join("\n") + (rows.length ? "\n" : "");
    // No linked Mac to show: the list as it always was (plus why, when the app could not be asked).
    const prose = !macs.length ? here + (!app ? NOT_SHOWN + "\n" : app.off ? OFF_HERE + "\n" : "")
      : `This Mac (${device})\n${here}` + macs.map((m) => `\n${macHeading(m, clock)}\n` + farRows(m).map((r) => farLine(r) + "\n").join("")).join("") + `\n${SEND_HINT}\n`;
    print([...rows, ...far], prose);
    return;
  }
  if (verb === "who") {
    const me = rows.find((r) => r.live && ((env.CLAUDE_CODE_SESSION_ID && r.sessionId === env.CLAUDE_CODE_SESSION_ID) || (env.TMUX_PANE && r.tmux && r.tmux.endsWith("." + env.TMUX_PANE))));
    if (!me) fail(EXIT.unknown, "This is not one of the roster's running agents.");
    print(me, `You are ${me.key} (${me.label})${me.session ? `, session "${me.session}"` : ""} · tmux ${me.tmux}\n`);
    return;
  }
  if (by) {
    const it = rows.find((r) => r.live && (by === "--pid" ? r.pid === Number(rest[1]) : r.sessionId === rest[1]));
    if (!it) fail(EXIT.unknown, `No running agent has ${by === "--pid" ? "process" : "session id"} ${rest[1]}.`);
    print(it, `${it.key} (${it.label})${it.session ? `, session "${it.session}"` : ""} · tmux ${it.tmux}${it.status ? " · " + it.status : ""}\n`);
    return;
  }
  const { word, mac } = splitAddress(rest.join(" "));
  if (mac && norm(mac) !== norm(device)) {
    const app = await askApp(env), m = app && (app.macs.find((x) => norm(x.name) === norm(mac)) || app.macs.find((x) => Array.isArray(x.was) && x.was.some((n) => norm(n) === norm(mac)))); // its name now, else one it went by before
    if (!app || app.off) fail(EXIT.otherMac, `${word} is on ${mac}, not this Mac (${device}). ${app ? "Agents' messages to other Macs are off on this Mac: its user turns that on (Settings › Devices)." : `To message it: hooks/cr-send.mjs "${word}@${mac}", once Control Room runs here with that turned on.`}`);
    if (!m) fail(EXIT.otherMac, `No linked Mac is called ${mac}. This Mac is ${device}; linked: ${app.macs.map((x) => x.name).join(", ") || "none"}.`);
    if (m.gone) fail(EXIT.otherMac, `${m.name} is no longer linked to this Mac.`);
    if (!m.online) fail(EXIT.notRunning, `${m.name} is offline${Number.isFinite(m.lastSeen) ? ` since ${clock(m.lastSeen)}` : ""}. A message to ${word}@${m.name} would be refused, and nothing is queued.`);
    // The receiving Mac's own rule (key, else letter, else whole name), so this names what a message would reach.
    const far = farRows(m), got = require("../src/addons/link/lib-agentsend.js").matchTo(word, far);
    if (!got.length) fail(EXIT.unknown, `No agent on ${m.name} is called "${word}". Its agents: ${far.map((r) => r.key).join(", ") || "none"}.`);
    if (got.length > 1) fail(EXIT.ambiguous, `"${word}" names ${got.length} agents on ${m.name}: ${got.map((r) => `${r.key} (${r.label})`).join(", ")}. Name one by its key.`);
    if (!got[0].live) fail(EXIT.notRunning, `${farLine(got[0])} on ${m.name}. A message to it would be refused.`);
    print(got[0], `${farLine(got[0])}${m.update ? ` · update Control Room on ${m.name}` : m.updateReady ? ` · update available for ${m.name}` : ""}\nTo message it: node <source folder>/hooks/cr-send.mjs "${got[0].key}@${m.name}" --file <text file>.\n`);
    return;
  }
  const hit = preferLive(match(rows, word));
  if (!hit.length) fail(EXIT.unknown, `No agent matches "${word}". The roster: ${rows.map((r) => r.key).join(", ") || "empty"}.`);
  if (hit.length > 1) fail(EXIT.ambiguous, `"${word}" matches ${hit.length} agents: ${hit.map((r) => `${r.key} (${r.label})`).join(", ")}. Name one by its key.`);
  if (!hit[0].live) fail(EXIT.notRunning, line(hit[0]));
  print(hit[0], line(hit[0]) + "\n" + (hit[0].session && !hit[0].shared ? HINT + "\n" : ""));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2), process.env).catch((e) => fail(EXIT.unreadable, String((e && e.message) || e)));
