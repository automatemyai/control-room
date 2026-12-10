"use strict";
// The Mac viewer's image zoom (SPEC "Files in chat › Viewer"): pure sums, shared by the page (globalThis.CRImgZoom) and
// the tests. A view is { s, x, y }: s = drawn px per image px, (x, y) = the image's top-left corner inside the box.
// box = { w, h } (the stage), nat = { w, h } (the image's own pixels), real = the scale that is "100%" (one image pixel
// on one screen pixel: 1 / devicePixelRatio, so a Retina screenshot at 100% is the size it was taken at).
{
const PAD = 12;        // the fitted image keeps this much air on each side
const MAX = 8;         // the most zoom, in multiples of real size
const TALL = 1.5;      // fit-width must beat fit-whole by this much before a long image opens fit-width

const ok = (box, nat) => !!(box && nat && box.w > 0 && box.h > 0 && nat.w > 0 && nat.h > 0);

// The whole image inside the box, never larger than real size.
const contain = function (box, nat, real = 1) {
  if (!ok(box, nat)) return real;
  return Math.min(real, Math.max(1, box.w - 2 * PAD) / nat.w, Math.max(1, box.h - 2 * PAD) / nat.h);
}

// The scale an image opens at. A long, narrow one (a full-page screenshot) fitted whole is an unreadable sliver, so it
// opens fit-width (never over real size) and scrolls; everything else opens whole.
const fit = function (box, nat, real = 1) {
  const whole = contain(box, nat, real);
  if (!ok(box, nat)) return { s: whole, tall: false };
  const wide = Math.min(real, Math.max(1, box.w - 2 * PAD) / nat.w);
  const tall = wide > whole * TALL && nat.h * wide > box.h;
  return { s: tall ? wide : whole, tall };
}

const limits = (box, nat, real = 1) => ({ min: contain(box, nat, real), max: MAX * real });

// Keeps the image on the stage: centred on an axis it does not fill, edge to edge on one it overflows.
const clamp = function (z, box, nat) {
  const w = nat.w * z.s, h = nat.h * z.s;
  const axis = (v, size, room) => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, v)));
  return { s: z.s, x: axis(z.x, w, box.w), y: axis(z.y, h, box.h) };
}

// How it opens: fitted; a long image starts at its top.
const open = function (box, nat, real = 1) {
  const f = fit(box, nat, real);
  return clamp({ s: f.s, x: 0, y: f.tall ? PAD : 0 }, box, nat);
}

// Zoom to scale s keeping the image point under (px, py) where it is.
const zoomTo = function (z, s, px, py, box, nat, real = 1) {
  const { min, max } = limits(box, nat, real);
  const s2 = Math.min(max, Math.max(min, s));
  if (!(z.s > 0)) return clamp({ s: s2, x: 0, y: 0 }, box, nat);
  const k = s2 / z.s;
  return clamp({ s: s2, x: px - (px - z.x) * k, y: py - (py - z.y) * k }, box, nat);
}
const zoomBy = (z, factor, px, py, box, nat, real = 1) => zoomTo(z, z.s * factor, px, py, box, nat, real);

const pan = (z, dx, dy, box, nat) => clamp({ s: z.s, x: z.x + dx, y: z.y + dy }, box, nat);

const near = (a, b) => Math.abs(a - b) <= Math.max(a, b) * 0.005;
const atFit = (z, box, nat, real = 1) => near(z.s, fit(box, nat, real).s);

// A double-click: fitted → real size at the pointer (already real size when fitted → twice that); anything else → fitted.
const toggle = function (z, px, py, box, nat, real = 1) {
  if (!atFit(z, box, nat, real)) return open(box, nat, real);
  return zoomTo(z, near(z.s, real) ? real * 2 : real, px, py, box, nat, real);
}

// The steps of the − and + buttons and Cmd − / Cmd +: the next of these stops, in multiples of real size.
const STOPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
const step = function (z, dir, box, nat, real = 1) {
  const { min, max } = limits(box, nat, real), cur = z.s / real;
  const next = dir > 0 ? STOPS.find((v) => v > cur * 1.005) : [...STOPS].reverse().find((v) => v < cur / 1.005);
  const s = next === undefined ? (dir > 0 ? max : min) : next * real;
  return zoomTo(z, s, box.w / 2, box.h / 2, box, nat, real);
}

const percent = (z, real = 1) => Math.round((z.s / real) * 100);
// Can the image move under a drag or a two-finger scroll?
const pannable = (z, box, nat) => nat.w * z.s > box.w + 0.5 || nat.h * z.s > box.h + 0.5;
// A pinch on the trackpad arrives as a wheel with ctrlKey: its deltaY as a zoom factor (capped per event).
const pinchFactor = (deltaY) => Math.exp(-Math.max(-50, Math.min(50, Number(deltaY) || 0)) * 0.01);

const api = { contain, fit, limits, clamp, open, zoomTo, zoomBy, pan, atFit, toggle, step, percent, pannable, pinchFactor, PAD, MAX, STOPS };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRImgZoom = api;
}
