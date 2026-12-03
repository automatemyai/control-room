"use strict";
// Aquarium inside Missive's own window (SPEC "Missive and Control Room as one place", Aquarium in Missive): the one
// stylesheet the pipe holder (addons/missive/missive-pipe.mjs) applies to Missive's page. CSS only, never script: Missive's
// colors are channel variables under <html data-theme="dark|light">, so the theme recolors them, paints the water on
// the root, turns the big panels into frosted glass, and swims up to three fish plus the inbox crowd (sprites drawn by AquaDraw in the
// Control Room window, data: PNGs) on fixed pseudo-elements: the crowd at z-index -1, behind every panel and every line
// of text; visitors (trips, the cleaner, meetups) at -1 too, never over his text.
// Moods come from lib/aquarium.js behaviour(); a new sheet replaces the old one when they change.
{
const A = typeof module !== "undefined" && module.exports ? require("../../lib/aquarium") : globalThis.CRAquarium;
const S = typeof module !== "undefined" && module.exports ? require("./lib-scenes") : null;

// Missive's channel variables ("R G B"), per Missive theme. Text and surfaces from themes/aquarium/tokens.css.
const CHANNELS = {
  dark: { "--color-a": "223 241 243", "--color-b": "174 207 213", "--color-d": "112 150 160", "--color-e": "84 118 128",
    "--color-surface": "12 30 39", "--color-surface-elevated": "12 37 49", "--color-surface-overlay": "17 48 60",
    "--color-inverse-surface": "33 70 87", "--color-brand": "47 107 232", "--background-color-rgb": "10,28,36",
    "--dark-background-color": "#081820", "--scrollbar-track-color": "#0c2531", "--scrollbar-thumb-color": "#2c5868" },
  light: { "--color-a": "11 39 48", "--color-b": "35 70 80", "--color-d": "110 140 148", "--color-e": "140 166 172",
    "--color-surface": "250 253 253", "--color-surface-elevated": "236 248 248", "--color-surface-overlay": "248 252 252",
    "--color-inverse-surface": "178 210 212", "--color-brand": "42 102 212", "--background-color-rgb": "238,248,248",
    "--dark-background-color": "#dff1f1" },
};
// Glass over the water: the panel tint and its opacity, per Missive theme. Plates sit under message text.
const GLASS = {
  dark: { side: "12 37 49", pane: "9 27 35", plate: "11 29 38", sideA: 0.36, paneA: 0.3, plateA: 0.6, barA: 1 },
  light: { side: "214 240 240", pane: "236 248 248", plate: "250 253 253", sideA: 0.6, paneA: 0.5, plateA: 0.82, barA: 1 },
};
// The big panels Missive paints (measured 2026-11-09 on Missive 11.37.1; renamed classes only lose the glass). The left
// nav (.missive-view-account, a Tailwind bg-color-surface-base inside it) and the right rail's icon strip
// (.integration-list) paint --color-surface-base, 22 22 23: both stayed black until 2026-11-10 (Missive's
// application-aba2a91c982b09ee0c0e.css), and the crowd vanished behind the nav.
const SIDE = ["#main-sidebar", ".missive-view-account", ".missive-view-account .bg-color-surface-base", ".missive-view-integrations",
  ".integration-list", ".integration-container .integration-action"];
// Bars with a hidden layer beneath (the small scrolled title sits under the conversation bar and under the big title
// strip): solid, as Missive has them. Clearing .conversation-title-content showed the small title through the big one
// (ruled 2026-11-10: "some text is colliding").
const BARS = [".top-bar", ".conversation-title-content"];
const PANES = [".missive-view-inbox", ".missive-view-conversation", ".missive-slider"];
// Keep Missive's search/header surfaces opaque. Clearing every direct child of the sidebar also cleared the
// search row and exposed the layer beneath it, producing a stray translucent band under the search box.
// The integration rail clears too: Control Room's /missive/ page inside it is see-through glass of its own.
const CLEAR = [".conversation-preview", ".message-info-content", ".integration-container"];
const PLATES = [".message.conversation-entry"];
const FRAME = ".integration-container iframe";
// One trip owns one pseudo-element (a meetup up to three: lib-scenes.js slotsFor). Main writes one complete
// sheet at each trip boundary, so a fish is never represented in both windows. Missive receives no script and no page
// data: the delay synchronizes CSS to main's monotonic trip clock. The last slot is the inbox crowd's.
const SLOTS = ["html::before", "html::after", "body::before", "body::after"];
const MAX_FISH = SLOTS.length - 1, CROWD_SLOT = SLOTS[MAX_FISH];
// The floor picture's size in CSS px (AquaSprites.floor draws it): wide enough that most windows never show a seam.
const FLOOR_W = 2560, FLOOR_H = 134;

// The water: Control Room's own (AquaSprites.make's water, the gradient draw.js paints its tank with), laid over the
// whole window. Before the pictures arrive, a CSS stand-in. No rays in either: the light is lightRule's moving shafts.
const CAUSTIC = { dark: "rgba(150,230,240,0.11)", light: "rgba(255,255,255,0.5)" };
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
function water(mode, sprites) {
  if (sprites && PNG.test(sprites.water || "")) return `url("${sprites.water}") 0 0 / 100% 100% no-repeat`;
  const P = { ...A.PALETTE[mode], caustic: CAUSTIC[mode] };
  return `radial-gradient(ellipse 38% 22% at 22% 14%, ${P.caustic}, transparent 70%),
    radial-gradient(ellipse 30% 18% at 68% 9%, ${P.caustic}, transparent 70%),
    radial-gradient(ellipse 26% 16% at 46% 30%, ${P.caustic}, transparent 70%),
    linear-gradient(180deg, ${P.water[0]} 0%, ${P.water[1]} 45%, ${P.water[2]} 100%)`;
}

function themeBlock(mode, sprites) {
  const sel = mode === "dark" ? ':root[data-theme="dark"]' : ':root:not([data-theme="dark"])';
  const G = GLASS[mode], vars = Object.entries(CHANNELS[mode]).map(([k, v]) => `${k}: ${v};`).join(" ");
  const each = (list, rule) => list.map((s) => `${sel} ${s}`).join(", ") + ` { ${rule} }`;
  return [
    `${sel}, ${sel} [data-theme="${mode}"] { ${vars} }`,
    `${sel} { background: var(--cr-floor, none), ${water(mode, sprites)} !important; background-attachment: fixed !important; }`,
    `${sel} body { background: transparent !important; }`,
    each(SIDE, `background-color: rgb(${G.side} / ${G.sideA}) !important;`),
    each(PANES, `background-color: rgb(${G.pane} / ${G.paneA}) !important;`),
    each(CLEAR, "background-color: transparent !important;"),
    // The /missive/ frame stays see-through: a frame whose page is dark inside a light element (or the reverse) gets an
    // opaque backdrop from the browser, so the frame is given Missive's own theme and the page inside follows it.
    `${sel} ${FRAME} { color-scheme: ${mode}; background: transparent !important; }`,
    each(PLATES, `background-color: rgb(${G.plate} / ${G.plateA}) !important;`),
    each(BARS, `background-color: rgb(${G.side} / ${G.barA}) !important;`),
    // Never set position on Missive's own elements: `body > * { position: relative }` dropped its menus and Settings
    // out of place and squeezed the app into the top half (ruled 2026-11-11).
    `${sel} body { isolation: isolate; }`,
  ].join("\n");
}

// The sand, rocks, shell and seaweed along the window's bottom: Control Room's own art (AquaSprites.floor, the same
// draw.js the Mac's tank paints), one data PNG laid over the water. Paint only: no element or page geometry is read.
// Anchored at the right: Missive sits left of Control Room, so the picture's right end, whose sand line lands within a
// few px of Control Room's at its x = 0, meets Control Room's sand at the shared edge.
function floorRule(sprites) {
  const url = sprites && sprites.floor;
  if (!url || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url)) return "";
  return `:root { --cr-floor: url("${url}") right bottom / ${FLOOR_W}px ${FLOOR_H}px repeat-x; }`;
}

