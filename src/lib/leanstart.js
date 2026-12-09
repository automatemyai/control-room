"use strict";
// Lean start (SPEC "Lean start"): a fresh agent loads only what it uses, so every start and every clear costs about a
// third less (measured 45.7k → 28.2k tokens at start, 2026-12-08). The generic profile ships as
// src/keeper/lean-settings.json: user-neutral keys only (git instructions off, Anthropic built-in skills off or
// name-only, three unused built-in tools off). What depends on the user — artifacts, their connectors, their tool deny
// list — is never shipped; it lives in ~/.control-room/lean-extra.json, merged on top.
//
// The installed copy ~/.control-room/lean-settings.json is generated: rewritten whenever the shipped base or the
// user's extra changes, so an app update carries new base keys. A broken extra never blocks a start: the base alone is
// written and the problem returned for the log.
//
// Pure rules plus one installer that is handed its file calls.

const OUT_NAME = "lean-settings.json";
const EXTRA_NAME = "lean-extra.json";
// The same profile with artifacts left on, for the agents config leanStart.mockups names (ruled 2026-12-09 1:49 PM
// CST: mockups per agent, the rest without; an agent asks the keeper to turn them on). enableArtifact:false only ever
// comes from the user's extra; this copy drops it.
const MOCKUPS_NAME = "lean-mockups.json";
const DAY_MS = 24 * 60 * 60 * 1000;
// The deny list's window (SPEC "Lean start"): 14 days missed 34 of 120 tools that 60 days showed in use (2026-12-08).
const UNUSED_DAYS = 60;
const OFFERED_DAYS = 7;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// base ⊕ extra: objects merge key by key (extra wins), arrays join without repeats (base order first), anything else
// the extra's value.
function merge(base, extra) {
  if (Array.isArray(base) && Array.isArray(extra)) {
    const seen = new Set(base.map((v) => JSON.stringify(v)));
    return [...base, ...extra.filter((v) => { const k = JSON.stringify(v); if (seen.has(k)) return false; seen.add(k); return true; })];
  }
  if (!isObj(base) || !isObj(extra)) return extra;
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) out[k] = k in base ? merge(base[k], v) : v;
  return out;
}

// extra file text (null = none) → { extra: object | null, error: string | null }.
function parseExtra(text) {
  if (text == null || !String(text).trim()) return { extra: null, error: null };
  let v;
  try { v = JSON.parse(text); } catch (e) { return { extra: null, error: `${EXTRA_NAME} is not JSON (${String(e.message).slice(0, 120)})` }; }
  if (!isObj(v)) return { extra: null, error: `${EXTRA_NAME} is not a JSON object` };
  return { extra: v, error: null };
}

// (base object, extra text | null) → { text, error }: the file to install, two-space JSON with a trailing newline.
function leanText(base, extraText) {
  const { extra, error } = parseExtra(extraText);
  const settings = extra ? merge(base, extra) : base;
  return { text: JSON.stringify(settings, null, 2) + "\n", error };
}

// The mockups copy of an installed text: enableArtifact left out (Claude Code's default, on).
function mockupsText(text) {
  const o = JSON.parse(text);
  delete o.enableArtifact;
  return JSON.stringify(o, null, 2) + "\n";
}

// Writes ~/.control-room/lean-settings.json (and its mockups copy, lean-mockups.json) when either differs. deps: { dir (~/.control-room),
// baseText (the shipped file), read(path) → text (throws when missing), write(path, text), rename(from, to) }.
// → { path, wrote, error }. A shipped base that isn't JSON is a build bug: thrown, never installed.
function install(d) {
  const base = JSON.parse(d.baseText);
  const tryRead = (p) => { try { return d.read(p); } catch { return null; } };
  const outPath = `${d.dir}/${OUT_NAME}`;
  const { text, error } = leanText(base, tryRead(`${d.dir}/${EXTRA_NAME}`));
  let wrote = false;
  for (const [p, t] of [[outPath, text], [`${d.dir}/${MOCKUPS_NAME}`, mockupsText(text)]]) {
    if (tryRead(p) === t) continue;
    d.write(`${p}.tmp`, t);
    d.rename(`${p}.tmp`, p); // a launch reading it mid-write sees the old file or the new, never half
    wrote = true;
  }
  return { path: outPath, wrote, error };
}

