"use strict";
// The Aquarium theme's pure side (SPEC "Themes"): which creature each agent is, how its state (`look`) makes it
// behave, what changed between two sidebar redraws, where "home" beside its row is, and every color the scene
// paints behind text. scene.js (renderer) draws and animates; test/aquarium.test.js checks these.
//
// Colors behind text stay in one luminance band per mode (light water and pastel fish under dark text; deep water
// and deep jewel-tone fish under light text), so every ink keeps 4.5:1 wherever a fish swims under it.

{
// len: body length in px at depth 1 · speed: cruising px/s · wag: tail beats per second.
// Each palette: body, fin, belly, accent (stripes, spots, masks: small areas, not checked against text).
const SPECIES = {
  manta: { label: "manta ray", len: 72, speed: 20, wag: 0.35,
    light: { body: "#9cbad0", fin: "#a3c0d6", belly: "#d4e4ee", accent: "#5f7f96" },
    dark: { body: "#24445c", fin: "#2b506a", belly: "#345a72", accent: "#7fa4bf" } },
  tang: { label: "blue tang", len: 40, speed: 34, wag: 2.2,
    light: { body: "#8db2ff", fin: "#ffd84a", belly: "#9dbcff", accent: "#2c3f80" },
    dark: { body: "#1c44b0", fin: "#5e4d00", belly: "#2048b4", accent: "#c8d8ff" } },
  angel: { label: "angelfish", len: 36, speed: 24, wag: 1.6,
    light: { body: "#f2e7b8", fin: "#e6d48e", belly: "#f8f1d6", accent: "#6f6650" },
    dark: { body: "#4a4528", fin: "#524c2c", belly: "#57512f", accent: "#d8cc96" } },
  puffer: { label: "pufferfish", len: 36, speed: 20, wag: 2.6,
    light: { body: "#ffe36b", fin: "#f5cc4a", belly: "#fff6cf", accent: "#7a6520" },
    dark: { body: "#5e5212", fin: "#66581a", belly: "#5f5628", accent: "#e8d070" } },
  betta: { label: "betta", len: 36, speed: 22, wag: 1.2,
    light: { body: "#c99cff", fin: "#ff9ad5", belly: "#d6b0ff", accent: "#6a3aa0" },
    dark: { body: "#5a24a8", fin: "#8a1f6a", belly: "#6a30b8", accent: "#e0c0ff" } },
  parrot: { label: "parrotfish", len: 44, speed: 28, wag: 1.8,
    light: { body: "#5fe0c0", fin: "#ff9fbf", belly: "#a6f0dc", accent: "#1f8a70" },
    dark: { body: "#0b5446", fin: "#7a2050", belly: "#0d5a4a", accent: "#9fe8d4" } },
  idol: { label: "moorish idol", len: 36, speed: 26, wag: 1.6,
    light: { body: "#fbfaf2", fin: "#ffd94d", belly: "#fdfdf8", accent: "#2a2a28" },
    dark: { body: "#3e3e36", fin: "#6a5600", belly: "#45453c", accent: "#000000" } },
  shark: { label: "reef shark", len: 64, speed: 38, wag: 1.1,
    light: { body: "#a9b9c6", fin: "#a8b8c6", belly: "#eef3f6", accent: "#5d6e7b" },
    dark: { body: "#3a4d5a", fin: "#33444f", belly: "#45586a", accent: "#9fb4c2" } },
  octopus: { label: "octopus", len: 36, speed: 22, wag: 0.7,
    light: { body: "#ff9fb6", fin: "#ffb8c8", belly: "#ffd0dc", accent: "#c0506e" },
    dark: { body: "#7a2440", fin: "#6a2038", belly: "#86304c", accent: "#f0a5ba" } },
  jelly: { label: "jellyfish", len: 34, speed: 9, wag: 0.55,
    light: { body: "#ffb8e6", fin: "#e6c6ff", belly: "#ffe0f4", accent: "#b070d0" },
    dark: { body: "#5a2c80", fin: "#48307a", belly: "#6a3a90", accent: "#e0b8ff" } },
  crab: { label: "crab", len: 34, speed: 18, wag: 3,
    light: { body: "#ffa688", fin: "#ffab8f", belly: "#ffd0bf", accent: "#a8432a" },
    dark: { body: "#7a2c18", fin: "#6c2614", belly: "#883a26", accent: "#ffb090" } },
  turtle: { label: "sea turtle", len: 60, speed: 14, wag: 0.5,
    light: { body: "#9fd47a", fin: "#c2e39a", belly: "#e2f0c4", accent: "#5e8a3c" },
    dark: { body: "#2c5424", fin: "#376030", belly: "#36602c", accent: "#b0d890" } },
  guppy: { label: "guppy", len: 30, speed: 30, wag: 2.4,
    light: { body: "#8fd0ff", fin: "#ff9fd0", belly: "#c6e8ff", accent: "#3a6f9a" },
    dark: { body: "#1d4c78", fin: "#702050", belly: "#24588a", accent: "#a8d0f0" } },
};

// One creature per agent, the same every day: config `fish` ({ agent key: species id }), set by setAssign in every
// context that draws (main at load; the Mac and phone pages from the snapshot's `fish`; the mail sidebar's page from its
// <html data-fish>). Unknown agents get a guppy; unset, config fills it from the roster (defaultAssign). Kept as one object, filled in place,
// so the exported ASSIGN stays live.
const ASSIGN = {};
const ASSIGN_KEY = /^[A-Za-z0-9][A-Za-z0-9 _:.-]{0,63}$/;
// A checked copy of a { key: species id } map: keys of agent-key shape, values only SPECIES ids; anything else dropped.
function assignFrom(map) {
  const out = {};
  if (map && typeof map === "object" && !Array.isArray(map)) {
    for (const [k, v] of Object.entries(map)) if (ASSIGN_KEY.test(k) && typeof v === "string" && Object.prototype.hasOwnProperty.call(SPECIES, v)) out[k] = v;
  }
  return out;
}
function setAssign(map) {
  for (const k of Object.keys(ASSIGN)) delete ASSIGN[k];
  Object.assign(ASSIGN, assignFrom(map));
}

// A machine with no config `fish` at all (a new install): each roster agent, in roster order, its own creature, the
// swimmers in this order then round again. Only when `fish` is empty: a set table, even a partial one, is never filled in,
// so a user's chosen creatures never move. The crab and the turtle are left out (the crab walks the edge; the turtle is a prop).
const DEFAULT_ORDER = ["manta", "tang", "angel", "puffer", "betta", "parrot", "idol", "shark", "octopus", "jelly", "guppy"];
function defaultAssign(keys) {
  const out = {};
  let i = 0;
  for (const k of Array.isArray(keys) ? keys : []) {
    if (typeof k !== "string" || !ASSIGN_KEY.test(k) || Object.prototype.hasOwnProperty.call(out, k)) continue;
    out[k] = DEFAULT_ORDER[i++ % DEFAULT_ORDER.length];
  }
  return out;
}

// A linked Mac's agents in view (the link add-on's lkApply): that Mac's own table under the keys this Mac draws them
// with ("<key>@<Mac>", so never one of ASSIGN's). Values only SPECIES ids; replaced whole on every call, {} or nothing clears it.
const LINKED = {};
const LINKED_MAX = 200, LINKED_KEY = 128;
function setLinkedAssign(map) {
  for (const k of Object.keys(LINKED)) delete LINKED[k];
  if (!map || typeof map !== "object" || Array.isArray(map)) return;
  for (const [k, v] of Object.entries(map).slice(0, LINKED_MAX)) if (k && k.length <= LINKED_KEY && typeof v === "string" && Object.prototype.hasOwnProperty.call(SPECIES, v)) LINKED[k] = v;
}

function speciesFor(key) {
  const id = (Object.prototype.hasOwnProperty.call(ASSIGN, key) && ASSIGN[key]) || (Object.prototype.hasOwnProperty.call(LINKED, key) && LINKED[key]) || "guppy";
  return { id, ...SPECIES[id] };
}

// The mail app's own creatures, never an agent's (the mail add-on's lib-scenes.js): the inbox's strange deep-water crowd, the cleaner
// wrasse that sweeps the list when the count drops, and the ghost town's snail and weed. Drawn by sprites.js.
const CRITTERS = {
  angler: { len: 46, light: { body: "#7d8a92", fin: "#93a0a6", belly: "#a9b4b8", accent: "#4c585e", glow: "#8ff0ff" },
    dark: { body: "#26323a", fin: "#2e3c44", belly: "#3a4a52", accent: "#7d96a2", glow: "#7ff4ff" } },
  eel: { len: 62, light: { body: "#8fa58a", fin: "#a9bca2", belly: "#c4d2bd", accent: "#56684f", glow: "#d8f7c8" },
    dark: { body: "#2d3d2c", fin: "#364934", belly: "#45583f", accent: "#93ac8b", glow: "#b6e8a4" } },
  lantern: { len: 28, light: { body: "#a9b8cc", fin: "#c0cbd9", belly: "#dfe6ee", accent: "#5c6b80", glow: "#6fe6ff" },
    dark: { body: "#2f3d52", fin: "#3a4a60", belly: "#4c5d74", accent: "#9fb3cc", glow: "#5ff0ff" } },
  hatchet: { len: 30, light: { body: "#c4bfd8", fin: "#d6d2e6", belly: "#ece9f5", accent: "#6d6690", glow: "#c9a8ff" },
    dark: { body: "#3c3856", fin: "#48446a", belly: "#57527a", accent: "#b4acd8", glow: "#c19cff" } },
  wrasse: { len: 34, light: { body: "#bfe6ff", fin: "#9fd2f5", belly: "#f2fbff", accent: "#1d2c44", glow: "#5ab4ff" },
    dark: { body: "#2a6a9a", fin: "#235a84", belly: "#4a86b2", accent: "#06101c", glow: "#5ab4ff" } },
  snail: { len: 26, light: { body: "#c9b8a0", fin: "#b19a7c", belly: "#e2d6c4", accent: "#7a6248", glow: "#e2d6c4" },
    dark: { body: "#4a3e30", fin: "#5a4a38", belly: "#6a5a46", accent: "#b09a80", glow: "#6a5a46" } },
  weed: { len: 34, light: { body: "#a3b48a", fin: "#8fa078", belly: "#b8c6a0", accent: "#6e7f58", glow: "#b8c6a0" },
    dark: { body: "#2c3a26", fin: "#34442c", belly: "#3c4c32", accent: "#5c6e4c", glow: "#3c4c32" } },
};

// What the creature does for an agent's state. mode:
//   roam      working: swims lively around the tank, trailing bubbles
//   attention needs you: hurries to its own row, comes close to the glass, wiggles and pulses orange
//   sleep     compacted: hovers low among the seaweed with a slow bob, slow "z" bubbles
//   home      unread / peer / read: drifts slowly through the middle water (unread perks up now and then)
//   rest      muted and idle: dim, drifts low near the sand
//   away      not running: very dim, still, on the sand
// Context nearly full (CTX_FULL% or more, the ring's red): the fish swims slower and rounder (`full`); the puffer puffs.
const CTX_FULL = 85;
function behaviour(a) {
  const b = baseBehaviour(a);
  b.full = !!(a && a.running && b.mode !== "away" && typeof a.ctxPct === "number" && a.ctxPct >= CTX_FULL);
  if (b.full) b.speed *= 0.7;
  return b;
}
function baseBehaviour(a) {
  const look = a && a.look;
  if (!a || !a.running) return { mode: "away", alpha: 0.32, depth: 0.8, speed: 0.2, bubbles: false, zzz: false, glow: false, perk: false };
  if (look === "needs") return { mode: "attention", alpha: 1, depth: 1.3, speed: 1.7, bubbles: false, zzz: false, glow: true, perk: false };
  if (look === "working") return { mode: "roam", alpha: 1, depth: 0.9, speed: 1, bubbles: true, zzz: false, glow: false, perk: false };
  if (look === "compacted") return { mode: "sleep", alpha: 0.85, depth: 0.9, speed: 0.45, bubbles: false, zzz: true, glow: false, perk: false };
  if (a.muted) return { mode: "rest", alpha: 0.5, depth: 0.8, speed: 0.35, bubbles: false, zzz: false, glow: false, perk: false };
  return { mode: "home", alpha: 0.95, depth: 0.95, speed: 0.75, bubbles: false, zzz: false, glow: false, perk: look === "unread" };
}

// What happened between two redraws, for the one-off flourishes. prev: { key: look } from the last update.
//   peer  a peer's message arrived: a message bubble floats to this fish from another
//   done  it finished a turn (working -> anything calm): a happy loop on the way home
//   alert it started needing the user (handled by the mode; listed so the scene can play its first wiggle)
//   wake  it woke after compacting (compacted -> anything else, running): a stretch, then up from its rest spot
function changes(prev, agents) {
  const out = [];
  for (const a of agents || []) {
    const was = prev ? prev[a.key] : undefined;
    if (was === undefined || was === a.look) continue;
    if (a.look === "peer") out.push({ type: "peer", key: a.key });
    else if (a.look === "needs") out.push({ type: "alert", key: a.key });
    else if (was === "compacted" && a.running !== false) out.push({ type: "wake", key: a.key });
    else if (was === "working" && a.look !== "working") out.push({ type: "done", key: a.key });
  }
  return out;
}

const looksOf = (agents) => Object.fromEntries((agents || []).map((a) => [a.key, a.look]));

// Where a creature hovers beside its row: just past the sidebar's edge, level with the row (the whole window is the
// tank, so it waits in the water next to its row, not under the row's text), kept inside the rows box (a row
// scrolled out of view waits at the box's edge). rect and box are in layer coordinates; null rect -> null.
function homeOf(rect, box, len) {
  if (!rect) return null;
  const x = rect.x + rect.width + 10 + len * 0.3;
  let y = rect.y + rect.height / 2;
  if (box) y = Math.min(Math.max(y, box.y + 10), box.y + box.height - 10);
  return { x, y, hidden: !!box && (rect.y + rect.height < box.y || rect.y > box.y + box.height) };
}

// Everything the scene paints behind the sidebar's text, per mode. water: top to bottom stops; caustic and ray:
// light added over the water (rgba); sand: top, bottom; plants, rock; needs: the color a fish tints toward when it
// needs the user; fishAlpha: a fish's opacity at full presence; bubble, zzz: small marks, not behind text for long.
const PALETTE = {
  light: { water: ["#c6eeee", "#b2e4e5", "#a8dddf"], caustic: "rgba(255,255,255,0.55)", ray: "rgba(255,255,255,0.22)",
    sand: ["#ecdcb4", "#e3cfa4"], plants: ["#a6dbb4", "#b4e1c8", "#c2e4b0"], rock: "#c3d0cc", shell: "#f4e6dc",
    needs: "#f7b37c", fishAlpha: 0.92, bubble: "rgba(255,255,255,0.85)", bubbleEdge: "rgba(30,110,130,0.55)",
    zzz: "rgba(40,90,110,0.55)", glow: "rgba(247,150,80,0.38)",
    // Night plankton (water.js "glow"): the peak of one spark's halo; light water is bright, so a white sparkle.
    plankton: "rgba(255,255,255,0.5)",
    pellet: "#d8a868", flake: "#f2c14e", shrimp: "#ef8a7a", shrimpBand: "#fbd3c8", tin: { body: "#a9bcc6", rim: "#7f949f", lid: "#c3d3db", label: "#fffaf0" }, pearl: "#fffaf0", pearlGlow: "rgba(255,248,225,0.6)",
    chest: { wood: "#dcb684", lid: "#d8a868", band: "#ecc860", gold: "#f6d56a" }, chestGlow: "rgba(255,226,140,0.6)", night: { color: "#1a2a4a", max: 0.06 },
    // The shipwreck (draw.js wreck): weathered wood, its seams, the dark of a porthole, and the reef's coral pair.
    wreck: { wood: "#d6c4a0", seam: "#cebb96", hole: "#b9c8c4", coral: ["#f2c8b6", "#ecc4d6"], worm: "#f6e2c8", goby: "#f2d488" },
    // Seasons and holidays (draw.js seasonProp, holidayProp, wreckDressing): pastels on the sand, inside the ground's band.
    season: { pink: "#f6c4d4", star: "#f6c4a4", dollar: "#f2ead6", leaf: ["#f2c88c", "#f4b49c", "#e6d488"], snow: "#fbfcfa",
      tree: "#acdcb8", bauble: ["#f6b4b4", "#f6dc9c", "#b4ccf6"], bulb: "#fff4b8", bottle: "#bfe4d4", cork: "#dcb684", heart: "#f8b8c8",
      clover: "#acdca8", egg: ["#f6c4dc", "#c0dcf6", "#f4e8a8"], flag: ["#f6bcbc", "#fbfcfa", "#bccdf6"], pumpkin: "#f6c088",
      stem: "#b4d4a0", gourd: ["#ece4a0", "#d4e8ac"], face: "#fff2c0" },
    // The plan limit: silt (week: the light tank goes paler and greyer, never darker under dark ink), moonlight (session),
    // the revival's flash from above, and the floating sign.
    murk: "rgba(226,230,216,0.5)", dusk: "rgba(214,222,246,0.35)", moon: "rgba(255,255,248,0.55)", flash: "rgba(255,255,250,0.7)",
    sign: { board: "#f6ead0", edge: "#b99a68", ink: "#4a3518", rope: "rgba(110,90,60,0.7)", glass: "rgba(190,230,215,0.55)", cork: "#c49a6c" } },
  dark: { water: ["#0d2f3c", "#0a212c", "#051319"], caustic: "rgba(150,230,240,0.05)", ray: "rgba(150,230,240,0.025)",
    sand: ["#20302d", "#172220"], plants: ["#1b4838", "#1c4429", "#183f40"], rock: "#1a2a2c", shell: "#3a3438",
    needs: "#74360e", fishAlpha: 0.92, bubble: "rgba(170,230,240,0.22)", bubbleEdge: "rgba(170,230,240,0.45)",
    zzz: "rgba(170,220,230,0.55)", glow: "rgba(255,140,60,0.22)", plankton: "rgba(110,255,225,0.2)",
    pellet: "#4e3a22", flake: "#7a6230", shrimp: "#7a3e36", shrimpBand: "#a0605a", tin: { body: "#33434c", rim: "#1f2b31", lid: "#3d4f59", label: "#8a8070" }, pearl: "#e8e4f0", pearlGlow: "rgba(220,230,255,0.12)",
    chest: { wood: "#3a2a1a", lid: "#44321f", band: "#4e3a22", gold: "#52401a" }, chestGlow: "rgba(255,200,90,0.14)", night: { color: "#020a14", max: 0.5 },
    wreck: { wood: "#2a2620", seam: "#1e1b17", hole: "#0c1416", coral: ["#3e2a2e", "#36283c"], worm: "#3a3230", goby: "#40381c" },
    season: { pink: "#4a2236", star: "#4a2a1a", dollar: "#3a3428", leaf: ["#4a3418", "#4a2418", "#3e3a14"], snow: "#3c4a52",
      tree: "#1c4430", bauble: ["#4a1c1c", "#4a3c14", "#1c2c4a"], bulb: "#4e4014", bottle: "#1e3a34", cork: "#3a2a1a", heart: "#4e1c2a",
      clover: "#1c4424", egg: ["#4a2238", "#1c3048", "#44401a"], flag: ["#4a1c1c", "#3c4048", "#1c2648"], pumpkin: "#5a3010",
      stem: "#2c4424", gourd: ["#4a4418", "#344a1c"], face: "#56400c" },
    // Dark ink has little room: the session dims the water first (dusk) so the moon can show; the flash stays faint
    // (the revival's light in the dark tank is mostly the dimness lifting).
    murk: "rgba(4,12,9,0.5)", dusk: "rgba(2,8,18,0.4)", moon: "rgba(200,215,255,0.14)", flash: "rgba(190,240,250,0.03)",
    sign: { board: "#3a3226", edge: "#6e5a3c", ink: "#f2e4c4", rope: "rgba(200,180,140,0.5)", glass: "rgba(120,190,170,0.35)", cork: "#7a5a3a" } },
};

// When the hourly visitor (a sea turtle) next crosses: 45–75 minutes from now. rnd: 0..1.
const nextVisit = (now, rnd) => now + (45 + 30 * rnd) * 60000;

// Frames per second for the loop: livelier while anything swims fast, calmer when everyone is home.
function fpsFor(behaviours, limit = null) {
  if (limit === "still") return 15; // everyone asleep on the sand or floating: slow drifts only
  return (behaviours || []).some((b) => b.mode === "roam" || b.mode === "attention") ? 60 : 30;
}

// A sleeper's spot (compacted): hovering low among the seaweed, a little above the sand, each at its own place
// across the bottom band (index of n), the way real fish sleep: still, near cover, never lying on the sand.
function sleepSpot(index, n, W, floorY, len) {
  const k = (index + 0.5) / Math.max(n, 1);
  return { x: 18 + k * Math.max(W - 36, 1), y: floorY - 22 - (index % 3) * 9 - len * 0.12 };
}

// An idle fish's drift: a long lazy loop through the middle water, slow (minutes per lap), its own per seed. With
// rowY (desktop), it stays loosely near its row's height (within `tie` px); without (the phone), the whole band.
function lazyPoint(seed, t, W, top, bottom, rowY = null, tie = 70) {
  const ax = 0.021 + (seed % 1) * 0.012, ay = 0.017 + ((seed * 7) % 1) * 0.01;
  const x = W * (0.5 + 0.4 * Math.sin(t * ax + seed));
  const mid = rowY == null ? (top + bottom) / 2 : Math.min(Math.max(rowY, top), bottom);
  const half = rowY == null ? (bottom - top) / 2 : Math.min(tie, (bottom - top) / 2);
  const y = Math.min(Math.max(mid + half * Math.sin(t * ay + seed * 2.3), top), bottom);
  return { x, y };
}

// Personalities (ruled 2026-11-13 2:01 PM CST): how each species picks its next spot while its agent works (mode
// "roam"). Only WHERE it heads and for how long changes; steering, speed and every other mode stay as they are.
//   patrol  shark: long level passes, end to end, turning only at the walls
//   glide   manta: wide slow sweeps through the upper water
//   dart    tang, guppy: short quick hops
//   graze   parrotfish: works along just above the sand
//   bob     jellyfish: rises and sinks almost in place
//   lurk    octopus: keeps low, moves little
//   shy     puffer: roams as usual but backs away from the pointer (shyPoint) and never follows it
//   (none)  everyone else: anywhere in the water, as before
const PERSONALITY = { shark: "patrol", manta: "glide", tang: "dart", guppy: "dart", parrot: "graze", jelly: "bob", octopus: "lurk", puffer: "shy" };
const personalityOf = (id) => PERSONALITY[id] || null;
// The next roam spot. at: { x, y, dir } (dir: the patrol's last heading, ±1) · box: { W, floorY, len } · rnd: () => 0..1.
// → { x, y, hold (s until it picks again if it has not arrived), dir }. Always inside the roam box.
function roamNext(id, at, box, rnd = Math.random) {
  const L = box.len, lo = L * 0.6 + 6, hi = Math.max(lo + 1, box.W - L * 0.6 - 6), top = 58, bot = Math.max(top + 1, box.floorY - 28);
  const r = (a, b) => a + rnd() * (b - a), cx = (v) => Math.min(Math.max(v, lo), hi), cy = (v) => Math.min(Math.max(v, top), bot);
  const x0 = Number.isFinite(at && at.x) ? at.x : (lo + hi) / 2, y0 = Number.isFinite(at && at.y) ? at.y : (top + bot) / 2, h = bot - top;
  switch (personalityOf(id)) {
    case "patrol": { const dir = at && at.dir === 1 ? -1 : at && at.dir === -1 ? 1 : (x0 < (lo + hi) / 2 ? 1 : -1);
      return { x: dir > 0 ? hi : lo, y: cy(Math.min(Math.max(y0, top + h * 0.3), top + h * 0.8) + r(-22, 22)), hold: 90, dir }; }
    case "glide": { const far = x0 < (lo + hi) / 2 ? r((lo + hi) / 2, hi) : r(lo, (lo + hi) / 2);
      return { x: cx(far), y: cy(r(top, top + h * 0.4)), hold: r(14, 22), dir: 0 }; }
    case "dart": { const a = r(0, Math.PI * 2), d = r(60, 160);
      return { x: cx(x0 + Math.cos(a) * d), y: cy(y0 + Math.sin(a) * d * 0.7), hold: r(1.2, 3), dir: 0 }; }
    case "graze": return { x: cx(x0 + r(-120, 120)), y: cy(r(bot - Math.min(30, h), bot)), hold: r(3, 6), dir: 0 };
    case "bob": return { x: cx(x0 + r(-40, 40)), y: cy(r(top, bot)), hold: r(8, 14), dir: 0 };
    case "lurk": return { x: cx(x0 + r(-200, 200)), y: cy(r(top + h * 0.66, bot)), hold: r(6, 12), dir: 0 };
    default: return { x: r(lo, hi), y: r(top, bot), hold: r(3.5, 8), dir: 0 };
  }
}
// The shy one's way out: with the pointer within SHY_PX of it, a spot SHY_PX * 1.3 from the pointer on the fish's own
// side (straight away from it; sideways by its x when the pointer is right on it), inside the roam box. Else null.
const SHY_PX = 150;
function shyPoint(at, pointer, box) {
  if (!at || !pointer || !Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) return null;
  const dx = at.x - pointer.x, dy = at.y - pointer.y, d = Math.hypot(dx, dy);
  if (d >= SHY_PX) return null;
  const L = box.len, lo = L * 0.6 + 6, hi = Math.max(lo + 1, box.W - L * 0.6 - 6), top = 58, bot = Math.max(top + 1, box.floorY - 28);
  const ux = d > 1 ? dx / d : (pointer.x < box.W / 2 ? 1 : -1), uy = d > 1 ? dy / d : 0, far = SHY_PX * 1.3;
  return { x: Math.min(Math.max(pointer.x + ux * far, lo), hi), y: Math.min(Math.max(pointer.y + uy * far, top), bot) };
}

// Which fish swim nearer the front: those of the open chats (every open pane on desktop; the open chat on the
// phone), crisper and a little larger; the rest recede (softer, dimmer). No chat open: everyone as usual.
// → { depth, alpha, front } multipliers / near-glass share for one fish.
function focusOf(key, open) {
  if (!open || !open.size) return { depth: 1, alpha: 1, front: 0 };
  return open.has(key) ? { depth: 1.35, alpha: 1, front: 1 } : { depth: 0.86, alpha: 0.55, front: 0 };
}

// An open chat's fish never rests: a muted one (rest: dim, low by the sand, under the phone's composer) swims up
// into the middle water at full presence while its chat is open. fo: focusOf's result.
function focused(b, fo) {
  if (!fo || !fo.front || b.mode !== "rest") return b;
  return { ...b, mode: "home", alpha: 0.95, depth: 0.95, speed: 0.75 * (b.full ? 0.7 : 1) };
}

// Focus changes ease in and out over FOCUS_EASE s (smoothstep), from wherever the fish is now when it retargets: size
// (depth) and sharpness (front: the soft far layer crossfading to the sharp near one) move together on one curve, slow
// enough to read as the fish swimming nearer (ruled 2026-11-05: 0.6 s looked like a snap). Reduced motion: the
// scene places fish at `to` directly (no easing).
// s: the last state (null: start at `to`) · to: focusOf's result. → { from, to, k, cur } (cur: what to draw).
const FOCUS_EASE = 2.2;
function focusEase(s, to, dt, secs = FOCUS_EASE) {
  if (!s) return { from: to, to, k: 1, cur: to };
  if (s.to.depth !== to.depth || s.to.alpha !== to.alpha || s.to.front !== to.front) s = { from: s.cur, to, k: 0, cur: s.cur };
  const k = Math.min(1, s.k + dt / secs), e = k * k * (3 - 2 * k), mix = (n) => s.from[n] + (to[n] - s.from[n]) * e;
  return { from: s.from, to, k, cur: { depth: mix("depth"), alpha: mix("alpha"), front: mix("front") } };
}

// The water an open chat's fish keeps to on the phone: below the chat's header and above its composer (head, foot:
// their edges in layer px, null when absent), its body clear of both; squeezed to one line when there is no room.
function openBand(top, bottom, head, foot, len) {
  const m = len * 0.6;
  const t = Math.max(top, head == null ? top : head + m), b = Math.min(bottom, foot == null ? bottom : foot - m);
  return b >= t ? { top: t, bottom: b } : { top: (t + b) / 2, bottom: (t + b) / 2 };
}

// ---------- events (SPEC "Aquarium": feeding, finale, babies, pearl, stretch, full, day/night, glass tap) ----------

// Broadcast = feeding. seen: the broadcast ids already known (null before the first look, so a reload or reconnect
// never feeds). A new one sent in the last FEED_FRESH_MS (and not before `since`, when the scene started: a list
// loaded late after a reload is old news) feeds, unless it is a Hold (an emergency stop, not dinner).
const FEED_FRESH_MS = 2 * 60000;
function feeding(seen, list, now, since = 0) {
  const ids = new Set((list || []).map((b) => b && b.id).filter(Boolean));
  if (!seen) return { feed: false, seen: ids };
  const fresh = (list || []).some((b) => b && b.id && !seen.has(b.id) && b.kind !== "hold" && now - (b.at || 0) < FEED_FRESH_MS && (b.at || 0) >= since);
  return { feed: fresh, seen: new Set([...seen, ...ids]) };
}

// Pellets dropped at the surface across the tank: n of them, spread evenly with a little jitter. rnd: () => 0..1.
function pellets(n, W, rnd) {
  return Array.from({ length: n }, (_, i) => ({ x: Math.round(((i + 0.2 + 0.6 * rnd()) / n) * W), y: -4 - Math.round(rnd() * 30),
    vy: 9 + rnd() * 6, eaten: false }));
}
const pelletCount = (fishCount) => Math.min(24, Math.max(8, fishCount * 2));
// The nearest pellet not yet eaten, or -1. likes(kind) → a factor on the distance (below 1: a favourite).
function nearestPellet(x, y, list, likes = null) {
  let best = -1, bd = Infinity;
  (list || []).forEach((p, i) => { if (p.eaten) return; const d = Math.hypot(p.x - x, p.y - y) * (likes ? likes(p.kind || "pellets") : 1); if (d < bd) { bd = d; best = i; } });
  return best;
}

// ---------- food types (Round 9 piece 3, ruled 4:26 + 4:28 PM CST 2026-11-14: food types and the tin YES) ----------
// Three foods: flakes float near the top and drift (fish rise to nibble), pellets sink (the old food), shrimp sink fast
// to the sand (the crab and the bottom fish favour them). The food tin on the sand switches the one the user's click drops;
// a broadcast drops a mix. Every item eaten counts once on the Fed sign ("pellets" there means any food).
const FOODS = ["flakes", "pellets", "shrimp"];
const validFood = (k) => (FOODS.includes(k) ? k : "pellets");
const nextFood = (k) => FOODS[(FOODS.indexOf(validFood(k)) + 1) % FOODS.length];
// How each moves: vy0 its starting sink (px/s, plus up to vyR more), drift the sideways sway (px/s), stop where it
// stops sinking (px below the surface for flakes; null: the sand), rest how long it lies there before it melts away.
const FOOD_MOVE = { flakes: { vy0: 3, vyR: 3, drift: 12, stop: 34, rest: 14 }, pellets: { vy0: 9, vyR: 6, drift: 4, stop: null, rest: 6 },
  shrimp: { vy0: 48, vyR: 12, drift: 1.5, stop: null, rest: 10 } };
// Bottom feeders find shrimp at about half the distance; a flake near the top is no farther for anyone.
const BOTTOM = new Set(["crab", "parrot", "octopus"]);
const foodLikes = (id) => (BOTTOM.has(id) ? (k) => (k === "shrimp" ? 0.45 : 1) : null);
// Where flakes stop sinking, dropped at y0: a broadcast's stay FOOD_MOVE.flakes.stop below the surface; a pinch the user drops
// mid-water sinks a few px and hangs there, drifting, where the user dropped it.
const flakeFloor = (y0) => Math.max(FOOD_MOVE.flakes.stop, (Number.isFinite(y0) ? y0 : 0) + 12);
// A broadcast's mix: an even share of each food, in a shuffled order. → kinds[n].
function foodMix(n, rnd) {
  const out = Array.from({ length: n }, (_, i) => FOODS[i % FOODS.length]);
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
// The tin stands on the sand beside the treasure: in the sidebar past the chest when the sidebar is wide enough to hold
// it (box.width ≥ TIN_MIN_W), otherwise just right of the clam. tre: treasureSpot's. → { x, y } or null.
// PROP_K: the small props on the sand (clam, chest, tin, season and holiday props) are drawn this much larger than
// their base drawing, scaled about the sand point they stand on (ruled 7:04 PM CST 2026-11-14 "make a few props
// larger"); their hit boxes and spacing scale with it. TIN is the tin's DRAWN size.
const PROP_K = 1.6;
const TIN_MIN_W = 214, TIN = { w: Math.round(14 * PROP_K), h: Math.round(17 * PROP_K) };
function tinSpot(tre, box, W) {
  if (!tre || !(W > 0)) return null;
  if (tre.side) return box && box.width >= TIN_MIN_W ? { x: tre.chest + 50, y: tre.y } : null;
  const x = tre.clam + 48;
  return x + TIN.w / 2 + 4 <= W ? { x, y: tre.y } : null;
}

// The flush's moments, each once per flush and only to a window that watched it run (prev: what this window saw
// last, null after a reload). pearl: the push went live (the Live check step passed); finale: the flush is done.
const LIVE_STEP = 3; // addons/flush/lib.js STEPS: … "Pushing", "Live check", "Notes round" …
function flushMoments(prev, flush) {
  const out = [];
  if (!prev || !flush || prev.n !== flush.n || prev.phase !== "running") return out;
  if (prev.step <= LIVE_STEP && (flush.phase === "done" || flush.step > LIVE_STEP)) out.push("pearl");
  if (flush.phase === "done") out.push("finale");
  return out;
}
const flushSeen = (flush) => (flush ? { n: flush.n, phase: flush.phase, step: flush.step } : null);

// The school (ruled 2026-11-13 6:19 PM CST "lanes swim as a school"; the user's go 2026-11-14 7:03 AM CST): while a flush
// RUNS, the fish of the lanes in it swim together; it breaks up when the flush is done.
// flush: { phase, keys: the lanes in the flush group } · agents: the roster in sidebar order ({ key, running, look,
// muted }) · lead: the lead agent's key (the integrator add-on), else null. → the member keys, leader first (the lead
// when in it, else the first in sidebar order); [] unless the flush is running and two or more qualify. Out: not
// running, needing the user, compacted, muted, the crab (on the sand).
function schoolOf(flush, agents, lead = null) {
  if (!flush || flush.phase !== "running" || !Array.isArray(flush.keys)) return [];
  const inIt = new Set(flush.keys);
  const m = (agents || []).filter((a) => a && inIt.has(a.key) && a.running && a.look !== "needs" && a.look !== "compacted" && !a.muted
    && speciesFor(a.key).id !== "crab").map((a) => a.key);
  if (m.length < 2) return [];
  const i = lead ? m.indexOf(lead) : -1;
  if (i > 0) { m.splice(i, 1); m.unshift(lead); }
  return m;
}
// Where the school's leader heads: one wide slow loop through the middle water, its own per flush number (n), never
// faster than SCHOOL_LEAD px/s so the slowest swimmer keeps up. dir: -1..1, how fast it travels sideways and which
// way (0 at each end, where it turns), which is what the followers' slots hang off.
const SCHOOL_LEAD = 14;
function schoolLead(n, t, W, top, bottom) {
  const seed = ((Number(n) || 0) * 0.618) % 1 * 6.283, half = Math.max(1, W * 0.38);
  const ax = Math.min(0.12, Math.max(0.012, SCHOOL_LEAD / half)), ph = t * ax + seed;
  const mid = (top + bottom) / 2, h = Math.max(0, (bottom - top) / 2) * 0.7;
  return { x: W * 0.5 + half * Math.sin(ph), y: Math.min(Math.max(mid + h * Math.sin(ph * 0.63 + seed * 1.7), top), bottom), dir: Math.cos(ph) };
}
// Follower i's (1, 2, …) spot: BEHIND the leader in a loose staggered V, two to a row, each row 0.9 body length
// further back and half a length further out, odd ones above and even ones below. At a turn (dir near 0) the rows
// close up on the leader and open out again behind it on the way back. Always inside the roam box (roamNext's).
// lead: { x, y } · dir: schoolLead's · len: the school's longest body · box: { W, floorY }.
function schoolSlot(i, lead, dir, len, box) {
  const row = Math.ceil(i / 2), side = i % 2 ? -1 : 1, d = Math.min(Math.max(Number(dir) || 0, -1), 1);
  const lo = len * 0.6 + 6, hi = Math.max(lo + 1, box.W - len * 0.6 - 6), top = 58, bot = Math.max(top + 1, box.floorY - 28);
  return { x: Math.min(Math.max(lead.x - d * row * 0.9 * len, lo), hi), y: Math.min(Math.max(lead.y + side * row * 0.5 * len, top), bot) };
}
// The pace everyone in the school keeps: the slowest member's cruising speed. The pulsing ones (jelly, octopus) swim
// in bursts at their own and are not counted. ids: the members' species ids.
function schoolPace(ids) {
  const v = (ids || []).filter((id) => id !== "jelly" && id !== "octopus" && SPECIES[id]).map((id) => SPECIES[id].speed);
  return v.length ? Math.min(...v) : 16;
}

// Baby fish: one per running helper (sub-agent), at most BABY_CAP per parent, keyed by the helper's id.
const BABY_CAP = 3;
function babyPlan(agents) {
  const out = [];
  for (const a of agents || []) {
    if (!a.running) continue;
    (a.subagents || []).slice(0, BABY_CAP).forEach((id, slot) => out.push({ key: a.key, id, slot }));
  }
  return out;
}

// Stuck: one step running STUCK_MS or longer, or a lane whose process died mid-turn (still "working", not running).
const STUCK_MS = 20 * 60000;
function stuckOf(a, now) {
  if (!a || a.status !== "working") return false;
  if (!a.running) return true;
  return typeof a.stepSince === "number" && now - a.stepSince >= STUCK_MS;
}
// Glass taps: a stuck fish taps twice when it gets stuck, then again every TAP_EVERY_MS while it stays stuck.
// last: { key: ms of its last tap }. → { due: [keys], last }.
const TAP_EVERY_MS = 5 * 60000;
function taps(last, agents, now) {
  const next = {}, due = [];
  for (const a of agents || []) {
    if (!stuckOf(a, now)) continue;
    const at = last && last[a.key];
    if (at == null || now - at >= TAP_EVERY_MS) { due.push(a.key); next[a.key] = now; } else next[a.key] = at;
  }
  return { due, last: next };
}

// Day and night follow the Mac's clock: full light 7 AM–6 PM, dimming through the evening, darkest 11 PM–4 AM,
// brightening 4–7 AM. → 0 (day) … 1 (darkest).
const MAC_TZ = ((typeof module !== "undefined" && module.exports ? require("./central.js") : globalThis.CRCentral) || {}).TZ; // the Mac's zone (lib/central.js)
function centralHour(ms) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: MAC_TZ, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(ms));
  const v = (t) => Number((parts.find((p) => p.type === t) || {}).value || 0);
  return v("hour") + v("minute") / 60;
}
function nightLevel(hour) {
  const h = ((hour % 24) + 24) % 24, ease = (k) => k * k * (3 - 2 * k);
  if (h >= 7 && h < 18) return 0;
  if (h >= 18 && h < 23) return ease((h - 18) / 5);
  if (h >= 23 || h < 4) return 1;
  return 1 - ease((h - 4) / 3);
}
// The dimming veil over the water and fish (never over the UI): its color and opacity for this mode and level.
const nightVeil = (mode, level) => ({ color: PALETTE[mode].night.color, alpha: +(PALETTE[mode].night.max * Math.min(1, Math.max(0, level))).toFixed(3) });

