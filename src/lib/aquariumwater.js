"use strict";
// The Aquarium's water (SPEC "Themes" › Aquarium › Water): the pure rules behind everything that makes the water
// itself move. One current that wanders and now and then surges; light that leans with the Central hour and dims
// under passing cloud; a net of light whose points each wander on their own path (never one sheet sliding); shafts
// that sway and never overlap; bubbles that grow, speed up and wobble as they rise; a vent that breathes; drifting
// specks; and what a fish does to the water around it (wake, bent plants, sand puffs, small fish giving the shark
// room, the betta's gulp of air and its bubble nest). themes/aquarium/water.js holds the moving parts and draws;
// test/aquarium-water.test.js checks these. Nothing here reads a clock or Math.random unless handed one.

{
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
// A steady 0..1 for a whole number (and a seed): the same every run, so a point keeps its own path.
const hash = (n, seed = 0) => { const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s); };

// ---------- the current ----------
// The water's drift at time t (s): cx, cy px/s (|cx| ≤ 6, turning over minutes), and a rare surge: one slow push
// lasting SURGE_S, 60 to 140 s apart. surge is −1..1 (its shape and side), sx the px/s it adds along x.
const SURGE_S = 5, SURGE_SLOT = 100, SURGE_PX = 14;
function surgeAt(t, seed = 0) {
  const k = Math.floor(t / SURGE_SLOT), start = k * SURGE_SLOT + hash(k, seed + 1) * 40, u = (t - start) / SURGE_S;
  if (!(u > 0 && u < 1)) return 0;
  return Math.sin(u * Math.PI) ** 2 * (hash(k, seed + 2) < 0.5 ? -1 : 1);
}
function water(t, seed = 0) {
  const cx = 3.2 * Math.sin(t * 0.021 + 0.7 + seed) + 1.9 * Math.sin(t * 0.0057 + 2.1 + seed) + 0.9 * Math.sin(t * 0.047 + seed);
  const cy = 0.8 * Math.sin(t * 0.017 + 1.3 + seed) + 0.4 * Math.sin(t * 0.039 + seed);
  const surge = surgeAt(t, seed);
  return { cx, cy, surge, sx: surge * SURGE_PX };
}
const STILL = { cx: 0, cy: 0, surge: 0, sx: 0 };   // reduced motion, and the plan limit's quiet water
// How far the current tips a plant (a shear, + = toward +x), on top of its own sway.
const currentLean = (w) => clamp((w.cx / 6) * 0.05 + w.surge * 0.09, -0.14, 0.14);

// ---------- light ----------
// hour: Central, 0..24 · night: 0 (day) .. 1 (deep night), lib/aquarium.js nightLevel. lean: how far a shaft slides
// sideways per px of depth (left before noon, right after) · sun, moon: 0..1 strengths; never both above 0.
function lightOf(hour, night = 0) {
  const n = clamp(night, 0, 1);
  return { lean: clamp((hour - 12) / 6, -1, 1) * 0.24, sun: clamp(1 - n / 0.6, 0, 1), moon: clamp((n - 0.6) / 0.4, 0, 1) * 0.5 };
}
// Passing cloud: 0.55 (dim) .. 1 (clear), slow. It only ever dims.
const cloud = (t) => 0.775 + 0.225 * (0.6 * Math.sin(t * 0.013 + 0.4) + 0.4 * Math.sin(t * 0.031 + 2));
// The shafts of light from the surface at time t in a tank W wide: [{ x (top centre), w (top width), spread (bottom
// width ÷ top width), a (0..1 share of the palette's ray), lean }]. Each keeps to its own lane of the width, at the
// top and at the bottom, so two never overlap and the light on any one spot is never more than one ray (the contrast
// test's model). Day: 3 to 5 by width; night: one pale moonbeam.
const SHAFT_SPREAD = 1.5;
function shafts(t, W, light, cl = 1, seed = 0) {
  if (!(W > 0) || !light) return [];
  const moon = !(light.sun > 0) && light.moon > 0, n = moon ? 1 : W < 500 ? 3 : W < 1000 ? 4 : 5, lane = W / n, out = [];
  if (!moon && !(light.sun > 0)) return out;
  for (let i = 0; i < n; i++) {
    const w = (moon ? Math.min(lane * 0.12, 90) : lane * 0.28) * (0.75 + 0.25 * hash(i, seed + 3));
    const room = Math.max(0, lane / 2 - (w * SHAFT_SPREAD) / 2 - 2);
    const sway = room * 0.85 * Math.sin(t * (0.05 + 0.03 * hash(i, seed + 4)) + hash(i, seed + 5) * TAU);
    const fade = 0.55 + 0.45 * Math.sin(t * (0.07 + 0.05 * hash(i, seed + 6)) + hash(i, seed + 7) * TAU);
    out.push({ x: (i + 0.5) * lane + sway, w, spread: SHAFT_SPREAD, lean: light.lean,
      a: clamp((0.6 + 0.4 * hash(i, seed + 8)) * fade * clamp(cl, 0, 1) * (moon ? light.moon : light.sun), 0, 1) });
  }
  return out;
}

