"use strict";
// Missive's own scenes (SPEC item 7 › Missive's scenes), laid out as CSS for lib-aquarium.js css(): the inbox
// crowd on the list side (its lanterns glow brighter at night), the cleaner wrasse, the new-mail dart, the bubble puff
// on any count change, the whale's shadow at inbox zero, and the meetups at the shared edge. Inputs are a count, agent keys and a
// thread id at most: nothing from any message reaches here. Every element is a fixed pseudo-element: the crowd at
// z-index -1, behind Missive's panels and text, and every visitor too (lib-aquarium.js tripRule). Pictures are Control Room's data PNGs (sprites.js), never anything else.
const A = require("../../lib/aquarium");

const PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const ok = (u) => typeof u === "string" && PNG.test(u);
const r1 = (n) => Math.round(n * 10) / 10;
const r3 = (n) => Math.round(n * 1000) / 1000;
const sizeOf = (len) => ({ w: Math.round(len * 1.6), h: Math.round(len * 1.1) });
const pictureOf = (key) => { const sp = A.speciesFor(key); return { id: sp.id, ...sizeOf(sp.len) }; };

// Keyframes from a sorted list of stops: each stop's percent and the text for that frame.
const frames = (name, stops) => `@keyframes ${name} { ${stops.map((s) => `${r3(s.p)}% { ${s.text} }`).join(" ")} }`;
// Stops from percents: the union, sorted, within 0..100.
const union = (ps) => [...new Set(ps.map(r3).filter((p) => p >= 0 && p <= 100))].sort((a, b) => a - b);

// ---------- the inbox crowd ----------
// Strange deep-water fish on the list side, more as his inbox fills (2 at one thread, 18 from about 80), and bubble
// streams rising from the sand; at zero, a ghost town: dimmer water, a lone snail on the sand, a drifting clump of weed
// and one slow stream. null (no good read yet): nothing. Motion is linear between keyframes at the display's own rate
// (ruled 2026-11-10: "as smooth as control room"; it was 15 fps steps).
const CROWD = ["angler", "eel", "lantern", "hatchet"];
const CROWD_MAX = 18, CROWD_T = 160, CROWD_EPOCH = Date.UTC(2026, 10, 10);
const CROWD_BOX = { top: 6, width: 44, height: 94 }; // vh, vw, vh: from the window's left edge, over the list
const HIDE = 80; // px past the box's edge a swimmer waits, wider than any crowd picture
const HIDE_UP = 24; // px past the top or the sand a bubble waits, taller than any bubble

