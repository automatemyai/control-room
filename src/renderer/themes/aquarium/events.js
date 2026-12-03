"use strict";
// Aquarium events (SPEC "Aquarium"): the one-off moments keyed off real app state, drawn in the existing tank.
// Logic is pure in src/lib/aquarium.js (feeding, flushMoments, babyPlan, taps, nightLevel); this file holds the
// moving parts and the drawing, and scene.js calls it from its loop:
//   feeding  a broadcast the user sent: a mix of foods drops in at the surface (flakes hang near the top, pellets sink,
//            shrimp sink fast to the sand); every fish rushes to the nearest free one and takes a second to eat each.
//            The user's click drops a pinch of the food the tin shows (S.food(); A.FOODS, A.FOOD_MOVE)
//   finale   the flush is done: the visiting sea turtle swims across once
//   babies   one small baby of the parent's species per running helper, following its parent closely
//   pearl    the push went live: the clam opens on a glowing pearl for a few seconds, or (about 1 in 3,
//            A.flushPrize) the treasure chest opens on glowing gold instead
//   stretch  a fish waking after compacting flexes and flutters, then swims up from its rest spot
//   tap      a stuck lane's fish comes to the front glass and taps it twice (rings, no orange)
//   night    a veil over the water and fish (never the UI) following Central time
// Under reduced motion nothing moves: babies are drawn still beside their parent, the pearl and night still show,
// feeding, finale, stretch and taps are skipped.

