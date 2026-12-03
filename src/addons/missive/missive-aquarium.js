"use strict";
// Orchestrates the one tank. Only launch(), wired to the user's button, starts or quits anything. The timer merely
// updates a 0600 stylesheet for an already-running holder and reads two window rectangles: through CoreGraphics every
// TICK_MS (the only read that says both are on this desktop, and Missive's rectangle), and between those reads
// Control Room's own from Electron (ownBounds).
// A fish leaves Control Room only while the holder lives and both windows share an edge (MA.sideOf): otherwise a trip
// would hide it from Control Room with nowhere to swim. A trip starts in Control Room: its fish swims to the edge at its
// own pace, the renderer says gone(key) when it is past it, and only then does Missive's copy swim in (no word in OUT_S:
// the trip is called off). The sheet is written only when what it draws changes, and every animation in it is named for the thing it
// moves with its delay frozen at that thing's first write (SPEC item 7 "Stable names"), so a rewrite restarts only
// what changed: a running fish or the crowd is never replayed from a stale clock.
// Missive's scenes (lib-scenes.js): the inbox crowd follows his inbox count (inbox()); when it changes a few
// bubbles rise by the list; when it drops the cleaner swims; when it rises a fish darts in; when it reaches zero a whale's shadow passes; a meetup runs when a lane writes a draft (draft()), a thread agent messages a lane (peer()), or a thread
// agent leaves a proposal in the proposals folder (proposals; null = none: only the file's name and its `thread` field
// are read). Thread agents come from a registry the desk add-on reads (registry, threadState, deskKey; null = none). Counts, keys and
// thread ids only: never a message, a draft or a proposal's words.
const fs = require("fs");
const path = require("path");
const { execFile, spawn } = require("child_process");
const Bounds = require("./lib-bounds");
const MA = require("./lib-aquarium");
const MS = require("./lib-scenes");
const A = require("../../lib/aquarium");
const WX = require("../../lib/aquariumweather");

// The longest Control Room's fish may take to swim out. Past it the trip is called off and the fish stays home: Missive's
// copy never enters while Control Room still draws the fish (that was two copies of one fish, then Control Room's
// vanished at the edge: ruled 2026-11-13; a 20 px/s fish needs over 45 s to cross a wide window).
const OUT_S = 120;
const TICK_MS = 3000;
const SPRITE_MAX = 500000, FLOOR_MAX = 1200000;
const MEET_WAIT_MS = 90 * 1000, MEETS_MAX = 3;   // a meetup that finds no room in 90 s is dropped
const CLEAN_GAP_MS = 30 * 1000;
const PUFF_GAP_MS = 8 * 1000;
const DART_GAP_MS = 8 * 1000, WHALE_WAIT_MS = 60 * 1000, WHALE_GAP_MS = 10 * 60 * 1000;
const PROPOSAL_MAX = 64 * 1024;
// His cursor in Missive (ruled 2026-11-10): read every CHASE_MS (the screen point only, never the page);
// a move of CHASE_PX counts as his cursor being live (for CHASE_LIVE_MS), and with no fish visiting sends one over (at
// most every CHASE_GAP_MS). A visiting fish is re-steered at a live cursor at most every RESTEER_MS, and only when it
// is not chasing yet or the cursor is RESTEER_PX from where its path already heads (each re-steer is a new animation).
// ONE tank (ruled 2026-11-13): the fish following his pointer in Control Room is the one that crosses
// (follow(): the renderer names it as the pointer leaves; good for FOLLOW_MS, no CHASE_GAP_MS wait), and it keeps
// following in Missive about a second or two behind (500 ms reads, 1.5 s re-steers; 1 s and 3 s before).
const CHASE_MS = 500, CHASE_PX = 12, CHASE_LIVE_MS = 6000, CHASE_GAP_MS = 20 * 1000, RESTEER_MS = 1500, RESTEER_PX = 40, FOLLOW_MS = 2500;
const SEEN_L = 2;      // Control Room gets the path's samples within this many body lengths of its window
// The holder applies a new sheet about this long after it is written (its 100 ms poll plus the pipe): every frozen
// delay starts that much further along.
const APPLY_LEAD_S = 0.1;
// A layout change during a visit (round 1c, slice 3; SPEC item 7 "When the windows move"): acted on once the layout
// has been still STILL_MS (a drag passes through many layouts). A sunk fish grows back out in Control Room HOME_WAIT_MS
// after its dot is gone; Control Room is told of that return for RETURN_MS.
const STILL_MS = 700, HOME_WAIT_MS = 1200, RETURN_MS = 6000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const QUIT_WAIT_MS = 10000, QUIT_POLL_MS = 200;   // launch(): how long the old Missive gets to quit, and how often we look