function crowdSize(count) {
  if (!Number.isFinite(count) || count < 0) return null;
  if (count === 0) return 0;
  return Math.max(1, Math.min(CROWD_MAX, Math.round(2 * Math.sqrt(count))));
}
function seeded(i) { let a = ((i + 1) * 2654435761) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Layer i's swimmer, the same for the same i: a count change adds or drops fish at the end, never moves the rest.
// laps: crossings per cycle (the anglers and eels lurk, the lanterns dart), right: which way it swims.
function crowdFish(i) {
  const r = seeded(i), id = CROWD[i % CROWD.length], right = r() < 0.5;
  return { id, picture: right ? id : id + "b", right, laps: id === "lantern" ? 3 : id === "hatchet" ? 2 : 1, phase: r(),
    y: 6 + r() * 70, amp: 2 + r() * 5, bobs: 1 + Math.floor(r() * 3), bobPhase: r(), ...sizeOf(A.CRITTERS[id].len) };
}
// Bubble stream i: a column of the box it rises through, how many rises a cycle, and its size. Rises take 10-16 s.
function bubbleStream(i) {
  const r = seeded(100 + i), size = 8 + Math.round(r() * 6);
  return { id: "bubble", picture: "bubble", up: true, x: 4 + ((i * 0.23 + r() * 0.15) % 1) * 88, laps: 10 + Math.floor(r() * 7),
    phase: r(), amp: 4 + Math.round(r() * 6), w: size, h: size };
}
const STREAMS = 6;
// The ghost town's two: the snail crawls the sand, the weed drifts low.
const GHOSTS = [
  { id: "snail", picture: "snail", right: true, laps: 1, phase: 0.35, y: null, amp: 0, bobs: 1, bobPhase: 0, ...sizeOf(A.CRITTERS.snail.len) },
  { id: "weed", picture: "weed", right: true, laps: 2, phase: 0.1, y: 78, amp: 4, bobs: 2, bobPhase: 0.2, ...sizeOf(A.CRITTERS.weed.len) },
];
// Where swimmer s is at cycle fraction f (end: the frame where it wraps, held at the far side; left: the limit from the
// left, for the cycle's last frame).
function crowdAt(s, f, left = false, end = false) {
  const v = f * s.laps + s.phase; let u = end ? 1 : v - Math.floor(v);
  if (left && u < 1e-9 && f > 0) u = 1;
  if (s.up) return `calc(${r1(s.x)}% + ${Math.round(s.amp * Math.sin(2 * Math.PI * u * 2))}px) calc(${r1((1 - u) * 100)}% + ${Math.round(HIDE_UP - u * HIDE_UP * 2)}px)`;
  const k = s.right ? u : 1 - u;
  const x = `calc(${r1(k * 100)}% + ${Math.round(-HIDE + k * HIDE * 2)}px)`;
  const y = s.y === null ? "calc(100% - 14px)" : `${r1(s.y + s.amp * Math.sin(2 * Math.PI * (f * s.bobs + s.bobPhase)))}%`;
  return `${x} ${y}`;
}
// The hours on the Mac's clock when the lanterns glow brighter (he is not here evenings; H's call 2026-11-10: soft always, bright at night).
const NIGHT = { from: 19, to: 6 };
function isNight(ms) {
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: require("../../lib/central.js").TZ, hour: "numeric", hourCycle: "h23" }).format(new Date(ms)));
  return h >= NIGHT.from || h < NIGHT.to;
}
// gen names the animation: the same gen and t give the same text, so a sheet rewritten for something else never
// restarts the crowd. The crowd itself never reacts to a count change (the scatter, a whole-layer scale, is gone:
// ruled 2026-11-13); puffRule's bubbles do.
function crowdRule(n, slot, sprites, t = Date.now(), gen = 0, { night = false } = {}) {
  if (!Number.isInteger(n) || n < 0) return "";
  const glowing = (s) => night && s.id === "lantern" && ok(sprites && sprites[s.picture.replace("lantern", "lanternglow")])
    ? { ...s, picture: s.picture.replace("lantern", "lanternglow") } : s;
  const fish = (n === 0 ? GHOSTS : Array.from({ length: Math.min(n, CROWD_MAX) }, (_, i) => crowdFish(i))).map(glowing);
  const rising = Array.from({ length: n === 0 ? 1 : STREAMS }, (_, i) => n === 0 ? { ...bubbleStream(i), laps: 6 } : bubbleStream(i));
  const swim = [...fish, ...rising].filter((s) => ok(sprites && sprites[s.picture]));
  if (!swim.length) return "";
  const haze = n === 0 ? "linear-gradient(180deg, rgba(40,52,58,0) 0%, rgba(40,52,58,.26) 100%)" : null;
  // Stops: every 2.5% plus each swimmer's wrap, held just before it (still off one side) and just after (off the other).
  // Several swimmers may wrap at one stop, so each stop keeps the set of who is held there.
  const wraps = new Map(), after = [];
  for (let i = 0; i < swim.length; i++) for (let k = 1; k <= swim[i].laps + 1; k++) { const f = (k - swim[i].phase) / swim[i].laps;
    if (f > 0.001 && f < 0.999) { const p = r3(f * 100); if (!wraps.has(p)) wraps.set(p, new Set()); wraps.get(p).add(i); after.push(r3(p + 0.002)); } }
  const ps = union([...Array.from({ length: 41 }, (_, k) => k * 2.5), ...wraps.keys(), ...after]);
  const stops = ps.map((p) => {
    const held = wraps.get(p), pos = swim.map((s, i) => crowdAt(s, p / 100, p === 100, !!held && held.has(i)));
    if (haze) pos.push("0 0");
    return { p, text: `background-position:${pos.join(", ")};` }; });
  const layers = swim.map((s) => `url("${sprites[s.picture]}") 0 0 / ${s.w}px ${s.h}px no-repeat`);
  if (haze) layers.push(`${haze} 0 0 / 100% 100% no-repeat`);
  const delay = -r1(((((t - CROWD_EPOCH) / 1000) % CROWD_T) + CROWD_T) % CROWD_T);
  const mask = "linear-gradient(90deg, #000 0, #000 90%, transparent 100%)";
  return `${slot} { content:""; position:fixed; z-index:-1; pointer-events:none; left:0; top:${CROWD_BOX.top}vh; width:${CROWD_BOX.width}vw; height:${CROWD_BOX.height}vh;
    background:${layers.join(", ")}; opacity:${n === 0 ? 0.7 : 0.8}; -webkit-mask-image:${mask}; mask-image:${mask}; 
    animation:g${gen}-cr-crowd ${CROWD_T}s linear ${delay}s infinite; }
${frames(`g${gen}-cr-crowd`, stops)}`;
}


