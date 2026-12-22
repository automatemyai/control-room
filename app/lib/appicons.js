"use strict";
// App icon variants (SPEC "App icon"): one base icon (three status dots and their lines), drawn on a different
// ground per variant, so two Macs' Control Rooms — and the two phone apps they serve — tell apart at a glance.
// Chosen per Mac (the app's own settings, setting `appIcon`). Pure; a plain script in the pages (the block keeps
// names out of global scope), required by main, the phone server, the tests and scripts/render-icons.mjs.
// The pictures are rendered once into src/icons/<id>/ (mac.png 1024 with the Dock's margin, phone-180.png and
// phone-512.png full-bleed, tile.png 128 for the picker) by scripts/render-icons.mjs; change a variant → re-render.

{
// ground: [top, bottom] of the vertical gradient. ink: the lines' colour. ring: a ring round each dot so a dot keeps
// off a ground of its own colour (null = none). extra: shapes drawn over the ground, under the dots (the 1024 box).
const VARIANTS = [
  { id: "default", name: "Default", ground: ["#2a2f38", "#14171c"], ink: "#e8ecf2", ring: null },
  { id: "aquarium", name: "Aquarium", ground: ["#1f7fa0", "#0a2642"], ink: "#eaf6fb", ring: null,
    extra: '<path d="M0 0h1024v300C800 360 600 250 400 300S120 330 0 290z" fill="#ffffff" fill-opacity=".07"/>' +
      '<circle cx="860" cy="820" r="26" fill="none" stroke="#ffffff" stroke-opacity=".35" stroke-width="7"/>' +
      '<circle cx="900" cy="730" r="16" fill="none" stroke="#ffffff" stroke-opacity=".3" stroke-width="6"/>' +
      '<circle cx="872" cy="660" r="10" fill="none" stroke="#ffffff" stroke-opacity=".25" stroke-width="5"/>' },
  { id: "frosted", name: "Frosted", ground: ["#f7f9fc", "#d9e1ea"], ink: "#27303c", ring: null,
    extra: '<path d="M0 0h1024v470C700 540 330 420 0 500z" fill="#ffffff" fill-opacity=".55"/>' },
  { id: "blue", name: "Blue", ground: ["#3b82f6", "#1d4ed8"], ink: "#ffffff", ring: "#ffffff" },
  { id: "green", name: "Green", ground: ["#22a06b", "#0f6b46"], ink: "#ffffff", ring: "#ffffff" },
  { id: "purple", name: "Purple", ground: ["#8b5cf6", "#5b21b6"], ink: "#ffffff", ring: "#ffffff" },
  { id: "red", name: "Red", ground: ["#ef4444", "#b91c1c"], ink: "#ffffff", ring: "#ffffff" },
  { id: "orange", name: "Orange", ground: ["#f59e0b", "#c2570c"], ink: "#ffffff", ring: "#ffffff" },
];
const DEFAULT = "default";
const IDS = VARIANTS.map((v) => v.id);
const byId = (id) => VARIANTS.find((v) => v.id === id) || VARIANTS[0];
// A stored value → a known id (anything else, unset included, is the default).
const pick = (id) => (IDS.includes(id) ? id : DEFAULT);
// The row's value in Settings: the variant's name.
const nameOf = (id) => byId(pick(id)).name;

// The base mark on a 1024 box: the dots and their lines, as build/icon-phone.svg draws it.
function mark(v) {
  const dot = (cy, fill) => `<circle cx="270" cy="${cy}" r="62" fill="${fill}"${v.ring ? ` stroke="${v.ring}" stroke-width="14"` : ""}/>`;
  const line = (y, w, o) => `<rect x="380" y="${y}" width="${w}" height="48" rx="24" fill="${v.ink}" fill-opacity="${o}"/>`;
  return dot(330, "#3ddc97") + line(306, 400, ".9") + dot(512, "#ff9f43") + line(488, 300, ".9") + dot(694, "#4ea8ff") + line(670, 350, ".55");
}

// The SVG for one variant. mac: the Dock's squircle with its margin and hairline edge (build/icon.svg's shape);
// else full-bleed for the phone (iOS rounds the corners itself).
function svg(id, { mac = false } = {}) {
  const v = byId(id);
  const defs = `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${v.ground[0]}"/><stop offset="1" stop-color="${v.ground[1]}"/></linearGradient>` +
    (mac ? `<clipPath id="c"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>` : "") + `</defs>`;
  const body = `<rect width="1024" height="1024" fill="url(#g)"/>${v.extra || ""}${mark(v)}`;
  const edge = v.id === "frosted" ? "#000000" : "#ffffff";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${defs}` + (mac
    ? `<g clip-path="url(#c)"><g transform="translate(100 100) scale(0.8047)">${body}</g></g>` +
      `<rect x="100.5" y="100.5" width="823" height="823" rx="185" fill="none" stroke="${edge}" stroke-opacity=".12" stroke-width="3"/>`
    : body) + `</svg>`;
}

// The menu bar glyph (SPEC "Menu bar icon"): the same three dots and lines on an 18 pt box, black and alpha only, so
// macOS tints it for a light or a dark bar (a template image; the file name ends "Template"). Whole and half points
// only: sharp at 1x and 2x. The third line keeps the app icon's lighter weight.
function menubarSvg() {
  const row = (cy, w, o) => `<circle cx="2.75" cy="${cy}" r="1.75"/><rect x="6.5" y="${cy - 1}" width="${w}" height="2" rx="1"${o ? ` fill-opacity="${o}"` : ""}/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18" fill="#000000">${row(4, 10.5)}${row(9, 8)}${row(14, 9.5, ".55")}</svg>`;
}

const api = { VARIANTS, DEFAULT, IDS, byId, pick, nameOf, svg, menubarSvg };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRAppIcons = api;
}