// config.json's leanStart → { on, enforce, mockups }. Unset or malformed = off (a user before the keeper's step sees no
// change). enforce (the restarter puts a drifted agent back on the profile) follows on unless set to false. mockups: the
// agent keys that launch with artifacts on (lean-mockups.json); anything not a list of strings = none.
function settingsOf(cfg) {
  const s = cfg && typeof cfg === "object" ? cfg.leanStart : null;
  if (!isObj(s) || s.on !== true) return { on: false, enforce: false, mockups: [] };
  const mockups = Array.isArray(s.mockups) ? s.mockups.filter((k) => typeof k === "string" && k) : [];
  return { on: true, enforce: s.enforce !== false, mockups };
}

// (settingsOf's answer, ~/.control-room path, agent key) → the installed file that agent launches with, or null (off).
function fileFor(lean, dir, key) {
  if (!lean || !lean.on) return null;
  return `${dir}/${lean.mockups.includes(key) ? MOCKUPS_NAME : OUT_NAME}`;
}

// A connector tool's server as deniedMcpServers names it: mcp__claude_ai_Planning_Center__x → "claude.ai Planning
// Center". Only claude.ai connectors map back for sure (a local server's own name may have held a "-" the tool name
// turned into "_"); anything else → null, and its tools are denied one by one.
function serverOf(name) {
  const m = /^mcp__claude_ai_(.+?)__/.exec(name);
  return m ? `claude.ai ${m[1].replace(/_/g, " ")}` : null;
}

// The deny list from a user's own use (SPEC "Lean start" › Owed): sessions [{ at (ms, the transcript's last write),
// offered: [deferred tool names the session was offered], called: [tool names it called] }] → { days (how far back the
// transcripts reach), sessions (in the window), short (days < UNUSED_DAYS: build nothing yet), deny (connector tools
// offered in the last OFFERED_DAYS and never called in the window), servers (claude.ai connectors none of whose tools
// was called: denied whole as well, for their instructions; their tools stay in deny too, since a name serverOf got
// wrong denies nothing) }. Connector tools only (mcp__…): a built-in is never denied. Offered = the last week only, so a
// connector removed since leaves no names behind.
function unusedTools(sessions, now, days = UNUSED_DAYS) {
  const list = (sessions || []).filter((s) => s && Number.isFinite(s.at));
  const oldest = list.reduce((m, s) => Math.min(m, s.at), Infinity);
  const reach = Number.isFinite(oldest) ? Math.floor((now - oldest) / DAY_MS) : 0;
  const recent = list.filter((s) => s.at >= now - days * DAY_MS);
  const offered = new Set(), called = new Set();
  for (const s of recent) {
    if (s.at >= now - OFFERED_DAYS * DAY_MS) for (const n of s.offered || []) if (typeof n === "string" && n.startsWith("mcp__")) offered.add(n);
    for (const n of s.called || []) if (typeof n === "string") called.add(n);
  }
  const unused = [...offered].filter((n) => !called.has(n)).sort();
  const byServer = new Map();
  for (const n of offered) { const srv = serverOf(n); if (srv) byServer.set(srv, [...(byServer.get(srv) || []), n]); }
  const usedServers = new Set([...called].map(serverOf).filter(Boolean)); // a call to a tool never offered deferred counts too
  const servers = [...byServer.keys()].filter((srv) => !usedServers.has(srv)).sort();
  return { days: reach, sessions: recent.length, short: reach < days, deny: unused, servers, offered: [...offered].sort() };
}

// A connector name as the user says it ("n8n", "Google Drive", "claude.ai Canva") → one comparable form.
const normServer = (s) => String(s || "").toLowerCase().replace(/^claude\.ai[ _]/, "").replace(/[\s_]+/g, " ").trim();