// ---------- the cleaner ----------
// When his inbox count drops, a cleaner wrasse sweeps the list once: in at the window's left, zigzagging down across
// the crowd's side, nose dipping at each pass, then gone.
const CLEAN_S = 14;
function cleanRule(trip, slots, i, sprites, gen = 0) {
  const url = sprites && sprites.wrasse; if (!ok(url)) return "";
  const { w, h } = sizeOf(A.CRITTERS.wrasse.len), d = CLEAN_S, delay = Math.max(-d, Math.min(30, Number(trip.delay) || 0));
  const y = Math.max(8, Math.min(40, Number(trip.y) || 14)), n = `g${gen}-cr-clean-${i}`;
  const zig = Array.from({ length: 9 }, (_, k) => `${r1(k * 12.5)}% { transform:translateY(${r1((k / 8) * 40 + (k % 2) * 3)}vh) rotate(${k % 2 ? 12 : -5}deg); }`).join(" ");
  return `${slots[i]} { content:""; position:fixed; z-index:-1; pointer-events:none; left:0; top:${y}vh; width:${w}px; height:${h}px;
    background:url("${url}") center/contain no-repeat; opacity:.95;
    animation:${n}-x ${d}s ${delay}s 1 both linear, ${n}-zig ${d}s ${delay}s 1 both ease-in-out; }
@keyframes ${n}-x { 0% { translate:-${w}px 0; opacity:1; } 86% { translate:${CROWD_BOX.width}vw 0; opacity:1; } 100% { translate:${CROWD_BOX.width + 6}vw 0; opacity:0; } }
@keyframes ${n}-zig { ${zig} }`;
}

// ---------- the new-mail dart ----------
// When his inbox count rises, one crowd fish darts in out of the dark at the window's left and slows into the crowd,
// behind the panels like the crowd it joins. trip: { id (a crowd fish), x (vw it stops at), y (vh), delay }.
const DART_S = 2.6;
function dartRule(trip, slots, i, sprites, gen = 0) {
  const id = CROWD.includes(trip.id) ? trip.id : "hatchet", url = sprites && sprites[id]; if (!ok(url)) return "";
  const { w, h } = sizeOf(A.CRITTERS[id].len), d = DART_S, delay = Math.max(-d, Math.min(30, Number(trip.delay) || 0));
  const x = Math.max(8, Math.min(CROWD_BOX.width - 6, Number(trip.x) || 24)), y = Math.max(10, Math.min(80, Number(trip.y) || 40)), n = `g${gen}-cr-dart-${i}`;
  return `${slots[i]} { content:""; position:fixed; z-index:-1; pointer-events:none; left:0; top:${y}vh; width:${w}px; height:${h}px;
    background:url("${url}") center/contain no-repeat; animation:${n} ${d}s ${delay}s 1 both; }
@keyframes ${n} { 0% { translate:-${w}px 0; rotate:4deg; opacity:.95; animation-timing-function:cubic-bezier(.05,.9,.25,1); } 45% { translate:${r1(x)}vw -1.2vh; rotate:-3deg; opacity:.9; animation-timing-function:ease-in-out; } 100% { translate:calc(${r1(x)}vw + 30px) 0; rotate:0deg; opacity:0; } }`;
}

