"use strict";
// Column sizes on the Mac (SPEC "Layout › Resizing"): the pure rules for the three drag lines — the left sidebar's
// edge, the right sidebar's edge, and the line between two chats side by side. The page loads this as a plain
// script (CRSizes); main checks saved values with the same rules (state-api.js setSetting).

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const RAIL = { min: 200, def: 272, max: 2000 };   // left sidebar, px
const SIDE = { min: 260, def: 320, max: 2000 };   // right sidebar (Notes and Screenshots), px
const STAGE_MIN = 360;                            // the chats always keep at least this much
const PANE_MIN = 280;                             // one chat in a split never goes narrower
const STEP = 16;                                  // arrow keys move a line this far
const WEIGHT = { min: 0.05, max: 20 };            // a chat's saved share (flex-grow)

const num = (v, d) => (Number.isFinite(v) ? v : d);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// A sidebar width that leaves the chats their room. `other` is the far sidebar's width (0 when shut).
function railFit(w, winW, other = 0) {
  const hi = Math.max(RAIL.min, Math.min(RAIL.max, num(winW, Infinity) - num(other, 0) - STAGE_MIN));
  return Math.round(clamp(num(w, RAIL.def), RAIL.min, hi));
}
function sideFit(w, winW, other = 0) {
  const hi = Math.max(SIDE.min, Math.min(SIDE.max, num(winW, Infinity) - num(other, 0) - STAGE_MIN));
  return Math.round(clamp(num(w, SIDE.def), SIDE.min, hi));
}

// Dragging the line between two chats: their widths in px at the press, how far the pointer moved. Returns the left
// chat's new width; the pair's total never changes and neither goes under PANE_MIN (unless the pair is too small
// for both, then the split stays where it was).
function pairAt(leftW, rightW, dx) {
  const total = leftW + rightW;
  if (total < PANE_MIN * 2) return leftW;
  return Math.round(clamp(leftW + num(dx, 0), PANE_MIN, total - PANE_MIN));
}

// The pair's two weights after the drag: the pair keeps its summed weight, split in the new width's proportion.
function pairWeights(wl, wr, newLeftW, total) {
  const sum = num(wl, 1) + num(wr, 1);
  const l = clamp((sum * newLeftW) / total, WEIGHT.min, WEIGHT.max);
  return [l, clamp(sum - l, WEIGHT.min, WEIGHT.max)];
}

// A saved weights map is { <pane key>: number }, at most 64 keys, each in WEIGHT's range.
function validWeights(v, validKey = () => true) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const ks = Object.keys(v);
  return ks.length <= 64 && ks.every((k) => validKey(k) && Number.isFinite(v[k]) && v[k] >= WEIGHT.min && v[k] <= WEIGHT.max);
}

// Dragging the left sidebar's edge this far under its minimum snaps it shut (as Mail and Finder do).
const RAIL_SNAP = RAIL.min - 80;
const railSnaps = (w) => Number.isFinite(w) && w < RAIL_SNAP;

const validRail = (w) => Number.isFinite(w) && w >= RAIL.min && w <= RAIL.max;
const validSide = (w) => Number.isFinite(w) && w >= SIDE.min && w <= SIDE.max;

// Text size (SPEC "Polish › Text size"): Cmd + / Cmd - walk these steps, Cmd 0 goes back to 1. The whole window scales.
const ZOOMS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
const validZoom = (z) => ZOOMS.includes(z);
// dir: 1 bigger, -1 smaller, 0 back to normal. A value that is not a step starts from normal.
function zoomStep(cur, dir) {
  if (!dir) return 1;
  const i = ZOOMS.indexOf(validZoom(cur) ? cur : 1);
  return ZOOMS[clamp(i + (dir > 0 ? 1 : -1), 0, ZOOMS.length - 1)];
}
// The window's close / minimise / zoom buttons do not scale with the page: they move down or up so they stay centred
// in the 44px title row (16 at normal size), and the page keeps their room clear with --zoom (styles.css).
const zoomLights = (z) => ({ x: 16, y: Math.round(22 * (validZoom(z) ? z : 1)) - 6 });
// The key a text-size shortcut is, from Electron's before-input-event: "in", "out", "reset" or "". Cmd alone, or with
// Shift for the + on the = key; never with Ctrl or Option.
function zoomKey(input) {
  if (!input || input.type !== "keyDown" || !input.meta || input.control || input.alt) return "";
  const k = String(input.key);
  if (k === "+" || k === "=") return "in";
  if (input.shift) return "";
  return k === "-" ? "out" : k === "0" ? "reset" : "";
}