// ---------- the net of light ----------
// n points on a size × size tile that wraps, at time t. EACH wanders on its own path: its own drift heading and pace,
// and its own loop (size, two speeds, two phases), so the lines of the net between them move apart, together and
// across each other at different times (ruled 2026-11-13 6:19 PM CST: never one sheet). → [[x, y], …] in 0..size.
function netPoints(t, seed = 0, n = 12, size = 128) {
  const out = [], wrap = (v) => ((v % size) + size) % size;
  for (let i = 0; i < n; i++) {
    const h = (k) => hash(i * 16 + k, seed);
    const ang = h(3) * TAU, pace = 1.5 + 2.5 * h(4), amp = 8 + 14 * h(5);
    out.push([wrap(h(1) * size + Math.cos(ang) * pace * t + amp * Math.sin(t * (0.25 + 0.5 * h(6)) + h(7) * TAU)),
      wrap(h(2) * size + Math.sin(ang) * pace * t + amp * 0.8 * Math.cos(t * (0.18 + 0.4 * h(8)) + h(9) * TAU))]);
  }
  return out;
}
// The net those points make: bright along the lines halfway between neighbours (cellular noise, F2 − F1, as
// draw.js causticTile), written as 0..255 into out (size × size bytes; the caller colors and scales it).
function netAlpha(pts, size, out, soft = 6) {
  const half = size / 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let d1 = 1e9, d2 = 1e9;
    for (let i = 0; i < pts.length; i++) {
      let dx = Math.abs(x - pts[i][0]), dy = Math.abs(y - pts[i][1]);
      if (dx > half) dx = size - dx;
      if (dy > half) dy = size - dy;
      const d = dx * dx + dy * dy;
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    const e = Math.sqrt(d2) - Math.sqrt(d1);
    out[y * size + x] = e >= soft ? 0 : (1 - e / soft) ** 2.2 * 255;
  }
  return out;
}

// ---------- bubbles ----------
// One step of a rising bubble q { x, y, r, v, w } (px, px/s, w: its wobble phase): it grows up to GROW over a climb
// of q.span px (default 600), rises faster as it grows, wobbles wider the bigger it is, leans with the current and
// with any push a fish gave it (q.px, q.py: fading). → true once it reaches the surface (the top edge): it pops.
const GROW = 0.15, PUSH_FADE = 0.6;
function bubbleStep(q, dt, w, t) {
  const r0 = q.r0 || (q.r0 = q.r), cur = w || STILL;
  const v = q.v * (1 + 1.5 * (q.r / r0 - 1));
  q.r = Math.min(r0 * (1 + GROW), q.r + r0 * GROW * (v * dt) / (q.span || 600));
  const fade = Math.exp(-dt / PUSH_FADE);
  q.px = (q.px || 0) * fade; q.py = (q.py || 0) * fade;
  q.x += (Math.sin(t * 2.4 + q.w) * (3 + q.r * 2.2) + (cur.cx + cur.sx) * 0.9 + q.px) * dt;
  q.y += (q.py - v) * dt;
  return q.y - q.r <= 0;
}
// The vent in the sand breathes: VENT_ON s of a thin column, then a pause, every VENT_EVERY s.
const VENT_EVERY = 11, VENT_ON = 6.5;
const ventOn = (t) => ((t % VENT_EVERY) + VENT_EVERY) % VENT_EVERY < VENT_ON;
// When it lets the next bubble go after one at t: 0.25 to 0.6 s on within a breath, else as the next breath starts.
function ventNext(t, rnd = Math.random) {
  const n = t + 0.25 + rnd() * 0.35;
  return ventOn(n) ? n : (Math.floor(n / VENT_EVERY) + 1) * VENT_EVERY + rnd() * 0.3;
}
// Where it is: 62% across (the phone: the middle), moved clear of anything standing on the sand (avoid: x's).
function ventSpot(W, phone = false, avoid = []) {
  let x = W * (phone ? 0.5 : 0.62);
  for (let i = 0; i < 4; i++) { const hit = avoid.find((a) => Number.isFinite(a) && Math.abs(a - x) < 34); if (hit == null) break; x = hit + 40; }
  return clamp(x, 16, Math.max(17, W - 16));
}

