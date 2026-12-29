"use strict";
// App icon variants (SPEC "App icon"): one base mark (a patch cord drawn as an S on a three-by-three board of
// jacks), drawn on a different ground per variant, so two Macs' apps — and the phone apps they serve — tell apart
// at a glance.
// Chosen per Mac (the app's own settings, setting `appIcon`). Pure; a plain script in the pages (the block keeps
// names out of global scope), required by main, the phone server, the tests and scripts/render-icons.mjs.
// The pictures are rendered once into src/icons/<id>/ (mac.png 1024 with the Dock's margin, phone-180.png and
// phone-512.png full-bleed, tile.png 128 for the picker) by scripts/render-icons.mjs; change a variant → re-render.

{
// ground: [top, bottom] of the vertical gradient. ink: the cord's colour. a, b, c: the cord's two jacks (working,
// needs you) and the lit one (unread). dim: the spare jacks' opacity, in the ink. edge: the Dock shape's hairline.
// extra: shapes drawn over the ground, under the mark (the 1024 box).
const W = "#ffffff";
const mono = { ink: W, a: W, b: W, c: W, dim: ".56", edge: W };
const VARIANTS = [
  { id: "dark", name: "Dark", ground: ["#2a2f38", "#14171c"], ink: "#e8ecf2", a: "#3ddc97", b: "#ff9f43", c: "#4ea8ff", dim: ".46", edge: W },
  { id: "default", name: "Light", ground: ["#f8f3e8", "#ebe3d2"], ink: "#12494b", a: "#17a877", b: "#e8701a", c: "#3a72e8", dim: ".40", edge: "#000000" },
  { id: "aquarium", name: "Aquarium", ground: ["#1f7fa0", "#0a2642"], ink: "#eaf6fb", a: "#4ff0b0", b: "#ffb05c", c: "#9fd0ff", dim: ".50", edge: W,
    extra: '<path d="M0 0h1024v300C800 360 600 250 400 300S120 330 0 290z" fill="#ffffff" fill-opacity=".07"/>' +
      '<circle cx="900" cy="900" r="26" fill="none" stroke="#ffffff" stroke-opacity=".35" stroke-width="7"/>' +
      '<circle cx="932" cy="820" r="16" fill="none" stroke="#ffffff" stroke-opacity=".3" stroke-width="6"/>' },
  { id: "frosted", name: "Frosted", ground: ["#f7f9fc", "#d9e1ea"], ink: "#27303c", a: "#12a874", b: "#ee7a1c", c: "#3577ee", dim: ".40", edge: "#000000",
    extra: '<path d="M0 0h1024v470C700 540 330 420 0 500z" fill="#ffffff" fill-opacity=".55"/>' },
  { id: "blue", name: "Blue", ground: ["#3b82f6", "#1d4ed8"], ...mono },
  { id: "green", name: "Green", ground: ["#22a06b", "#0f6b46"], ...mono },
  { id: "purple", name: "Purple", ground: ["#8b5cf6", "#5b21b6"], ...mono },
  { id: "red", name: "Red", ground: ["#ef4444", "#b91c1c"], ...mono },
  { id: "orange", name: "Orange", ground: ["#f59e0b", "#c2570c"], ...mono },
];
const DEFAULT = "dark"; // the id "default" is the cream one, the default until 0.1.145: ids are stored picks, so they never change
const IDS = VARIANTS.map((v) => v.id);
const byId = (id) => VARIANTS.find((v) => v.id === id) || VARIANTS[0];
// A stored value → a known id (anything else, unset included, is the default).
const pick = (id) => (IDS.includes(id) ? id : DEFAULT);
// The row's value in Settings: the variant's name.
const nameOf = (id) => byId(pick(id)).name;

// The base mark on a 100 box, its nine jacks on 24 / 50 / 76: the cord is an S of two half circles down the middle
// column, from the top-right jack to the bottom-left one; the top-left jack is lit; three spare jacks sit dimmed.
// small (the menu bar): no spare jacks and a thicker cord, so it holds at 18 points.
const CORD = "M76 24H50a13 13 0 0 0 0 26a13 13 0 0 1 0 26H24";
function mark(p, { small = false } = {}) {
  return (small ? [] : [[24, 50], [76, 50], [76, 76]]).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5.5" fill="${p.ink}" fill-opacity="${p.dim}"/>`).join("") +
    `<path d="${CORD}" fill="none" stroke="${p.ink}" stroke-width="${small ? 11.5 : 8.5}" stroke-linecap="round"/>` +
    `<circle cx="76" cy="24" r="10" fill="${p.a}"/><circle cx="24" cy="76" r="10" fill="${p.b}"/><circle cx="24" cy="24" r="${small ? 8.5 : 7.5}" fill="${p.c}"/>`;
}

// The SVG for one variant. mac: the Dock's squircle with its margin and hairline edge; else full-bleed for the
// phone (iOS rounds the corners itself). The mark fills 72% of the ground.
function svg(id, { mac = false } = {}) {
  const v = byId(id);
  const defs = `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${v.ground[0]}"/><stop offset="1" stop-color="${v.ground[1]}"/></linearGradient>` +
    (mac ? `<clipPath id="c"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>` : "") + `</defs>`;
  const body = `<rect width="1024" height="1024" fill="url(#g)"/>${v.extra || ""}<g transform="translate(143.36 143.36) scale(7.3728)">${mark(v)}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${defs}` + (mac
    ? `<g clip-path="url(#c)"><g transform="translate(100 100) scale(0.8047)">${body}</g></g>` +
      `<rect x="100.5" y="100.5" width="823" height="823" rx="185" fill="none" stroke="${v.edge}" stroke-opacity=".12" stroke-width="3"/>`
    : body) + `</svg>`;
}

// The menu bar glyph (SPEC "Menu bar icon"): the small mark on an 18 pt box. Plain (no state): black and alpha only,
// so macOS tints it for a light or a dark bar (a template image; the file name ends "Template").
// With a state (MENUBAR_STATES, from lib/menubar.js iconState): the cord in the bar's ink and each jack lit in its own
// colour or left in the ink: top left blue = agents are running, top right green = one works, bottom left orange =
// one waits on the user. macOS does not tint a coloured picture, so each state is drawn for a light and a dark bar.
const MENUBAR_STATES = ["on", "on-working", "on-needs", "on-working-needs"];
const MENUBAR_INK = { light: { ink: "#1d1d1f", a: "#17a877", b: "#e8701a", c: "#3a72e8" }, dark: { ink: "#ffffff", a: "#3ddc97", b: "#ff9f43", c: "#4ea8ff" } };
function menubarSvg(state, bar) {
  const K = "#000000", on = MENUBAR_STATES.includes(state), i = MENUBAR_INK[bar === "dark" ? "dark" : "light"];
  const p = !on ? { ink: K, a: K, b: K, c: K } : { ink: i.ink, a: state.includes("working") ? i.a : i.ink, b: state.includes("needs") ? i.b : i.ink, c: i.c };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18" fill="${p.ink}"><g transform="scale(.25) translate(-14 -14)">` +
    mark({ ...p, dim: "1" }, { small: true }) + `</g></svg>`;
}

const api = { VARIANTS, DEFAULT, IDS, byId, pick, nameOf, mark, svg, menubarSvg, MENUBAR_STATES, MENUBAR_INK };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRAppIcons = api;
}