// ---------- the bubble puff ----------
// When his inbox count changes either way, a few bubbles rise from the sand by the list and pop (ruled 2026-11-13,
// in place of the scatter): the crowd itself is untouched. One visitor slot for PUFF_S s: a column from
// the window's top to its bottom, each bubble a background layer that waits off the column, rises, then is gone.
// trip: { x (vw of the column's left edge, inside the crowd's box), delay }.
const PUFF_S = 5, PUFF_W = 70, PUFF = [[10, 0, 12], [9, 8, 34], [13, 15, 20], [8, 23, 46], [11, 30, 8]]; // size px, start %, x px
function puffRule(trip, slots, i, sprites, gen = 0) {
  const url = sprites && sprites.bubble; if (!ok(url)) return "";
  const d = PUFF_S, delay = Math.max(-d, Math.min(30, Number(trip.delay) || 0)), n = `g${gen}-cr-puff-${i}`;
  const x = Math.max(2, Math.min(CROWD_BOX.width - 6, Number(trip.x) || 20)), LIFE = 62, RISE = 34; // % of the run; % of the window
  const at = (j, p) => { const [, a, x0] = PUFF[j], u = (p - a) / LIFE;
    return u < 0 || u > 1 ? "-40px 100%" : `${Math.round(x0 + Math.sin(u * 7 + j) * 5)}px calc(${r1(100 - u * RISE)}% - ${60 + j * 3}px)`; };
  const ps = union([...Array.from({ length: 26 }, (_, k) => k * 4), ...PUFF.flatMap(([, a]) => [a - 0.05, a, a + LIFE, a + LIFE + 0.05])]);
  const stops = ps.map((p) => ({ p, text: `background-position:${PUFF.map((_, j) => at(j, p)).join(", ")};` }));
  return `${slots[i]} { content:""; position:fixed; z-index:-1; pointer-events:none; left:${r1(x)}vw; top:0; width:${PUFF_W}px; height:100vh; opacity:.85;
    background:${PUFF.map(([size]) => `url("${url}") -40px 100% / ${size}px ${size}px no-repeat`).join(", ")}; animation:${n} ${d}s ${delay}s 1 both linear; }
${frames(n, stops)}`;
}

// ---------- the whale ----------
// Inbox zero: a whale's shadow passes slowly across the whole tank, behind the panels and text, faint as a shadow
// through. trip: { y (vh of its top), delay }.
const WHALE_S = 28, WHALE = { w: 520, h: 190 };
function whaleRule(trip, slots, i, sprites, gen = 0) {
  const url = sprites && sprites.whale; if (!ok(url)) return "";
  const { w, h } = WHALE, d = WHALE_S, delay = Math.max(-d, Math.min(30, Number(trip.delay) || 0));
  const y = Math.max(4, Math.min(50, Number(trip.y) || 18)), n = `g${gen}-cr-whale-${i}`;
  return `${slots[i]} { content:""; position:fixed; z-index:-1; pointer-events:none; left:0; top:${y}vh; width:${w}px; height:${h}px;
    background:url("${url}") center/contain no-repeat; animation:${n} ${d}s ${delay}s 1 both linear; }
@keyframes ${n} { 0% { translate:-${w}px 0; opacity:0; } 12% { opacity:.2; } 50% { translate:calc(50vw - ${w / 2}px) 3vh; } 88% { opacity:.2; } 100% { translate:100vw 0; opacity:0; } }`;
}