// ---------- specks ----------
// The "snow" in real water. z: how near (0.4..1; nearer ones are carried further). box: { W, floorY }.
function specks(n, box, rnd = Math.random) {
  return Array.from({ length: n }, () => ({ x: rnd() * box.W, y: rnd() * box.floorY, z: 0.4 + rnd() * 0.6, px: 0, py: 0 }));
}
// Carried by the current, sinking a little, pushed by a wake (px, py: fading); wraps at every edge.
function speckStep(s, dt, w, box) {
  const cur = w || STILL, fade = Math.exp(-dt / PUSH_FADE);
  s.px = (s.px || 0) * fade; s.py = (s.py || 0) * fade;
  s.x += ((cur.cx + cur.sx) * s.z + s.px) * dt; s.y += ((cur.cy + 1.2) * s.z + s.py) * dt;
  const m = 4, W = box.W + m * 2, H = box.floorY + m;
  if (s.x < -m) s.x += W; else if (s.x > box.W + m) s.x -= W;
  if (s.y < -m) s.y += H; else if (s.y > box.floorY) s.y -= H;
  return s;
}

// ---------- fish move the water ----------
// A fish going well over its cruising pace drags water along. f: { x, y, vx, vy, len, cruise, wide (the manta) }.
// → null, or { x, y (just behind its middle), ux, uy (its heading), reach (px), force (px/s at the centre) }.
const WAKE_OVER = 1.3;
function wakeOf(f) {
  const sp = Math.hypot(f.vx, f.vy);
  if (!(sp > 0) || sp < (f.cruise || 0) * WAKE_OVER) return null;
  const ux = f.vx / sp, uy = f.vy / sp;
  return { x: f.x - ux * f.len * 0.3, y: f.y - uy * f.len * 0.3, ux, uy, reach: f.len * 1.5 * (f.wide ? 1.6 : 1), force: Math.min(40, sp * 0.5) };
}
// A finger, or the mouse with its button held, swiping through bare water (ruled 7:04 PM CST 2026-11-14 "swiping
// finger around in water causes little ripples"): one stir every RIPPLE_GAP px of travel (`ring`: the name is from
// the rings it once drew; none is drawn now, see eddies), and a short-lived wake shaped like a fast fish's that pushes
// the specks and bubbles near it. last: { x, y, at } where the previous stir was; now in seconds.
// → { ring, speed (px/s since the last stir), wake | null, last }.
const RIPPLE_GAP = 24, RIPPLE_REACH = 70, RIPPLE_WAKE_S = 0.4;
function swipeStep(last, x, y, now) {
  if (!last || ![x, y, now].every(Number.isFinite)) return { ring: false, wake: null, last: last || null };
  const dx = x - last.x, dy = y - last.y, d = Math.hypot(dx, dy);
  if (!(d >= RIPPLE_GAP)) return { ring: false, wake: null, last };
  const sp = d / Math.max(now - last.at, 0.016);
  return { ring: true, speed: sp, wake: { x, y, ux: dx / d, uy: dy / d, reach: RIPPLE_REACH, force: Math.min(60, sp * 0.25), born: now }, last: { x, y, at: now } };
}
// A fish the user is pulling, or has flung, shoves far more water than the user's fingertip (Round 15, ruled 9:21 PM CST
// 2026-11-14 "disturb more of the water around them"): the wake of one ring of its travel, wider with its body and
// harder with its speed. wk: swipeStep's wake · speed px/s · len: its drawn length.
const CHURN_FORCE = 140;
function churnWake(wk, speed, len) {
  return { ...wk, reach: RIPPLE_REACH + Math.max(0, Number.isFinite(len) ? len : 0), force: Math.min(CHURN_FORCE, Math.max(0, Number.isFinite(speed) ? speed : 0) * 0.3) };
}
// What that wake does to something at x, y: carried along the fish's heading and a little aside, falling off to
// nothing at its reach. → { x, y } px/s, or null out of reach.
function wakePush(wk, x, y) {
  const dx = x - wk.x, dy = y - wk.y, d = Math.hypot(dx, dy);
  if (d >= wk.reach) return null;
  const k = (1 - d / wk.reach) ** 2 * wk.force, ox = d > 0.5 ? dx / d : 0, oy = d > 0.5 ? dy / d : 0;
  return { x: (wk.ux * 0.6 + ox * 0.4) * k, y: (wk.uy * 0.6 + oy * 0.4) * k };
}
// Adds every wake's push to a speck or a bubble (its px, py), never past the strongest wake's own force.
function pushed(p, wakes) {
  for (const wk of wakes) { const k = wakePush(wk, p.x, p.y); if (!k) continue;
    if (Math.abs(k.x) > Math.abs(p.px || 0)) p.px = k.x;
    if (Math.abs(k.y) > Math.abs(p.py || 0)) p.py = k.y; }
  return p;
}
// ---------- eddies ----------
// What fast water really does behind a finger or a pulled fish (ruled 10:13 PM CST 2026-11-14: the rings were
// "just animated circles … anything more natural"): no rings (those belong to the surface). It sheds eddies, one off
// each side in turn, spinning opposite ways, so the water between them follows the body and the water outside curls
// back; they trail after it, widen, and die in EDDY_S. Nothing of an eddy is drawn: it is seen only in what it
// carries round (specks, bubbles, sand, night plankton, and the motes the stir knocks loose).
// wk: swipeStep's wake · speed px/s · len: the fish's drawn length (0: a fingertip) · side: ±1.
// → { x, y, vx, vy (carried along, slowing), r (core, px), spin ±1, force (px/s at the core's edge), age }.
const EDDY_S = 1.6, EDDY_FORCE = 160, EDDY_REACH = 3, EDDY_MIN_V = 120;
function eddyOf(wk, speed, len, side) {
  const L = Math.max(0, Number.isFinite(len) ? len : 0), sp = Math.max(0, Number.isFinite(speed) ? speed : 0), s = side < 0 ? -1 : 1;
  const r = 9 + L * 0.25, off = r * 0.9, carry = Math.min(220, sp * 0.25);
  return { x: wk.x - wk.ux * L * 0.4 - wk.uy * off * s, y: wk.y - wk.uy * L * 0.4 + wk.ux * off * s, vx: wk.ux * carry, vy: wk.uy * carry,
    r, spin: s, force: Math.min(EDDY_FORCE, sp * (L ? 0.18 : 0.12)), age: 0 };
}
// → true once it has died.
function eddyStep(e, dt) {
  const drag = Math.exp(-3 * dt);
  e.age += dt; e.x += e.vx * dt; e.y += e.vy * dt; e.vx *= drag; e.vy *= drag; e.r += 4 * dt;
  return e.age >= EDDY_S;
}
// The water's speed at x, y round one eddy: turning with it, fastest at the core's edge, nothing past EDDY_REACH × r.
function eddyPush(e, x, y) {
  const dx = x - e.x, dy = y - e.y, d = Math.hypot(dx, dy);
  if (!(d > 0.5) || d >= e.r * EDDY_REACH) return null;
  const k = e.force * Math.max(0, 1 - e.age / EDDY_S) * (d < e.r ? d / e.r : e.r / d) * e.spin;
  return { x: (-dy / d) * k, y: (dx / d) * k };
}
// Carries a speck, a bubble or a grain round every eddy near it for dt. p.sw: how fast it was carried (the plankton
// flares by it).
function swirl(p, eddies, dt) {
  let vx = 0, vy = 0;
  for (const e of eddies) { const k = eddyPush(e, p.x, p.y); if (k) { vx += k.x; vy += k.y; } }
  p.x += vx * dt; p.y += vy * dt; p.sw = Math.hypot(vx, vy);
  return p;
}
// A mote: a fleck the stir knocks loose, living MOTE_S[0]..[1] s, drawn as a short streak along its way so the curl
// of the water shows. It rides the eddies, the wakes and the current, easing to the water's speed.
const MOTE_S = [0.9, 1.8];
function mote(x, y, vx, vy, rnd = Math.random) { return { x, y, vx, vy, age: 0, life: MOTE_S[0] + rnd() * (MOTE_S[1] - MOTE_S[0]) }; }
function moteStep(m, dt, eddies, wakes, w) {
  const cur = w || STILL;
  let vx = cur.cx + cur.sx, vy = cur.cy;
  for (const e of eddies) { const k = eddyPush(e, m.x, m.y); if (k) { vx += k.x; vy += k.y; } }
  for (const wk of wakes) { const k = wakePush(wk, m.x, m.y); if (k) { vx += k.x; vy += k.y; } }
  const a = Math.min(1, dt * 8);
  m.vx += (vx - m.vx) * a; m.vy += (vy - m.vy) * a; m.x += m.vx * dt; m.y += m.vy * dt; m.age += dt;
  return m.age >= m.life;
}
// How far the fish passing a plant bend it the way they go (a shear, + = toward +x). x: its root, top and base: its
// span in y. fishes: [{ x, y, vx, len, wide, beat (the manta's wing, −1..1) }].
const BEND_MAX = 0.22;
function plantBend(x, top, base, fishes) {
  let b = 0;
  for (const f of fishes) {
    if (f.y < top - 10 || f.y > base + 10) continue;
    const reach = f.len * (f.wide ? 1.6 : 0.9) + 20, d = Math.abs(f.x - x);
    if (d >= reach) continue;
    b += clamp(f.vx / 60, -1, 1) * (1 - d / reach) ** 2 * 0.16 * (f.wide ? 0.7 + 0.3 * (f.beat || 0) : 1);
  }
  return clamp(b, -BEND_MAX, BEND_MAX);
}
// A puff of sand: n grains thrown up from x, y, each { x, y, vx, vy, age }. They rise, slow, sink and are gone at PUFF_S.
const PUFF_S = 0.8;
function sandPuff(x, y, rnd = Math.random, n = 8) {
  return Array.from({ length: n }, () => ({ x: x + (rnd() - 0.5) * 8, y, vx: (rnd() - 0.5) * 28, vy: -(6 + rnd() * 16), age: 0, r: 0.7 + rnd() * 0.8 }));
}
function grainStep(q, dt, w) {
  const cur = w || STILL;
  q.age += dt; q.vy += 30 * dt; q.vx *= Math.exp(-dt * 2.5);
  q.x += (q.vx + (cur.cx + cur.sx) * 0.5) * dt; q.y += q.vy * dt;
  return q.age >= PUFF_S;
}

