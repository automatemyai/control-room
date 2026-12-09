"use strict";
// The integrator add-on: one optional *lead* agent, named by config `integrator` (a roster key).
// Core reads the lead in a few places: the typed "compact me" answer ends a wait on it (lib/state.js nextWaiting), it may
// post under From lanes (lib/notes.js mayPost), Wrap up skips it while it works and the Context check names it
// (lib/broadcast.js), and it leads the aquarium's school. Off, or a key not in the roster → no lead.
//
// The background restarter's team jobs (SPEC "Background restarter" › A team of agents; moved from the lanes watchdog)
// are on only while this add-on is: the lead goes last and gets its own wake line, the boot wake round, launch-profile
// drift, the registry re-point. Config `restarterTeam` (teamFrom checks it):
//   { lines: { lead (may hold {reason}), boot, profile (may hold {profile}) }: one line each, at most 700 characters;
//     a missing one = the core wake line,
//     registry: absolute path of a JSON file { lanes: { NAME: { sessionId } } } whose rows follow a /clear typed by hand
//     (NAME matches a roster key, case ignored); unset = off,
//     profileWakes: absolute path of a JSON file { NAME: { profile, wakePending, at } } read (never written) to wake an
//     agent relaunched onto a profile it asked for; unset = no profile wake }

const path = require("path");

// cfg: the config object; roster: lib/agents.js rows. → the lead's key, else null.
function leadKey(cfg, roster) {
  const k = cfg && typeof cfg.integrator === "string" ? cfg.integrator : "";
  return k && (roster || []).some((a) => a && a.key === k) ? k : null;
}

const line = (s) => { const t = typeof s === "string" ? s.trim() : ""; return t && t.length <= 700 && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(t) ? t : ""; };
const absFile = (s) => (typeof s === "string" && path.isAbsolute(s) && !/[\0\r\n]/.test(s) ? s : "");

// The restarter's team input, or null when the add-on is off. on: the add-on is listed and on.
// → { lead (key | null), lines: { lead?, boot?, profile? }, drift: true, registry: path | "", profileWakes: path | "" }
function teamFrom(cfg, roster, on) {
  if (!on) return null;
  const t = cfg && cfg.restarterTeam && typeof cfg.restarterTeam === "object" && !Array.isArray(cfg.restarterTeam) ? cfg.restarterTeam : {};
  const l = t.lines && typeof t.lines === "object" && !Array.isArray(t.lines) ? t.lines : {};
  const lines = {};
  for (const k of ["lead", "boot", "profile"]) if (line(l[k])) lines[k] = line(l[k]);
  return { lead: leadKey(cfg, roster), lines, drift: true, registry: absFile(t.registry), profileWakes: absFile(t.profileWakes) };
}

// A registry name → its roster key (case ignored), else null.
const keyOfName = (name, keys) => keys.find((k) => k.toLowerCase() === String(name).toLowerCase()) || null;

// A /clear typed by hand: the registry row of an agent whose live session is new in the SAME pane as last tick, and
// whose row named last tick's session, moves to the new id. Never onto a session another row holds; no previous
// sighting, no guess. reg: the registry's JSON; prevRows: the last tick's state rows (key → { sessionId, pane });
// live: this tick's live agents. → [{ lane, from, to }]
function repoint(reg, prevRows, live) {
  const lanes = reg && reg.lanes && typeof reg.lanes === "object" ? reg.lanes : {};
  const byKey = new Map((live || []).map((a) => [a.key, a]));
  const claimed = new Set(Object.values(lanes).map((e) => e && e.sessionId));
  const out = [];
  for (const [lane, e] of Object.entries(lanes)) {
    if (!e || !e.sessionId) continue;
    const k = keyOfName(lane, [...byKey.keys()]);
    const a = k && byKey.get(k), was = k && prevRows && prevRows[k];
    if (!a || !was || a.sessionId === e.sessionId || was.sessionId !== e.sessionId) continue;
    if (!was.pane || was.pane !== a.pane || claimed.has(a.sessionId)) continue;
    out.push({ lane, from: e.sessionId, to: a.sessionId });
    claimed.add(a.sessionId);
  }
  return out;
}

// `ps -o args=` prints argv unquoted, so a path with a space arrives bare: take --settings through ".json".
function parseSettings(argsLine) {
  const m = String(argsLine || "").match(/--settings\s+(?:"([^"]+)"|'([^']+)'|(.+?\.json)(?=\s|$)|(\S+))/);
  return m ? m[1] || m[2] || m[3] || m[4] : null;
}
// `ps eww -o command=` → the named env values ({ KEY: value }), only the keys asked for.
function parseEnv(ewwLine, keys) {
  const env = {};
  for (const k of keys || []) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
    const m = String(ewwLine || "").match(new RegExp(`(?:^|\\s)${k}=(\\S+)`));
    if (m) env[k] = m[1];
  }
  return env;
}
// A live agent's launch against the one its profile gives now. have: { settings (absolute | null), env }; want:
// { settings | null, env }; keys: the marker env names compared. → why it differs ("settings a.json → b.json"), or null.
function drift(have, want, keys) {
  const base = (p) => (p ? path.basename(p) : "none");
  if ((have.settings || null) !== (want.settings || null)) return `settings ${base(have.settings)} → ${base(want.settings)}`;
  for (const k of keys || []) {
    const h = (have.env || {})[k], w = (want.env || {})[k];
    if (h !== w) return `env ${k} ${h ?? "unset"} → ${w ?? "unset"}`;
  }
  return null;
}

module.exports = { leadKey, teamFrom, repoint, keyOfName, parseSettings, parseEnv, drift };
