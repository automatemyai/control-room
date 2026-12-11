"use strict";
// Reads ~/.control-room/status/<session_id>.json (written by hooks/cr-status.mjs) for the context ring and
// the plan-usage meters. A file is re-read only when its mtime changes; everything in it is checked.

const fs = require("fs");
const path = require("path");

const SESSION_RE = /^[A-Za-z0-9_-]{1,100}$/;
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function windowOf(w) {
  if (!w || typeof w !== "object" || num(w.used_pct) === null) return null;
  return { pct: w.used_pct, resetsAt: num(w.resets_at) };
}

// The file's JSON → { ctx: { pct, size, tokens } | null, usage: { five_hour, seven_day } | null, ts, modelId }, or null.
function parseStatus(raw) {
  let s;
  try { s = JSON.parse(raw); } catch { return null; }
  if (!s || typeof s !== "object" || Array.isArray(s)) return null;
  const c = s.ctx && typeof s.ctx === "object" ? s.ctx : {};
  const pct = num(c.used_pct);
  const rl = s.rate_limits && typeof s.rate_limits === "object" ? s.rate_limits : null;
  const usage = rl && { five_hour: windowOf(rl.five_hour), seven_day: windowOf(rl.seven_day) };
  return {
    ctx: pct === null ? null : { pct, size: num(c.size), tokens: num(c.input_tokens) },
    usage: usage && (usage.five_hour || usage.seven_day) ? usage : null,
    ts: num(s.ts) || 0,
    modelId: typeof s.model_id === "string" && /^[a-z0-9][a-z0-9.[\]-]{0,59}$/i.test(s.model_id) ? s.model_id : null,
  };
}

class StatusReader {
  constructor(dir) { this.dir = dir; this.cache = new Map(); } // sessionId -> { mtimeMs, value }

  // The parsed status for a session, or null when there is no (valid) file.
  get(sessionId) {
    if (typeof sessionId !== "string" || !SESSION_RE.test(sessionId)) return null;
    const file = path.join(this.dir, `${sessionId}.json`);
    let st;
    try { st = fs.statSync(file); } catch { this.cache.delete(sessionId); return null; }
    const hit = this.cache.get(sessionId);
    if (hit && hit.mtimeMs === st.mtimeMs) return hit.value;
    let value = null;
    try { value = parseStatus(fs.readFileSync(file, "utf8")); } catch { value = null; }
    this.cache.set(sessionId, { mtimeMs: st.mtimeMs, value });
    return value;
  }
}

// Plan usage is account-wide. Each window (5 hr, week) is picked on its own: the reading of the NEWEST window
// (latest reset time; then the newest ts) among the agents whose reset time has not passed. Picking one whole file
// by ts flickered at a reset (2026-11-05): lanes still holding the old window and lanes on the new one took turns,
// and a window that had just reset vanished. A window that reset with no new reading yet reads 0%, "just reset".
function latestUsage(statuses, now = Date.now()) {
  // How new a whole reading is: the reset time of its live 5-hour window. Both windows come from one answer, so a file
  // on a later 5-hour window is the later reading, whatever its ts (an idle session re-writes its old numbers with a
  // fresh ts). -1 = no live 5-hour window in the file.
  const age = (s) => { const f = s.usage.five_hour; return f && f.resetsAt !== null && f.resetsAt * 1000 > now ? f.resetsAt : -1; };
  const pick = (k) => {
    let best = null, expired = false;
    for (const s of statuses) {
      const w = s && s.usage && s.usage[k];
      if (!w) continue;
      if (w.resetsAt !== null && w.resetsAt * 1000 <= now) { expired = true; continue; }
      const r = w.resetsAt === null ? -1 : w.resetsAt, a = age(s);
      // Same window: the LATER reading wins (a bought reset drops the number inside the window: 94% stayed on screen
      // over the true 44%, 2026-12-11). Equally new: the HIGHEST wins (use only grows; a lane's cached number is older,
      // not lower by truth), so lanes holding 1% and 7% do not take turns on screen (2026-11-05 9:34 AM CST).
      const later = !best ? true : r !== best.r ? r > best.r : a !== best.a ? a > best.a : w.pct !== best.w.pct ? w.pct > best.w.pct : s.ts > best.ts;
      if (later) best = { w, r, a, ts: s.ts };
    }
    return best ? { w: best.w, ts: best.ts } : expired ? { w: { pct: 0, resetsAt: null, justReset: true }, ts: 0 } : null;
  };
  const f = pick("five_hour"), d = pick("seven_day");
  if (!f && !d) return null;
  return { five_hour: f ? f.w : null, seven_day: d ? d.w : null, ts: Math.max(f ? f.ts : 0, d ? d.ts : 0) };
}

// A transcript's file name is its session id.
const sessionIdOf = (transcriptPath) => (transcriptPath ? path.basename(String(transcriptPath), ".jsonl") : null);

module.exports = { StatusReader, parseStatus, latestUsage, sessionIdOf };