// ---------- the shark ----------
// Who gives the shark room: the darters and the plain swimmers (personality: lib/aquarium.js personalityOf), if
// smaller than it. With the shark within FLEE_PX and the fish ahead of its middle, a quick step aside: on along the
// shark's heading a little and well above or below its line (the side the fish is already on; the other if the roam
// box leaves no room there). at: { x, y, len } · shark: { x, y, face (±1), len } · box: { W, floorY }. Else null.
const FLEE_PX = 110;
const flees = (personality) => personality === "dart" || personality == null;
function fleePoint(at, shark, box) {
  if (!at || !shark || !(at.len < shark.len)) return null;
  const dx = at.x - shark.x, dy = at.y - shark.y, face = shark.face < 0 ? -1 : 1;
  if (Math.hypot(dx, dy) >= FLEE_PX || dx * face <= 0) return null;
  const L = at.len, lo = L * 0.6 + 6, hi = Math.max(lo + 1, box.W - L * 0.6 - 6), top = 58, bot = Math.max(top + 1, box.floorY - 28);
  const aside = (s) => clamp(shark.y + s * 95, top, bot), side = dy >= 0 ? 1 : -1;
  let y = aside(side);
  if (Math.abs(y - shark.y) < 50 && Math.abs(aside(-side) - shark.y) > Math.abs(y - shark.y)) y = aside(-side);
  return { x: clamp(at.x + face * 30, lo, hi), y };
}