globalThis.AquaEvents = (() => {
  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);

  function create(S) {
    const A = S.A, D = S.D;
    let feed = null;            // { pellets, until }
    let seen = null, flushPrev = null, tapLast = {};
    let pearlUntil = 0, prize = "pearl", polledAt = -1;   // prize: which one is open until pearlUntil
    const mountedAt = Date.now() - 5000;
    const babies = new Map();   // id -> { key, id, slot, x, y, vx, vy, leaving, wagP }
    const rings = [];           // glass-tap ripples { x, y, born }

    // ---------- state in ----------
    function update(agents) {
      // babies: arrive for new helpers, leave for finished ones
      const plan = A.babyPlan(agents), want = new Map(plan.map((b) => [b.id, b]));
      for (const b of plan) {
        const p = S.fish.get(b.key);
        if (!p) continue;
        let k = babies.get(b.id);
        if (!k) {
          const fromLeft = p.x < S.W / 2;
          k = { key: b.key, id: b.id, slot: b.slot, x: fromLeft ? -20 : S.W + 20, y: p.y + rand(-20, 20), vx: 0, vy: 0, leaving: false, wagP: rand(0, 6) };
          if (S.reduced) { k.x = p.x - 30; k.y = p.y + 10 + b.slot * 10; }
          babies.set(b.id, k);
        }
        k.slot = b.slot; k.leaving = false;
      }
      for (const k of babies.values()) if (!want.has(k.id)) { k.leaving = true; if (S.reduced) babies.delete(k.id); }
      // glass taps for stuck lanes
      const r = A.taps(tapLast, agents, Date.now());
      tapLast = r.last;
      if (!S.reduced) for (const key of r.due) { const f = S.fish.get(key); if (f) f.tap = { t0: S.t }; }
      poll(true);
    }

    // Window-wide facts (flush, broadcasts): on every update and once a second from the loop.
    function poll(force) {
      if (!force && S.t - polledAt < 1) return;
      polledAt = S.t;
      let ex = null;
      try { ex = S.extras(); } catch { ex = null; }
      if (!ex) return;
      const fd = A.feeding(seen, ex.broadcasts, Date.now(), mountedAt);
      seen = fd.seen;
      if (fd.feed) startFeeding();
      for (const m of A.flushMoments(flushPrev, ex.flush)) {
        if (m === "pearl") pearl(A.flushPrize(Math.random(), S.treasure().chest != null));
        if (m === "finale") finale();
      }
      flushPrev = A.flushSeen(ex.flush);
    }

    // One food item of kind at (x, y): how it sinks and where it stops (A.FOOD_MOVE; flakes A.flakeFloor).
    function item(kind, x, y) {
      const m = A.FOOD_MOVE[kind] || A.FOOD_MOVE.pellets;
      return { kind, x, y, vy: m.vy0 + rand(0, m.vyR), stop: kind === "flakes" ? A.flakeFloor(y) : null, spin: rand(0, TAU), eaten: false };
    }
    const foodNow = () => A.validFood(S.food ? S.food() : "pellets");
    function startFeeding() {
      if (S.reduced || !S.W) return;
      const n = A.pelletCount(S.fish.size), kinds = A.foodMix(n, Math.random);
      feed = { pellets: A.pellets(n, S.W, Math.random).map((p, i) => item(kinds[i], p.x, p.y)), until: S.t + 30 };
      for (const f of S.fish.values()) f.fed = 0;
      S.schedule();
    }
    // The user's click on empty water (ruled 2026-11-10 4:19 PM CST): a pinch of the tin's food where the user clicked; only fish
    // within NEAR_R come for it. Added to a feeding already under way. splash (the phone, no hover to hint it): a
    // little ring where the user's finger lifted, so the first tap shows the food came from it.
    const NEAR_R = 320, PINCH = { flakes: 6, pellets: 5, shrimp: 3 };
    function drop(x, y, splash) {
      if (S.reduced || !S.W || !Number.isFinite(x) || !Number.isFinite(y)) return;
      const kind = foodNow();
      const pel = Array.from({ length: PINCH[kind] }, () => item(kind, Math.round(Math.min(S.W - 6, Math.max(6, x + rand(-26, 26)))),
        Math.round(Math.min(S.floorY, Math.max(-4, y + rand(-10, 6))))));
      if (splash) rings.push({ x, y, born: S.t, small: true });
      if (feed) { feed.pellets.push(...pel); feed.until = Math.max(feed.until, S.t + 20); if (feed.near) feed.near.push({ x, y }); }
      else { feed = { pellets: pel, until: S.t + 20, near: [{ x, y }] }; for (const f of S.fish.values()) { f.fed = 0; f.feedI = null; } }
      S.schedule();
    }
    // Eating: from the moment it heads for a pellet until the feeding ends (ruled 2026-11-10 4:19 PM CST: blurry
    // fish come larger and clearer when they come to eat; the scene brings it to the front).
    function eating(f) { return !!feed && f.feedI != null && f.beh.mode !== "attention"; }
    // One pellet takes a fish CHEW_S to eat (ruled 2026-11-10 4:23 PM CST: a fish swept a clump away at once, so the
    // others never got a turn): it lingers where it bit, gulping twice, before it goes for another. A pellet another
    // fish is already heading for is left to it while a free one remains.
    const CHEW_S = 1;
    function finale() { if (!S.reduced) S.visit(); }
    function pearl(kind) { if (S.reduced) return; prize = kind === "chest" && S.treasure().chest != null ? "chest" : "pearl"; pearlUntil = S.t + 5; S.schedule(); }
    function wake(f) { if (!S.reduced) { f.stretch = 1; f.vy -= 18; } }

    // ---------- motion ----------
    function step(dt) {
      poll(false);
      if (feed) {
        let left = 0;
        for (const p of feed.pellets) {
          if (p.eaten) continue;
          left++;
          const m = A.FOOD_MOVE[p.kind] || A.FOOD_MOVE.pellets, bottom = p.stop != null ? Math.min(p.stop, S.floorY + 4) : S.floorY + 4;
          p.x += Math.sin(S.t * (p.kind === "flakes" ? 0.9 : 1.6) + p.vy) * m.drift * dt;
          if (p.kind === "flakes") p.spin += dt * 1.3;
          if (p.y < bottom) p.y = Math.min(bottom, p.y + p.vy * dt);
          else { p.y = bottom; p.rest = (p.rest || 0) + dt; if (p.rest > m.rest) p.eaten = true; }
        }
        for (const f of S.fish.values()) {
          if (f.chew > 0) { const was = f.chew; f.chew = Math.max(0, f.chew - dt); if (was > CHEW_S / 2 && f.chew <= CHEW_S / 2) f.gulp = 1; continue; }
          if (f.feedI == null || f.feedI < 0) continue;
          const p = feed.pellets[f.feedI];
          if (!p || p.eaten) { f.feedI = -1; continue; }
          if (Math.hypot(p.x - f.x, p.y - f.y) < Math.max(8, f.sp.len * 0.4 * f.depth)) {
            p.eaten = true; f.feedI = -1; f.fed = (f.fed || 0) + 1; f.gulp = 1; f.chew = CHEW_S;
            if (S.onEat) S.onEat(f.key);   // the feeding leaderboard (board.js)
            rings.push({ x: p.x, y: p.y, born: S.t, small: true });
          }
        }
        if (!left || S.t > feed.until) { feed = null; for (const f of S.fish.values()) { f.feedI = null; f.chew = 0; } }
      }
      for (const k of [...babies.values()]) {
        const p = S.fish.get(k.key);
        let tx, ty;
        if (!p || k.leaving) { tx = (k.x < S.W / 2 ? -40 : S.W + 40); ty = k.y; }
        else {
          const face = p.faceA >= 0 ? 1 : -1, L = p.sp.len * p.depth;
          tx = p.x - face * (L * 0.75 + k.slot * 12); ty = p.y + 8 + (k.slot - 1) * 9 + Math.sin(S.t * 1.7 + k.slot) * 3;
        }
        const dx = tx - k.x, dy = ty - k.y, d = Math.hypot(dx, dy) || 1, sp = p ? Math.max(40, Math.hypot(p.vx, p.vy) * 1.3) : 45;
        const want = sp * Math.min(1, d / 24), kk = Math.min(1, dt * 3);
        k.vx += ((dx / d) * want - k.vx) * kk; k.vy += ((dy / d) * want - k.vy) * kk;
        k.x += k.vx * dt; k.y += k.vy * dt;
        k.wagP += dt * TAU * 3.2;
        if (k.leaving && (k.x < -30 || k.x > S.W + 30)) babies.delete(k.id);
      }
      for (const f of S.fish.values()) {
        if (f.stretch > 0) f.stretch = Math.max(0, f.stretch - dt / 1.6);
        if (f.gulp > 0) f.gulp = Math.max(0, f.gulp - dt / 0.35);
        if (f.tap) {
          const k = (S.t - f.tap.t0) / 2.6;
          for (const at of [0.36, 0.6]) if (!f.tap[at] && k >= at) { f.tap[at] = 1; rings.push({ x: f.x + (f.faceA >= 0 ? 1 : -1) * f.sp.len * 0.55 * f.depth, y: f.y, born: S.t }); }
          if (k >= 1) f.tap = null;
        }
        f.round = (f.round || 0) + (((f.beh && f.beh.full) ? 1 : 0) - (f.round || 0)) * Math.min(1, dt * 1.5);
      }
      for (let i = rings.length - 1; i >= 0; i--) if (S.t - rings[i].born > 0.7) rings.splice(i, 1);
    }

    // Where a fish heads instead of its usual target, or null. Feeding: the nearest pellet (everyone but the one
    // that needs the user, which keeps its post); sleepers wake for it, the crab takes the ones on the sand.
    function target(f) {
      if (!feed || f.beh.mode === "attention") return null;
      const P = feed.pellets;
      if (feed.near && f.feedI == null && !feed.near.some((q) => Math.hypot(q.x - f.x, q.y - f.y) < NEAR_R)) return null;
      if (f.chew > 0) return { x: f.x, y: f.y };
      if (f.feedI == null || f.feedI < 0 || !P[f.feedI] || P[f.feedI].eaten) {
        const taken = new Set([...S.fish.values()].filter((o) => o !== f && heading(o)).map((o) => o.feedI));
        const free = P.map((p, i) => (taken.has(i) ? { ...p, eaten: true } : p)), pool = free.some((p) => !p.eaten) ? free : P;
        f.feedI = f.sp.id === "crab" ? A.nearestPellet(f.x, S.floorY + 4, pool.map((p) => (p.y >= S.floorY ? p : { ...p, eaten: true })))
          : A.nearestPellet(f.x, f.y, pool, A.foodLikes(f.sp.id));
      }
      const p = P[f.feedI];
      return p ? { x: p.x, y: p.y } : null;
    }
    // Heading for a pellet. Not `feedI >= 0`: null >= 0 is true in JS, so every fish NOT eating (out of a click's reach,
    // or on its way to the mail app) rushed at 2.4× wherever it was going, far and soft (ruled 2026-11-11 9:55 AM CST: "one of
    // the fish swam really fast AWAY from them and stayed blurry").
    function heading(f) { return Number.isInteger(f.feedI) && f.feedI >= 0; }
    function speedMul(f) { return feed && heading(f) && !(f.chew > 0) && f.beh.mode !== "attention" ? 2.4 : 1; }
    // Extra share on the sharp near canvas (a tap brings the fish to the front glass).
    function front(f) { if (!f.tap) return 0; const k = (S.t - f.tap.t0) / 2.6; return Math.sin(Math.min(1, k) * Math.PI) ** 0.5; }
    // Body changes for drawFish: sx, sy scale, extra wag.
    function body(f) {
      let sx = 1, sy = 1, wag = 1;
      if (f.round > 0.01 && f.sp.id !== "puffer") { sx *= 1 - 0.06 * f.round; sy *= 1 + 0.14 * f.round; }
      if (f.stretch > 0) { const s = Math.sin((1 - f.stretch) * Math.PI * 3) * f.stretch; sx *= 1 + 0.16 * s; sy *= 1 - 0.08 * s; wag += 2.2 * f.stretch; }
      if (f.gulp > 0) { const s = Math.sin(f.gulp * Math.PI); sx *= 1 + 0.08 * s; sy *= 1 + 0.08 * s; }
      if (f.tap) {   // two quick nose-bumps against the glass, at the moments the rings go out
        const k = (S.t - f.tap.t0) / 2.6;
        let bump = 0;
        for (const at of [0.3, 0.54]) if (k > at && k < at + 0.12) bump = Math.sin(((k - at) / 0.12) * Math.PI);
        sx *= 1 + 0.12 * bump; sy *= 1 + 0.12 * bump;
      }
      return { sx, sy, wag, puff: f.sp.id === "puffer" ? 0.7 * (f.round || 0) : 0 };
    }
    const clamOpen = () => (S.t < pearlUntil && prize === "pearl" ? 1 : null);
    const chestOpen = () => (S.t < pearlUntil && prize === "chest" ? 1 : null);
    // Babies only follow their parent, so they never raise the frame rate on their own.
    const busy = () => !!feed || rings.length > 0 || S.t < pearlUntil || [...S.fish.values()].some((f) => f.tap || f.stretch > 0);

    // ---------- drawing ----------
    // One food item: a flake is a thin tilted chip that turns as it drifts; a pellet a round dot; a shrimp a little
    // pink curl with a pale band, nose down as it sinks.
    function drawFood(g, kind, x, y, spin, P) {
      if (kind === "flakes") {
        const w = 3.4, h = 1.3 + Math.abs(Math.sin(spin)) * 1.4;
        g.save(); g.translate(x, y); g.rotate(Math.sin(spin) * 0.6); g.fillStyle = P.flake;
        g.beginPath(); g.moveTo(-w, -h * 0.4); g.lineTo(w * 0.6, -h); g.lineTo(w, h * 0.5); g.lineTo(-w * 0.5, h); g.closePath(); g.fill(); g.restore();
      } else if (kind === "shrimp") {
        g.save(); g.translate(x, y); g.rotate(0.5); g.lineCap = "round";
        g.strokeStyle = P.shrimp; g.lineWidth = 2.6; g.beginPath(); g.arc(0, 0, 3.2, Math.PI * 0.15, Math.PI * 1.35); g.stroke();
        g.strokeStyle = P.shrimpBand; g.lineWidth = 0.9; g.beginPath(); g.arc(0, 0, 3.2, Math.PI * 0.55, Math.PI * 0.75); g.stroke();
        g.restore();
      } else { g.fillStyle = P.pellet; g.beginPath(); g.arc(x, y, 2.3, 0, TAU); g.fill(); }
    }
    function drawFar(g) {
      const P = S.P;
      if (feed) {
        for (const p of feed.pellets) if (!p.eaten && p.y > -6) {
          const life = (A.FOOD_MOVE[p.kind] || A.FOOD_MOVE.pellets).rest;
          g.globalAlpha = p.rest ? Math.max(0, Math.min(1, (life - p.rest) / 2)) : 1;
          drawFood(g, p.kind, p.x, p.y, p.spin || 0, P);
        }
        g.globalAlpha = 1;
      }
      for (const k of babies.values()) {
        const p = S.fish.get(k.key); if (!p) continue;
        if (S.reduced) { k.x = p.x - (p.faceA >= 0 ? 1 : -1) * (p.sp.len * p.depth * 0.75 + k.slot * 12); k.y = p.y + 8 + (k.slot - 1) * 9; k.vx = 0; }
        const face = Math.abs(k.vx) > 3 ? Math.sign(k.vx) : (p.faceA >= 0 ? 1 : -1), s = 0.42 * p.depth;
        g.save(); g.translate(k.x, k.y); g.scale(face * s, s);
        g.globalAlpha = Math.min(1, p.alpha + 0.1) * S.P.fishAlpha;
        S.drawCreature(p.sp.id, p.sp, { wag: Math.sin(k.wagP) * 0.4, pulse: 0.5 }, 0);
        g.restore();
      }
      g.globalAlpha = 1;
    }
    function drawNear(g) {
      const P = S.P;
      if (S.t < pearlUntil) {
        const k = Math.min(1, (pearlUntil - S.t) / 0.6, (S.t - (pearlUntil - 5)) / 0.6), sp = S.treasure(), gold = prize === "chest";
        const x = gold ? sp.chest : sp.clam, y = gold ? sp.y - 10 : sp.y - 3;
        const r = (gold ? 24 : 16) + 3 * Math.sin(S.t * 3), rg = g.createRadialGradient(x, y, 0, x, y, r);
        rg.addColorStop(0, gold ? P.chestGlow : P.pearlGlow); rg.addColorStop(1, gold ? "rgba(255,220,120,0)" : "rgba(255,255,255,0)");
        g.globalAlpha = Math.max(0, k); g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
        if (gold) {   // three glints twinkling over the heap
          g.fillStyle = P.chest.gold;
          for (let i = 0; i < 3; i++) { const a = Math.max(0, Math.sin(S.t * 4 + i * 2.1)), gx = x + (i - 1) * 7, gy = y - 6 - i % 2 * 5;
            g.globalAlpha = Math.max(0, k) * a; g.beginPath(); g.moveTo(gx, gy - 3); g.lineTo(gx + 1, gy); g.lineTo(gx, gy + 3); g.lineTo(gx - 1, gy); g.closePath(); g.fill();
            g.beginPath(); g.moveTo(gx - 3, gy); g.lineTo(gx, gy + 1); g.lineTo(gx + 3, gy); g.lineTo(gx, gy - 1); g.closePath(); g.fill(); }
        } else {
          g.fillStyle = P.pearl; g.beginPath(); g.arc(x, y, 3.6, 0, TAU); g.fill();
          g.fillStyle = "rgba(255,255,255,0.9)"; g.beginPath(); g.arc(x - 1.2, y - 1.2, 1.1, 0, TAU); g.fill();
        }
        g.globalAlpha = 1;
      }
      for (const q of rings) {
        const k = (S.t - q.born) / 0.7;
        g.globalAlpha = Math.max(0, 1 - k) * (q.small ? 0.6 : 0.9); g.strokeStyle = P.bubbleEdge; g.lineWidth = q.small ? 1 : 1.5;
        g.beginPath(); g.arc(q.x, q.y, ((q.small ? 3 : 5) + k * (q.small ? 7 : 16)), 0, TAU); g.stroke();
      }
      g.globalAlpha = 1;
    }
    const nearBusy = () => rings.length > 0 || S.t < pearlUntil;

    return { update, poll, step, target, speedMul, front, drop, eating, body, clamOpen, chestOpen, busy, nearBusy, drawFar, drawNear, wake, drawFood,
      // dev hooks (snapshot checks): play each moment on demand
      dev: { food: () => (feed ? feed.pellets.map((p) => ({ kind: p.kind, x: p.x, y: p.y, eaten: p.eaten })) : []), feed: startFeeding, finale, pearl: () => pearl("pearl"), chest: () => pearl("chest"), tap: (key) => { const f = S.fish.get(key); if (f) f.tap = { t0: S.t }; },
        stretch: (key) => { const f = S.fish.get(key); if (f) f.stretch = 1; }, babies: () => babies.size } };
  }

  return { create };
})();