// The user's strikes and adds on the 60-day answer (src/keeper/lean-start.md step 5; ruled 2026-12-09 2:03 PM CST:
// the answer is a suggestion, the user decides). keep: connector names (kept whole) or mcp__ tool names; deny: connector
// names turned off whole even though an agent used them (a project they left). Names match unusedTools' `offered` only,
// so a typo is reported, never silently ignored. → { ...u, deny, servers, unknown: [names that matched nothing or were
// both kept and denied] }.
function applyPicks(u, picks = {}) {
  const offered = u.offered || [];
  // A local connector (not claude.ai) has no server name we can trust, so it is kept or denied tool by tool under its
  // tool prefix ("claude-artifacts").
  const localOf = (n) => (serverOf(n) ? null : (/^mcp__(.+?)__/.exec(n) || [])[1] || null);
  const known = new Map(), locals = new Map();
  for (const n of offered) {
    const srv = serverOf(n);
    if (srv) known.set(normServer(srv), srv);
    else { const loc = localOf(n); if (loc) locals.set(normServer(loc), [...(locals.get(normServer(loc)) || []), n]); }
  }
  const unknown = [];
  const keepServers = new Set(), keepTools = new Set(), denyServers = new Set(), denyTools = new Set();
  for (const k of picks.keep || []) {
    if (/^mcp__/.test(k)) { if (offered.includes(k)) keepTools.add(k); else unknown.push(k); continue; }
    const srv = known.get(normServer(k)), loc = locals.get(normServer(k));
    if (srv) keepServers.add(srv); else if (loc) loc.forEach((n) => keepTools.add(n)); else unknown.push(k);
  }
  for (const d of picks.deny || []) {
    const srv = known.get(normServer(d)), loc = locals.get(normServer(d));
    if (srv && keepServers.has(srv)) unknown.push(`${d} (both kept and denied)`);
    else if (srv) denyServers.add(srv);
    else if (loc && loc.some((n) => keepTools.has(n))) unknown.push(`${d} (both kept and denied)`);
    else if (loc) loc.forEach((n) => denyTools.add(n));
    else unknown.push(d);
  }
  const toolKeptOn = new Set([...keepTools].map(serverOf).filter(Boolean)); // keeping one tool keeps its server on
  const deny = new Set(u.deny.filter((n) => !keepTools.has(n) && !keepServers.has(serverOf(n))));
  for (const n of offered) if (denyServers.has(serverOf(n)) && !keepTools.has(n)) deny.add(n);
  for (const n of denyTools) deny.add(n);
  const servers = new Set(u.servers.filter((srv) => !keepServers.has(srv) && !toolKeptOn.has(srv)));
  for (const srv of denyServers) if (!toolKeptOn.has(srv)) servers.add(srv);
  return { ...u, deny: [...deny].sort(), servers: [...servers].sort(), unknown };
}

// The answer as the user reads it: one line per connector (whole off, or how many of its tools leave), local ones
// under their tool prefix. → [{ name, off: "whole" | <count>, of: <tools offered> }], sorted by name.
function groupsOf(u) {
  const by = new Map();
  const nameOf = (n) => serverOf(n) || (/^mcp__(.+?)__/.exec(n) || [])[1] || n;
  for (const n of u.offered || []) { const k = nameOf(n); const g = by.get(k) || { name: k, off: 0, of: 0 }; g.of++; by.set(k, g); }
  for (const n of u.deny) { const k = nameOf(n); const g = by.get(k) || { name: k, off: 0, of: 0 }; g.off++; by.set(k, g); }
  const whole = new Set(u.servers);
  return [...by.values()].filter((g) => g.off || whole.has(g.name))
    .map((g) => ({ ...g, off: whole.has(g.name) ? "whole" : g.off })).sort((a, b) => a.name.localeCompare(b.name));
}

// unusedTools' answer → the keys it adds to lean-extra.json (merge joins them onto what is there).
function denyExtra(u) {
  return { ...(u.servers.length ? { deniedMcpServers: u.servers.map((serverName) => ({ serverName })) } : {}),
    ...(u.deny.length ? { permissions: { deny: u.deny } } : {}) };
}

module.exports = { OUT_NAME, EXTRA_NAME, MOCKUPS_NAME, UNUSED_DAYS, merge, parseExtra, leanText, mockupsText, install,
  settingsOf, fileFor, serverOf, unusedTools, applyPicks, groupsOf, denyExtra };