// Control Room's caustics (scene.js caustics()): two tiles drifting different ways over the water, strongest near the
// surface, under the fish. <head> is the one element Missive never shows: shown as a fixed box, its own children stay
// hidden (the browser's display:none on them), so its two pseudo-elements carry the tiles. Fixed names: the drift
// runs on across sheet rewrites.
const HEAD_MASK = "linear-gradient(to bottom,#000 0%,rgba(0,0,0,.55) 45%,transparent 92%)";
const HEAD_BOX = `head { display:block !important; position:fixed; inset:0; z-index:-2; overflow:hidden; pointer-events:none; -webkit-mask-image:${HEAD_MASK}; mask-image:${HEAD_MASK}; }`;
function causticRule(sprites) {
  const a = sprites && sprites.caustica, b = sprites && sprites.causticb;
  if (!PNG.test(a || "") || !PNG.test(b || "")) return "";
  return `${HEAD_BOX}
head::before, head::after { content:""; position:absolute; inset:-240px; will-change:transform; }
head::before { background:url("${a}") 0 0 / 160px 160px repeat; animation:cr-caus-a 70s linear infinite; }
head::after { background:url("${b}") 0 0 / 230px 230px repeat; animation:cr-caus-b 95s linear infinite; }
@keyframes cr-caus-a { to { transform:translate(160px,-160px); } }
@keyframes cr-caus-b { to { transform:translate(-230px,-230px); } }`;
}

