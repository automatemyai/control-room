"use strict";
// Screenshots (SPEC "Screenshots"): the pure rules. Which file names the panel shows and main acts on, the order, and
// the time label on a tile. Main keeps the folder work (main/shots.js); the page loads this as a plain script (CRShots).

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const KINDS = { png: "image", jpg: "image", jpeg: "image", mov: "video" };
const CAP = 60;                 // tiles per group (the top level, Keep/)
const TZ = ((typeof module !== "undefined" && module.exports ? require("./central.js") : globalThis.CRCentral) || {}).TZ; // the Mac's zone

// "image" | "video" | null, by extension (any case).
function kindOf(name) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(name || ""));
  return (m && KINDS[m[1].toLowerCase()]) || null;
}

// The Content-Type a file is served as (the phone's GET /api/shot), by extension.
const TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", mov: "video/quicktime" };
function typeOf(name) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(name || ""));
  return (m && TYPES[m[1].toLowerCase()]) || "application/octet-stream";
}

// The phone's address for one file's bytes: /api/shot/<t|f>/<0|1>/<name>, the name percent-encoded; the thumb
// carries its modified time so a changed file is a new address (the phone may keep a thumb a day).
function shotUrl(i, which) {
  return `/api/shot/${which === "thumb" ? "t" : "f"}/${i.kept ? 1 : 0}/${encodeURIComponent(i.name)}` + (which === "thumb" ? `?at=${Number(i.at) || 0}` : "");
}

// A bare file name main may act on: no folder part, not hidden, one of the four extensions.
function validName(name) {
  if (typeof name !== "string" || !name || name.length > 255) return false;
  if (/[/\\\0]/.test(name) || name.startsWith(".") || name.trim() !== name) return false;
  return !!kindOf(name);
}

// One directory entry → { name, cloud } or null. iCloud keeps a file it has not downloaded as ".<name>.icloud";
// every other hidden file is skipped.
function fromEntry(entry) {
  const s = String(entry || "");
  const ph = /^\.(.+)\.icloud$/.exec(s);
  if (ph) return validName(ph[1]) ? { name: ph[1], cloud: true } : null;
  return validName(s) ? { name: s, cloud: false } : null;
}
// Newer macOS keeps a file it has not downloaded under its own name, with a size and no blocks on disk (measured
// 2026-12-01 on the Screenshots folder: 8 such files, no .icloud placeholder). A stat → is it one of those.
const dataless = (st) => !!st && st.size > 0 && st.blocks === 0;

// Newest first (then by name, so equal times keep one order), at most `cap`. Never changes the list handed in.
function newestFirst(items, cap = CAP) {
  return [...(items || [])].sort((a, b) => (b.at || 0) - (a.at || 0) || String(a.name).localeCompare(String(b.name))).slice(0, cap);
}

const parts = (ms) => {
  const o = {};
  for (const p of new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" }).formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
};
const dayNo = (ms) => { const p = parts(ms); return Date.UTC(+p.year, +p.month - 1, +p.day) / 86400000; };
const clock = (ms) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(ms));

// The tile's time, Central: "2:41 PM" today, "Yesterday 2:41 PM", "Mon 2:41 PM" inside a week, else "Nov 3"
// (", 2025" when another year).
function timeLabel(at, now) {
  if (!Number.isFinite(at)) return "";
  const ago = dayNo(now) - dayNo(at);
  if (ago <= 0) return clock(at);
  if (ago === 1) return "Yesterday " + clock(at);
  if (ago < 7) return parts(at).weekday + " " + clock(at);
  const sameYear = parts(at).year === parts(now).year;
  return new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(new Date(at));
}

// The top level reads by day (SPEC "Screenshots" › What shows). A tile there carries the clock time alone; its day is
// the group's label: "Today", "Yesterday", else "Sat, Nov 28" (", 2025" when another year). All Central.
const clockLabel = (at) => (Number.isFinite(at) ? clock(at) : "");
const shortDay = (ms, now, weekday) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...(weekday ? { weekday: "short" } : {}), month: "short", day: "numeric",
  ...(parts(ms).year === parts(now).year ? {} : { year: "numeric" }) }).format(new Date(ms));
function dayLabel(at, now) {
  if (!Number.isFinite(at)) return "";
  const ago = dayNo(now) - dayNo(at);
  if (ago <= 0) return "Today";
  if (ago === 1) return "Yesterday";
  return shortDay(at, now, true);
}
// "Today, 4:05 PM": the sheet's and the phone viewer's title.
const whenLabel = (at, now) => (Number.isFinite(at) ? dayLabel(at, now) + ", " + clock(at) : "");
// The day the cleanup takes an unkept file: 30 days after it was made ("Dec 30").
const GONE_DAYS = 30;
const goneLabel = (at, now) => (Number.isFinite(at) ? shortDay(at + GONE_DAYS * 86400000, now, false) : "");
// Items (already newest first) → [{ day, label, items }], one group per Central day, the order kept.
function byDay(items, now) {
  const out = [];
  for (const i of items || []) {
    const day = Number.isFinite(i.at) ? dayNo(i.at) : null, last = out[out.length - 1];
    if (last && last.day === day) last.items.push(i);
    else out.push({ day, label: dayLabel(i.at, now), items: [i] });
  }
  return out;
}