// The feeding leaderboard (ruled 2026-11-10 4:36/4:47 PM CST; one store for every surface 2026-11-13): pellets each
// fish ate, kept by the Mac's main process in ~/.control-room/aquarium-fed.json (never the DB). The store:
// { v: 2, imported, fish: { key: { all, day, today, best, bestDay, streak, last } } } — day is the last Central day the
// fish ate, today its count on that day, best its best day, streak the days in a row ending at day, last a time (ms).
const FED_V = 2, FED_MAX = 200, FED_KEY = 200;
function centralDay(ms) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: MAC_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
  const v = (t) => (p.find((x) => x.type === t) || {}).value;
  return `${v("year")}-${v("month")}-${v("day")}`;
}
const fedNat = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);
const isDay = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
const isObj = (o) => !!o && typeof o === "object" && !Array.isArray(o);
function dayBefore(day) { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }
// The window's old tally ({ v: 1, day, today: {key: n}, all: {key: n} }, localStorage cr.aquarium.fed), read for the
// one-time import: every good count is kept, a bad one is dropped by itself.
function validTally(s) {
  const counts = (o) => Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([k, n]) => k.length <= FED_KEY && Number.isInteger(n) && n > 0));
  const ok = isObj(s);
  return { v: 1, day: ok && isDay(s.day) ? s.day : "", today: ok && isDay(s.day) ? counts(s.today) : {}, all: counts(ok ? s.all : null) };
}
// One fish's record, salvaged field by field: a bad field falls back by itself, never the whole record or store.
function fedFish(r) {
  const o = isObj(r) ? r : {}, day = isDay(o.day) ? o.day : "", today = day ? fedNat(o.today) : 0;
  const best = Math.max(fedNat(o.best), today), all = Math.max(fedNat(o.all), best);
  return { all, day, today, best, bestDay: isDay(o.bestDay) ? o.bestDay : best ? day : "", streak: day ? Math.max(1, fedNat(o.streak)) : 0,
    last: Number.isFinite(o.last) && o.last > 0 ? o.last : 0 };
}
// A stored value, checked: every fish that can be read is kept.
function fedStore(s) {
  const fish = {};
  if (isObj(s) && isObj(s.fish)) for (const [k, r] of Object.entries(s.fish).slice(0, FED_MAX)) if (k && k.length <= FED_KEY && isObj(r)) fish[k] = fedFish(r);
  return { v: FED_V, imported: !!(isObj(s) && s.imported), fish };
}
// n pellets eaten by key on day at ms: a new store. A new day starts today over; yesterday's eater keeps its streak.
function fedEat(store, key, n, day, ms) {
  const s = fedStore(store), add = fedNat(n);
  if (typeof key !== "string" || !key || key.length > FED_KEY || !add || !isDay(day)) return s;
  if (!s.fish[key] && Object.keys(s.fish).length >= FED_MAX) return s;
  const f = s.fish[key] || fedFish(null), same = f.day === day;
  const today = (same ? f.today : 0) + add, streak = same ? f.streak : f.day === dayBefore(day) ? f.streak + 1 : 1;
  const beat = today > f.best;
  s.fish[key] = { all: f.all + add, day, today, best: beat ? today : f.best, bestDay: beat ? day : f.bestDay, streak, last: Number.isFinite(ms) ? ms : f.last };
  return s;
}
// The window's old tally added in, once (store.imported): its all-time counts, and its today where that day is the
// fish's newest.
function fedImport(store, old) {
  const s = fedStore(store);
  if (s.imported) return s;
  const o = validTally(old);
  for (const [key, n] of Object.entries(o.all)) {
    if (!s.fish[key] && Object.keys(s.fish).length >= FED_MAX) continue;
    const f = s.fish[key] || fedFish(null), t = o.today[key] || 0;
    f.all += n;
    if (t && f.day === o.day) f.today += t;
    else if (t && (!f.day || f.day < o.day)) { f.day = o.day; f.today = t; f.streak = 1; }
    if (f.today > f.best) { f.best = f.today; f.bestDay = f.day; }
    s.fish[key] = fedFish(f);
  }
  s.imported = true;
  return s;
}
const fedTotal = (store) => Object.values(fedStore(store).fish).reduce((a, f) => a + f.all, 0);
// The card's rows: every fish in the tank now (keys) plus any that ever ate, sorted by all time (or by "today"), then
// the other count, then name. { key, label, sp, all, today, best, bestDay, streak, last, rank, share }: rank 1.. among
// fish that ate (0 = none yet), share = its count over the leader's (the bar).
function fedRows(store, day, keys, by) {
  const s = fedStore(store), names = new Set([...(keys || []), ...Object.keys(s.fish)]), k = by === "today" ? "today" : "all";
  const rows = [...names].map((key) => {
    const f = s.fish[key] || fedFish(null), sp = speciesFor(key), on = f.day === day;
    return { key, label: sp.label, sp: sp.id, all: f.all, today: on ? f.today : 0, best: f.best, bestDay: f.bestDay,
      streak: on || (isDay(day) && f.day === dayBefore(day)) ? f.streak : 0, last: f.last };
  }).sort((a, b) => b[k] - a[k] || b.all - a.all || b.today - a.today || a.key.localeCompare(b.key));
  const top = rows.length ? rows[0][k] : 0;
  return rows.map((r, i) => ({ ...r, rank: r[k] > 0 ? i + 1 : 0, share: top > 0 ? r[k] / top : 0 }));
}
// "1,204" on the card; on the sign, short enough for its board: 999, 1.2k, 12k, 1.2m.
const fedShort = (n) => (n < 1000 ? String(n) : n < 10000 ? (Math.floor(n / 100) / 10) + "k" : n < 1e6 ? Math.floor(n / 1000) + "k" : (Math.floor(n / 1e5) / 10) + "m");
// When a fish last ate, for its placard: "2:10 PM" today (Central), else "Nov 12"; "" if never.
function fedWhen(ms, now) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const opt = centralDay(ms) === centralDay(now) ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" };
  return new Intl.DateTimeFormat("en-US", { timeZone: MAC_TZ, ...opt }).format(new Date(ms)).replace(/[\u202f\u00a0]/g, " ");
}
// The sign on the sidebar's sand: a w×h board on a post planted in the sand. The board sits on the sand when that is
// open water, else just above whatever covers the sidebar's bottom (freeBottom: the lowest open y there, or null).
// The clam and the treasure chest (ruled 2026-11-13 3:03 PM CST: move the clam where the user can see its pearl, and a
// chest that opens instead on about 1 flush in 3). Desktop: on the sidebar's sand, right of the Fed sign (the sign
// ends 72 px in), when the sidebar is wide enough for both; else where the clam always was (72% across), the chest
// on its left. The phone's sand lies behind the composer and the meters, so there they sit on its crest. y: the
// sand line they stand on (clam and chest draw around it). The scene decides sharp or soft (is the spot open water).
const CHEST_ODDS = 1 / 3, TREASURE_MIN_W = 172, CHEST_GAP = 54;
function treasureSpot(box, W, floorY, fixed) {
  if (!fixed && box && box.width >= TREASURE_MIN_W) { const clam = Math.round(box.x + 94); return { clam, chest: clam + CHEST_GAP, y: floorY + 9, side: true }; }
  const clam = Math.round(W * 0.72);
  return { clam, chest: clam - CHEST_GAP >= 28 ? clam - CHEST_GAP : null, y: floorY + (fixed ? 2 : 9), side: false };
}
// What a flush going live shows: the chest on about one in three (never where there is no chest), else the pearl.
const flushPrize = (r, hasChest) => (hasChest && r < CHEST_ODDS ? "chest" : "pearl");
const PLAQUE = { w: 58, h: 22 };
function plaqueSpot(box, floorY, freeBottom) {
  if (!box) return null;
  const sandY = floorY + 8, onSand = sandY - PLAQUE.h;
  const y = freeBottom == null ? onSand : Math.min(onSand, freeBottom - PLAQUE.h - 6);
  return { x: Math.round(box.x + 14), y: Math.round(y), w: PLAQUE.w, h: PLAQUE.h, postTo: sandY + 10 };
}
const inPlaque = (p, x, y) => !!p && x >= p.x - 12 && x <= p.x + p.w + 12 && y >= p.y - 12 && y <= p.y + p.h + 12;