// Whether a pid runs (EPERM = it runs as someone else): the holder's helper and a registry thread's pid.
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return !!e && e.code === "EPERM"; }
}

function createMissiveAquarium({ dir, electron, helper, agents = () => [], registry = null, threadState = null, deskKey = null, inbox = () => null, proposals = null, weather = () => null,
  onChange = () => {}, cursor = () => null, ownBounds = () => null, displays = () => null, run, spawnImpl = spawn, now = () => Date.now(), random = Math.random, platform = process.platform, alive = pidAlive,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const sheetFile = path.join(dir, "missive-aquarium.css"), spriteFile = path.join(dir, "missive-aquarium-sprites.json");
  const pidFile = path.join(dir, "missive-aquarium.pid");
  const exec = run || ((file, args, cb) => execFile(file, args, { timeout: 2500, maxBuffer: 1 << 20 }, cb));
  let osBounds = null;
  let sprites = {}, bounds = null, trips = new Map(), effects = new Map(), seenThreads = new Set(), timer = null, busy = false;
  let chaser = null, lastCursor = null, lastLaunch = -Infinity, lastFollow = null;
  let holder = 0, lastSig = null, meets = [], lastCount = null, lastClean = -Infinity, seenProposals = null;
  let layoutSig = null, layoutAt = -Infinity, pauseAt = -Infinity, returns = new Map();
  // The layout as a trip cares about it: the doorway and both rectangles ("none": no doorway).
  const sigOf = (b) => { const d = MA.doorway(b); if (!d) return "none"; const m = b.missive, c = b.controlRoom;
    return d.side + "," + [d.top, d.floor, d.gap, m.x, m.y, m.width, m.height, c.x, c.y, c.width, c.height].map(Math.round).join(","); };
  let crowdGen = null, crowdAt = 0, lastPuff = -Infinity, lastDart = -Infinity, whaleWant = -Infinity, lastWhale = -Infinity;
  function atomic(file, text, mode = 0o600) { const tmp = file + ".tmp"; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(tmp, text, { mode }); fs.renameSync(tmp, file); fs.chmodSync(file, mode); }
  function setSprites(value) { if (!value || typeof value !== "object") return false; const clean = {};
    for (const [k, v] of Object.entries(value)) if (/^[a-z]+$/.test(k) && typeof v === "string" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < (k === "floor" ? FLOOR_MAX : SPRITE_MAX)) clean[k] = v;
    if (!Object.keys(clean).length) return false; sprites = clean; atomic(spriteFile, JSON.stringify(clean)); write(true); return true; }
  // The holder's pid: its own file, else (a holder started before it wrote one) found once by pgrep at start.
  function holderUp() {
    if (!holder) { try { holder = Number(fs.readFileSync(pidFile, "utf8").trim()) || 0; } catch {} }
    if (holder && !alive(holder)) holder = 0;
    return holder > 0;
  }
  function findHolder() { if (platform !== "darwin" || holderUp()) return;
    exec("/usr/bin/pgrep", ["-f", "missive-pipe.mjs"], (err, out) => { const pid = err ? 0 : Number(String(out || "").trim().split(/\s+/)[0]) || 0; if (pid) holder = pid; }); }
  // What Missive draws now. gen: the trip's own animation name part (when it entered; a re-steer enters again);
  // delay: frozen by write() the first time that gen is written, the live figure before then.
  function active() { const t = now(); return [...trips.values()].filter((x) => x.entered && x.ends > t)
    .map((x) => ({ ...x, gen: x.entered.toString(36), delay: x.delayFor === x.entered ? x.delay0 : (x.entered - t) / 1000 })); }
  // Slots: each trip keeps its own pseudo-element(s) from creation to its end (v.slot), so one trip ending never moves
  // another to a different element mid-swim. A single takes the highest free slot, a meetup the lowest free block.
  function slotFor(need = 1) { const taken = new Set();
    for (const v of trips.values()) if (Number.isInteger(v.slot)) for (let k = 0; k < MS.slotsFor(v); k++) taken.add(v.slot + k);
    if (need === 1) { for (let i = MA.MAX_FISH - 1; i >= 0; i--) if (!taken.has(i)) return i; return -1; }
    for (let i = 0; i + need <= MA.MAX_FISH; i++) { let free = true; for (let k = 0; k < need; k++) if (taken.has(i + k)) free = false; if (free) return i; }
    return -1; }
  // A plain trip's swim is simulated when Missive's copy enters (MA.simulateTrip), from where Control Room's copy is
  // (from: { x, fromBottom, vx, vy, faceA, near } as its nose reaches the edge: x in Control Room's px, fromBottom its
  // DRAWN height above the window's bottom, faceA its drawn turn, near: its chat is open; none for a
  // fish only Missive draws). The path is in Missive's px; v.ox, v.oy turn it into Control Room's (x + ox, its layer's
  // height + oy + y), where Control Room's copy plays it too (trip()). Both windows' bottoms carry the sand.
  // at: where()'s { x, y, vx, vy, near, flip, t } in Missive's px, where a re-steered trip is now: the new path goes on
  // from its drawn turn and its bob clock, so nothing snaps. A cursor that moved in the last CHASE_LIVE_MS is chased
  // (v.aim: the point this path chases, else null).
  function enter(v, t, from = null, at = null) { v.entered = t;
    if (!v.kind && v.b) { const m = v.b.missive, c = v.b.controlRoom, bottom = c.y + c.height, s = at || from;
      const y0 = at ? at.y : from ? bottom - from.fromBottom - m.y : (v.y / 100) * m.height;
      const x0 = at ? at.x : from && Number.isFinite(from.x) ? from.x + c.x - m.x : NaN;
      v.ox = m.x - c.x; v.oy = m.y - bottom; v.wire = null;
      const d = MA.doorway(v.b);   // the height it may cross at, in Missive's px
      const chase = lastCursor && t - lastCursor.at < CHASE_LIVE_MS ? lastCursor : null;
      v.path = MA.simulateTrip({ key: v.key, side: v.side, width: m.width, height: m.height, x0, y0, vx0: s ? s.vx : NaN, vy0: s ? s.vy : NaN,
        faceA0: at ? at.flip : from && Number.isFinite(from.faceA) ? from.faceA : NaN, t0: at ? at.t : 0,
        gap: d ? d.gap : v.side === "left" ? c.x - (m.x + m.width) : m.x - (c.x + c.width), door: d ? { top: d.top - m.y, bottom: d.floor - m.y } : null,
        near: !!(s && s.near), chase, random });
      v.aim = chase ? { x: chase.x, y: chase.y } : null;
      v.duration = v.path.duration; }
    v.ends = t + (v.duration + 2) * 1000; }
  const count = () => { const c = inbox(); return Number.isInteger(c) && c >= 0 ? c : null; };
  // Lane C's thread-session registry (read only): { enabled, threads: { desk | <uuid>: { state, pid?, … } } }.
  function readRegistry() { if (!registry || typeof threadState !== "function") return null; let raw; try { raw = JSON.parse(fs.readFileSync(registry, "utf8")); } catch { return null; }
    return raw && raw.enabled === true && raw.threads && typeof raw.threads === "object" && !Array.isArray(raw.threads) ? raw.threads : null; }
  function registryAgents() { const threads = readRegistry(); if (!threads) return [];
    const out = []; for (const [id, s] of Object.entries(threads)) { if (threadState(s, now(), alive) !== "working") continue;
      if (deskKey && id === deskKey) { out.push({ key: "Desk", look: "working", running: true, missiveOnly: true }); continue; }
      if (!UUID.test(id)) continue;
      out.push({ key: "thread:" + id, look: "working", running: true, missiveOnly: true }); if (!seenThreads.has(id)) effects.set(id, { id, kind: "hatch", until: now() + 2600 }); seenThreads.add(id); }
    return out; }
  // Writes the sheet when its trips, effects, crowd or sprites changed (force: the sprites just did). Delays are
  // frozen here, once per thing: a trip's when its entry is first written, the crowd's when its size or night changes.
  // ⚠ Never recompute one for a name already in Missive: the same name with a newer delay made fish jump ahead.
  function write(force = false) { const t = now(); for (const [id, e] of effects) if (e.until <= t) effects.delete(id);
    const crowd = MS.crowdSize(count()), night = MS.isNight(t);
    let dim = 1; try { dim = WX.dimOf(weather()); } catch {}   // the user's cloud dims the shafts, in quarters (SPEC Themes › Weather)
    const sig = [...trips.values()].filter((v) => v.entered).map((v) => v.key + "@" + v.entered).join(",") + "|"
      + [...effects.values()].map((e) => e.id + "@" + e.until).join(",") + "|" + crowd + "|" + night + "|" + dim;
    if (!force && sig === lastSig) return;
    for (const v of trips.values()) if (v.entered && v.delayFor !== v.entered) { v.delay0 = (v.entered - t) / 1000 - APPLY_LEAD_S; v.delayFor = v.entered; }
    const cg = crowd === null ? null : "c" + crowd + (night ? "n" : "d");
    if (cg !== crowdGen) { crowdGen = cg; crowdAt = t + APPLY_LEAD_S * 1000; }
    const text = MA.css({ trips: active(), sprites, rows: [...effects.values()], crowd, night, dim, now: crowdAt, crowdGen: cg });
    // A disk error here runs inside the 3 s timer: log it, never throw out of main.
    if (MA.safeCss(text)) { try { atomic(sheetFile, text); lastSig = sig; } catch (e) { console.error("aquarium sheet:", e.message); } } }
  // A meetup waits here until both windows share an edge and its slots are free (and its lane's fish is home).
  function meet(spec) { const t = now(); meets = meets.filter((m) => t - m.at < MEET_WAIT_MS);
    const lane = spec.lane && A.speciesFor(spec.lane).id !== "crab" ? spec.lane : null;   // the crab keeps to the sand
    const m = { kind: spec.kind, lane, partner: spec.partner || null, clam: !!spec.clam, at: t };
    if (!m.lane && !m.partner) return false;
    if (meets.some((x) => x.kind === m.kind && x.lane === m.lane && x.partner === m.partner) || meets.length >= MEETS_MAX) return false;
    meets.push(m); return true; }
  function startMeets(t) {
    meets = meets.filter((m) => t - m.at < MEET_WAIT_MS);
    for (const m of [...meets]) { const entry = { kind: "meet", key: m.lane, partner: m.partner, clam: m.clam };
      const slot = slotFor(MS.slotsFor(entry)); if (slot < 0 || (m.lane && trips.has(m.lane))) continue;
      const plan = MA.planTrip(bounds, m.lane || m.partner, random); if (!plan) continue;
      const id = m.lane || `meet:${t}:${meets.indexOf(m)}`;
      trips.set(id, { ...entry, side: plan.side, y: plan.y, duration: MS.MEET_S, started: t, entered: 0, ends: Infinity, cr: !!m.lane, slot });
      if (!m.lane) enter(trips.get(id), t);    // nothing in Control Room to swim out first
      meets.splice(meets.indexOf(m), 1); return true; }
    return false; }
  // A new proposal file (not one there when Control Room started): its thread's fish brings it to the edge.
  function readProposals() { if (!proposals) return; let names; try { names = fs.readdirSync(proposals); } catch { names = []; }
    const fresh = names.filter((n) => /^[A-Za-z0-9_-]{6,80}\.json$/.test(n) && !n.endsWith(".decision.json"));
    if (!seenProposals) { seenProposals = new Set(fresh); return; }
    for (const n of fresh) { if (seenProposals.has(n)) continue; seenProposals.add(n);
      let thread = null; try { const f = path.join(proposals, n), st = fs.statSync(f);
        if (st.isFile() && st.size <= PROPOSAL_MAX) { const p = JSON.parse(fs.readFileSync(f, "utf8")); thread = p && typeof p.thread === "string" ? p.thread : null; } } catch {}
      if (thread === "desk") meet({ kind: "propose", partner: "Desk", clam: true });
      else if (thread && UUID.test(thread)) meet({ kind: "propose", partner: "thread:" + thread, clam: true }); } }
  // The layout now (Bounds.merge): Missive's rectangle from the last CoreGraphics read, Control Room's from Electron.
  function refresh() { const t = now();
    let own = null; try { own = ownBounds(); } catch {}
    bounds = Bounds.merge({ os: osBounds, own });
    // Each display's work area (Electron's, the same screen px): a doorway is only what shows on one screen.
    if (bounds) { let D = null; try { D = displays(); } catch {} if (Array.isArray(D) && D.length) bounds.displays = D.map((d) => ({ x: d.x, y: d.y, width: d.width, height: d.height })); }
    // When the layout last changed (refresh runs on every window event, so this is to the event). A doorway that only
    // moved pauses new crossings; one that just opened does not.
    const sg = sigOf(bounds); if (sg !== layoutSig) { if (layoutSig !== null) { layoutAt = t; if (layoutSig !== "none" && sg !== "none") pauseAt = t; } layoutSig = sg; }
    return bounds; }
  const calm = (t) => t - pauseAt >= STILL_MS;
  // A trip planned with another layout, once the layout is still: a fish not yet out takes the new doorway (none: it
  // stays home); one whose centre is in Control Room's window is Control Room's again at once; one in Missive or the
  // gap re-plans from where it is drawn (its place in Missive's px rides with Missive's window; in the gap, its place
  // on the screen), or, with no doorway left, sinks into the background (MA.sinkPath) and returns home (back()).
  function settle(t) { let changed = false;
    for (const [k, r] of returns) if (r.until <= t) returns.delete(k);
    for (const [k, v] of trips) {
      if (v.sunk) { if (t >= v.sunk) { trips.delete(k); if (v.cr) returns.set(k, { at: t, until: t + RETURN_MS }); changed = true; } continue; }
      if (v.kind || !v.b || t - layoutAt < STILL_MS || sigOf(v.b) === layoutSig) continue;
      const d = MA.doorway(bounds);
      if (!v.entered) { if (d) { v.b = bounds; v.side = d.side; } else trips.delete(k); changed = true; continue; }
      const at = where(v, t); if (!at) continue;   // its path is over
      const o = v.b, cx = at.x + v.ox;
      if (v.cr && cx > 0 && cx < o.controlRoom.width) { trips.delete(k); changed = true; continue; }
      if (d) { const inM = at.x >= 0 && at.x <= o.missive.width;
        const at2 = inM ? at : { ...at, x: at.x + o.missive.x - bounds.missive.x, y: at.y + o.missive.y - bounds.missive.y };
        v.b = bounds; v.side = d.side; enter(v, t, null, at2); }
      else { v.path = MA.sinkPath({ key: v.key, at, near: at.near }); v.entered = t; v.duration = v.path.duration; v.wire = null; v.aim = null;
        v.sunk = t + v.duration * 1000 + HOME_WAIT_MS; v.ends = v.sunk + 2000; }
      changed = true; }
    return changed; }
  function schedule() { refresh(); const t = now(); let changed = settle(t);
    for (const [k, v] of trips) { if (!v.entered && t - v.started >= OUT_S * 1000) { trips.delete(k); changed = true; } else if (v.ends <= t) { trips.delete(k); changed = true; } }
    readProposals();
    const open = holderUp() && MA.sideOf(bounds), c = count();
    const dropped = open && c !== null && lastCount !== null && c < lastCount, rose = open && c !== null && lastCount !== null && c > lastCount;
    const single = (key, v) => { const slot = slotFor(1); if (slot < 0 || trips.has(key)) return false; trips.set(key, { key, started: t, entered: t, cr: false, slot, ...v }); return (changed = true); };
    if (dropped && t - lastClean > CLEAN_GAP_MS && single("clean", { kind: "clean", y: 10 + Math.round(random() * 14), duration: MS.CLEAN_S, ends: t + (MS.CLEAN_S + 2) * 1000 })) lastClean = t;
    if (rose && t - lastDart > DART_GAP_MS && single("dart", { kind: "dart", id: MS.CROWD[Math.floor(random() * MS.CROWD.length)], x: 10 + Math.round(random() * 26), y: 14 + Math.round(random() * 56),
      ends: t + (MS.DART_S + 1) * 1000 })) lastDart = t;
    if (dropped && c === 0) whaleWant = t;   // waits up to WHALE_WAIT_MS for a free slot (the cleaner usually holds one)
    if (open && c === 0 && t - whaleWant < WHALE_WAIT_MS && t - lastWhale > WHALE_GAP_MS && single("whale", { kind: "whale", y: 8 + Math.round(random() * 30), ends: t + (MS.WHALE_S + 1) * 1000 })) {
      lastWhale = t; whaleWant = -Infinity; }
    // Any count change: a few bubbles rise by the list, when a slot is left after the cleaner, the dart and the whale.
    if ((dropped || rose) && t - lastPuff > PUFF_GAP_MS && single("puff", { kind: "puff", x: 6 + Math.round(random() * 28), ends: t + (MS.PUFF_S + 1) * 1000 })) lastPuff = t;
    if (c !== null) lastCount = c;
    if (open && calm(t) && startMeets(t)) changed = true;
    if (open && calm(t) && !meets.length) for (const a of [...agents(), ...registryAgents()]) { const roam = a && a.look === "working" && a.running !== false;
      const slot = slotFor(1);
      if (!roam || trips.has(a.key) || slot < 0 || A.speciesFor(a.key).id === "crab") continue;   // the crab keeps to the sand
      if (random() > 0.18) continue;
      const plan = MA.planTrip(bounds, a.key, random); if (!plan) continue;
      trips.set(a.key, { key: a.key, started: t, entered: 0, ends: Infinity, cr: !a.missiveOnly, ...plan, b: bounds, slot }); changed = true;
      if (a.missiveOnly) enter(trips.get(a.key), t);    // a thread's or the Desk's fish lives only in Missive's window
      if (a.key === "Desk") for (const id of seenThreads) effects.set(id, { id, kind: "bubble", until: t + 2400 }); }
    write(); if (changed) onChange(); }
  // Where an entered plain trip's Missive copy is now, between its path's samples (never floored to one: that drew a
  // re-steered fish a step back), with its drawn turn and its path clock; null once it has left.
  function where(v, t) { const p = v.path, e = (t - v.entered) / 1000, step = p ? p.step : 1, k = Math.floor(e / step);
    if (!p || !Array.isArray(p.frames) || k < 0 || k >= p.frames.length - 1) return null;
    const a = p.frames[k], b = p.frames[k + 1], f = e / step - k, mix = (i) => a[i] + (b[i] - a[i]) * f;
    return { x: mix(0), y: mix(1), vx: (b[0] - a[0]) / step, vy: (b[1] - a[1]) / step, near: !!p.near, flip: mix(2), t: (p.t0 || 0) + e }; }
  function chase() { refresh(); const t = now(), m = bounds && bounds.missive; let pt = null; try { pt = cursor(); } catch {}
    if (settle(t)) { write(); onChange(); }
    if (!m || !holderUp() || !MA.sideOf(bounds) || !pt || !(pt.x >= m.x && pt.x <= m.x + m.width && pt.y >= m.y && pt.y <= m.y + m.height)) { lastCursor = null; return false; }
    const c = { x: pt.x - m.x, y: pt.y - m.y, at: t }, moved = !lastCursor || Math.hypot(c.x - lastCursor.x, c.y - lastCursor.y) >= CHASE_PX;
    if (moved) lastCursor = c;
    // A fish on its way over (not in yet) heads for where his cursor is now: Control Room hears each move (aim()).
    if (moved && [...trips.values()].some((x) => x.chased && !x.entered)) onChange();
    const v = [...trips.values()].find((x) => !x.kind && !x.sunk && x.entered && x.b && where(x, t));
    if (v) {   // judged on every tick, moved or not: a cursor that moved a second ago may only now be worth a new path
      if (t - lastCursor.at >= CHASE_LIVE_MS || t - v.entered < RESTEER_MS) return false;
      if (v.aim && Math.hypot(lastCursor.x - v.aim.x, lastCursor.y - v.aim.y) < RESTEER_PX) return false;   // its path already heads there
      const at = where(v, t); v.b = bounds; enter(v, t, null, at); write(); onChange(); return true; }
    const led = lastFollow && t - lastFollow.at < FOLLOW_MS ? lastFollow.key : null;   // the fish that was following him in Control Room
    if (meets.length || !calm(t) || (!led && (!moved || t - lastLaunch < CHASE_GAP_MS))) return false;
    const slot = slotFor(1); if (slot < 0) return false;
    const pool = agents().filter((a) => a && typeof a.key === "string" && a.running !== false && !trips.has(a.key) && A.speciesFor(a.key).id !== "crab");
    const own = led ? pool.find((a) => a.key === led) : null;
    if (!pool.length || (led && !own && (!moved || t - lastLaunch < CHASE_GAP_MS))) return false;
    const a = own || pool[Math.floor(random() * pool.length) % pool.length], plan = MA.planTrip(bounds, a.key, random); if (!plan) return false;
    trips.set(a.key, { key: a.key, started: t, entered: 0, ends: Infinity, cr: true, chased: true, ...plan, b: bounds, slot }); lastLaunch = t; lastFollow = null; onChange(); return true; }
  // follow(key): his pointer just left Control Room's window with that fish following it. If it went into Missive (now
  // or within FOLLOW_MS), that fish is the one that crosses, at once.
  const follow = (key) => { if (typeof key !== "string" || !key) return false; lastFollow = { key, at: now() }; return chase(); };
  function readBounds() { if (busy || platform !== "darwin" || !holderUp()) { if (!holder) { osBounds = null; refresh(); } return; }
    busy = true; exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", Bounds.SCRIPT], (err, out) => { busy = false; osBounds = err ? null : Bounds.parse(out); refresh(); }); }
  function start() { if (timer) return; try { sprites = JSON.parse(fs.readFileSync(spriteFile, "utf8")); } catch {} findHolder(); readBounds(); schedule();
    timer = setInterval(() => { readBounds(); schedule(); }, TICK_MS); timer.unref?.();
    chaser = setInterval(chase, CHASE_MS); chaser.unref?.(); }
  function launch() { if (platform !== "darwin") return Promise.resolve({ ok: false, error: "Missive Aquarium is available on the Mac." });
    // Missive starts over, so every delay is taken afresh for the page about to load.
    crowdGen = null; for (const v of trips.values()) v.delayFor = null;
    // Missive holds a single-instance lock: a copy started while the old one is still quitting hands off to it and
    // exits, leaving no Missive at all. So the new copy starts only once pgrep finds no Missive (exit 1), or says so.
    write(true); return new Promise((resolve) => exec("/usr/bin/pkill", ["-x", "Missive"], () => {
      const deadline = now() + QUIT_WAIT_MS;
      const check = () => exec("/usr/bin/pgrep", ["-x", "Missive"], (err) => {
        if (err && err.code === 1) { const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
          const child = spawnImpl(electron, [helper, dir], { detached: true, stdio: "ignore", env }); child.unref?.(); if (child && child.pid) holder = child.pid; return resolve({ ok: true }); }
        if (now() >= deadline) return resolve({ ok: false, error: "Missive didn't quit in time. Try again." });
        sleep(QUIT_POLL_MS).then(check); });
      check(); })); }
  // away(key): the side Control Room's fish swims out of ("left" | "right") while its trip lasts, else false.
  const away = (key) => { const v = trips.get(key); return v && v.cr && v.ends > now() ? v.side : false; };
  // aim(key): where a fish sent after his cursor should head while it is still in Control Room: the live cursor in
  // Control Room's terms { x (px from its left edge; beyond the window), fromBottom }, else null.
  const aim = (key) => { const v = trips.get(key), t = now(); if (!v || !v.cr || !v.chased || v.entered || !v.b || !lastCursor || t - lastCursor.at >= CHASE_LIVE_MS) return null;
    const m = v.b.missive, c = v.b.controlRoom; return { x: Math.round(lastCursor.x + m.x - c.x), fromBottom: Math.round(c.y + c.height - (m.y + lastCursor.y)) }; };
  // door(key): the doorway its fish must leave Control Room through, as heights above this window's bottom
  // { hi, lo } (lo: the higher sand's top), while it is still on its way out; else null.
  const door = (key) => { const v = trips.get(key); if (!v || !v.cr || v.kind || v.entered || !v.b) return null;
    const d = MA.doorway(v.b), c = v.b.controlRoom; return d ? { hi: Math.round(c.y + c.height - d.top), lo: Math.round(c.y + c.height - d.floor) } : null; };
  // trip(key): the path Control Room's copy plays while Missive draws the fish: { entered (ms), end (ms), step (s), ox,
  // oy, frames: [k, x, y, flip, tilt] } in Missive's px, only the samples within SEEN_L lengths of Control Room's
  // window (and the last two: where it takes over). null until Missive's copy has entered.
  const trip = (key) => { const v = trips.get(key); if (!v || !v.cr || v.kind || v.sunk || !v.entered || !v.path || v.ends <= now()) return null;
    if (!v.wire || v.wire.entered !== v.entered) { const f = v.path.frames, n = f.length, L = A.speciesFor(v.key).len * SEEN_L, w = v.b.controlRoom.width;
      const seen = f.map(([x]) => { const cx = x + v.ox; return cx > -L && cx < w + L; }), r = (q, d = 10) => Math.round(q * d) / d;
      const frames = []; for (let k = 0; k < n; k++) if (k >= n - 2 || seen[k] || seen[k - 1] || seen[k + 1]) frames.push([k, r(f[k][0]), r(f[k][1]), r(f[k][2], 1000), r(f[k][3], 1000)]);
      v.wire = { entered: v.entered, end: Math.round(v.entered + v.path.duration * 1000), step: v.path.step, ox: v.ox, oy: v.oy, frames }; }
    return v.wire; };
  // gone(key, from?): Control Room's fish's nose just reached its edge, so Missive's copy swims in now from there.
  // It enters by the layout as it is NOW; with no doorway left the trip is called off and the fish stays home.
  const gone = (key, from = null) => { const v = trips.get(String(key)); if (!v || v.entered) return false;
    if (!v.kind && v.b && sigOf(v.b) !== sigOf(bounds)) { const d = MA.doorway(bounds); if (!d) { trips.delete(String(key)); onChange(); return false; } v.b = bounds; v.side = d.side; }
    enter(v, now(), from); write(); return true; };
  // sunk(key): its fish is shrinking into the background (the doorway is gone). back(key): the moment it was sent home
  // (ms), for RETURN_MS: Control Room grows it back out of the background.
  const sunk = (key) => { const v = trips.get(key); return !!(v && v.cr && v.sunk); };
  const back = (key) => { const r = returns.get(key); return r && r.until > now() ? r.at : null; };
  // draft(lane, thread?): a lane's reply listed a new draft (for that Missive thread, when the reply named one).
  const draft = (lane, thread) => typeof lane === "string" && meet({ kind: "draft", lane, partner: typeof thread === "string" && UUID.test(thread) ? "thread:" + thread : null, clam: true });
  // peer(lane, from, name): a peer messaged a lane. A meetup only when the sender is a working thread agent: its socket's
  // pid is the registry entry's pid, or its name carries the thread's id.
  const peer = (lane, from, name) => { const threads = readRegistry(); if (!threads || typeof lane !== "string") return false;
    const pid = Number((String(from || "").match(/\/(\d+)\.sock$/) || [])[1]) || 0, label = String(name || "").toLowerCase();
    for (const [id, e] of Object.entries(threads)) { if (!UUID.test(id) || !e) continue;
      if ((pid && e.pid === pid) || label.includes(id)) return meet({ kind: "message", lane, partner: "thread:" + id }); }
    return false; };
  // Test seam: the bounds a CoreGraphics read would give.
  const setBounds = (b) => { osBounds = b; refresh(); };
  return { start, stop() { clearInterval(timer); clearInterval(chaser); timer = chaser = null; }, launch, setSprites, away, aim, door, trip, sunk, back, follow, gone, draft, peer, setBounds, refresh, schedule, chase,
    view: () => ({ running: active().length > 0, trips: active().filter((v) => v.cr).map(({ key, entered, ends, side }) => ({ key, started: entered, ends, side })), bounds,
      floor: holderUp() ? MA.neighbourFloor(bounds) : null }) };   // { side, rise }: Missive's sand against ours, for the dune
}
module.exports = { createMissiveAquarium, OUT_S, STILL_MS, HOME_WAIT_MS };
