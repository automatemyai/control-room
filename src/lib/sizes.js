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

const api = { ZOOMS, validZoom, zoomStep, zoomKey, zoomLights, RAIL, SIDE, STAGE_MIN, PANE_MIN, STEP, WEIGHT, RAIL_SNAP, railSnaps, railFit, sideFit, pairAt, pairWeights, validWeights, validRail, validSide };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRSizes = api;
}