// Does a fish follow the pointer over this element? Anywhere over the chat area (messages, text, buttons too: the
// read is a passive window-level listener, so nothing is taken from them), and over the sidebar's empty water.
// Over a row, a button or text in the sidebar it does not (ruled 2026-11-05: they stopped over a chat message).
const WATER = ".app, .rail, .rows, .stage, .pane, .log, .log-wrap, .nt-panel, .nt-list";   // the Notes panel is glass over the same tank
// Anywhere in the window, the sidebar's rows included (ruled 2026-11-10 4:19 PM CST: they stopped at the sidebar).
function followsPointer(el) {
  if (!el || typeof el.matches !== "function") return false;
  if (el.matches(WATER)) return true;
  return typeof el.closest === "function" && !!el.closest(WATER);
}
// Empty water: a click lands on the tank's own surfaces, not on anything inside them (text, a row, a button).
function emptyWater(el) { return !!el && typeof el.matches === "function" && el.matches(WATER); }
// Just the tank (ruled 2026-11-13 7:22 PM CST): the app has stepped back, so the Back pill is the only place
// that says a lane waits on the user. agents: [{ key, name, look }] → "" | "A needs you" | "3 need you".
function tankNeeds(agents) {
  const n = (Array.isArray(agents) ? agents : []).filter((a) => a && a.look === "needs");
  if (!n.length) return "";
  return n.length === 1 ? `${String(n[0].name || n[0].key || "A lane").slice(0, 24)} needs you` : `${n.length} need you`;
}
// A key pressed while only the tank shows: "exit" (Escape), "pass" (Escape with the leaderboard card open: the card
// closes itself), else "swallow": no shortcut or keystroke may reach the app the user cannot see.
function tankKey(key, cardOpen) { return key === "Escape" ? (cardOpen ? "pass" : "exit") : "swallow"; }
// A click or tap, not a swipe, a drag or a long press (ruled 2026-11-10 4:28 PM CST): released within TAP_MS and
// TAP_PX of where it went down. down / up: { cx, cy, at (ms) }.
const TAP_MS = 400, TAP_PX = 10;
function isTap(down, up) {
  if (!down || !up) return false;
  return up.at - down.at <= TAP_MS && Math.hypot(up.cx - down.cx, up.cy - down.cy) <= TAP_PX;
}

