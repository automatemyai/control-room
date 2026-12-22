"use strict";
// Aquarium: the plan limit (SPEC "Aquarium" › Plan limit). The pure side is in src/lib/aquarium.js (limitMoment,
// limitSpot, REVIVE, limitSign, limitOverlays); this file moves and draws it, called from scene.js's loop.
//   session limit  the tank goes to bed: fish sink to the sand and sleep (closed eyes, small "z"s), plants sway slowly,
//                  moonlight over the water, a sign floats at the surface: "Back at 5:00 PM"
//   weekly limit   the light dims and the water turns murky: X eyes, every fish rolls belly-up and drifts to the
//                  surface, bobbing; bubbles stop; the turtle pulls into its shell on the sand; a bottle: "Back Wed 7:00 PM"
//   either         a tapped fish twitches (a sleeper stirs)
//   revival        a flash of light from above, a burst of bubbles, each fish flips upright in turn with a spin and
//                  darts about for a few seconds, the turtle pops out and swims off; then everyone as usual
// Overlays (silt, moonlight, flash) are plain divs over the far canvas and under the near one: one opacity change a
// frame at most, composited, nothing redrawn. Under reduced motion the state is drawn still and the revival skipped.

globalThis.AquaLimit = (() => {
  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);
  const ease = (k) => { const x = Math.min(1, Math.max(0, k)); return x * x * (3 - 2 * x); };

  // S: { A, D, fish, t, W, H, floorY, P, reduced, schedule(), addBubble(x, y, r, v), extras(), rest(f), insert(el) }
  function create(S) {
    const A = S.A, D = S.D;
    let seen;                 // what this window saw last (A.limitMoment); undefined until the first look
    let scope = "", limit = null, signed = null, k = 0, polledAt = -1, dev;
    let revive = null;        // { t0, from, n, burst }
    let turtle = null;        // the week's shell on the sand: { x, y, sh, out, vx, vy, dir }
    const zs = [];            // the sleepers' "z"s
    const el = (css) => { const e = document.createElement("div"); e.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;opacity:0;" + css; S.insert(e); return e; };
    const murk = el(""), dusk = el(""), moon = el(""), flash = el("");
    const shown = { murk: -1, dusk: -1, moon: -1, flash: -1 };
    function colors() {
      const P = S.P;
      dusk.style.background = P.dusk;
      murk.style.background = `linear-gradient(to bottom, ${P.murk} 0%, ${P.murk} 70%, ${P.murk.replace(/[\d.]+\)$/, "0.25)")} 100%)`;
      moon.style.background = `radial-gradient(circle at 78% 6%, ${P.moon} 0, ${P.moon.replace(/[\d.]+\)$/, "0)")} 34%), ` +
        `linear-gradient(to bottom, ${P.moon.replace(/[\d.]+\)$/, (m) => (parseFloat(m) * 0.35).toFixed(3) + ")")} 0%, transparent 60%)`;
      flash.style.background = `radial-gradient(ellipse 70% 60% at 50% 0%, ${P.flash} 0, ${P.flash.replace(/[\d.]+\)$/, "0)")} 100%)`;
    }
    colors();
    const setOp = (name, e, v) => { const q = Math.round(v * 100) / 100; if (q !== shown[name]) { shown[name] = q; e.style.opacity = String(q); } };

    // ---------- state in ----------
    function poll(force) {
      if (!force && S.t - polledAt < 1) return;
      polledAt = S.t;
      let cur = null;
      if (dev !== undefined) cur = dev;
      else { try { const ex = S.extras(); cur = ex && ex.limit ? ex.limit : null; } catch { cur = null; } }
      const r = A.limitMoment(seen, cur);
      const first = seen === undefined;
      seen = r.seen;
      limit = cur && r.seen ? cur : null;
      if (limit) signed = limit; // the sign keeps its words while it fades at the revival
      if (r.moment === "revive") startRevive();
      if (r.moment === "enter" || (first && r.seen)) { scope = r.seen; revive = null; if (first || S.reduced) settleAll(); S.schedule(); }
      if (!r.seen && !revive) scope = "";
      if (S.reduced) { if (!scope) k = 0; overlays(); }
    }

    // Everyone straight into the limit's look, no easing (a reload mid-limit, reduced motion).
    function settleAll() {
      k = 1;
      for (const f of S.fish.values()) f.roll = scope === "week" ? Math.PI : 0;
      if (scope === "week") turtle = turtle || shellTurtle();
    }
    const shellTurtle = () => ({ x: S.W * 0.34, y: S.floorY - 3, sh: 1, out: 0, vx: 0, vy: 0, dir: 1 });

    function startRevive() {
      const from = scope;
      scope = "";
      if (S.reduced) { revive = null; k = 0; turtle = null; for (const f of S.fish.values()) f.roll = 0; return; }
      const n = S.fish.size;
      revive = { t0: S.t, from, n, burst: false };
      for (const f of S.fish.values()) { f.flipped = false; f.dartAt = 0; }
      S.schedule();
    }

    // ---------- motion ----------
    const active = () => !!scope;
    const reviving = () => !!revive;
    function step(dt) {
      poll(false);
      // the look eases in slowly (a roll takes a few seconds), out with the revival
      const want = active() ? 1 : 0;
      k = want ? Math.min(1, k + dt / 3.5) : Math.max(0, k - dt / 1.2);   // in over 3.5 s, out over 1.2 s (eased when drawn)
      const r = revive, rt = r ? S.t - r.t0 : 0;
      for (const f of S.fish.values()) {
        if (f.twitch > 0) f.twitch = Math.max(0, f.twitch - dt / 0.55);
        if (scope === "week") f.roll = (f.roll || 0) + (Math.PI - (f.roll || 0)) * Math.min(1, dt * 0.55);
        else if (r && r.from === "week") {
          if (!f.flipped && rt >= A.reviveAt(f.index)) { f.flipped = true; f.loop = TAU; f.vy -= 30; }
          if (f.flipped) f.roll = (f.roll || 0) * Math.max(0, 1 - dt * 7);
        } else if (r) {
          if (!f.flipped && rt >= A.reviveAt(f.index)) { f.flipped = true; f.loop = TAU; f.vy -= 40; f.stretch = 1; }
          f.roll = 0;
        } else f.roll = (f.roll || 0) * Math.max(0, 1 - dt * 3);
        // sleepers send up small "z"s
        if (scope === "session" && k > 0.6 && f.sp.id !== "crab" && S.t > (f.limZ || 0)) {
          f.limZ = S.t + rand(2.6, 4.2);
          zs.push({ x: f.x + 5, y: f.y - 8, s: rand(6, 8.5), born: S.t });
        }
      }
      for (let i = zs.length - 1; i >= 0; i--) { const z = zs[i]; z.y -= 6 * dt; z.x += 2.5 * dt; if (S.t - z.born > 4.5 || !active()) zs.splice(i, 1); }
      // the week's turtle: in its shell on the sand; at the revival it pops out and swims up and away
      if (scope === "week" && !turtle) turtle = shellTurtle();
      if (turtle) {
        if (scope === "week") { turtle.sh += (1 - turtle.sh) * Math.min(1, dt * 1.2); turtle.x = S.W * 0.34; turtle.y = S.floorY - 3; }
        else if (r && rt >= A.REVIVE.TURTLE) {
          turtle.sh = Math.max(0, turtle.sh - dt / 0.5);
          if (turtle.sh === 0) { turtle.out += dt; turtle.vx = 26 * turtle.dir; turtle.vy = -10; turtle.x += turtle.vx * dt; turtle.y += turtle.vy * dt * Math.max(0, 1 - turtle.out / 3); }
          if (turtle.x > S.W + 70) turtle = null;
        } else if (!r) turtle = null;
      }
      if (r) {
        if (!r.burst && rt >= A.REVIVE.BURST) {
          r.burst = true;
          for (let i = 0; i < 90; i++) S.addBubble(rand(8, S.W - 8), S.floorY - rand(0, S.H * 0.6), rand(1.4, 4.4), rand(45, 100));
        }
        if (rt > A.reviveEnd(r.n)) { revive = null; for (const f of S.fish.values()) { f.flipped = false; f.roll = 0; } }
      }
      overlays();
    }
    // The week's silt, the session's moonlight, the revival's flash from above (also drawn still, from poll).
    function overlays() {
      const r = revive, rt = r ? S.t - r.t0 : 0, from = r ? r.from : scope;
      const e = ease(k);
      setOp("murk", murk, (from === "week" ? e : 0));
      setOp("dusk", dusk, (from === "session" ? e : 0));
      setOp("moon", moon, (from === "session" ? e : 0));
      setOp("flash", flash, r ? (rt < 0.25 ? rt / 0.25 : Math.max(0, 1 - (rt - 0.25) / (A.REVIVE.FLASH - 0.25))) : 0);
    }

    // Where a fish heads instead of its usual target, or null.
    function target(f) {
      const r = revive;
      if (r && f.flipped && S.t - r.t0 < A.reviveEnd(r.n)) {   // darting about, happy
        if (S.t > (f.dartAt || 0)) { f.dartAt = S.t + rand(0.5, 1.1); f.dx = rand(f.sp.len * 0.6 + 6, S.W - f.sp.len * 0.6 - 6); f.dy = rand(60, S.floorY - 30); }
        return f.sp.id === "crab" ? { x: f.dx, y: S.floorY + 7 } : { x: f.dx, y: f.dy };
      }
      const sc = scope || (r ? r.from : "");
      if (!sc) return null;
      const p = A.limitSpot(sc, f.index, S.fish.size, S.W, S.floorY, S.rest(f));
      if (f.sp.id === "crab") return { x: p.x, y: S.floorY + 7 };
      if (sc === "week") return { x: p.x + Math.sin(S.t * 0.07 + f.seed) * 14, y: p.y };   // drifting at the surface
      return p;
    }
    // Going to its spot it swims there at an unhurried pace (a few seconds); once there it barely drifts.
    function speedMul(f) {
      if (revive && f.flipped) return 2.3;
      if (!scope && !revive) return 1;
      const p = target(f);
      return p && Math.hypot(p.x - f.x, p.y - f.y) > 40 ? 3 : 0.4;
    }
    // drawFish's changes: the roll (π = belly-up), the eyes, a twitch, the bob, slower fins.
    function body(f) {
      const r = revive, sc = scope || (r && !f.flipped ? r.from : "");
      const tw = f.twitch > 0 ? Math.sin((1 - f.twitch) * Math.PI * 7) * f.twitch : 0;
      return {
        roll: f.roll || 0,
        eyes: sc === "week" ? "x" : sc === "session" ? "closed" : null,
        twitch: tw,
        bob: sc === "week" ? Math.sin(S.t * 0.9 + f.seed) * 2.6 : sc === "session" ? Math.sin(S.t * 0.45 + f.seed) * 0.8 : null,
        wag: sc ? 0.15 + Math.abs(tw) * 3 : 1,
      };
    }
    // A tap over the water near a fish (while the limit shows): it twitches. → true when one did.
    function tap(x, y) {
      if (!active() || S.reduced) return false;
      let best = null, bd = 1e9;
      for (const f of S.fish.values()) {
        const d = Math.hypot(f.x - x, f.y - y), reach = Math.max(18, f.sp.len * 0.7 * (f.depth || 1));
        if (d < reach && d < bd) { bd = d; best = f; }
      }
      if (!best) return false;
      best.twitch = 1; best.vx += rand(-16, 16); best.vy -= 8;
      S.schedule();
      return true;
    }
    const quiet = () => scope === "week" || (!!revive && S.t - revive.t0 < A.REVIVE.BURST);   // bubbles stop (the burst is the revival's)
    const weedRate = () => (scope ? 0.35 : 1);
    const blocksVisits = () => active() || !!turtle;
    const busy = () => !!revive || (k > 0 && k < 1) || [...S.fish.values()].some((f) => f.twitch > 0 || (scope === "week" && Math.abs(Math.PI - (f.roll || 0)) > 0.02));
    const still = () => active() && !busy();

    // ---------- drawing ----------
    function drawFar(g) {
      if (zs.length) {
        g.fillStyle = S.P.zzz;
        for (const z of zs) { g.globalAlpha = Math.max(0, 1 - (S.t - z.born) / 4.5) * 0.9; g.font = `600 ${z.s.toFixed(1)}px -apple-system, sans-serif`; g.fillText("z", z.x, z.y); }
      }
      if (S.reduced && scope === "session") {   // still frame: a quiet "z" over each sleeper
        g.fillStyle = S.P.zzz; g.font = "600 10px -apple-system, sans-serif"; g.globalAlpha = 0.8;
        for (const f of S.fish.values()) if (f.sp.id !== "crab") g.fillText("z", f.x + 5, f.y - 10);
      }
      g.globalAlpha = 1;
      if (turtle) {
        g.save(); g.translate(turtle.x, turtle.y); g.scale(0.8 * turtle.dir, 0.8); g.globalAlpha = 0.9;
        S.drawCreature("turtle", A.SPECIES.turtle, { wag: S.t * 2.2, shell: turtle.sh }, 0);
        g.restore();
      }
    }
    function drawNear(g) {
      const sc = scope || (revive && S.t - revive.t0 < 0.8 ? revive.from : "");
      if (!sc) return;
      const text = A.limitSign(limit || signed || { scope: sc, resetsAt: null }, Date.now());
      const fade = revive ? Math.max(0, 1 - (S.t - revive.t0) / 0.8) : Math.min(1, k * 1.4);
      // Only where it covers no UI (coordinator, 2026-11-05: it sat on row A's text): a spot of open water the scene
      // measured (S.freeSpot: session low by the sand, week high), re-measured every 2 s; none free (the phone's list,
      // a full chat): no sign at all — the limit banner already says the time.
      if (!spot || S.t - spotAt > 2) { spotAt = S.t; g.font = "600 11.5px -apple-system, BlinkMacSystemFont, sans-serif";
        const w = Math.ceil(g.measureText(text).width) + (sc === "week" ? 60 : 30); spot = S.freeSpot ? S.freeSpot(w, sc === "week" ? 34 : 46, sc) : null; }
      if (!spot) return;
      D.sign(g, spot.x, spot.y, text, S.P, sc, S.reduced ? 0 : S.t, fade);
    }
    let spot = null, spotAt = -9;
    // Sleepers are drawn sharp on the near canvas (over the dusk), so they read through the glass at phone size too.
    const front = (f) => (scope === "session" || (revive && revive.from === "session" && !f.flipped) ? 1 : 0);
    const nearBusy = () => active() || (!!revive && S.t - revive.t0 < 0.8);

    function setColors() { colors(); }
    function unmount() { murk.remove(); dusk.remove(); moon.remove(); flash.remove(); }
    // Carry over: what this window saw and how far in the look is, so a reload neither re-enters nor replays.
    const snapshot = () => ({ seen: seen === undefined ? null : seen, scope, k, signed });
    function restore(st) {
      if (!st || typeof st !== "object") return;
      if (typeof st.seen === "string") seen = st.seen;
      if (st.scope === "" || st.scope === "session" || st.scope === "week") scope = st.scope;
      if (Number.isFinite(st.k)) k = Math.min(1, Math.max(0, st.k));
      if (st.signed) signed = st.signed;
      if (scope === "week" && !turtle) turtle = shellTurtle();
      overlays();
    }
    const devApi = (cur) => { dev = cur === undefined ? undefined : cur; poll(true); };

    return { poll, step, target, speedMul, body, tap, quiet, weedRate, blocksVisits, busy, still, active, reviving, drawFar, drawNear, nearBusy, front,
      settleAll, setColors, unmount, dev: devApi, snapshot, restore,
      state: (all) => ({ scope, k, revive: revive ? S.t - revive.t0 : null, turtle: !!turtle,
        ...(all ? { fish: [...S.fish.values()].map((f) => { const p = scope ? target(f) : null; return [f.key, Math.round(f.x), Math.round(f.y), p && Math.round(p.x), p && Math.round(p.y), +(f.roll || 0).toFixed(2)]; }) } : {}) }) };
  }

  return { create };
})();
