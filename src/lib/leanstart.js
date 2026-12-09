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

// Writes ~/.control-room/lean-settings.json when it differs from what it should be. deps: { dir (~/.control-room),
// baseText (the shipped file), read(path) → text (throws when missing), write(path, text), rename(from, to) }.
// → { path, wrote, error }. A shipped base that isn't JSON is a build bug: thrown, never installed.
function install(d) {
  const base = JSON.parse(d.baseText);
  const tryRead = (p) => { try { return d.read(p); } catch { return null; } };
  const outPath = `${d.dir}/${OUT_NAME}`;
  const { text, error } = leanText(base, tryRead(`${d.dir}/${EXTRA_NAME}`));
  if (tryRead(outPath) === text) return { path: outPath, wrote: false, error };
  const tmp = `${outPath}.tmp`;
  d.write(tmp, text);
  d.rename(tmp, outPath); // a launch reading it mid-write sees the old file or the new, never half
  return { path: outPath, wrote: true, error };
}

// config.json's leanStart → { on, enforce }. Unset or malformed = off (a user before the keeper's step sees no change).
// enforce (the restarter puts a drifted agent back on the profile) follows on unless set to false.
function settingsOf(cfg) {
  const s = cfg && typeof cfg === "object" ? cfg.leanStart : null;
  if (!isObj(s) || s.on !== true) return { on: false, enforce: false };
  return { on: true, enforce: s.enforce !== false };
}

module.exports = { OUT_NAME, EXTRA_NAME, merge, parseExtra, leanText, install, settingsOf };