// ---------- the plan limit (ruled 2026-11-05; reversed by the coordinator 5:05 PM CST) ----------
// Session limit (back within hours): the tank goes to bed: every fish sinks to the sand and sleeps (closed eyes, small
// "z" bubbles), the plants sway slowly, moonlight over the water, a sign floats at the surface "Back at 5:00 PM".
// Weekly limit (days): the tank dims and turns murky; every fish gets X eyes, rolls belly-up and drifts to the
// surface, bobbing; bubbles stop; the turtle pulls into its shell on the sand; a bottle bobs "Back Wed 7:00 PM".
// Either way a tapped fish twitches. When it comes back: a flash of light from above, a burst of bubbles, each fish
// flips upright in turn with a little spin and darts about for a few seconds, the turtle pops out; then as usual.

// What this window saw and what to play. seen: the last scope seen ("session" | "week" | "" for none), undefined before
// the first look (a reload, a theme switch): the first look plays nothing, so a revival is never replayed.
// cur: extras().limit or null. → { moment: "enter" | "revive" | null, seen }.
function limitMoment(seen, cur) {
  const now = cur && (cur.scope === "week" || cur.scope === "session") ? cur.scope : "";
  if (seen === undefined) return { moment: null, seen: now };
  if (seen && !now) return { moment: "revive", seen: now };
  if (now && now !== seen) return { moment: "enter", seen: now };
  return { moment: null, seen: now };
}