// The water's own light and "snow" in Missive's window (SPEC "Themes" › Aquarium › Water › The other doors): the
// tank's moving shafts and drifting specks, as paint on <head>'s own background, under the caustic tiles and the fish.
// CSS only. Each shaft is a soft wedge from above the top edge that keeps to its own third of the window (its half
// width plus its sway is under half a lane), so two never overlap and no spot gets more than one ray (the contrast
// test's model); each sways and fades on its own clock through its own registered variables, so the names never change
// and a sheet rewrite never restarts them. Night: one pale moonbeam. The specks are one small tile of dots sliding
// down and aside for ever. No current, no wake: nothing here knows where a fish is. Night plankton (SPEC "Themes" ›
// Night plankton): at night those specks take the palette's plankton color at its peak and slowly twinkle together
// (--cr-pk); no trails, since nothing here knows where a fish swims.
const SHAFT_W = 26, SHAFT_SWAY = 3, SHAFT_HALF = 3.5, MOON = 0.5;   // vw, vw, degrees, share of the ray at night
const SHAFTS = [{ x: 100 / 6, a: 0.85, sway: 67, fade: 41 }, { x: 50, a: 0.65, sway: 83, fade: 53 }, { x: 500 / 6, a: 1, sway: 59, fade: 47 }];
const SPECK = { w: 260, h: 200, s: 170, n: 7, dim: 0.5 };   // tile px, seconds a tile, dots, share of the bubble color
const PLANKTON_S = 7;   // seconds from the night specks' dimmest (.25) to their brightest, and back
const rgbaOf = (c) => { const m = String(c).match(/[\d.]+/g).map(Number); return { rgb: `${m[0]} ${m[1]} ${m[2]}`, a: m.length > 3 ? m[3] : 1 }; };
const r2 = (v) => Math.round(v * 100) / 100;
function lightShafts(night) { return SHAFTS.map((s, i) => ({ ...s, i, a: night ? (i === 1 ? MOON : 0) : s.a })).filter((s) => s.a > 0); }
// dim: 0.25..1, the share of light the user's cloud lets through (lib/aquariumweather.js dimOf); it only ever dims.
function lightRule(night = false, dim = 1) {
  const k = Number.isFinite(dim) ? Math.min(1, Math.max(0, dim)) : 1;
  const shafts = lightShafts(night).map((s) => ({ ...s, a: s.a * k }));
  const props = [...SHAFTS.map((_, i) => `@property --cr-sx${i} { syntax:"<length>"; inherits:false; initial-value:0px; }
@property --cr-sa${i} { syntax:"<number>"; inherits:false; initial-value:1; }`),
    `@property --cr-spx { syntax:"<length>"; inherits:false; initial-value:0px; }`, `@property --cr-spy { syntax:"<length>"; inherits:false; initial-value:0px; }`,
    `@property --cr-pk { syntax:"<number>"; inherits:false; initial-value:1; }`];
  const keys = [...SHAFTS.map((_, i) => `@keyframes cr-shaft-x${i} { from { --cr-sx${i}:-${SHAFT_SWAY}vw; } to { --cr-sx${i}:${SHAFT_SWAY}vw; } }
@keyframes cr-shaft-a${i} { from { --cr-sa${i}:.35; } to { --cr-sa${i}:1; } }`),
    `@keyframes cr-speck { to { --cr-spx:-${SPECK.w}px; --cr-spy:${SPECK.h}px; } }`, `@keyframes cr-plankton { from { --cr-pk:.25; } to { --cr-pk:1; } }`];
  const anim = [...shafts.flatMap((s) => [`cr-shaft-x${s.i} ${s.sway}s ease-in-out -${s.i * 17}s infinite alternate`, `cr-shaft-a${s.i} ${s.fade}s ease-in-out -${s.i * 11}s infinite alternate`]),
    `cr-speck ${SPECK.s}s linear infinite`, ...(night ? [`cr-plankton ${PLANKTON_S}s ease-in-out infinite alternate`] : [])].join(", ");
  const block = (mode) => { const sel = mode === "dark" ? ':root[data-theme="dark"]' : ':root:not([data-theme="dark"])';
    const ray = rgbaOf(A.PALETTE[mode].ray), dot = rgbaOf(A.PALETTE[mode].bubble), pk = rgbaOf(A.PALETTE[mode].plankton);
    const dotC = night ? `rgb(${pk.rgb} / calc(${pk.a} * var(--cr-pk, 1)))` : `rgb(${dot.rgb} / ${r2(dot.a * SPECK.dim)})`;
    const dots = Array.from({ length: SPECK.n }, (_, k) => { const x = Math.round(seedOf("speck-x" + k) * SPECK.w), y = Math.round(seedOf("speck-y" + k) * SPECK.h);
      return `radial-gradient(circle at ${x}px ${y}px, ${dotC} 0, ${dotC} .9px, transparent 1.7px) var(--cr-spx, 0px) var(--cr-spy, 0px) / ${SPECK.w}px ${SPECK.h}px repeat`; });
    const wedges = shafts.map((s) => `conic-gradient(from ${180 - SHAFT_HALF}deg at 50% -30%, transparent 0deg, rgb(${ray.rgb} / calc(${r2(ray.a * s.a * 1000) / 1000} * var(--cr-sa${s.i}, 1))) ${SHAFT_HALF}deg, transparent ${SHAFT_HALF * 2}deg) calc(${r2(s.x - SHAFT_W / 2)}vw + var(--cr-sx${s.i}, 0px)) 0 / ${SHAFT_W}vw 100% no-repeat`);
    return `${sel} head { background:${[...dots, ...wedges].join(", ")}; animation:${anim}; }`; };
  return [...props, HEAD_BOX, block("dark"), block("light"), ...keys, "@media (prefers-reduced-motion: reduce) { head { animation:none !important; } }"].join("\n");
}

