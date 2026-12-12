"use strict";
// The missive-inbox add-on's Inbox rules, step (3). Pure: the
// read's address, one page of Missive's answer, paging, the entry's line, the cadence and what a failed read leaves.
// 🚨 The token never reaches this file: the watch puts it in the Authorization header only.

const API = "https://public.missiveapp.com/v1/conversations";
const LIMIT = 50;              // Missive's page size cap
const MAX_PAGES = 10;          // past this the count says "500+"
const LOOKED_MS = 60 * 1000;   // a door (the Mac window or a phone page) is looked at
const AWAY_MS = 5 * 60 * 1000; // nobody is looking
const STALE_AFTER = 2;         // failed reads in a row before the line says "as of <time>"
const SUBJECT_MAX = 48;
const CTZ = require("../../lib/central.js");

const WHY = {
  refused: "Missive refused the token. Paste a new one in Settings › Missive",
  "not-private": "The saved token file isn't private to your account, so it wasn't read. Paste the token again in Settings › Missive",
  unreadable: "Couldn't read the saved token. Paste it again in Settings › Missive",
  invalid: "The saved token isn't a Missive token. Paste it again in Settings › Missive",
};

// One page's address: the Inbox, newest first; `until` (unix seconds) pages back from the previous page's oldest.
function pageUrl(until) {
  const u = new URL(API);
  u.searchParams.set("inbox", "true");
  u.searchParams.set("limit", String(LIMIT));
  if (Number.isFinite(until)) u.searchParams.set("until", String(until));
  return u.toString();
}

const str = (v) => (typeof v === "string" ? v : "");

// One conversation → { id, subject, author, at (ms), guest }, or null with no id. A guest conversation (only id and
// time come back) is counted and shown "(no access)".
function parseConv(c) {
  if (!c || typeof c !== "object" || !str(c.id)) return null;
  const at = Number.isFinite(c.last_activity_at) ? c.last_activity_at * 1000 : null;
  const subject = str(c.subject).trim() || str(c.latest_message_subject).trim();
  const a = Array.isArray(c.authors) && c.authors.find((x) => x && typeof x === "object");
  const author = a ? str(a.name).trim() || str(a.address).trim() : "";
  const guest = !("subject" in c) && !("latest_message_subject" in c) && !("authors" in c);
  return { id: c.id, subject, author, at, guest };
}

// A page's JSON → { convs, oldest (unix seconds | null), last } or null when it is not an answer. Last = fewer than
// LIMIT rows, or every row shares one last_activity_at (paging by `until` could not move past it).
function parsePage(j) {
  if (!j || typeof j !== "object" || !Array.isArray(j.conversations)) return null;
  const raw = j.conversations;
  const convs = raw.map(parseConv).filter(Boolean);
  const times = raw.map((c) => c && c.last_activity_at).filter(Number.isFinite);
  const oldest = times.length ? Math.min(...times) : null;
  const last = raw.length < LIMIT || oldest === null || times.every((t) => t === times[0]);
  return { convs, oldest, last };
}

// Pages merged, newest first, each id once (the `until` boundary repeats a row).
function merge(pages) {
  const seen = new Set(), out = [];
  for (const p of pages) for (const c of p.convs) if (!seen.has(c.id)) { seen.add(c.id); out.push(c); }
  return out;
}

function clip(s, max = SUBJECT_MAX) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

// The entry's line for one good read: "Inbox zero", or "Next: <oldest subject>".
function subtitle(items) {
  if (!items.length) return "Inbox zero";
  const o = items[items.length - 1];
  return `Next: ${o.guest ? "(no access)" : clip(o.subject) || "(no subject)"}`;
}

function intervalMs({ visible, phone } = {}) { return visible || phone ? LOOKED_MS : AWAY_MS; }

function initial() { return { count: null, more: false, line: "", at: null, fails: 0, why: "" }; }
function onRead(_s, items, more, now) { return { count: items.length, more: !!more, line: subtitle(items), at: now, fails: 0, why: "" }; }
// why: "refused" (401/403) shows at once, whatever was read before; any other failure counts toward stale.
function onFail(s, why = "") { return { ...s, fails: s.fails + 1, why: why === "refused" ? "refused" : s.why }; }

// The snapshot's `inbox`: { count, more, subtitle, at } (desk's shape plus `more`: the count stopped at 500).
// tokenState: core tokenfile state() ("idle" | "ok" | "not-private" | "unreadable" | "invalid").
function view(s, { tokenState = "ok" } = {}) {
  if (WHY[tokenState]) return { count: null, more: false, subtitle: WHY[tokenState], at: null };
  if (s.why === "refused") return { count: null, more: false, subtitle: WHY.refused, at: null };
  if (s.at === null) return { count: null, more: false, subtitle: s.fails >= STALE_AFTER ? "Couldn't reach Missive" : "Checking your inbox…", at: null };
  const stale = s.fails >= STALE_AFTER;
  return { count: s.count, more: s.more, subtitle: stale ? `${s.line} · as of ${CTZ.time(s.at)}` : s.line, at: s.at };
}

module.exports = { API, LIMIT, MAX_PAGES, LOOKED_MS, AWAY_MS, STALE_AFTER, WHY, pageUrl, parseConv, parsePage, merge, clip, subtitle,
  intervalMs, initial, onRead, onFail, view };