// Where a fish waits out the limit. session: on the sand at its own spot (rest: how high its middle sits above the
// sand, so it rests on it); week: floating at the surface (just under the window's top bar), spread across, staggered.
function limitSpot(scope, index, n, W, floorY, rest) {
  const k = (index + 0.5) / Math.max(n, 1);
  if (scope === "week") return { x: 24 + ((k + 0.37 / Math.max(n, 1)) % 1) * Math.max(W - 48, 1), y: 52 + (index % 3) * 9 };
  return { x: 22 + k * Math.max(W - 44, 1), y: floorY - rest + 1 };
}

// The revival's timeline (seconds from its start): the flash, the bubble burst, then each fish flips upright in turn
// (sidebar order, STAGGER apart, FLIP long) and darts about until DART; the turtle pops out at TURTLE.
const REVIVE = { FLASH: 1.4, BURST: 0.15, FIRST: 0.45, STAGGER: 0.16, FLIP: 0.75, DART: 5.2, TURTLE: 0.6 };
const reviveAt = (index) => REVIVE.FIRST + index * REVIVE.STAGGER;
const reviveEnd = (n) => Math.max(REVIVE.DART, reviveAt(Math.max(n - 1, 0)) + REVIVE.FLIP + 2.4);

// The sign's words, Central: "Back at 5:00 PM" (session; the day too when it is not today), "Back Wed 7:00 PM" (week).
function limitSign(limit, now = Date.now()) {
  if (!limit) return "";
  const t = limit.resetsAt;
  if (!Number.isFinite(t)) return limit.scope === "week" ? "Back after the weekly reset" : "Back after the reset";
  const tz = MAC_TZ, day = (x) => new Date(x).toLocaleDateString("en-US", { timeZone: tz });
  const time = new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
  const wd = new Date(t).toLocaleDateString("en-US", { weekday: "short", timeZone: tz });
  return limit.scope === "week" || day(t) !== day(now) ? `Back ${wd} ${time}` : `Back at ${time}`;
}

// The light over the water during the limit, as stacks of layers drawn over the scene (never over the UI), each at its
// peak: the week's silt; the session's dusk under its moonlight; the revival's flash. The contrast test checks every
// ink through each stack.
const limitOverlays = (mode) => [[PALETTE[mode].murk], [PALETTE[mode].dusk, PALETTE[mode].moon], [PALETTE[mode].flash]];

// ---------- carry over (SPEC "Updates" › Carry over): the same fish continue mid-swim after a reload or relaunch ----------
// The scene's state as plain JSON: each fish's place as a share of the tank (the new page's tank may differ a little),
// its heading, velocity and animation phases; the scene clock (the lazy drifts are functions of it), the plants' clock,
// the turtle, and the limit's state. FISH_KEYS are the per-fish fields carried.
const CARRY_V = 1;
const FISH_KEYS = ["vx", "vy", "face", "faceA", "wagP", "seed", "loop", "hop", "roll", "depth", "alpha", "ba", "bd", "tx", "ty", "retarget", "perkAt", "walk", "wall", "puff", "pulse"];
function packScene({ fish, W, H, t, weedT = 0, turtle = null, limit = null }) {
  if (!W || !H) return null;
  const out = { v: CARRY_V, t, weedT, fish: {}, turtle: turtle ? { fx: turtle.x / W, fy: turtle.y / H, dir: turtle.dir, wag: turtle.wag } : null, limit };
  for (const f of fish) {
    const e = { fx: f.x / W, fy: f.y / H };
    for (const k of FISH_KEYS) if (Number.isFinite(f[k])) e[k] = f[k];
    out.fish[f.key] = e;
  }
  return out;
}
// A carried state, checked: anything malformed → null (the scene starts fresh).
function validScene(s) {
  if (!s || typeof s !== "object" || s.v !== CARRY_V || !Number.isFinite(s.t) || !s.fish || typeof s.fish !== "object") return null;
  for (const e of Object.values(s.fish)) if (!e || !Number.isFinite(e.fx) || !Number.isFinite(e.fy) || Math.abs(e.fx) > 2 || Math.abs(e.fy) > 2) return null;
  return s;
}
// One fish's carried fields for a tank W×H, or null when the state has none for it.
function carriedFish(s, key, W, H) {
  const e = s && s.fish && s.fish[key];
  if (!e) return null;
  const out = { x: e.fx * W, y: e.fy * H };
  for (const k of FISH_KEYS) if (Number.isFinite(e[k])) out[k] = e[k];
  return out;
}