// Which agents get the four fish: the ones that need him first, then working, then the rest in roster order.
function pickFish(agents) {
  const rank = (a) => (a.look === "needs" ? 0 : a.look === "working" ? 1 : a.running ? 2 : 3);
  return (agents || []).filter((a) => a && typeof a.key === "string")
    .map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).slice(0, MAX_FISH).map((x) => x.a);
}

function seedOf(key) { let n = 17; for (const c of key) n = (n * 33 + c.charCodeAt(0)) % 997; return n / 997; }

// One fish: a slot, its sprite, and how it moves for its mood (behaviour().mode). Paths are in vw/vh of the window.
function fishRule(a, i, sprites) {
  const sp = A.speciesFor(a.key), b = A.behaviour(a), url = sprites && sprites[sp.id];
  if (!url || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url)) return "";
  const s = seedOf(a.key), name = `cr-aq-${i}`, w = Math.round(sp.len * 1.6), h = Math.round(sp.len * 1.1);
  const low = b.mode === "sleep" || b.mode === "rest" || b.mode === "away";
  const y0 = low ? 80 + s * 8 : 18 + ((i * 0.27 + s) % 1) * 50, y1 = low ? y0 + 1 : y0 + 8 + s * 10;
  const lap = Math.round((b.mode === "sleep" || b.mode === "away" ? 0 : 160 / Math.max(0.2, b.speed)) * (0.85 + s * 0.3));
  const glow = b.glow ? "filter: drop-shadow(0 0 6px rgba(255,148,71,.9));" : "";
  const base = `${SLOTS[i]} { content: ""; position: fixed; z-index: -1; pointer-events: none; left: 0; top: 0;
    width: ${w}px; height: ${h}px; background: url("${url}") center / contain no-repeat; opacity: ${b.alpha}; ${glow}`;
  if (!lap) return `${base} translate: ${Math.round(8 + s * 70)}vw ${Math.round(y0)}vh; animation: ${name}-bob 6s ease-in-out infinite alternate; }
@keyframes ${name}-bob { to { translate: ${Math.round(8 + s * 70)}vw calc(${Math.round(y0)}vh - 4px); } }`;
  const x0 = 4 + s * 10, x1 = 86 - s * 10;
  return `${base} animation: ${name}-path ${lap}s linear infinite, ${name}-face ${lap}s steps(1) infinite, ${name}-wag 1.4s ease-in-out infinite alternate;
    animation-delay: -${Math.round(s * lap)}s, -${Math.round(s * lap)}s, 0s; }
@keyframes ${name}-path { 0% { translate: ${x0}vw ${y0}vh; } 25% { translate: ${(x0 + x1) / 2}vw ${y1}vh; } 50% { translate: ${x1}vw ${y0}vh; }
  75% { translate: ${(x0 + x1) / 2}vw ${y1 + 6}vh; } 100% { translate: ${x0}vw ${y0}vh; } }
@keyframes ${name}-face { 0% { scale: 1 1; } 50% { scale: -1 1; } }
@keyframes ${name}-wag { from { rotate: -2deg; } to { rotate: 2deg; } }`;
}

// A generation tag is main's own base-36 text; anything else is dropped before it reaches a CSS name.
const tag = (g) => String(g).replace(/[^A-Za-z0-9]/g, "").slice(0, 24) || "0";