// A grid of splits (SPEC "Layout › A grid of splits"; his yes 2026-12-11 9:57 PM CST): the open chats are one list,
// top row first, and `top` says how many of them stand in the top row (top === n: one row). Two rows at most, four
// chats a row, eight in all. Every change returns { panes, top } and never touches its input.
const GRID = { max: 8, row: 4 };
const ROW = { min: 200, def: 0.5, lo: 0.2, hi: 0.8 }; // a row never under min px (room allowing); the top row's share
// The top row's count for n chats: a saved one if it still fits, else one row (up to 4) or the two halves.
function gridFit(n, top) {
  if (!(n > 1)) return n > 0 ? n : 0;
  if (Number.isInteger(top) && top >= 1 && top < n) return Math.max(n - GRID.row, Math.min(GRID.row, top));
  return n <= GRID.row ? n : Math.ceil(n / 2);
}
// The rows as lists: [[top…], [bottom…]] or [[all…]].
function gridRows(panes, top) {
  const t = gridFit(panes.length, top);
  return t < panes.length ? [panes.slice(0, t), panes.slice(t)] : [panes.slice()];
}
function gridFlat(rows) {
  const r = rows.filter((x) => x.length);
  return { panes: [].concat(...r), top: r.length ? r[0].length : 0 };
}
const gridRowOf = (panes, top, k) => gridRows(panes, top).findIndex((r) => r.includes(k));
// Open k beside `at` (the focused chat): in its row, after it; that row full, in the other row (a new row below when
// there is one). → null when no place is free.
function gridBeside(panes, top, k, at) {
  if (panes.includes(k)) return { panes: panes.slice(), top: gridFit(panes.length, top) };
  if (panes.length >= GRID.max) return null;
  const rows = gridRows(panes, top);
  const ri = Math.max(0, rows.findIndex((r) => r.includes(at)));
  if (rows[ri].length < GRID.row) { const i = rows[ri].indexOf(at); rows[ri].splice(i >= 0 ? i + 1 : rows[ri].length, 0, k); return gridFlat(rows); }
  return gridOther(panes, top, k, at);
}
// Open k at the end of the row `at` is not in (a new row below when there is one row). → null when that row is full.
function gridOther(panes, top, k, at) {
  if (panes.includes(k) || panes.length >= GRID.max || !panes.length) return null;
  const rows = gridRows(panes, top);
  if (rows.length === 1) return { panes: [...panes, k], top: panes.length };
  const ri = rows[0].includes(at) ? 1 : 0;
  if (rows[ri].length >= GRID.row) return null;
  rows[ri].push(k);
  return gridFlat(rows);
}
// The menu's word for gridOther from `at`: "below", "above", or "" when it cannot.
function gridOtherWord(panes, top, at) {
  if (!panes.length || panes.length >= GRID.max) return "";
  const rows = gridRows(panes, top);
  if (rows.length === 1) return "below";
  const ri = rows[0].includes(at) ? 1 : 0;
  return rows[ri].length >= GRID.row ? "" : ri === 1 ? "below" : "above";
}
const gridRemove = (panes, top, k) => gridFlat(gridRows(panes, top).map((r) => r.filter((x) => x !== k)));
// Move k to row `row` (0 top, 1 bottom, 2 a new row under the only one) at place `i` in it. → null when it cannot
// (that row full, or a new row that would leave none above it).
function gridMove(panes, top, k, row, i) {
  const rows = gridRows(panes, top);
  const from = rows.findIndex((r) => r.includes(k));
  if (from < 0) return null;
  if (row === 2) {
    if (rows.length > 1 || panes.length < 2) return null;
    return { panes: [...panes.filter((x) => x !== k), k], top: panes.length - 1 };
  }
  if (!rows[row] || (row !== from && rows[row].length >= GRID.row)) return null;
  rows[from] = rows[from].filter((x) => x !== k);
  rows[row].splice(Math.max(0, Math.min(i, rows[row].length)), 0, k);
  return gridFlat(rows);
}
// The top row's share of the stage's height, kept so each row has ROW.min px when the stage has room for both.
function rowShareFit(share, stageH) {
  const s = Number.isFinite(share) ? share : ROW.def;
  let lo = ROW.lo, hi = ROW.hi;
  if (Number.isFinite(stageH) && stageH >= ROW.min * 2) { lo = Math.max(lo, ROW.min / stageH); hi = Math.min(hi, 1 - ROW.min / stageH); }
  return Math.round(clamp(s, lo, Math.max(lo, hi)) * 1000) / 1000;
}
const validRowShare = (v) => Number.isFinite(v) && v >= ROW.lo && v <= ROW.hi;
// A saved layout: { panes: [keys], focused, top? } (top missing: the layout of a version before the grid).
function validLayout(v, validKey = () => true) {
  return !!v && typeof v === "object" && Array.isArray(v.panes) && v.panes.length <= GRID.max &&
    v.panes.every(validKey) && new Set(v.panes).size === v.panes.length &&
    (v.focused === null || validKey(v.focused)) &&
    (v.top === undefined || v.top === null || (Number.isInteger(v.top) && v.top >= 0 && v.top <= GRID.max));
}

const api = { ZOOMS, validZoom, zoomStep, zoomKey, zoomLights, RAIL, SIDE, STAGE_MIN, PANE_MIN, STEP, WEIGHT, RAIL_SNAP, railSnaps, railFit, sideFit, pairAt, pairWeights, validWeights, validRail, validSide,
  GRID, ROW, gridFit, gridRows, gridRowOf, gridBeside, gridOther, gridOtherWord, gridRemove, gridMove, rowShareFit, validRowShare, validLayout };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRSizes = api;
}