// ---------- steering: the ONE copy (scene.js step() and the mail add-on's lib-aquarium.js simulateTrip both call it) ----------
// A fish never travels tail-first (ruled 2026-11-13 11:23 AM CST: "fish swim backwards"): it faces the way it moves,
// turns BEFORE it goes the other way, and a neighbour's nudge is too small to carry it backwards.

// Under this speed (px/s) a fish's own drift says nothing about where it is heading; it keeps its facing.
const faceLimit = (speed) => Math.max(1.5, speed * 0.08);

// One steering step toward p. s: { x, y, vx, vy, face (±1, where it means to look), faceA (-1..1, the drawn turn) }.
//   speed  cruising px/s now · dt s · len body px
//   push   spacing()'s nudge, or null
//   look   ±1: it watches something (the pointer's follower) whichever way it moves; 0: none
//   settle ±1: once ARRIVED (within 8 px, slower than the limit) it looks that way (a fish that needs the user, at its row)
//   turns  false for the upright ones (jelly, octopus, crab), which have no front to turn
// Facing, in order: look → moving faster than the limit: the way it moves → settle → the target more than half a
// body behind it: turn round → else keep (no flicker at slow speed). Forward thrust waits for the turn (`agree`: 0
// while the drawn turn still faces the old way), so it turns, then goes. → { vx, vy, face, faceA, d }.
function steer(s, p, { speed, dt, len, push = null, look = 0, settle = 0, turns = true }) {
  const dx = p.x - s.x, dy = p.y - s.y, d = Math.hypot(dx, dy) || 1, lim = faceLimit(speed);
  let face = s.face || 1;
  if (look) face = look;
  else if (Math.abs(s.vx) > lim) face = Math.sign(s.vx);
  else if (settle && d < 8) face = settle;
  else if (dx * face < -len / 2) face = -face;
  const agree = turns && !look ? Math.max(0, face * s.faceA) : 1;
  const want = speed * Math.min(1, d / 36), k = Math.min(1, dt * 1.8);
  const ax = (dx / d) * want * agree - s.vx + (push ? push.x : 0), ay = (dy / d) * want * 0.85 - s.vy + (push ? push.y : 0);
  return { vx: s.vx + ax * k, vy: s.vy + ay * k, face, faceA: s.faceA + (face - s.faceA) * Math.min(1, dt * 4), d };
}

// Personal space: the nudge away from every neighbour nearer than 42% of the two body lengths. Mostly up or down
// (sideways counts 0.3; two fish level with each other each take a fixed side, by seed, so they slide past instead
// of shoving nose to tail), sideways capped under faceLimit so it can never turn or reverse a fish.
// f, others: { x, y, seed, len | sp.len }; crabs (on the sand) are skipped. → { x, y } px/s.
function spacing(f, others, speed) {
  const len = f.len || f.sp.len; let px = 0, py = 0;
  for (const o of others) {
    if (o === f || (o.sp && o.sp.id === "crab")) continue;
    const ox = f.x - o.x, oy = f.y - o.y, od = Math.hypot(ox, oy), min = (len + (o.len || o.sp.len)) * 0.42;
    if (od >= min) continue;
    const w = (min - od) * 1.5, level = od < 0.1 || Math.abs(oy / od) < 0.35;
    px += od < 0.1 ? 0 : (ox / od) * w * 0.3;
    py += (level ? (f.seed > o.seed ? 1 : -1) : oy / od) * w;
  }
  const cx = 0.9 * faceLimit(speed), cy = 0.6 * speed;
  return { x: Math.min(Math.max(px, -cx), cx), y: Math.min(Math.max(py, -cy), cy) };
}

// How a fish is drawn from its motion: the sideways flip (never thinner than 0.12 mid-turn) and the nose's tilt
// (upright ones lean with their drift instead).
const flipOf = (faceA) => (Math.abs(faceA) < 0.12 ? 0.12 * (Math.sign(faceA) || 1) : faceA);
function tiltOf(vx, vy, upright) {
  const c = (v, a, z) => Math.min(Math.max(v, a), z);
  return upright ? c(vx / 60, -0.25, 0.25) : c(vy / Math.max(Math.abs(vx), 12), -0.5, 0.5) * 0.55;
}

// The window moved or changed size (SPEC item 7 "Fish hold the screen"; ruled 2026-11-13 12:28 PM CST). prev, cur:
// { x, y, w, h }, the window's place on the screen and its size. A change of size is a resize: everything in the tank
// shifts by `shift` so it holds its place on the SCREEN while the glass grows or shrinks around it. The same size at a
// new place is a drag: the tank rides along, and `drag` is how far it went (the weeds lean and the fish lag against
// it). `at` is the rectangle to remember (prev when cur is not four finite numbers).
function tankMove(prev, cur) {
  const ok = (r) => !!r && [r.x, r.y, r.w, r.h].every(Number.isFinite);
  if (!ok(cur)) return { at: ok(prev) ? prev : null, shift: null, drag: null, sized: false };
  const at = { x: cur.x, y: cur.y, w: cur.w, h: cur.h };
  if (!ok(prev)) return { at, shift: null, drag: null, sized: false };
  const dx = at.x - prev.x, dy = at.y - prev.y, sized = at.w !== prev.w || at.h !== prev.h, moved = dx !== 0 || dy !== 0;
  return { at, sized, shift: sized && moved ? { x: 0 - dx, y: 0 - dy } : null, drag: !sized && moved ? { x: dx, y: dy } : null };
}
// The dune (the user's 12:28 PM CST: the slope is H's call). Sand exists only inside a window, so only the LOWER window can
// slope: where the neighbour's sand is higher by `rise` px (the mail add-on's lib-aquarium.js neighbourFloor), this window's
// sand rises to meet it at the edge facing it. Up to DUNE_MAX; beyond that a dune would bury the corner, so it stays
// a step (null). duneAt: the dune's height at x in a tank W wide.
const DUNE_MAX = 80, DUNE_MIN = 4;
function duneOf(floor) {
  if (!floor || (floor.side !== "left" && floor.side !== "right") || !Number.isFinite(floor.rise)) return null;
  const rise = Math.round(floor.rise);
  if (rise < DUNE_MIN || rise > DUNE_MAX) return null;
  return { side: floor.side, rise, width: Math.min(Math.max(rise * 4, 140), 320) };
}
function duneWidth(W, d) { return d ? Math.min(d.width, W * 0.4) : 0; }
function duneAt(x, W, d) {
  const w = duneWidth(W, d);
  if (!(w > 0)) return 0;
  const k = 1 - Math.min(Math.max((d.side === "left" ? x : W - x) / w, 0), 1);
  return d.rise * k * k * (3 - 2 * k);
}

// The shipwreck (ruled 7:03 AM CST 2026-11-14, SPEC "Themes" › Shipwreck): the reef reclaims it with TIME and the
// team's flushes, never with pellets (the user refused growth from feeding 2:04 PM CST 11-13). Pure, no store: one piece a
// Central day since WRECK_SINCE, plus one per 10 flushes past WRECK_FLUSH0, up to WRECK_FULL. Baked constants, so
// desktop, phone and the mail app's floor always agree.
const WRECK_SINCE = "2026-11-14", WRECK_FLUSH0 = 1250, WRECK_FULL = 40;
function wreckStage(day, flushN) {
  const d = isDay(day) ? Math.max(0, Math.round((Date.parse(day + "T12:00:00Z") - Date.parse(WRECK_SINCE + "T12:00:00Z")) / 864e5)) : 0;
  const f = Number.isFinite(flushN) ? Math.max(0, Math.floor((flushN - WRECK_FLUSH0) / 10)) : 0;
  return Math.min(WRECK_FULL, d + f);
}
// The pieces in the order they grow (the first `stage` of them show): { kind, u, v, size }. u: 0 (stern) … 1 (bow)
// across the hull; v: 0 (the deck) … 1 (the sand line) down its side, negative up the broken mast (fans only).
// The last piece is a little goby peeking from the bow porthole.
const WRECK_KINDS = [["barnacle", 6], ["sponge", 5], ["fan", 4], ["anemone", 6], ["coral", 7], ["star", 4], ["worm", 7]];
function wreckPieces() {
  let a = 1250;
  const r = () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296; };
  const out = [];
  for (const [kind, n] of WRECK_KINDS) for (let i = 0; i < n; i++) {
    const u = +(0.08 + ((i + 0.5) / n) * 0.84 + (r() - 0.5) * 0.08).toFixed(3);
    const v = kind === "fan" ? -(0.25 + (i / n) * 0.6) : kind === "barnacle" || kind === "star" ? 0.25 + r() * 0.55
      : kind === "anemone" || kind === "coral" || kind === "worm" ? (r() < 0.5 ? 0 : 0.92) : 0.15 + r() * 0.6;
    out.push({ kind, u: kind === "fan" ? 0.55 : u, v: +v.toFixed(3), size: +(0.7 + r() * 0.6).toFixed(3) });
  }
  out.push({ kind: "goby", u: 0.8, v: 0.35, size: 1 });
  return out;
}

// Seasons and holidays (ruled 7:03 AM CST 2026-11-14, SPEC "Themes" › Seasons): which props lie on the sand, from the
// Central day alone (no store), so desktop, phone and the mail app's floor always agree. day: "YYYY-MM-DD".
// → { season: spring | summer | fall | winter, holiday: one of HOLIDAYS or null }; a bad day → both null.
// Windows are inclusive. Only Easter can touch another (St Patrick's, when Easter falls on Mar 22 or 23, next in
// 2160): St Patrick's wins.
const HOLIDAYS = ["newyear", "valentine", "stpat", "easter", "july4", "halloween", "thanksgiving", "christmas"];
function easterOf(y) {   // the anonymous Gregorian computus → [month, day]
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return [Math.floor(n / 31), (n % 31) + 1];
}
function seasonOf(day) {
  const noon = isDay(day) ? new Date(day + "T12:00:00Z") : null;
  if (!noon || isNaN(noon) || noon.toISOString().slice(0, 10) !== day) return { season: null, holiday: null };
  const [y, mo, d] = day.split("-").map(Number), md = mo * 100 + d, num = (m, dd) => Date.UTC(y, m - 1, dd) / 864e5, at = num(mo, d);
  const season = md >= 320 && md <= 620 ? "spring" : md >= 621 && md <= 921 ? "summer" : md >= 922 && md <= 1130 ? "fall" : "winter";
  const [em, ed] = easterOf(y), easter = num(em, ed);
  const nov1 = new Date(Date.UTC(y, 10, 1)).getUTCDay(), thanks = num(11, 1 + ((4 - nov1 + 7) % 7) + 21);
  const holiday = md === 1231 || md === 101 ? "newyear" : md >= 210 && md <= 214 ? "valentine" : md >= 315 && md <= 317 ? "stpat"
    : at >= easter - 6 && at <= easter ? "easter" : md >= 701 && md <= 704 ? "july4" : md >= 1024 && md <= 1031 ? "halloween"
    : at >= thanks - 4 && at <= thanks ? "thanksgiving" : md >= 1210 && md <= 1226 ? "christmas" : null;
  return { season, holiday };
}