// One trip in Missive's window: simulateTrip's path, sampled every STEP s, as one linear keyframe animation per trip
// (translate to the fish's centre, scale for facing and depth, rotate for the tilt). Names belong to the THING, never
// to the write (SPEC item 7 "Stable names"): trip.gen (main: the time it entered) and trip.slot (its own pseudo-element
// for the whole visit) name the animation, and main freezes trip.delay with it, so a sheet rewritten for something
// else leaves this rule byte-identical and the running animation untouched. gen, i: the fallbacks for a direct call.
// A visiting fish sits at z-index -1 like the crowd, behind Missive's panels and text
// (ruled 2026-11-11, "Fish on top still": this ends his 11-10 "they don't prohibit readability").
function tripRule(trip, i, sprites, gen = 0) {
  const path = trip && trip.path;
  if (!trip || !trip.key || !path || !Array.isArray(path.frames) || path.frames.length < 2 || !(path.duration >= 1)) return "";
  const sp = A.speciesFor(trip.key), url = sprites && ((path.near && sprites[sp.id + "sharp"]) || sprites[sp.id]);   // near: unblurred
  if (!url || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url)) return "";
  if (Number.isInteger(trip.slot) && trip.slot >= 0 && trip.slot < MAX_FISH) i = trip.slot;
  if (trip.gen != null) gen = tag(trip.gen);
  const slot = SLOTS[i], name = `g${gen}-cr-trip-${i}`, w = Math.round(sp.len * 1.6), h = Math.round(sp.len * 1.1);
  const d = path.duration, delay = Math.max(-d, Math.min(30, Number(trip.delay) || 0)), n = path.frames.length - 1;
  const r1 = (v) => Math.round(v * 10) / 10, r3 = (v) => Math.round(v * 1000) / 1000;
  // A fifth figure (sinkPath): the fish's size at that sample, 1 down to a dot, and it fades with it.
  const frames = path.frames.map(([x, y, fx, tilt, s], k) => { const z = Number.isFinite(s) ? Math.max(0, s) : 1;
    return `${r3((k / n) * 100)}% { transform:translate(${r1(x - w / 2)}px,${r1(y - h / 2)}px) scale(${r3(fx * path.depth * z)},${r3(path.depth * z)}) rotate(${r3(tilt)}rad);${Number.isFinite(s) ? ` opacity:${k === n ? 0 : r3(path.alpha * Math.min(1, z * 2.5))};` : ""} }`; }).join(" ");
  return `${slot} { content:""; position:fixed; z-index:-1; pointer-events:none; left:0; top:0; width:${w}px; height:${h}px;
    background:url("${url}") center/contain no-repeat; opacity:${path.alpha}; will-change:transform; transform:translate(-9999px,0);
    animation:${name} ${r1(d)}s linear ${r1(delay)}s 1 backwards; }
@keyframes ${name} { ${frames} }`;
}