// ---------- the betta ----------
// A betta breathes air: every 40 to 90 s while it works it goes up for a gulp, and it keeps a raft of small bubbles
// (its nest) in the top corner on its side. gulpNext: when the next gulp is due after one at t.
const gulpNext = (t, rnd = Math.random) => t + 40 + rnd() * 50;
const GULP_Y = 12;   // how close to the top edge it comes
const gulpSpot = (x, W, len) => ({ x: clamp(x, len, Math.max(len + 1, W - len)), y: GULP_Y });
// The nest's size: + 2 a gulp up to NEST_MAX while it works; one lost every NEST_THIN_S once it stops.
const NEST_MAX = 14, NEST_THIN_S = 20;
function nestAfter(n, { gulp = false, working = false, dt = 0 } = {}) {
  let v = Number.isFinite(n) ? n : 0;
  if (gulp && working) v = Math.floor(v) + 2;
  if (!working) v -= dt / NEST_THIN_S;
  return clamp(v, 0, NEST_MAX);
}
// Where the raft floats (side: −1 left, 1 right) and its bubbles, the same every time for a count: [{ x, y, r }].
const nestSpot = (W, side) => ({ x: side < 0 ? 30 : W - 30, y: 7 });
function nestBubbles(n, at, seed = 0) {
  const out = [];
  for (let i = 0; i < Math.floor(n); i++) { const row = Math.floor(i / 5), col = i % 5;
    out.push({ x: at.x + (col - 2) * 4.6 + (row % 2) * 2.3 + (hash(i, seed + 9) - 0.5) * 1.6, y: at.y + row * 3.8, r: 1.5 + hash(i, seed + 10) * 0.9 }); }
  return out;
}

