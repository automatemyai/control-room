"use strict";
// Search across every chat (SPEC "Find", its Messages): the user's messages, replies and peer notes in each lane's loaded
// transcript (main's buffer, the newest 1000 items), case-insensitive, plain substring. Results grouped by lane,
// newest lane first, each hit with a snippet split around the match so the page can highlight it safely.
// Pure: main hands it the buffers.

const MIN_QUERY = 2;
const PER_LANE = 20;
const TOTAL = 200;
const SIDE = 50; // characters of context each side of the match

const SEARCHED = new Set(["user", "assistant", "note", "notice"]);

function textOf(it) {
  if (it.kind === "note") return [it.text, it.head].filter(Boolean).join(": ");
  return String(it.text ?? "");
}

function snippet(text, at, len) {
  const flat = (s) => s.replace(/\s+/g, " ");
  const a = Math.max(0, at - SIDE), b = Math.min(text.length, at + len + SIDE);
  return { before: (a > 0 ? "…" : "") + flat(text.slice(a, at)).trimStart(), match: flat(text.slice(at, at + len)),
    after: flat(text.slice(at + len, b)).trimEnd() + (b < text.length ? "…" : "") };
}

// lanes: [{ key, items }]; → { query, lanes: [{ key, hits: [{ id, seq, ts, kind, before, match, after }], more }] }
// hits newest first; more = this lane had more than PER_LANE hits. A query under two characters finds nothing.
function searchChats(lanes, query, { perLane = PER_LANE, total = TOTAL } = {}) {
  const q = String(query ?? "").trim();
  const out = { query: q, lanes: [] };
  if (q.length < MIN_QUERY) return out;
  const needle = q.toLowerCase();
  let left = total;
  const found = [];
  for (const l of lanes || []) {
    const hits = [];
    let more = false;
    const items = l.items || [];
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (!it || !SEARCHED.has(it.kind)) continue;
      const text = textOf(it), at = text.toLowerCase().indexOf(needle);
      if (at < 0) continue;
      if (hits.length >= perLane) { more = true; break; }
      hits.push({ id: it.id || null, seq: it.seq ?? null, ts: it.ts || 0, kind: it.kind, ...snippet(text, at, q.length) });
    }
    if (hits.length) found.push({ key: l.key, hits, more });
  }
  found.sort((a, b) => b.hits[0].ts - a.hits[0].ts);
  for (const g of found) {
    if (left <= 0) break;
    if (g.hits.length > left) { g.hits = g.hits.slice(0, left); g.more = true; }
    left -= g.hits.length;
    out.lanes.push(g);
  }
  return out;
}

module.exports = { searchChats };