// A working fish's swim through Missive's window, by Control Room's own steering (scene.js step and drawFish): in
// through the shared edge where Control Room's copy left it (its nose at the edge, at y0 and moving vx0, vy0, in
// Missive's px), two or three roam targets within reach, then out the same edge. Returns the samples, every STEP s,
// as [x, y, facing, tilt rad], and the depth and opacity Control Room draws it with (far, or near when `near`).
// ONE fish, one path (ruled 2026-11-13, "ONE giant tank"): Control Room's copy plays this same path
// while any of the fish shows in its window (main sends it; scene.js ride), so the two halves at the seam are one fish
// at one angle. Nothing is bent level at the seam: the path starts from the fish's real place, velocity and turn and
// ends only when it is wholly inside Control Room again (its centre 0.6 lengths past Control Room's edge).
// gap (px): the space between the two windows; the fish swims through it unseen instead of skipping it.
// x0 (px): start there instead of at the edge (the handoff, or a re-steered trip). chase { x, y }: his cursor in Missive's px; the fish
// follows it as Control Room's follower does (scene.js target: 22 px to its side, 1.8× speed), stays CHASE_S s once there
// (CHASE_MAX s at most), then goes home.
const STEP = 0.2, SIM_DT = 0.05, SIM_MAX = 60, SIM_HOME = 35, SAND_PX = 54, CHASE_S = 6, CHASE_MAX = 25;
// With x0 the path continues a fish already drawn (Control Room's at the handoff, or the old path's on a re-steer)
// without a jump: faceA0 is the drawn turn it had, t0 the old path's clock (s; the bob and the jelly's pulse run on
// t0 + t), and y0 is then the DRAWN height (the bob at t0 is taken back off).
// door { top, bottom } (Missive's px): the doorway's height (doorway(): the height both windows share, above the higher
// sand). The fish passes the shared edge only inside it: at any other height the edge is a wall, it lines up inside
// Missive first, and while any of it is past the edge it stays in the band. Nothing snaps: a fish that starts outside
// the band is never pushed, only kept from straying further.
function simulateTrip({ key, side, width, height, x0, y0, vx0, vy0, faceA0, t0 = 0, gap = 0, door = null, near = false, chase = null, random = Math.random } = {}) {
  const sp = A.speciesFor(key), b = A.behaviour({ look: "working", running: true }), L = sp.len, W = width;
  const clamp = (v, a, z) => Math.min(Math.max(v, a), z), rand = (a, z) => a + random() * (z - a);
  const inward = side === "left" ? -1 : 1, at = (u) => (side === "left" ? W - u : u);   // u: px inward from the shared edge
  const floor = height - SAND_PX, top = 58, low = Math.max(top + 1, floor - 28), seed = seedOf(key) * 10;
  const upright = sp.id === "jelly" || sp.id === "octopus";
  const reach = Math.min(W - L, rand(0.3, 0.6) * W, sp.speed * 14);
  const clock = Number.isFinite(t0) ? t0 : 0, bob = (s) => Math.sin((clock + s) * 1.1 + seed) * 1.6, resumed = Number.isFinite(x0);
  const out = Number.isFinite(gap) ? clamp(gap, 0, GAP_MAX) : 0;   // Control Room's edge, px past Missive's
  const doored = !!door && Number.isFinite(door.top) && Number.isFinite(door.bottom) && door.bottom > door.top;
  const dTop = doored ? Math.min(door.top + 8, door.bottom - 5) : 8, dLow = doored ? door.bottom - 4 : height - 4;
  const inDoor = (v) => v >= dTop && v <= dLow, inside = (v) => (side === "left" ? W - v : v);   // px inside Missive from the shared edge
  let x = resumed ? x0 : at(-out - L / 2), y = clamp((Number(y0) || (top + low) / 2) - (resumed ? bob(0) : 0), 8, height - 4);
  const chasing = chase && Number.isFinite(chase.x) && Number.isFinite(chase.y);
  const roam = () => ({ x: at(rand(L, Math.max(L + 1, reach))), y: rand(top, low) });
  // Two or three roams, the first reached on the heading it came in with (no level stretch at the seam).
  // Chasing his cursor: the chase, then one roam before home (a cursor move never cuts the visit short).
  const goals = chasing ? [{ chase: true }, roam()] : Array.from({ length: 2 + (random() < 0.5 ? 1 : 0) }, roam);
  let vx = Number.isFinite(vx0) ? vx0 : inward * sp.speed, vy = Number.isFinite(vy0) && resumed ? vy0 : 0;
  // Straight on through the seam (ruled 2026-11-13: in level, out "up and left at an angle"): the
  // first roam lies ahead on the heading it crossed with, so it only turns once it is well inside.
  if (!chasing && resumed && Math.abs(vx) > A.faceLimit(sp.speed) && Math.sign(vx) === inward)
    goals[0].y = clamp(y + (vy / Math.abs(vx)) * Math.abs(goals[0].x - x), top, low);
  let face = Math.sign(vx) || inward, faceA = Number.isFinite(faceA0) ? clamp(faceA0, -1, 1) : face;
  if (Number.isFinite(faceA0) && Math.abs(vx) <= A.faceLimit(sp.speed)) face = Math.sign(faceA0) || face;
  let t = 0, goal = 0, retarget = rand(3.5, 8), exitY = null, reached = Infinity;
  const frames = [], every = Math.round(STEP / SIM_DT), gone = () => goal >= goals.length && (side === "left" ? x > W + out + L * 0.6 : x < -out - L * 0.6);
  for (let k = 0; t <= SIM_MAX; k++) {
    if (k % every === 0) {
      frames.push([x, y + bob(t), upright ? 1 : A.flipOf(faceA), A.tiltOf(vx, vy, upright)]);
      if (gone()) break;
    }
    if (t > SIM_HOME) goal = goals.length;
    // Home: on into Control Room, through the doorway. At a height with no doorway it first lines up inside Missive.
    const g = goals[goal];
    if (!g && exitY === null) exitY = clamp(clamp(y + rand(-40, 40), top, low), Math.min(dTop + 12, dLow), Math.max(dLow - 12, dTop));
    const p = !g ? { x: doored && !inDoor(y) ? at(L * 2) : at(-out - L * 3), y: exitY }
      : g.chase ? { x: chase.x + (x < chase.x ? -22 : 22), y: clamp(chase.y + 6, 8, height - 4) } : g;
    if (g && g.chase && reached === Infinity && Math.hypot(p.x - x, p.y - y) < 30) reached = t;
    if (g && (g.chase ? t > reached + CHASE_S || t > CHASE_MAX : t > retarget || Math.hypot(p.x - x, p.y - y) < 14)) { goal++; retarget = t + rand(3.5, 8); }
    let speed = sp.speed * b.speed * (g && g.chase ? 1.8 : 1);
    if (upright) speed *= 0.35 + Math.max(0, Math.sin((clock + t) * 2.2 + seed)) * 1.3;
    // Control Room's own steering (lib/aquarium.js steer, the one copy): chasing, it looks at his cursor.
    const st = A.steer({ x, y, vx, vy, face, faceA }, p, { speed, dt: SIM_DT, len: L, look: g && g.chase ? (chase.x > x ? 1 : -1) : 0, turns: !upright });
    vx = st.vx; vy = st.vy; face = st.face; faceA = st.faceA;
    const nx = x + vx * SIM_DT;
    if (!(doored && !inDoor(y) && inside(nx) < L / 2 && inside(nx) < inside(x))) x = nx;   // no doorway at this height: a wall
    const crossing = doored && inside(x) < L / 2;
    y = clamp(y + vy * SIM_DT, crossing ? Math.min(dTop, y) : 8, crossing ? Math.max(dLow, y) : height - 4); t += SIM_DT;
  }
  const P = A.PALETTE.dark, alpha = Math.round(P.fishAlpha * (0.8 + 0.2 * b.depth) * 100) / 100;
  // near: its chat is open, so it stays as near and sharp as Control Room draws it (A.focusOf: depth × 1.35, sharp sprite).
  const depth = Math.round(b.depth * (near ? A.focusOf(key, new Set([key])).depth : 1) * 1000) / 1000;
  return { frames, step: STEP, duration: Math.max(1, (frames.length - 1) * STEP), depth, alpha, near: !!near, t0: clock };
}