// ---------- meetups ----------
// At the edge Missive shares with Control Room. kind "message" (a thread agent messaged a lane) or "draft" (a lane
// wrote a draft, for that thread when its reply named one): the lane's fish swims in from Control Room and the thread's
// fish comes from the list to meet it, nose to nose, bubbles rising between them. kind "propose" (a thread agent
// proposed something for him to confirm): the thread's fish brings it to the edge. A draft or a proposal opens a clam
// on the sand below, a pearl inside. Entry: { kind, key (the lane, or null), partner (a fish key, or null), clam,
// side, y, delay }.
const MEET_S = 18, MEET = 14, GAP = 5, DEEP = 56, HAND = 8; // seconds; vw from the shared edge
function slotsFor(trip) {
  if (!trip || trip.kind !== "meet") return 1;
  return (trip.key ? 1 : 0) + (trip.partner ? 1 : 0) + 1;
}
function meetRules(trip, slots, i, sprites, gen = 0) {
  const fromRight = trip.side !== "right", inFace = fromRight ? -1 : 1, d = MEET_S;
  const delay = Math.max(-d, Math.min(30, Number(trip.delay) || 0)), y = Math.max(8, Math.min(80, Number(trip.y) || 36));
  const at = (dist, w) => fromRight ? `calc(${r1(100 - dist)}vw - ${Math.round(w / 2)}px)` : `calc(${r1(dist)}vw - ${Math.round(w / 2)}px)`;
  const edge = (w) => fromRight ? "100vw" : `-${w}px`;
  const box = (slot, url, w, h, extra) => `${slot} { content:""; position:fixed; z-index:-1; pointer-events:none; left:0; top:${y}vh; width:${w}px; height:${h}px;
    background:url("${url}") center/contain no-repeat; ${extra} }`;
  const out = []; let k = i;
  const lane = trip.key ? pictureOf(trip.key) : null, mate = trip.partner ? pictureOf(trip.partner) : null;
  const meetAt = lane ? MEET + GAP / 2 : HAND;
  if (lane && ok(sprites && sprites[lane.id])) { const n = `g${gen}-cr-meet-${k}`, { w, h } = lane;
    out.push(box(slots[k], sprites[lane.id], w, h, `opacity:.94; animation:${n}-x ${d}s ${delay}s 1 both, ${n}-face ${d}s ${delay}s 1 both linear, ${n}-bob ${d}s ${delay}s 1 both ease-in-out;`),
      `@keyframes ${n}-x { 0% { translate:${edge(w)} 0; animation-timing-function:cubic-bezier(.2,.6,.4,1); } 30% { translate:${at(MEET, w)} 0; } 70% { translate:${at(MEET, w)} 0; animation-timing-function:cubic-bezier(.6,0,.8,.4); } 100% { translate:${edge(w)} 0; } }`,
      `@keyframes ${n}-face { 0%, 71% { scale:${inFace} 1; } 73%, 100% { scale:${-inFace} 1; } }`,
      `@keyframes ${n}-bob { 0%, 30% { transform:translateY(0); } 40% { transform:translateY(-0.8vh) rotate(-4deg); } 50% { transform:translateY(0.6vh); } 60% { transform:translateY(-0.6vh) rotate(3deg); } 70%, 100% { transform:translateY(0); } }`);
  }
  if (trip.key) k++;
  if (mate && ok(sprites && sprites[mate.id])) { const n = `g${gen}-cr-meet-${k}`, { w, h } = mate, stop = lane ? MEET + GAP : HAND;
    out.push(box(slots[k], sprites[mate.id], w, h, `animation:${n}-x ${d}s ${delay}s 1 both, ${n}-face ${d}s ${delay}s 1 both linear, ${n}-bob ${d}s ${delay}s 1 both ease-in-out, g${gen}-cr-meet-fade ${d}s ${delay}s 1 both linear;`),
      `@keyframes ${n}-x { 0% { translate:${at(DEEP, w)} 0; animation-timing-function:cubic-bezier(.3,.5,.4,1); } 30% { translate:${at(stop, w)} 0; } 70% { translate:${at(stop, w)} 0; animation-timing-function:cubic-bezier(.6,0,.7,.5); } 100% { translate:${at(DEEP, w)} 0; } }`,
      `@keyframes ${n}-face { 0%, 71% { scale:${-inFace} 1; } 73%, 100% { scale:${inFace} 1; } }`,
      `@keyframes ${n}-bob { 0%, 30% { transform:translateY(0); } 40% { transform:translateY(0.7vh) rotate(4deg); } 50% { transform:translateY(-0.6vh); } 60% { transform:translateY(0.6vh) rotate(-3deg); } 70%, 100% { transform:translateY(0); } }`);
  }
  if (trip.partner) k++;
  out.push(fxRule(trip, slots[k], `g${gen}-cr-meet-${k}`, sprites, at(meetAt, 90), y, d, delay, gen));
  return out.filter(Boolean).join("\n");
}
// The meeting's bubbles (five, staggered, rising from the fish) and, for a draft or a proposal, the clam on the sand:
// shut, then open with its pearl while they meet, then shut. One 90 px column from the top of the window to its bottom.
const FX_W = 90, OFF = "-40px";
function fxRule(trip, slot, n, sprites, x, y, d, delay, gen = 0) {
  const layers = [], paths = [];
  if (ok(sprites && sprites.bubble)) for (let j = 0; j < 5; j++) { const a = 34 + j * 3, b = a + 30, x0 = 30 + j * 8;
    layers.push(`url("${sprites.bubble}") ${OFF} 0 / 12px 12px no-repeat`);
    paths.push({ marks: [a - 0.05, a, (a + b) / 2, b, b + 0.05],
      at: (p) => p < a || p > b ? `${OFF} ${r1(y + 4)}vh` : `${Math.round(x0 + Math.sin((p - a) / 4) * 6)}px ${r1(y + 4 - ((p - a) / 30) * 26)}vh` }); }
  if (trip.clam && ok(sprites && sprites.clamshut) && ok(sprites && sprites.clamopen)) {
    const open = (p) => p >= 42 && p <= 84;
    layers.push(`url("${sprites.clamshut}") ${OFF} 0 / 30px 18px no-repeat`, `url("${sprites.clamopen}") ${OFF} 0 / 30px 18px no-repeat`);
    paths.push({ marks: [41.95, 42, 84, 84.05], at: (p) => `${open(p) ? OFF : "30px"} calc(100% - 12px)` },
      { marks: [41.95, 42, 84, 84.05], at: (p) => `${open(p) ? "30px" : OFF} calc(100% - 12px)` });
  }
  if (!layers.length) return "";
  const ps = union([0, 100, ...paths.flatMap((q) => q.marks), ...Array.from({ length: 11 }, (_, k) => 34 + k * 4)]);
  const stops = ps.map((p) => ({ p, text: `background-position:${paths.map((q) => q.at(p)).join(", ")};` }));
  return `${slot} { content:""; position:fixed; z-index:-1; pointer-events:none; left:0; top:0; width:${FX_W}px; height:100vh; translate:${x} 0;
    background:${layers.join(", ")}; animation:${n}-fx ${d}s ${delay}s 1 both linear, g${gen}-cr-meet-fade ${d}s ${delay}s 1 both linear; }
${frames(`${n}-fx`, stops)}`;
}
const meetFade = (gen = 0) => `@keyframes g${gen}-cr-meet-fade { 0% { opacity:0; } 14% { opacity:.94; } 86% { opacity:.94; } 100% { opacity:0; } }`;

module.exports = { CROWD, STREAMS, CLEAN_S, MEET_S, DART_S, PUFF_S, WHALE_S, isNight, dartRule, puffRule, whaleRule, crowdSize, crowdFish, crowdRule, cleanRule, meetRules, slotsFor, meetFade };