// ---------- night plankton ----------
// Real dinoflagellates flash blue-green only where the water is stirred: a glittering trail behind a swimmer, sparks
// along a bubble column, a sparkle where rain lands. Strength from lib/aquarium.js nightLevel (0 day .. 1 deep night):
// none before about 7:30 PM, full from about 10 PM to 4 AM, gone by about 6 AM.
const glowK = (level) => (Number.isFinite(level) ? clamp((level - 0.35) / 0.45, 0, 1) : 0);
// A speck's own flash at time t: once every 15 to 35 s (its own period and phase), up in 0.15 s, out over 1.2 s. → 0..1
const TW_UP = 0.15, TW_FADE = 1.2;
function twinkle(i, t, seed = 0) {
  const p = 15 + 20 * hash(i, seed + 11), u = (((t + hash(i, seed + 12) * p) % p) + p) % p;
  if (u < TW_UP) return u / TW_UP;
  return u < TW_UP + TW_FADE ? (1 - (u - TW_UP) / TW_FADE) ** 2 : 0;
}
// Sparks a second shed behind a fish going v px/s (cruise: its own pace): none under SHED_MIN, rising to SHED_MAX at
// twice its cruise; the manta's wide wings × 1.6.
const SHED_MIN = 6, SHED_MAX = 8;
function shedRate(v, cruise, wide = false) {
  if (!(v >= SHED_MIN)) return 0;
  const k = clamp((v - SHED_MIN) / Math.max(1, 2 * (cruise || 0) - SHED_MIN), 0, 1);
  return SHED_MAX * k * (wide ? 1.6 : 1);
}
// One spark { x, y, age, life, lum }: born at x, y, lives 0.8 to 1.6 s.
const spark = (x, y, rnd = Math.random) => ({ x, y, age: 0, life: 0.8 + rnd() * 0.8, lum: 0 });
// One step: carried by the current at 0.6, sinking 2 px/s; lum rises over 0.1 s, then falls as (1 − age/life)².
// → true once it is dead.
function sparkStep(q, dt, w) {
  const cur = w || STILL;
  q.age += dt;
  q.x += (cur.cx + cur.sx) * 0.6 * dt; q.y += (cur.cy * 0.6 + 2) * dt;
  q.lum = q.age >= q.life ? 0 : Math.min(1, q.age / 0.1) * (1 - q.age / q.life) ** 2;
  return q.age >= q.life;
}

const api = { hash, SURGE_PX, water, STILL, currentLean, lightOf, cloud, shafts, netPoints, netAlpha,
  GROW, bubbleStep, VENT_EVERY, ventOn, ventNext, ventSpot, specks, speckStep, wakeOf, wakePush, pushed, RIPPLE_GAP, RIPPLE_REACH, RIPPLE_WAKE_S, swipeStep, CHURN_FORCE, churnWake, EDDY_S, EDDY_FORCE, EDDY_REACH, EDDY_MIN_V, eddyOf, eddyStep, eddyPush, swirl, MOTE_S, mote, moteStep,
  BEND_MAX, plantBend, PUFF_S, sandPuff, grainStep, flees, fleePoint, gulpNext, GULP_Y, gulpSpot, NEST_MAX, NEST_THIN_S, nestAfter, nestSpot, nestBubbles,
  glowK, TW_UP, TW_FADE, twinkle, SHED_MAX, shedRate, spark, sparkStep };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRWater = api;
}
