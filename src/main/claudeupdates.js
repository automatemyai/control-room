"use strict";
// Settings › Claude Code updates (SPEC "Settings menu"), the file half: reads and writes ~/.claude/settings.json with
// lib/claudeupdates.js's patch. Mac only (the phone shows no row). Every other key in the file is kept; the write is
// atomic (temp beside it, same mode, rename) and read back. A file that is not valid JSON is never touched.
// d: { home, files: { read(p), writeAtomic(p, text) }, exists(p), mkdir(p), version: async () => "2.1.352" | null, now }

const path = require("path");
const U = require("../lib/claudeupdates");

const BAD_JSON = "~/.claude/settings.json isn't valid JSON, so nothing was changed.";

function createClaudeUpdates(d) {
  const file = path.join(d.home, ".claude", "settings.json");
  // → { ok, settings } ({} when there is no file yet) | { ok: false, error }
  const read = () => {
    if (!d.exists(file)) return { ok: true, settings: {} };
    let text;
    try { text = d.files.read(file); } catch (e) { return { ok: false, error: `Couldn't read ~/.claude/settings.json (${String(e && e.message || e).slice(0, 120)}).` }; }
    if (!text.trim()) return { ok: true, settings: {} };
    try {
      const s = JSON.parse(text);
      return s && typeof s === "object" && !Array.isArray(s) ? { ok: true, settings: s } : { ok: false, error: BAD_JSON };
    } catch { return { ok: false, error: BAD_JSON }; }
  };

  // → { ok, pick: "off" | "stable" | "latest", unset } | { ok: false, error }
  function get() {
    const r = read();
    if (!r.ok) return r;
    return { ok: true, pick: U.updatesPick(r.settings), unset: U.updatesUnset(r.settings) };
  }

  // The user's click (or the one-time default below). → { ok, pick } | { ok: false, error }
  async function set(pick) {
    if (!U.PICKS.includes(pick)) return { ok: false, error: "Unknown choice." };
    const r = read();
    if (!r.ok) return r;
    const installed = pick === "stable" ? await Promise.resolve(d.version()).catch(() => null) : null;
    const next = U.updatesPatch(r.settings, pick, installed);
    try {
      d.mkdir(path.dirname(file));
      d.files.writeAtomic(file, JSON.stringify(next, null, 2) + "\n");
    } catch (e) { return { ok: false, error: `Couldn't change ~/.claude/settings.json (${String(e && e.message || e).slice(0, 120)}).` }; }
    const back = get();
    if (!back.ok || back.pick !== pick) return { ok: false, error: "The setting was written, but reading it back shows something else." };
    return { ok: true, pick };
  }

  // Control Room's default (his ruling 2026-12-22): a Mac where nobody chose yet gets Stable, once. A chosen value,
  // even Latest or Off, is never overwritten; an unreadable file is left alone.
  async function ensureDefault() {
    const g = get();
    if (!g.ok || !g.unset) return { ok: g.ok, changed: false };
    const r = await set(U.DEFAULT_PICK);
    return { ok: r.ok, changed: r.ok, error: r.error };
  }

  return { file, get, set, ensureDefault };
}

module.exports = { createClaudeUpdates, BAD_JSON };