// The doorway is gone with a fish still visiting (ruled 2026-11-13): it turns away, swims into the
// background and shrinks to a dot where it is, over SINK_S s; a little later it grows back out of the background in
// its home tank (scene.js). It never crosses empty desktop and never appears at an edge with nothing beside it.
// at: where()'s { x, y, vx, vy, flip, t } in Missive's px. Samples are [x, y, facing, tilt, size].
const SINK_S = 2.4;
function sinkPath({ key, at, near = false } = {}) {
  const sp = A.speciesFor(key), b = A.behaviour({ look: "working", running: true }), upright = sp.id === "jelly" || sp.id === "octopus";
  const num = (v, d) => (Number.isFinite(v) ? v : d), vx = num(at && at.vx, 0), vy = num(at && at.vy, 0), flip = upright ? 1 : num(at && at.flip, 1);
  const n = Math.round(SINK_S / STEP), frames = []; let x = num(at && at.x, 0), y = num(at && at.y, 0);
  for (let k = 0; k <= n; k++) { const u = k / n, e = u * u * (3 - 2 * u);
    frames.push([x, y, flip * (1 - 0.55 * e), A.tiltOf(vx, vy, upright) * (1 - e), 1 - 0.95 * e]);   // narrower as it turns away
    x += vx * STEP * (1 - u) * 0.6; y += vy * STEP * (1 - u) * 0.6 - 4 * STEP; }
  const alpha = Math.round(A.PALETTE.dark.fishAlpha * (0.8 + 0.2 * b.depth) * 100) / 100;
  const depth = Math.round(b.depth * (near ? A.focusOf(key, new Set([key])).depth : 1) * 1000) / 1000;
  return { frames, step: STEP, duration: SINK_S, depth, alpha, near: !!near, t0: num(at && at.t, 0), sink: true };
}

// The doorway between the two windows (SPEC item 7 "The doorway"; ruled 2026-11-13), in screen px:
// { side: which side of Control Room Missive sits on, top, floor: the swimmable height (the height both windows share,
// above the HIGHER sand), gap: the space between them }. null when there is none: the windows overlap sideways by more
// than a quarter of the narrower, sit more than GAP_MAX apart, or share under DOOR_MIN of height. With b.displays (each
// display's work area) also: the two windows are on different displays, the strip between them is off the screen, or
// what is left of the shared height on the screen is under DOOR_MIN (a part off the screen is no doorway).
const GAP_MAX = 120, DOOR_MIN = 120;
function doorway(b) {
  if (!b || !b.missive || !b.controlRoom) return null;
  const m = b.missive, c = b.controlRoom;
  const overlapX = Math.min(m.x + m.width, c.x + c.width) - Math.max(m.x, c.x);
  if (overlapX > Math.min(m.width, c.width) * 0.25 || -overlapX > GAP_MAX) return null;
  const side = m.x + m.width / 2 < c.x + c.width / 2 ? "left" : "right";
  let top = Math.max(m.y, c.y), bottom = Math.min(m.y + m.height, c.y + c.height);
  const sand = bottom - SAND_PX;
  const D = Array.isArray(b.displays) ? b.displays.filter((d) => d && [d.x, d.y, d.width, d.height].every(Number.isFinite) && d.width > 0 && d.height > 0) : [];
  if (D.length) {
    const on = (r) => D.find((d) => { const x = r.x + r.width / 2, y = r.y + r.height / 2; return x >= d.x && x < d.x + d.width && y >= d.y && y < d.y + d.height; });
    const d = on(m);
    if (!d || d !== on(c)) return null;
    const a = side === "left" ? m.x + m.width : c.x + c.width, z = side === "left" ? c.x : m.x;   // the strip between them
    if (Math.min(a, z) < d.x || Math.max(a, z) > d.x + d.width) return null;
    top = Math.max(top, d.y); bottom = Math.min(bottom, d.y + d.height);
  }
  if (bottom - top < DOOR_MIN) return null;
  return { side, top, floor: Math.min(bottom, sand), gap: Math.max(0, -overlapX) };
}
// The neighbour's sand, for Control Room's dune (lib/aquarium.js duneOf): { side, rise }, rise = how many px Missive's
// bottom (so its sand) sits above Control Room's. null when there is no doorway.
function neighbourFloor(b) { const d = doorway(b); if (!d) return null;
  return { side: d.side, rise: Math.round(b.controlRoom.y + b.controlRoom.height - (b.missive.y + b.missive.height)) }; }
// Which side of Control Room Missive sits on ("left" | "right"), or null when there is no doorway.
function sideOf(b) { const d = doorway(b); return d ? d.side : null; }