// A tile's shape (SPEC "Screenshots" › A tile): the picture's own, within limits. ratio = width / height, as main read
// it off the thumbnail. Between 3:4 and 2:1 the tile IS the picture's shape and shows all of it. Taller: 3:4, cut from
// the top. Wider (a strip, short top to bottom): the tile stays 2:1 and shows the whole strip in its middle, so the
// time and the icons have room off the picture. Unknown: 4:3 from the top, as before.
const BOX_TALL = 3 / 4, BOX_WIDE = 2, BOX_PLAIN = 4 / 3;
function boxOf(ratio) {
  const r = typeof ratio === "number" && Number.isFinite(ratio) && ratio > 0 ? ratio : 0;
  if (!r) return { ratio: Math.round(BOX_PLAIN * 1000) / 1000, whole: false };
  if (r > BOX_WIDE) return { ratio: BOX_WIDE, whole: true };
  if (r < BOX_TALL) return { ratio: BOX_TALL, whole: false };
  return { ratio: Math.round(r * 1000) / 1000, whole: false };
}
// width / height off a JPEG's own bytes (its frame header), or null. The thumbnail's shape is read here because
// Electron's getSize() answers the box that was asked for (480 x 480, measured 2026-12-01) whatever the picture's shape,
// while the JPEG it encodes is the picture's true shape.
function jpegRatio(b) {
  if (!b || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }                                    // fill byte
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }   // no length
    if (m === 0xd9 || m === 0xda) return null;                             // the picture's data: no frame header came
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const h = (b[i + 5] << 8) | b[i + 6], w = (b[i + 7] << 8) | b[i + 8];
      return w > 0 && h > 0 ? Math.round((w / h) * 1000) / 1000 : null;
    }
    i += 2 + len;
  }
  return null;
}
// Tiles of unlike heights, n to a row: each goes to the column that is shortest so far (the left one on a tie), so
// the newest stay nearest the top and no row leaves a hole. → n arrays, the order kept inside each.
const COL_GAP = 0.06;   // the gap under a tile, in tile widths
function columns(items, n = 2) {
  const cols = Array.from({ length: n }, () => []), tall = new Array(n).fill(0);
  for (const i of items || []) {
    let c = 0;
    for (let k = 1; k < n; k++) if (tall[k] < tall[c] - 1e-9) c = k;
    cols[c].push(i);
    tall[c] += 1 / boxOf(i && i.ratio).ratio + COL_GAP;
  }
  return cols;
}

// The Mac sidebar's split (SPEC "Screenshots" › Where): Notes' share of the height its list and Screenshots divide,
// Notes on top. Two thirds unless he dragged the divider; never under a fifth for either part.
const SPLIT = 2 / 3, SPLIT_MIN = 0.2, SPLIT_MAX = 0.8;
function clampSplit(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return SPLIT;
  return Math.round(Math.max(SPLIT_MIN, Math.min(SPLIT_MAX, v)) * 1000) / 1000;
}
// The share for a pointer at y: `top` is the notes list's top edge, `bottom` the panel's, `bar` the divider's height.
function splitAt(y, top, bottom, bar = 0) {
  const free = bottom - top - bar;
  if (!(free > 0)) return SPLIT;
  return clampSplit((y - top - bar / 2) / free);
}

// Folding and order (SPEC "Screenshots" › Where): either part folds to its title bar, and either can be on top.
// The fold is one word list: "", "notes", "shots" or "notes shots". The saved split stays Notes' share whatever the order.
const FOLDS = ["", "notes", "shots", "notes shots"], ORDERS = ["notes", "shots"];
const foldOf = (v) => (FOLDS.includes(v) ? v : "");
const orderOf = (v) => (ORDERS.includes(v) ? v : "notes");
const folded = (fold, part) => foldOf(fold).split(" ").includes(part);
function foldToggle(fold, part) {
  if (!ORDERS.includes(part)) return foldOf(fold);
  const on = ORDERS.filter((p) => (p === part ? !folded(fold, p) : folded(fold, p)));
  return on.join(" ");
}
// Notes' share from the top part's share (the divider is measured from the top part's top edge).
const splitFor = (order, topShare) => (orderOf(order) === "shots" ? clampSplit(1 - clampSplit(topShare)) : clampSplit(topShare));

const api = { kindOf, typeOf, shotUrl, validName, fromEntry, dataless, newestFirst, timeLabel, clockLabel, dayLabel, whenLabel, goneLabel, byDay, boxOf, columns, jpegRatio, GONE_DAYS, CAP, SPLIT, SPLIT_MIN, SPLIT_MAX, clampSplit, splitAt, FOLDS, ORDERS, foldOf, orderOf, folded, foldToggle, splitFor };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRShots = api;
}
