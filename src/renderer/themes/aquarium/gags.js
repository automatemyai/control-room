"use strict";
// Things to click (SPEC "Aquarium events" › Things to click; Round 9, ruled 4:26 + 4:28 PM CST 2026-11-14): a tap on a
// prop plays one of its short gags (lib/aquarium.js GAGS, GAG_S ≤ 2 s), rotating per prop so a second tap surprises.
// Pure timing and hit boxes are lib/aquarium.js (gagEnv, propsOf, propAt); this file holds what each gag moves and the
// extra bits it draws. The scene asks it for overrides (clam/chest lid, wreck rock, plant shear, crab body, turtle
// shell, season tilt) and calls its draw helpers right after the prop itself, so a gag is sharp or soft with its prop.
// Reduced motion: no gag plays. The mail app's window and sidebar run none (no script there; decoration only).
// Fish (Round 9 piece 2): a tap on a fish plays its species' gag (A.FISH_GAGS); fishBody(f) is what it does to the
// fish's drawing, drawFishFx the ink, sand and dizzy stars it leaves.

globalThis.AquaGags = (() => {
  const TAU = Math.PI * 2;
  const s = (u) => { const v = Math.min(1, Math.max(0, u)); return v * v * (3 - 2 * v); };
  const seg = (k, a, b) => s((k - a) / (b - a));   // 0 before a, eases to 1 by b

  function create(S) {
    const A = S.A, counts = new Map(), live = new Map();
    const keyOf = (id, i) => `${id}:${i || 0}`;

    // Start a prop's next gag. → its name, or null (reduced motion, unknown prop, or one still playing there).
    function play(prop) {
      if (!prop || S.reduced) return null;
      const key = keyOf(prop.id, prop.i);
      if (live.has(key)) return null;
      const n = counts.get(key) || 0, gag = A.nextGag(prop.id, n);
      if (!gag) return null;
      counts.set(key, n + 1);
      live.set(key, { id: prop.id, i: prop.i || 0, gag, born: S.t, dur: A.GAG_S[gag] || 1.6, fired: 0 });
      S.schedule();
      return gag;
    }
    // The gag playing on a prop now: { gag, k (0..1 through it), e (gagEnv) }, or null.
    function now(id, i) {
      const q = live.get(keyOf(id, i));
      if (!q) return null;
      const k = Math.min(1, (S.t - q.born) / q.dur);
      return { gag: q.gag, k, e: A.gagEnv(k), q };
    }
    function step() { for (const [key, q] of live) if (S.t - q.born >= q.dur) live.delete(key); if (S.reduced) live.clear(); }
    const busy = () => live.size > 0;

    // ---------- what each gag moves (the scene applies these) ----------
    // The clam's lid: snap opens, snaps shut, reopens with a glint, closes; ring opens a little and spits a ring.
    function clamOpen() {
      const g = now("clam");
      if (!g) return null;
      const k = g.k;
      if (g.gag === "snap") return k < 0.25 ? seg(k, 0, 0.25) : k < 0.33 ? 1 - seg(k, 0.25, 0.33) : k < 0.8 ? seg(k, 0.33, 0.55) : 1 - seg(k, 0.8, 1);
      return 0.6 * g.e;
    }
    // The chest's lid: coins opens wide; crab lifts it a crack, holds, then slams it; burp lifts it a moment.
    function chestOpen() {
      const g = now("chest");
      if (!g) return null;
      const k = g.k;
      if (g.gag === "coins") return g.e;
      if (g.gag === "crab") return k < 0.75 ? 0.38 * seg(k, 0.05, 0.3) : 0.38 * (1 - seg(k, 0.75, 0.82));
      return 0.28 * Math.sin(Math.PI * Math.min(1, k / 0.6)) * (k < 0.6 ? 1 : 0);
    }
    // The wreck creaks: a small rock about its middle on the sand (radians), with the flag.
    function wreckRock() { const g = now("wreck"); return g && g.gag === "flag" ? 0.035 * Math.sin(g.k * Math.PI * 3) * g.e : 0; }
    // A plant rustles: extra shear on that weed.
    function plantShear(i) { const g = now("plant", i); return g ? Math.sin(g.k * Math.PI * 5) * 0.22 * g.e : 0; }
    // The crab: wave lifts and waves both claws (claw beyond 1 lifts higher, opens wider); scuttle runs sideways and back.
    function crabBody() {
      const g = now("crab");
      if (!g) return null;
      if (g.gag === "wave") return { dx: 0, claw: 1 + 0.6 * Math.sin(g.k * Math.PI * 8) * g.e, walk: 0, lift: Math.sin(g.k * Math.PI * 4) * 2 * g.e };
      return { dx: Math.sin(g.k * TAU) * 16 * g.e, claw: 0.4, walk: g.k * 22, lift: 0 };
    }
    // The visiting turtle: into its shell, one eye peeks out, back out. 0 out … 1 in; it stops while in.
    function turtleShell() {
      const g = now("turtle");
      if (!g) return 0;
      const k = g.k;
      return k < 0.45 ? seg(k, 0, 0.18) : k < 0.8 ? 1 - 0.38 * seg(k, 0.45, 0.6) : 0.62 * (1 - seg(k, 0.8, 1));
    }
    // A season prop wobbles about its base; the holiday prop wobbles less and lights up (its night glow, its sparkles).
    function seasonTilt(i) { const g = now("season", i); return g ? Math.sin(g.k * Math.PI * 6) * 0.25 * g.e : 0; }
    function holiday() { const g = now("holiday"); return g ? { tilt: Math.sin(g.k * Math.PI * 5) * 0.12 * g.e, glow: g.e, k: g.k } : null; }

    // The food tin's lid: flips open, holds a beat, settles shut.
    function tinLid() { const g = now("tin"); return g ? g.e : 0; }

    // ---------- the extra bits each gag draws ----------
    const glint = (g, x, y, r, a) => {
      if (a <= 0.01) return;
      g.save(); g.globalAlpha *= a; g.fillStyle = S.P.pearl; g.beginPath();
      for (let j = 0; j < 8; j++) { const rr = j % 2 ? r * 0.28 : r, an = j * Math.PI / 4; g.lineTo(x + Math.cos(an) * rr, y + Math.sin(an) * rr); }
      g.closePath(); g.fill();
      const rg = g.createRadialGradient(x, y, 0, x, y, r * 1.8); rg.addColorStop(0, S.P.pearlGlow); rg.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = rg; g.beginPath(); g.arc(x, y, r * 1.8, 0, TAU); g.fill(); g.restore();
    };
    // After D.clam: the glint on the pearl, or the ring it spits.
    function drawClam(g, x, y) {
      const q = now("clam");
      if (!q) return;
      if (q.gag === "snap") glint(g, x, y - 3, 4.5, seg(q.k, 0.5, 0.6) * (1 - seg(q.k, 0.72, 0.85)));
      else if (q.k > 0.3) {
        const u = (q.k - 0.3) / 0.7, r = 2 + u * 7;
        g.save(); g.globalAlpha *= 1 - u; g.strokeStyle = S.P.bubbleEdge; g.lineWidth = 1.2;
        g.beginPath(); g.ellipse(x + 2, y - 8 - u * 26, r, r * 0.4, 0, 0, TAU); g.stroke(); g.restore();
      }
    }
    // After D.chest (y: the sand line): coins wobble up and settle; a crab's eyes peek over the rim; a burp of bubbles.
    function drawChest(g, x, y) {
      const q = now("chest");
      if (!q) return;
      const top = y - 8, c = S.P.chest;
      if (q.gag === "coins") {
        for (let j = 0; j < 3; j++) {
          const k = (q.k - 0.15 - j * 0.06) / 0.6;
          if (k <= 0 || k >= 1) continue;
          const h = Math.sin(Math.PI * k) * (9 + j * 3), wob = Math.sin(k * Math.PI * 4 + j) * 0.5;
          g.save(); g.translate(x - 5 + j * 5, top - 1 - h); g.scale(Math.abs(Math.cos(k * Math.PI * 2 + j)) * 0.8 + 0.2, 1); g.rotate(wob);
          g.fillStyle = c.gold; g.beginPath(); g.arc(0, 0, 2.6, 0, TAU); g.fill();
          g.strokeStyle = c.band; g.lineWidth = 0.7; g.stroke(); g.restore();
        }
        glint(g, x + 4, top - 2, 3.2, Math.sin(Math.PI * Math.min(1, Math.max(0, (q.k - 0.4) / 0.3))));
      } else if (q.gag === "crab") {
        const up = q.k < 0.75 ? seg(q.k, 0.2, 0.4) : 1 - seg(q.k, 0.75, 0.8), look = Math.sin(q.k * Math.PI * 4) * 2;
        if (up > 0.02) {
          const C = A.SPECIES.crab[S.mode], e = S.mode === "dark" ? "#d6ecef" : "#ffffff";
          g.save(); g.beginPath(); g.rect(x - 12, top - 14, 24, 14); g.clip();
          for (const sd of [-1, 1]) {
            const ex = x + sd * 3.5 + look, ey = top + 2 - up * 7;
            g.strokeStyle = C.body; g.lineWidth = 1.4; g.beginPath(); g.moveTo(x + sd * 3, top + 3); g.lineTo(ex, ey); g.stroke();
            g.fillStyle = e; g.beginPath(); g.arc(ex, ey, 1.9, 0, TAU); g.fill();
            g.fillStyle = "#14262c"; g.beginPath(); g.arc(ex + look * 0.25, ey, 0.9, 0, TAU); g.fill();
          }
          g.restore();
        }
        if (q.k >= 0.8 && !(q.q.fired & 1)) { q.q.fired |= 1; for (let j = 0; j < 4; j++) S.addBubble(x - 8 + j * 5, top - 1, 1.2 + Math.random(), 18 + Math.random() * 10); }
      } else if (q.k >= 0.15 && !(q.q.fired & 1)) {
        q.q.fired |= 1;
        for (let j = 0; j < 8; j++) S.addBubble(x + (Math.random() - 0.5) * 10, top - 2 - j * 4, 1.4 + Math.random() * 2.2, 24 + Math.random() * 16);
      }
    }
    // After D.wreck (at: { x, y, w }): the goby pops out of the bow porthole and back; an octopus arm curls out of the
    // hold; a tattered flag flaps from the broken mast.
    function drawWreck(g, at) {
      const q = now("wreck");
      if (!q || !S.D.wreckSpot) return;
      const kk = at.w / 200;
      if (q.gag === "goby") {
        const p = S.D.wreckSpot(at.x, at.y, at.w, { u: 0.8, v: 0.35 }), out = Math.sin(Math.PI * Math.min(1, q.k)) * 10 * kk;
        const C = S.P.wreck;
        g.save(); g.translate(p.x + out, p.y - Math.sin(q.k * Math.PI * 6) * 0.8 * q.e); g.rotate(-0.14);
        g.fillStyle = C.goby; g.beginPath(); g.ellipse(1.5 * kk, 0, 5 * kk, 3.2 * kk, 0, 0, TAU); g.fill();
        g.beginPath(); g.moveTo(-3 * kk, 0); g.lineTo(-6.5 * kk, -2.4 * kk); g.lineTo(-6.5 * kk, 2.4 * kk); g.closePath(); g.fill();
        S.D.parts.eye(g, 4 * kk, -0.8 * kk, 1.4 * kk, { mode: S.mode });
        g.restore();
        // the porthole's rim drawn over its tail end, so it comes OUT of the hole
        g.save(); g.strokeStyle = C.seam; g.lineWidth = 2 * kk; g.beginPath(); g.arc(p.x, p.y, 5.6 * kk, 0, TAU); g.stroke(); g.restore();
      } else if (q.gag === "arm") {
        const p = S.D.wreckSpot(at.x, at.y, at.w, { u: 0.34, v: 0.55 }), C = A.SPECIES.octopus[S.mode], L = 20 * kk * q.e, n = 10;
        g.save(); g.fillStyle = C.body;
        let x = p.x, y = p.y, a = -Math.PI * 0.62;
        for (let j = 0; j < n; j++) {
          const u = j / n, r = (2.6 - 1.9 * u) * kk;
          g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
          a += (0.08 + u * 0.5) * (0.6 + 0.4 * Math.sin(q.k * Math.PI * 3)) ;
          x += Math.cos(a) * L / n; y += Math.sin(a) * L / n;
        }
        g.fillStyle = C.belly;
        for (let j = 1; j < 5; j++) { const u = j / n; g.beginPath(); g.arc(p.x + (x - p.x) * u * 0.9, p.y + (y - p.y) * u * 0.9, 0.7 * kk, 0, TAU); g.fill(); }
        g.restore();
      } else {
        const p = S.D.wreckSpot(at.x, at.y, at.w, { u: 0.55, v: -1 }), fw = 14 * kk, fh = 9 * kk, a = q.e;
        if (a < 0.02) return;
        g.save(); g.globalAlpha *= a; g.fillStyle = S.P.season.flag[0]; g.beginPath(); g.moveTo(p.x, p.y);
        for (let j = 0; j <= 6; j++) { const u = j / 6; g.lineTo(p.x + u * fw, p.y + Math.sin(q.k * 18 - u * 4) * 2 * u * kk); }
        for (let j = 6; j >= 0; j--) { const u = j / 6; g.lineTo(p.x + u * fw * (j % 2 ? 0.86 : 1), p.y + fh + Math.sin(q.k * 18 - u * 4) * 2 * u * kk); }
        g.closePath(); g.fill(); g.restore();
      }
    }
    // After a plant: a small fish darts out of it and away to the open side, fading as it goes.
    function drawPlant(g, i, x, top, base) {
      const q = now("plant", i);
      if (!q || q.k < 0.12) return;
      const u = (q.k - 0.12) / 0.88, dir = x < S.W / 2 ? 1 : -1, sp = A.SPECIES.guppy;
      g.save(); g.globalAlpha *= Math.min(1, u * 5) * (1 - seg(u, 0.6, 1));
      g.translate(x + dir * (4 + 80 * s(u)), (top + base) / 2 - 18 * s(u)); g.scale(dir * 0.5, 0.5); g.rotate(-0.15);
      S.D.creature(g, "guppy", sp.len, { mode: S.mode, c: sp[S.mode], t: S.t, wag: Math.sin(S.t * 24) * 0.45 });
      g.restore();
    }
    // After the tin (y: the sand line): the food it now drops, named in small type rising out of it as the lid opens.
    function drawTin(g, x, y, kind) {
      const q = now("tin");
      if (!q) return;
      g.save(); g.globalAlpha *= q.e; g.font = "600 10px -apple-system, system-ui, sans-serif"; g.textAlign = "center";
      g.fillStyle = S.mode === "dark" ? "#e8eef2" : "#21333b"; g.fillText(kind, x, y - 20 - 6 * s(q.k)); g.restore();
    }
    // After the holiday prop: a few glints blink around it (the tree's lights, the eggs' shine).
    function drawHoliday(g, x, y) {
      const h = holiday();
      if (!h) return;
      [[-6, -6], [5, -12], [-2, -19], [6, -22]].forEach(([dx, dy], j) => glint(g, x + dx, y + dy, 2.4, h.glow * (0.5 + 0.5 * Math.sin(h.k * Math.PI * 8 + j * 1.7))));
    }

    // ---------- fish gags (Round 9 piece 2; A.FISH_GAGS, one per species) ----------
    // fishLive: key → { gag, born, dur, level, fired }; fishPrev: key → { end, level } for the 3 s escalation;
    // fx: loose bits in tank coordinates: sand ends inside its gag; ink lingers up to INK_LIFE s after its puff.
    const fishLive = new Map(), fishPrev = new Map(), fx = [];
    // Octopus ink (Round 11, ruled 2026-11-14 "more realistic"): a dense blob the octopus's own size (the decoy real
    // ones leave) that holds a beat, then a stream from its siphon for INK_JET_S as it jets away; every puff billows
    // out fast then slower, curls on the current, thins as it spreads, and is gone by INK_LIFE s. Soft-edged, so the
    // overlaps read as one smoky cloud. At most INK_MAX puffs.
    const INK_JET_S = 0.35, INK_RATE = 110, INK_MAX = 140, INK_LIFE = 3.6, jets = new Map();
    function inkPuff(x, y, vx, vy, L, level, core) {
      if (fx.filter((p) => p.kind === "ink").length >= INK_MAX) return;
      const big = 1 + 0.25 * level;
      fx.push({ kind: "ink", x, y, vx, vy, r: L * (core ? 0.1 : 0.05), grow: L * (core ? 0.22 : 0.16 + Math.random() * 0.14) * big, born: S.t,
        life: (core ? 2.9 : 2.2) + Math.random() * (INK_LIFE - 2.9), hold: core ? 0.5 : 0, seed: Math.random() * TAU,
        stretch: core ? 1 : 1 + Math.random() * 1.2, ang: Math.atan2(vy, vx) });
    }
    const dirOf = (f) => (f.faceA < 0 ? -1 : 1);
    // Start a fish's gag. → its name, or null (reduced motion, a crab/turtle, or one still playing on it).
    function playFish(f) {
      if (!f || S.reduced) return null;
      const gag = A.fishGag(f.sp && f.sp.id);
      if (!gag || fishLive.has(f.key)) return null;
      const level = A.fishLevel(fishPrev.get(f.key), S.t), L = f.sp.len * (f.depth || 1);
      fishLive.set(f.key, { gag, born: S.t, dur: A.fishGagS(gag, level), level, fired: 0 });
      if (gag === "ink") {   // the jet (it shoots up and off to one side) and the decoy blob it leaves where it was
        const side = Math.random() < 0.5 ? -1 : 1;
        f.vy -= 70 + 20 * level; f.vx += side * 30;
        jets.set(f.key, { until: S.t + INK_JET_S * (1 + 0.3 * level), level, carry: 0 });
        for (let j = 0; j < 7 + level * 3; j++) inkPuff(f.x + (Math.random() - 0.5) * L * 0.18, f.y + L * 0.22 + (Math.random() - 0.5) * L * 0.14,
          (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 8, L, level, true);
      }
      S.schedule();
      return gag;
    }
    function fishNow(key) {
      const q = fishLive.get(key);
      if (!q) return null;
      const k = Math.min(1, (S.t - q.born) / q.dur);
      return { gag: q.gag, k, e: A.gagEnv(k), amp: 1 + 0.35 * q.level, q };
    }
    // What a fish's gag does to its drawing this frame, or null. Every field optional; scene.js drawFish applies them:
    //   dx, dy (px, before its scale) · rot (radians, added to its tilt) · sx, sy (× its scale) · alpha (× its alpha)
    //   wag, puff, pulse, flare (replace what drawCreature gets).
    function fishBody(f) {
      const g = fishNow(f.key);
      if (!g) return null;
      const { k, e, amp } = g, PI = Math.PI;
      switch (g.gag) {
        case "puff": {   // puffs into a spiky ball fast, holds (longer each repeat), deflates slowly; floats up a touch
          const hold = 0.55 + 0.1 * g.q.level, p = k < 0.12 ? seg(k, 0, 0.12) : k < hold ? 1 : 1 - seg(k, hold, 1);
          return { puff: Math.min(1.6, p * (1 + 0.3 * g.q.level)), dy: -5 * p * amp, rot: Math.sin(k * PI * 6) * 0.07 * p };
        }
        case "ink": {   // the jet stroke: arms spread wide, then it glides (scene.js gives it the push)
          return { pulse: k < 0.3 ? seg(k, 0, 0.08) * (1 - seg(k, 0.2, 0.3) * 0.6) : 0.4 * (1 - seg(k, 0.3, 1)), sy: 1 + 0.12 * Math.sin(PI * Math.min(1, k / 0.3)) };
        }
        case "roll": {   // a barrel roll: belly-up and round, once per level
          const a = TAU * (1 + g.q.level) * s(k);
          return { sy: Math.cos(a), dy: -6 * Math.sin(PI * k) * amp };
        }
        case "loop": {   // a slow loop-the-loop seen from above: it rises toward the glass, foreshortens, comes round
          const a = TAU * s(k), up = Math.sin(a / 2);
          return { sx: Math.cos(a), sy: 1 + 0.18 * up * amp, dy: -16 * up * amp };
        }
        case "flare":   // fins wide, a shiver of pride
          return { flare: e * Math.min(1.6, amp), sx: 1 + 0.05 * e, sy: 1 + 0.08 * e, rot: Math.sin(k * PI * 14) * 0.03 * e };
        case "dizzy": {   // spins (once more per level), then wobbles backwards a moment, stars round its head
          const spin = TAU * (1 + g.q.level) * seg(k, 0, 0.42), back = seg(k, 0.45, 0.72) * (1 - seg(k, 0.8, 1));
          return { rot: spin + Math.sin(k * PI * 10) * 0.14 * back, dx: -dirOf(f) * 14 * back * amp, wag: Math.sin(S.t * 18) * 0.5 * back || undefined };
        }
        case "vanish": {   // turns edge-on and all but vanishes, then turns back (holds longer each repeat)
          const w = k < 0.3 ? seg(k, 0, 0.3) : k < 0.62 + 0.08 * g.q.level ? 1 : 1 - seg(k, 0.62 + 0.08 * g.q.level, 1);
          return { sx: 1 - 0.93 * w, alpha: 1 - 0.7 * w };
        }
        case "crunch": {   // three chomps (nose dips), then a puff of sand out the back
          const ch = k < 0.5 ? Math.abs(Math.sin(k * PI * 6)) * (1 - seg(k, 0.4, 0.5)) : 0;
          if (k >= 0.55 && !(g.q.fired & 1)) {
            g.q.fired |= 1;
            const L = f.sp.len * (f.depth || 1), d = dirOf(f);
            for (let j = 0; j < 9 + 4 * g.q.level; j++) fx.push({ kind: "sand", x: f.x - d * L * 0.42, y: f.y + (Math.random() - 0.3) * L * 0.12,
              vx: -d * (10 + Math.random() * 26), vy: (Math.random() - 0.6) * 14, r: 0.8 + Math.random() * 1.1, grow: 0, born: S.t, life: 0.8 + Math.random() * 0.4 });
          }
          return { rot: ch * 0.12, sy: 1 - 0.07 * ch, sx: 1 + 0.04 * ch };
        }
        case "dance":   // a quick tail-wiggle dance: tail flicks, body rocks, little hops
          return { wag: Math.sin(k * PI * 12) * 0.7 * e * Math.min(1.3, amp), rot: Math.sin(k * PI * 6) * 0.2 * e, dy: -Math.abs(Math.sin(k * PI * 6)) * 4 * e * amp };
        case "rise": {   // pulses up fast, drifts back down slow
          const up = k < 0.28 ? s(k / 0.28) : 1 - s((k - 0.28) / 0.72);
          return { dy: -26 * up * amp, pulse: k < 0.28 ? Math.abs(Math.sin(k * PI * 9)) : 0.15 * (1 - seg(k, 0.28, 0.6)) };
        }
        default: {   // flip: a happy hop and a somersault
          return { rot: -TAU * s(k), dy: -8 * Math.sin(PI * k) * amp };
        }
      }
    }
    // After the fish (far layer): the ink, the sand, a dizzy fish's stars. get(key) → that fish now, or undefined.
    function drawFishFx(g, get) {
      for (const p of fx) {
        const age = S.t - p.born, u = Math.min(1, age / p.life), m = (1 - Math.exp(-age * 2.2)) / 2.2;
        const x = p.x + p.vx * m, y = p.y + p.vy * m + (p.kind === "sand" ? 10 * age * age : 0), r = p.r + p.grow * s(u);
        if (p.kind === "ink") { drawInk(g, p, age, u); continue; }
        g.save(); g.globalAlpha *= 0.9 * (1 - s(u)); g.fillStyle = S.P.sand[1];
        g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.restore();
      }
      for (const [key, q] of fishLive) {
        if (q.gag !== "dizzy") continue;
        const f = get(key), k = Math.min(1, (S.t - q.born) / q.dur);
        if (!f || k < 0.38) continue;
        const L = f.sp.len * (f.depth || 1), a = seg(k, 0.38, 0.5) * (1 - seg(k, 0.85, 1));
        for (let j = 0; j < 3; j++) {
          const an = S.t * 5 + j * TAU / 3;
          glint(g, f.x + Math.cos(an) * L * 0.32, f.y - L * 0.42 + Math.sin(an) * L * 0.08, 2.6, a * (0.7 + 0.3 * Math.sin(an)));
        }
      }
    }
    // One puff of ink: billows (fast, then slower), curls on the current, thins as it spreads; a soft edge, a dense core.
    function drawInk(g, p, age, u) {
      const live = Math.max(0, age - p.hold), m = (1 - Math.exp(-live * 1.8)) / 1.8;
      const curl = s(Math.min(1, live / 1.2)) * p.grow * 0.5;
      const x = p.x + p.vx * m + Math.sin(live * 1.3 + p.seed) * curl, y = p.y + p.vy * m - 4 * live + Math.cos(live * 0.9 + p.seed) * curl * 0.5;
      const r = p.r + p.grow * (1 - Math.exp(-live * 1.5)), dense = Math.min(1, Math.pow(p.r / r, 0.55) * 1.15), a = dense * (1 - s(Math.max(0, (u - 0.35) / 0.65)));
      if (a < 0.01 || !(r > 0)) return;
      const dark = S.mode === "dark", ink = dark ? "4,3,9" : "28,20,24";
      g.save(); g.globalAlpha *= (dark ? 0.85 : 0.72) * a; g.translate(x, y); g.rotate(p.ang); g.scale(1 + (p.stretch - 1) * s(Math.min(1, live)), 1);
      const rg = g.createRadialGradient(0, 0, 0, 0, 0, r);
      rg.addColorStop(0, `rgba(${ink},1)`); rg.addColorStop(0.45, `rgba(${ink},0.6)`); rg.addColorStop(1, `rgba(${ink},0)`);
      g.fillStyle = rg; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); g.restore();
    }
    // While an octopus jets, its siphon (under the mantle, trailing the way it goes) streams ink. get(key) → that fish.
    function stepJets(get) {
      for (const [key, j] of jets) {
        const f = get && get(key);
        if (!f || S.t >= j.until || S.reduced) { jets.delete(key); continue; }
        const L = f.sp.len * (f.depth || 1), v = Math.hypot(f.vx || 0, f.vy || 0) || 1;
        j.carry += INK_RATE * (1 + 0.3 * j.level) * Math.min(0.1, Math.max(0, S.t - (j.at ?? S.t))); j.at = S.t;
        for (; j.carry >= 1; j.carry--) inkPuff(f.x - (f.vx || 0) / v * L * 0.2 + (Math.random() - 0.5) * L * 0.1, f.y + L * 0.25,
          -(f.vx || 0) * 0.3 + (Math.random() - 0.5) * 26, -(f.vy || 0) * 0.3 + (Math.random() - 0.5) * 18, L, j.level, false);
      }
    }
    function stepFish() {
      for (const [key, q] of fishLive) if (S.t - q.born >= q.dur || S.reduced) { fishLive.delete(key); fishPrev.set(key, { end: q.born + q.dur, level: q.level }); }
      for (let j = fx.length - 1; j >= 0; j--) if (S.t - fx[j].born >= fx[j].life || S.reduced) fx.splice(j, 1);
    }

    return { play, now, step: (get) => { step(); stepJets(get); stepFish(); }, busy: () => busy() || fishLive.size > 0 || fx.length > 0 || jets.size > 0, clamOpen, chestOpen, wreckRock, plantShear, crabBody, turtleShell, seasonTilt, holiday,
      tinLid, drawTin, drawClam, drawChest, drawWreck, drawPlant, drawHoliday, playFish, fishBody, drawFishFx,
      dev: { live: () => [...live.values()].map((q) => ({ id: q.id, i: q.i, gag: q.gag })), counts: () => Object.fromEntries(counts),
        fish: () => [...fishLive].map(([key, q]) => ({ key, gag: q.gag, level: q.level })), fx: () => fx.length } };
  }
  return { create };
})();