// A trip for one fish: its side, a height inside the band both windows share (as vh of Missive), how far in it swims
// (vw), how long the crossing takes at its cruising speed, and the heights it wanders through. null when sideOf is.
function planTrip(b, key, random = Math.random) {
  const d = doorway(b);
  if (!d) return null;
  const side = d.side, m = b.missive, sp = A.speciesFor(key);
  const top = d.top + 70, bottom = d.floor - 56;
  const at = bottom > top ? top + random() * (bottom - top) : (top + bottom) / 2;
  const y = Math.round(Math.max(12, Math.min(76, ((at - m.y) / m.height) * 100)));
  const reach = Math.round(30 + random() * 30);
  const leg = Math.max(10, Math.min(45, ((reach / 100) * m.width) / sp.speed));
  const wig = Array.from({ length: 5 }, () => Math.round((random() * 2 - 1) * 6 * 10) / 10);
  return { side, y, reach, wig, duration: Math.round(leg * 2) };
}

// trips: plain trips, cleaners (kind "clean"), darts, bubble puffs, the whale and meetups (kind "meet"), each in its own
// slots. A trip carrying its own `slot` and `gen` (main's) keeps them; one without takes the next free slot in order
// and the sheet's gen. crowd: lib-scenes.js crowdSize of his inbox count (null: none); night: the lanterns glow.
function placeTrips(trips, sprites, gen = 0) {
  const out = [], fades = new Set(); let n = 0;
  for (const t of trips) { const need = S ? S.slotsFor(t) : 1, own = !!t && Number.isInteger(t.slot) && t.slot >= 0;
    const i = own ? t.slot : n, g = t && t.gen != null ? tag(t.gen) : gen;
    if (i + need > MAX_FISH) continue;
    if (t && t.kind === "meet" && S) { out.push(S.meetRules(t, SLOTS, i, sprites, g)); fades.add(g); }
    else if (t && t.kind === "clean" && S) out.push(S.cleanRule(t, SLOTS, i, sprites, g));
    else if (t && t.kind === "dart" && S) out.push(S.dartRule(t, SLOTS, i, sprites, g));
    else if (t && t.kind === "puff" && S) out.push(S.puffRule(t, SLOTS, i, sprites, g));
    else if (t && t.kind === "whale" && S) out.push(S.whaleRule(t, SLOTS, i, sprites, g));
    else out.push(tripRule(t, i, sprites, g));
    if (!own) n += need; }
  for (const g of fades) out.push(S.meetFade(g));
  return out;
}
// gen: the fallback generation for anything that carries none. crowdGen: the crowd's own (main: its size and day or
// night), with `now` the moment that generation was first written, so an unchanged crowd's rule never changes.
// rows: { id, kind, until }: a row effect is named by its end time and its thread, not its place in the list.
function css({ agents = [], trips = [], sprites = {}, reduced = false, rows = [], crowd = null, night = false, dim = 1, now = Date.now(), gen = 0, crowdGen = null } = {}) {
  const fish = (trips.length ? placeTrips(trips, sprites, gen)
    : pickFish(agents).map((a, i) => fishRule(a, i, sprites))).filter(Boolean).join("\n");
  const school = S && crowd !== null ? S.crowdRule(crowd, CROWD_SLOT, sprites, now, crowdGen == null ? gen : tag(crowdGen), { night }) : "";
  const rowFx = rows.filter((r) => r && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(r.id || ""))
    .map((r) => { const name = `g${Number.isFinite(r.until) ? Math.round(r.until).toString(36) : gen}-cr-row-${r.id.slice(0, 8)}`;
      return `[data-conversation-id="${r.id}"]::after { content:""; position:absolute; inset:2px; pointer-events:none; border-radius:10px;
      box-shadow:0 0 14px ${r.kind === "hatch" ? "rgba(130,220,245,.8)" : "rgba(255,255,255,.45)"}; animation:${name} 2.4s ease-out 1 both; }
@keyframes ${name} { from { opacity:.9; transform:scale(.98) } to { opacity:0; transform:translateY(-14px) scale(1.02) } }`; }).join("\n");
  return [
    "/* Control Room Aquarium */",
    floorRule(sprites), themeBlock("dark", sprites), themeBlock("light", sprites), lightRule(night, dim), causticRule(sprites), school, fish, rowFx,
    reduced ? "html::before, html::after, body::before, body::after, head, head::before, head::after { animation: none !important; }" : "",
  ].filter(Boolean).join("\n");
}

// The holder applies only what passes this: no @import, no url() but data:image/png, no expressions or bindings.
function safeCss(text) {
  if (typeof text !== "string" || text.length > 2_000_000) return false;
  if (/@import|expression\s*\(|-moz-binding|behavior\s*:|javascript:/i.test(text)) return false;
  for (const m of text.matchAll(/url\(\s*(['"]?)([^'")\s]*)/gi)) if (!/^data:image\/png;base64,/.test(m[2])) return false;
  return true;
}

const api = { SIDE, BARS, CLEAR, SLOTS, MAX_FISH, FLOOR_W, FLOOR_H, css, fishRule, tripRule, simulateTrip, sinkPath, SINK_S, neighbourFloor, STEP, SAND_PX, CHASE_S, CHASE_MAX, floorRule, lightRule, SHAFTS, SHAFT_W, SHAFT_SWAY, SPECK, PLANKTON_S, doorway, GAP_MAX, sideOf, planTrip, safeCss };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRMissiveAquarium = api;
}