// ---------- things to click (Round 9, ruled 4:26 + 4:28 PM CST 2026-11-14: "make them good") ----------
// A click or tap on a prop plays one of its little gags (≤ 2 s) instead of dropping food; they rotate so a second
// click surprises. Order at the scene: the Fed sign → a prop → empty water (food). The scene reads the click only
// where A.emptyWater says it hit the tank itself, so a prop half under a chat counts only where it shows.
const GAGS = { wreck: ["goby", "arm", "flag"], chest: ["coins", "crab", "burp"], clam: ["snap", "ring"], crab: ["wave", "scuttle"],
  turtle: ["shell"], plant: ["rustle"], season: ["wobble"], holiday: ["glow"], tin: ["lid"] };
const GAG_S = { goby: 1.8, arm: 2, flag: 1.8, coins: 2, crab: 1.9, burp: 1.4, snap: 1.6, ring: 1.6, wave: 1.4, scuttle: 1.6, shell: 2,
  rustle: 1.6, wobble: 1.2, glow: 1.8, lid: 1.5 };
// Raised from 44/32 (ruled 7:06 PM CST 2026-11-14 "larger tap targets for things too").
const PROP_MIN = { phone: 60, desk: 44 };
// The gag a prop plays on its n-th click (0, 1, …).
const nextGag = (id, n) => { const g = GAGS[id]; return g ? g[((n % g.length) + g.length) % g.length] : null; };
// How far into a gag its motion is: eases in over the first fifth, holds, eases out over the last quarter (never a snap).
function gagEnv(k) {
  if (!(k > 0) || k >= 1) return 0;
  const s = (u) => u * u * (3 - 2 * u);
  return k < 0.2 ? s(k / 0.2) : k > 0.75 ? s((1 - k) / 0.25) : 1;
}
// Every clickable prop's drawn bounds { id, i, cx, cy, w, h } from where the scene put them (plain numbers, no DOM):
//   wreck {x, y, w}: the hull's middle on the sand and its length · treasure {clam, chest|null, y}: treasureSpot's
//   crab {x, y, len, wall} | null: on the sand only (wall < 0.5; climbing to its row it is a signal, not a toy)
//   turtle {x, y, len} | null: the visitor · weeds [{x, top, base, w}] · season [{x, y}] · holiday {x, y} | null
//   tin {x, y} | null: the food tin (tinSpot; y its sand line)
function propsOf(s) {
  const out = [], add = (id, i, cx, cy, w, h) => { if ([cx, cy, w, h].every(Number.isFinite) && w > 0 && h > 0) out.push({ id, i, cx, cy, w, h }); };
  if (s.wreck) add("wreck", 0, s.wreck.x, s.wreck.y - s.wreck.w * 0.22, s.wreck.w, s.wreck.w * 0.5);
  if (s.treasure) { const q = s.treasure; add("clam", 0, q.clam, q.y - 3 * PROP_K, 22 * PROP_K, 10 * PROP_K); if (q.chest != null) add("chest", 0, q.chest, q.y - 6 * PROP_K, 22 * PROP_K, 16 * PROP_K); }
  if (s.crab && !(s.crab.wall >= 0.5)) add("crab", 0, s.crab.x, s.crab.y - s.crab.len * 0.08, s.crab.len, s.crab.len * 0.55);
  if (s.turtle) add("turtle", 0, s.turtle.x, s.turtle.y, s.turtle.len * 0.85, s.turtle.len * 0.42);
  (s.weeds || []).forEach((p, i) => add("plant", i, p.x, (p.top + p.base) / 2, p.w * 2.2, p.base - p.top));
  (s.season || []).forEach((p, i) => add("season", i, p.x, p.y - 6 * PROP_K, 16 * PROP_K, 14 * PROP_K));
  if (s.holiday) add("holiday", 0, s.holiday.x, s.holiday.y - 12 * PROP_K, 26 * PROP_K, 28 * PROP_K);
  if (s.tin) add("tin", 0, s.tin.x, s.tin.y - TIN.h / 2, TIN.w, TIN.h);
  return out;
}
// The prop under (x, y), or null. Each box is its drawn bounds padded to PROP_MIN (phone 60 px, desktop 44) in each
// direction it falls short; where boxes overlap, the one whose centre is nearer wins.
function propAt(x, y, props, phone) {
  const m = phone ? PROP_MIN.phone : PROP_MIN.desk;
  let best = null, bd = Infinity;
  for (const p of props || []) {
    const hw = Math.max(p.w, m) / 2, hh = Math.max(p.h, m) / 2;
    if (Math.abs(x - p.cx) > hw || Math.abs(y - p.cy) > hh) continue;
    const d = Math.hypot(x - p.cx, y - p.cy);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

// ---------- fish gags (Round 9 piece 2, ruled 4:28 PM CST 2026-11-14: "Let's make it fun") ----------
// A real tap on a fish plays its species' gag (≤ 2 s, never a speech bubble). Tapping it again within 3 s of the last
// one ending escalates it a step (bigger, a little longer, still ≤ 2 s), up to FISH_LEVEL_MAX.
const FISH_GAGS = { puffer: "puff", octopus: "ink", shark: "roll", manta: "loop", betta: "flare", tang: "dizzy", angel: "vanish",
  parrot: "crunch", idol: "dance", jelly: "rise", guppy: "flip" };
const FISH_GAG_S = { puff: 1.8, ink: 1.6, roll: 1.2, loop: 1.8, flare: 1.4, dizzy: 1.8, vanish: 1.7, crunch: 1.6, dance: 1.5, rise: 1.8, flip: 1.1 };
const FISH_REPEAT_S = 3, FISH_LEVEL_MAX = 2;
// The gag a species plays: its own, a guppy's flip for any other swimmer; the crab and the turtle are props (GAGS).
const fishGag = (id) => (id === "crab" || id === "turtle" ? null : FISH_GAGS[id] || FISH_GAGS.guppy);
// prev: { end (s), level } of that fish's last gag, or null. → this tap's level.
const fishLevel = (prev, now) => (prev && now - prev.end <= FISH_REPEAT_S ? Math.min(FISH_LEVEL_MAX, prev.level + 1) : 0);
const fishGagS = (gag, level) => Math.min(2, (FISH_GAG_S[gag] || 1.4) * (1 + 0.1 * (level || 0)));
// A fish's drawn bounds, as a share of its drawn length (len × depth): [width, height, centre's drop below f.y].
const FISH_BOX = { manta: [0.9, 0.85, 0], jelly: [0.85, 1.2, 0.3], octopus: [0.65, 0.95, 0.12], puffer: [0.8, 0.72, 0], angel: [0.9, 0.95, 0],
  idol: [0.9, 0.85, 0], shark: [1, 0.36, 0], betta: [0.95, 0.6, 0], tang: [0.95, 0.62, 0], parrot: [0.95, 0.55, 0] };
// f: { key, id, x, y, len (drawn: len × depth) } → { key, cx, cy, w, h }.
function fishBox(f) {
  const [bw, bh, dy] = FISH_BOX[f.id] || [0.9, 0.45, 0];
  return { key: f.key, cx: f.x, cy: f.y + f.len * dy, w: f.len * bw, h: f.len * bh };
}
// The fish under (x, y), or null → { key, cx, cy, w, h, body }. body: inside its drawn bounds (that beats any prop,
// since the fish is drawn over it); otherwise a hit only in its box padded to PROP_MIN, and a prop there wins. Among
// several, a body hit beats a padded one, then the nearer centre.
function fishAt(x, y, boxes, phone) {
  const m = phone ? PROP_MIN.phone : PROP_MIN.desk;
  let best = null, bd = Infinity, body = false;
  for (const b of boxes || []) {
    if (![b.cx, b.cy, b.w, b.h].every(Number.isFinite) || !(b.w > 0) || !(b.h > 0)) continue;
    const ax = Math.abs(x - b.cx), ay = Math.abs(y - b.cy), inBody = ax <= b.w / 2 && ay <= b.h / 2;
    if (!inBody && (ax > Math.max(b.w, m) / 2 || ay > Math.max(b.h, m) / 2)) continue;
    const d = Math.hypot(x - b.cx, y - b.cy);
    if ((inBody && !body) || (inBody === body && d < bd)) { best = b; bd = d; body = inBody; }
  }
  return best && { ...best, body };
}
// Which a tap hits: a fish's body → a prop → a fish's padded box → null (open water: food). fish/prop: what
// fishAt/propAt returned. → { fish } | { prop } | null.
function tapTarget(fish, prop) {
  if (fish && fish.body) return { fish };
  if (prop) return { prop };
  return fish ? { fish } : null;
}

// ---------- pulling a fish round the tank (Round 11, ruled 2026-11-14: "tap and drag a fish … fins flapping frantically") ----------
// A press on a fish that moves past TAP_PX with the button held becomes a drag (one per finger: two fingers pull two
// fish). Its body is held to the user's finger on an underdamped spring (DRAG_W rad/s, damping DRAG_Z; Round 12, the user
// 7:20 PM CST 2026-11-14 "realistic motion when I move them fast and suddenly stop"): a steady pull trails a little
// behind, and a sudden stop carries it on past the user's finger and swings it back, the body pitching with the swing. It
// keeps where the user took hold, nose first the way it is pulled (never tail-first, SPEC Steering), and bumps softly off
// the glass and never goes under the sand (sandBot). f: { x, y, vx, vy, face, faceA } · at: where its centre should
// be · dt s · { W, H, len, floor }.
// → { x, y, vx, vy, face, faceA, lean (rad, nose up −), whip (0..1, how hard it is being swung) }.
const DRAG_W = 18, DRAG_Z = 0.45, DRAG_TURN_V = 40, DRAG_BUMP = 0.35, DRAG_LEAN_MAX = 0.5;
// The lowest a pulled or flung fish's centre goes: its belly on the sand (ruled 10:13 PM CST 2026-11-14 "fish can
// get flung past the ground to underground"). floor: the sand's top under it (px); without one, the canvas's bottom.
const SAND_CLEAR = 0.25;
const sandBot = (H, len, floor, top = 8) => Math.max(top, Number.isFinite(floor) ? floor - Math.max(0, len) * SAND_CLEAR : H - 4);
function dragStep(f, at, dt, { W, H, len, floor }) {
  const c = (v, a, z) => Math.min(Math.max(v, a), z), fin = (v) => (Number.isFinite(v) ? v : 0);
  const lo = len * 0.3, hi = Math.max(lo, W - len * 0.3), top = 8, bot = sandBot(H, len, floor);
  const T = c(fin(dt), 0, 0.1), n = Math.max(1, Math.ceil(T / 0.008)), h = T / n, k2 = DRAG_W * DRAG_W, kd = 2 * DRAG_Z * DRAG_W;
  let x = fin(f.x), y = fin(f.y), vx = fin(f.vx), vy = fin(f.vy), ax = 0, ay = 0;
  const tx = Number.isFinite(at.x) ? at.x : x, ty = Number.isFinite(at.y) ? at.y : y;
  for (let i = 0; i < n; i++) {
    ax = k2 * (tx - x) - kd * vx; ay = k2 * (ty - y) - kd * vy;
    vx += ax * h; vy += ay * h; x += vx * h; y += vy * h;
    if (x < lo) { x = lo; vx = Math.abs(vx) * DRAG_BUMP; } else if (x > hi) { x = hi; vx = -Math.abs(vx) * DRAG_BUMP; }
    if (y < top) { y = top; vy = Math.abs(vy) * DRAG_BUMP; } else if (y > bot) { y = bot; vy = -Math.abs(vy) * DRAG_BUMP; }
  }
  const face = Math.abs(vx) > DRAG_TURN_V ? Math.sign(vx) : f.face || 1, L = Math.max(10, len);
  return { x, y, vx, vy, face, faceA: (f.faceA || face) + (face - (f.faceA || face)) * Math.min(1, T * 10),
    lean: c(ay / (k2 * L * 1.2), -DRAG_LEAN_MAX, DRAG_LEAN_MAX), whip: c(Math.hypot(ax, ay) / (k2 * L), 0, 1) };
}
// How fast the user's finger was going when it let go (Round 15, ruled 9:21 PM CST 2026-11-14: "the moment I let go they
// instantly are moving way slower"): the travel over the last HAND_WIN ms of its trail. trail: [{ x, y, at (ms) }],
// oldest first · now ms. → { vx, vy } px/s, or null if it had already stopped (no sample in the last HAND_FRESH ms).
const HAND_WIN = 100, HAND_FRESH = 60;
function handV(trail, now) {
  const p = (Array.isArray(trail) ? trail : []).filter((q) => q && [q.x, q.y, q.at].every(Number.isFinite) && now - q.at <= HAND_WIN && q.at <= now);
  if (p.length < 2 || now - p[p.length - 1].at > HAND_FRESH) return null;
  const a = p[0], z = p[p.length - 1], dt = (z.at - a.at) / 1000;
  if (!(dt >= 0.008)) return null;
  return { vx: (z.x - a.x) / dt, vy: (z.y - a.y) / dt };
}
// Let go: it leaves at the speed it is seen moving, or the user's finger's (handV) when that is faster, so it never brakes
// in the user's hand. Only a flick past FLING_TOP px/s is capped. vx, vy: the fish's own · hand: { vx, vy } | null.
const FLING_TOP = 2600;
function flingOf(vx, vy, hand) {
  let x = Number.isFinite(vx) ? vx : 0, y = Number.isFinite(vy) ? vy : 0;
  if (hand && Number.isFinite(hand.vx) && Number.isFinite(hand.vy) && Math.hypot(hand.vx, hand.vy) > Math.hypot(x, y)) { x = hand.vx; y = hand.vy; }
  const v = Math.hypot(x, y), m = v > FLING_TOP ? FLING_TOP / v : 1;
  return { vx: x * m, vy: y * m };
}
// The glide after a fling: water drag slows it (GLIDE_DRAG per s), fins held still, nose the way it goes; it bounces
// off the glass and the sand (GLIDE_BOUNCE, no stars: it is not hurt). Over once it is down to GLIDE_END × its cruise or
// GLIDE_MAX_S have passed, when it shakes itself and swims on. f: { x, y, face, faceA } · g: { vx, vy, age } ·
// box: { W, H, len, floor (the sand's top under it: sandBot) } · cruise px/s.
// → { x, y, vx, vy, age, face, faceA, done, hit: null | { x, y, v (px/s it struck at), floor } }.
const GLIDE_DRAG = 1.1, GLIDE_BOUNCE = 0.55, GLIDE_END = 1.2, GLIDE_MAX_S = 6;
function glideStep(f, g, dt, { W, H, len, floor }, cruise) {
  const T = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), 0.1), drag = Math.exp(-GLIDE_DRAG * T);
  let vx = (g.vx || 0) * drag, vy = (g.vy || 0) * drag, x = f.x + vx * T, y = f.y + vy * T, hit = null;
  const lo = len * 0.3, hi = Math.max(lo, W - len * 0.3), top = 8, bot = sandBot(H, len, floor);
  if (x < lo || x > hi) { x = x < lo ? lo : hi; hit = { x, y, v: Math.abs(vx), floor: false }; vx = (x === lo ? 1 : -1) * Math.abs(vx) * GLIDE_BOUNCE; }
  if (y < top || y > bot) { const fl = y > bot; y = fl ? bot : top; if (!hit || Math.abs(vy) > hit.v) hit = { x, y, v: Math.abs(vy), floor: fl }; vy = (fl ? -1 : 1) * Math.abs(vy) * GLIDE_BOUNCE; }
  const age = (g.age || 0) + T, face = Math.abs(vx) > DRAG_TURN_V ? Math.sign(vx) : f.face || 1, fa = Number.isFinite(f.faceA) ? f.faceA : face;
  return { x, y, vx, vy, age, face, faceA: fa + (face - fa) * Math.min(1, T * 10), hit,
    done: Math.hypot(vx, vy) <= Math.max(0, cruise) * GLIDE_END || age >= GLIDE_MAX_S };
}
// The user's finger cutting fast through the water near a fish startles it (Round 12, "better reactions in water when
// dragging finger through water"): a dart away from the finger, a little along its line, stronger the nearer and the
// faster. f: { x, y, len } · hand: { x, y, ux, uy, speed (px/s) }. → { vx, vy } px/s to add (it fades), or null.
const SCARE_PX = 90, SCARE_V = 350, SCARE_KICK = 240;
function scareOf(f, hand) {
  if (!f || !hand || ![f.x, f.y, hand.x, hand.y, hand.speed].every(Number.isFinite) || hand.speed < SCARE_V) return null;
  const dx = f.x - hand.x, dy = f.y - hand.y, d = Math.hypot(dx, dy), reach = SCARE_PX + (f.len || 0) * 0.5;
  if (d >= reach) return null;
  // Right under the user's finger: off to the side of its line.
  const ox = d > 1 ? dx / d : -(hand.uy || 0), oy = d > 1 ? dy / d : hand.ux || 1;
  const k = (1 - d / reach) * Math.min(1, hand.speed / 900) * SCARE_KICK;
  return { vx: (ox * 0.75 + (hand.ux || 0) * 0.25) * k, vy: (oy * 0.75 + (hand.uy || 0) * 0.25) * k };
}

// Tickle (ruled 7:33 PM CST 2026-11-14 "try tickle"): the user's finger rubbing back and forth over one fish, short quick
// strokes, makes it squirm and scoot off. r: the rub so far (null to start) · x, y (px) · at (ms). A stroke is a run of
// travel one way; it turns when a move goes against it (dot < RUB_TURN) after at least RUB_LEG px. RUB_FLIPS turns
// within RUB_WIN ms, every stroke shorter than RUB_LEG_MAX (a long swing is a pull, not a rub) and staying within
// RUB_SPAN of where the rub began → tickled. → { r, tickled }.
const RUB_LEG = 6, RUB_LEG_MAX = 90, RUB_FLIPS = 3, RUB_WIN = 900, RUB_SPAN = 140, RUB_TURN = -0.5, TICKLE_S = 0.9, TICKLE_KICK = 420;
function rubStep(r, x, y, at) {
  if (![x, y, at].every(Number.isFinite)) return { r: r || null, tickled: false };
  const fresh = { x0: x, y0: y, px: x, py: y, ux: 0, uy: 0, leg: 0, flips: [] };
  if (!r) return { r: fresh, tickled: false };
  const dx = x - r.px, dy = y - r.py, d = Math.hypot(dx, dy);
  if (d < 2) return { r, tickled: false };   // a tremble is not a stroke
  if (Math.hypot(x - r.x0, y - r.y0) > RUB_SPAN) return { r: fresh, tickled: false };
  const ux = dx / d, uy = dy / d, n = { ...r, px: x, py: y, flips: r.flips.filter((f) => at - f <= RUB_WIN) };
  if (r.leg === 0) return { r: { ...n, ux, uy, leg: d }, tickled: false };
  if (ux * r.ux + uy * r.uy < RUB_TURN && r.leg >= RUB_LEG) {
    n.flips.push(at); n.ux = ux; n.uy = uy; n.leg = d;
    return { r: n, tickled: n.flips.length >= RUB_FLIPS };
  }
  n.leg = r.leg + d; n.ux = ux; n.uy = uy;
  if (n.leg > RUB_LEG_MAX) n.flips = [];
  return { r: n, tickled: false };
}

const api = { setLinkedAssign, RUB_SPAN, TICKLE_S, TICKLE_KICK, rubStep, DRAG_LEAN_MAX, SAND_CLEAR, sandBot, dragStep, HAND_WIN, handV, FLING_TOP, flingOf, GLIDE_END, GLIDE_MAX_S, glideStep, scareOf, FISH_GAGS, FISH_GAG_S, FISH_LEVEL_MAX, fishGag, fishLevel, fishGagS, fishBox, fishAt, tapTarget, GAGS, GAG_S, PROP_MIN, nextGag, gagEnv, propsOf, propAt, HOLIDAYS, easterOf, seasonOf, tankNeeds, tankKey, tankMove, DUNE_MAX, duneOf, duneWidth, duneAt, faceLimit, steer, spacing, flipOf, tiltOf, isTap, TAP_PX, packScene, validScene, carriedFish, followsPointer, emptyWater, limitMoment, limitSpot, REVIVE, reviveAt, reviveEnd, limitSign, limitOverlays, SPECIES, CRITTERS, ASSIGN, assignFrom, defaultAssign, setAssign, PALETTE, speciesFor, personalityOf, roamNext, SHY_PX, shyPoint, behaviour, changes, looksOf, homeOf, nextVisit, fpsFor, sleepSpot, lazyPoint, focusOf,
  focused, FOCUS_EASE, focusEase, openBand,
  FEED_FRESH_MS, feeding, pellets, pelletCount, nearestPellet, FOODS, validFood, nextFood, FOOD_MOVE, foodLikes, flakeFloor, foodMix, PROP_K, TIN, tinSpot, flushMoments, flushSeen, schoolOf, SCHOOL_LEAD, schoolLead, schoolSlot, schoolPace, BABY_CAP, babyPlan,
  STUCK_MS, stuckOf, TAP_EVERY_MS, taps, centralHour, nightLevel, nightVeil,
  FED_V, centralDay, dayBefore, validTally, fedStore, fedEat, fedImport, fedTotal, fedRows, fedShort, fedWhen, PLAQUE, plaqueSpot, inPlaque, CHEST_ODDS, TREASURE_MIN_W, treasureSpot, flushPrize, WRECK_SINCE, WRECK_FULL, wreckStage, wreckPieces };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRAquarium = api;
}
