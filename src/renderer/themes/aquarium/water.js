"use strict";
// Aquarium: the water itself (SPEC "Themes" › Aquarium › Water). The rules are pure in src/lib/aquariumwater.js
// (CRWater); this file holds the moving parts and draws them, called from scene.js's loop:
//   net     the net of light near the surface. Two small tiles whose points EACH wander on their own path
//           (CRWater.netPoints), so its lines part, meet and cross at different times: never one sheet sliding
//           (ruled 2026-11-13 6:19 PM CST). Recomputed a few times a second, laid over the water at two sizes.
//   shafts  3 to 5 soft shafts of light from the surface, each swaying and fading on its own, leaning with the
//           Central hour (left before noon, right after), dimmed by passing cloud; at night one pale moonbeam.
// Both are their own half-resolution canvases under the fish (scene.js inserts them). What they may add to the water
// is what test/aquarium.test.js's contrast test models: at most ONE palette ray over ONE palette caustic.
//   net:    the two tiles are added ("lighter") at half strength each, so their sum is never over 1, and the canvas's
//           opacity is the palette caustic's alpha × cloud (cloud only dims).
//   shafts: drawn with the palette's ray color only, each inside its own lane (CRWater.shafts), three nested wedges at
//           a third of its strength each, so no spot gets more than one ray.
// The plan limit keeps its own light: the shafts fade out while it shows. Reduced motion: both drawn once, still.
//   air     the vent's column of bubbles, how every bubble rises and pops, the betta's gulp and nest ("air" below).
//   drift   the specks carried by the current, the wake a hurrying fish leaves in them and in the bubbles, the sand a
//           fish, the crab or the parrotfish kicks up, how far each plant leans, who steps aside for the shark.
//   weather the user's sky now (S.weather(), lib/aquariumweather.js CRWeather; SPEC "Themes" › Weather): cloud dims the net and
//           the shafts (never brightens), rain fizzes in at the surface as tiny bubbles that dive and rise back, a
//           thunderstorm flickers lightning, wind strengthens the current and speeds the net. No weather → as before.
//   glow    night plankton (SPEC "Themes" › Night plankton): specks twinkle and flare where stirred, sparks trail a
//           swimming fish, the vent's column and the rain. Its own canvas ABOVE the veil (S.insertGlow), under the near one.

globalThis.AquaWater = (() => {
  const TILE = 128, RES = 0.5;
  const NET_A = 160, NET_B = 230;   // one tile's width on screen, px: the two sizes the net is laid at
  const rgba = (s) => { const m = String(s).match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] == null ? 1 : m[3] }; };

  // S: { Wt (CRWater), D (AquaDraw), t, W, H, floorY, P, reduced, phone, insert(el), light() → { lean, sun, moon }, muted(),
  //      fish (Map), bubbles (the scene's array), addBubble(x, y, r, v, quiet), sandLift(x), avoid() → x's on the sand,
  //      ventOff(), canGulp(fish), nestSide() → −1 | 1, plants() → [{ x, top, base }], personalityOf(id),
  //      weather() → { sky, rain, storm, wind } | null, night() → 0..1 (A.nightLevel), insertGlow(el) }
  function create(S) {
    const Wt = S.Wt, Wx = globalThis.CRWeather;
    const wxNow = () => (Wx && S.weather ? S.weather() : null);
    // The light the sky lets through at t: the user's cloud when there is a reading, else the old passing cloud.
    const lit = (t) => { const x = wxNow(); return x ? Wx.lightFactor(Wt.cloud(t), x.sky) : Wt.cloud(t); };
    const mk = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
    const layer = () => { const c = mk(1, 1); c.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;"; S.insert(c); return c; };
    const shaftCv = layer(), netCv = layer();
    const gs = shaftCv.getContext("2d"), gn = netCv.getContext("2d");
    const tiles = [3, 11].map((seed) => { const cv = mk(TILE, TILE), g = cv.getContext("2d");
      return { seed, cv, g, img: g.createImageData(TILE, TILE), bytes: new Uint8Array(TILE * TILE), ready: false }; });
    const netEvery = S.phone ? 1 / 12 : 1 / 20;    // one tile a tick, in turn: each is redone 6 (phone) or 10 times a second
    const shaftEvery = S.phone ? 1 / 10 : 1 / 15;
    let w = 0, h = 0, netAt = -1e9, shaftAt = -1e9, turn = 0, dirty = true, mute = 0, muteAt = null, shownOp = "";
    let netT = null, drawT = null, skyWas = null, flashAt = null, flashWas = false;
    const stats = { tiles: 0, tileMs: 0, shafts: 0, flashes: 0, rain: 0, glow: 0 };
    // Lightning (a thunderstorm only): every 25 to 70 s a double flicker, 0.12 s on, 0.1 s off, 0.18 s on.
    function flashing(t, live) {
      const x = wxNow();
      if (!live || !x || !x.storm) { flashAt = null; return false; }
      if (flashAt == null || flashAt - t > 70) flashAt = t + rnd(25, 70);
      const u = t - flashAt;
      if (u >= 0.4) { flashAt = t + rnd(25, 70); return false; }
      const on = (u >= 0 && u < 0.12) || (u >= 0.22 && u < 0.4);
      if (on && !flashWas && u < 0.12) stats.flashes++;
      return on;
    }

    function resize() {
      const nw = Math.max(1, Math.round(S.W * RES)), nh = Math.max(1, Math.round(S.H * RES));
      if (nw === w && nh === h) { dirty = true; return; }
      w = nw; h = nh;
      for (const c of [shaftCv, netCv, glowCv]) { c.width = w; c.height = h; }
      glowShown = false;   // sizing a canvas clears it
      dirty = true;
    }
    function setColors() { for (const t of tiles) t.ready = false; dirty = true; sprite = null; }

    // One tile's net at time t, in the palette caustic's color at full strength (the canvas's opacity sets how bright).
    function tile(k, t) {
      const T = tiles[k], t0 = performance.now(), c = rgba(S.P.caustic), d = T.img.data;
      Wt.netAlpha(Wt.netPoints(t, T.seed, 12, TILE), TILE, T.bytes);
      for (let i = 0, o = 0; i < T.bytes.length; i++, o += 4) { d[o] = c.r; d[o + 1] = c.g; d[o + 2] = c.b; d[o + 3] = T.bytes[i]; }
      T.g.putImageData(T.img, 0, 0); T.ready = true;
      stats.tiles++; stats.tileMs += performance.now() - t0;
    }
    function drawNet(t) {
      gn.setTransform(1, 0, 0, 1, 0, 0);
      gn.globalCompositeOperation = "source-over"; gn.globalAlpha = 1;
      gn.clearRect(0, 0, w, h);
      gn.globalCompositeOperation = "lighter"; gn.globalAlpha = 0.5;
      [[NET_A, 0, 0], [NET_B, 37, 61]].forEach(([size, ox, oy], k) => {
        const s = (size * RES) / TILE;
        gn.setTransform(s, 0, 0, s, ox * RES, oy * RES);
        gn.fillStyle = gn.createPattern(tiles[k].cv, "repeat");
        gn.fillRect(-ox * RES / s, -oy * RES / s, w / s, h / s);
      });
      // Strongest near the surface, gone above the sand.
      gn.setTransform(1, 0, 0, 1, 0, 0);
      gn.globalCompositeOperation = "destination-in"; gn.globalAlpha = 1;
      const m = gn.createLinearGradient(0, 0, 0, h);
      m.addColorStop(0, "rgba(0,0,0,1)"); m.addColorStop(0.45, "rgba(0,0,0,0.55)"); m.addColorStop(0.92, "rgba(0,0,0,0)"); m.addColorStop(1, "rgba(0,0,0,0)");
      gn.fillStyle = m; gn.fillRect(0, 0, w, h);
      gn.globalCompositeOperation = "source-over";
      const op = (rgba(S.P.caustic).a * Math.min(1, Math.max(0, lit(t)))).toFixed(3);
      if (op !== shownOp) { shownOp = op; netCv.style.opacity = op; }
    }
    function drawShafts(t) {
      gs.setTransform(1, 0, 0, 1, 0, 0);
      gs.globalAlpha = 1;
      gs.clearRect(0, 0, w, h);
      const share = 1 - mute;
      if (!(share > 0.01)) return;
      const depth = S.floorY * 0.85 * RES, c = rgba(S.P.ray);
      const fall = gs.createLinearGradient(0, 0, 0, depth);
      fall.addColorStop(0, S.P.ray); fall.addColorStop(1, `rgba(${c.r},${c.g},${c.b},0)`);
      gs.fillStyle = fall;
      // A lightning flash: no shafts this frame, one wash of the ray color over the whole width at 0.8 of one ray,
      // fading down the depth (still never more than one ray on any spot).
      if (flashWas) { gs.globalAlpha = 0.8 * share; gs.fillRect(0, 0, w, depth); gs.globalAlpha = 1; return; }
      for (const s of Wt.shafts(t, S.W, S.light(), lit(t))) {
        const a = Math.min(1, Math.max(0, s.a * share)) / 3, x = s.x * RES, bx = x + s.lean * depth;
        if (!(a > 0)) continue;
        gs.globalAlpha = a;
        for (const k of [1, 0.72, 0.44]) {   // nested: soft at its edges, brightest down its middle, never over one ray
          const top = (s.w * RES * k) / 2, bot = top * s.spread;
          gs.beginPath(); gs.moveTo(x - top, 0); gs.lineTo(x + top, 0); gs.lineTo(bx + bot, depth); gs.lineTo(bx - bot, depth); gs.closePath(); gs.fill();
        }
        stats.shafts++;
      }
      gs.globalAlpha = 1;
    }

    // Called once a frame (and once for a still frame). Nothing is redone before it is due.
    function draw() {
      if (!w || !S.W) return;
      const still = !!S.reduced, t = still ? 0 : S.t;
      drawGlow();
      // The plan limit's own light wins: the shafts ease out over about 2 s, and back.
      const want = S.muted() ? 1 : 0;
      if (still || muteAt == null) mute = want; else if (mute !== want) mute += Math.sign(want - mute) * Math.min(Math.abs(want - mute), Math.max(0, t - muteAt) / 2);
      muteAt = t;
      // A new sky (a reading, or the dev override) redraws even a still frame.
      const x = wxNow(), sk = x ? x.sky : null;
      if (sk !== skyWas) { skyWas = sk; dirty = true; }
      // The net's own clock runs at the wind's pace (added up, never rescaled, or it would jump).
      if (netT == null || drawT == null || t < drawT) netT = t; else netT += (t - drawT) * windK;
      drawT = t;
      const fl = flashing(t, !still && !S.muted()), edge = fl !== flashWas;
      flashWas = fl;
      const fresh = dirty || tiles.some((T) => !T.ready);
      if (still && !fresh) return;
      if (fresh) { tile(0, netT); tile(1, netT); turn = 0; netAt = t; drawNet(t); }
      else if (t - netAt >= netEvery || t < netAt) { tile(turn, netT); turn = 1 - turn; netAt = t; drawNet(t); }
      if (fresh || edge || t - shaftAt >= shaftEvery || t < shaftAt) { shaftAt = t; drawShafts(t); }
      dirty = false;
    }
    function unmount() { shaftCv.remove(); netCv.remove(); glowCv.remove(); }

    // ---------- air ----------
    // Bubbles come from a vent in the sand, never from a fish's mouth (real fish do not breathe out air): a thin
    // column in breaths. Every bubble in the tank (S.bubbles: the vent's, the clam's, the bursts) rises by
    // CRWater.bubbleStep and pops into a small ring at the surface, which is the top edge (no waterline is drawn).
    // A fish that eats a pellet near the top lets one or two go and leaves a ring; the betta goes up for a gulp of
    // air while it works and keeps a nest of small bubbles in a top corner.
    const rings = [];   // at the surface: { x, born, big }
    const RING_MAX = 24, TOP_BAND = 90, RING_BAND = 46, GULP_GIVE_UP = 25;
    const rnd = (a, b) => a + Math.random() * (b - a);
    let cur = Wt.STILL, ventAt = 0, ventX = null, ventW = 0, bursts = 0, windK = 1, rainDue = 0;
    const RAIN_MAX = 60;
    const hands = [];   // The user's swipe's wakes (CRWater.swipeStep), at most 24
    function stir(wk) { if (wk && !S.reduced) { hands.push(wk); if (hands.length > 24) hands.shift(); } }
    // What the user's swipe, or a fish the user pulls or flung, does to the water (CRWater eddies): every second stir sheds an eddy
    // off the other side, and each knocks a few motes loose behind it. Nothing is drawn but the motes.
    const eddies = [], motes = [];
    const EDDY_MAX = S.phone ? 10 : 18, MOTE_MAX = S.phone ? 40 : 80;
    let washN = 0;
    function wash(wk, speed, len) {
      if (!wk || S.reduced || S.muted() || !Number.isFinite(speed)) return;
      const L = len || 0, n = washN++;
      if (n % 2 === 0 && speed >= Wt.EDDY_MIN_V) { eddies.push(Wt.eddyOf(wk, speed, L, n % 4 === 0 ? 1 : -1)); if (eddies.length > EDDY_MAX) eddies.shift(); }
      const w = 5 + L * 0.3, v = Math.min(200, speed * 0.2);
      for (let i = (L ? 2 : 1) + (speed > 700 ? 1 : 0); i > 0; i--) { const o = rnd(-w, w);
        motes.push(Wt.mote(wk.x - wk.ux * L * 0.3 - wk.uy * o + rnd(-2, 2), wk.y - wk.uy * L * 0.3 + wk.ux * o + rnd(-2, 2), wk.ux * v, wk.uy * v));
        if (motes.length > MOTE_MAX) motes.shift(); }
    }
    function ring(x, big) { if (rings.length < RING_MAX) rings.push({ x, born: S.t, big: !!big }); }
    function vent() {
      if (ventX == null || ventW !== S.W) { ventW = S.W; ventX = Wt.ventSpot(S.W, S.phone, S.avoid ? S.avoid() : []); }
      return { x: ventX, y: S.floorY + 3 - (S.sandLift ? S.sandLift(ventX) : 0) };
    }
    const mouth = (f) => f.x + (f.face < 0 ? -1 : 1) * f.sp.len * 0.45 * (f.depth || 1);
    // Called once a step, after the fish have moved.
    function step(dt) {
      const off = !!S.reduced || S.muted();   // reduced motion, and the plan limit's quiet water
      const wx = wxNow();
      // Wind: the current grows with it, eased over about 20 s so a new reading never jolts the water.
      const wk = wx && Wx ? Wx.windK(wx.wind) : 1;
      windK += (wk - windK) * Math.min(1, dt / 20);
      if (off) cur = Wt.STILL;
      else { const c = Wt.water(S.t); cur = windK === 1 ? c : { ...c, cx: c.cx * windK, cy: c.cy * windK }; }
      wakes = [];
      if (!off) for (const f of S.fish.values()) { if (f.sp.id === "crab" || f.riding) continue;
        const wk = Wt.wakeOf({ x: f.x, y: f.y, vx: f.vx || 0, vy: f.vy || 0, len: f.sp.len, cruise: f.sp.speed, wide: f.sp.id === "manta" });
        if (wk) wakes.push(wk); }
      // The user's finger's swipe (stir): each wake lasts RIPPLE_WAKE_S, fading.
      for (let i = hands.length - 1; i >= 0; i--) { const h = hands[i], k = 1 - (S.t - h.born) / Wt.RIPPLE_WAKE_S;
        if (k <= 0 || off) hands.splice(i, 1); else wakes.push({ ...h, force: h.force * k }); }
      if (off) { eddies.length = 0; motes.length = 0; }
      for (let i = eddies.length - 1; i >= 0; i--) if (Wt.eddyStep(eddies[i], dt)) eddies.splice(i, 1);
      for (let i = motes.length - 1; i >= 0; i--) if (Wt.moteStep(motes[i], dt, eddies, wakes, cur)) motes.splice(i, 1);
      drift(dt, off);
      glowStep(dt, off);
      const B = S.bubbles; bursts = 0;
      let wet = 0;
      for (let i = B.length - 1; i >= 0; i--) {
        const q = B[i];
        if (q.rain) wet++;
        if (wakes.length) Wt.pushed(q, wakes);
        if (eddies.length) Wt.swirl(q, eddies, dt);
        if (Wt.bubbleStep(q, dt, cur, S.t)) { B.splice(i, 1); ring(q.x, false); continue; }
        if (q.x < -20 || q.x > S.W + 20) { B.splice(i, 1); continue; }
        if (q.burst) bursts++;
      }
      if (ventAt - S.t > Wt.VENT_EVERY + 1) ventAt = S.t;   // the clock went back (a restored scene)
      if (!off && !S.ventOff() && S.W && S.t >= ventAt) {
        const v = vent();
        S.addBubble(v.x + rnd(-1.5, 1.5), v.y, rnd(0.9, 1.7), rnd(22, 30), true);
        if (Math.random() < 0.35) sparkAt(v.x, v.y - 3);
        ventAt = Wt.ventNext(S.t);
      }
      rain(dt, off, wx, wet);
      for (let i = rings.length - 1; i >= 0; i--) if (S.t - rings[i].born > (rings[i].big ? 0.9 : 0.5)) rings.splice(i, 1);
      for (const f of S.fish.values()) if (f.sp.id === "betta") betta(f, dt, off);
    }
    // Rain: drops plunge in at the surface as tiny bubbles (a quick push down, q.py, that fades) dive 40 to 70 px and rise
    // back to pop. rain × 14 a second per 1000 px of width (the phone half that), at most RAIN_MAX in the water. Quiet:
    // never a burst.
    function rain(dt, off, wx, wet) {
      const r = !off && wx && S.W ? wx.rain : 0;
      if (!(r > 0)) { rainDue = 0; return; }
      rainDue = Math.min(rainDue + r * 14 * (S.W / 1000) * (S.phone ? 0.5 : 1) * dt, 6);
      for (; rainDue >= 1 && wet < RAIN_MAX; rainDue--, wet++) {
        const n = S.bubbles.length;
        S.addBubble(rnd(4, S.W - 4), rnd(2, 10), rnd(0.6, 1.1), rnd(10, 16), true);
        if (S.bubbles.length === n) { rainDue = 0; break; }   // the tank's bubbles are full
        const q = S.bubbles[n]; q.rain = true; q.py = rnd(110, 150); stats.rain++;
        sparkAt(q.x, q.y);
      }
    }
    // The betta: every 40 to 90 s while it works it rises for a gulp (a ring, one bubble let go, two more in its nest).
    // f.gulpGo: when it set off (0: not going) · f.gulpAt: when the next is due · f.nest: how many bubbles it keeps.
    function betta(f, dt, off) {
      const working = !!(f.base && f.base.bubbles);
      if (!working) { f.gulpGo = 0; f.nest = Wt.nestAfter(f.nest, { dt }); return; }
      if (off || !S.canGulp(f)) { f.gulpGo = 0; return; }
      if (f.gulpAt == null || f.gulpAt - S.t > 95) f.gulpAt = S.t + rnd(10, 30);
      if (!f.gulpGo) { if (S.t >= f.gulpAt) { f.gulpGo = S.t; f.gulpX = f.x; } return; }
      if (f.y <= Wt.GULP_Y + 8) {
        f.gulp = 1; ring(f.x, true);
        S.addBubble(mouth(f), f.y + 2, rnd(1, 1.6), rnd(14, 20), true);
        f.nest = Wt.nestAfter(f.nest, { gulp: true, working: true });
        f.gulpGo = 0; f.gulpAt = Wt.gulpNext(S.t); f.retarget = 0;
      } else if (S.t - f.gulpGo > GULP_GIVE_UP) { f.gulpGo = 0; f.gulpAt = S.t + 20; }
    }
    // Where a betta on its way up for air heads (scene.js aim(): after the limit, a trip, food and the follower).
    const gulpTarget = (f) => (f.gulpGo ? Wt.gulpSpot(f.gulpX, S.W, f.sp.len) : null);
    // A fish ate a pellet: near the top it lets one or two small bubbles go, and right at the top leaves a ring.
    function ate(f) {
      if (!f || S.reduced || S.muted() || !(f.y < TOP_BAND)) return;
      const n = Math.random() < 0.5 ? 1 : 2;
      for (let i = 0; i < n; i++) S.addBubble(mouth(f), f.y - 2 - i * 4, rnd(0.9, 1.5), rnd(16, 24), true);
      if (f.y < RING_BAND) ring(f.x, true);
    }
    // ---------- drift ----------
    // Specks ("snow") hang in the water, carried by the current and sinking a little. A fish going well over its
    // cruising pace (rushing to a pellet, to the user's pointer, up for air, out of the shark's way) drags the specks and
    // bubbles near it along (CRWater.wakeOf). Sand flies up in a few grains where a fish comes to rest near the
    // bottom, under the crab as it walks and under the parrotfish as it grazes. Each plant leans with the current
    // and bends the way a passing fish goes (shear). Reduced motion: the specks hang still; the limit: no new sand.
    const SPECKS = S.phone ? 18 : 40, GRAIN_MAX = 90, NEAR_SAND = 48;
    let snow = null, snowW = 0, snowF = 0, wakes = [];
    const grains = [], bends = [];
    // Made once; on a new size they keep their share of the width and depth (never thrown anew, which would flicker).
    function specks() {
      if (!S.W || !(S.floorY > 0)) return [];
      if (!snow) snow = Wt.specks(SPECKS, { W: S.W, floorY: S.floorY });
      else if (snowW !== S.W || snowF !== S.floorY) for (const s of snow) { s.x *= S.W / snowW; s.y *= S.floorY / snowF; }
      snowW = S.W; snowF = S.floorY;
      return snow;
    }
    function puff(x, n) {
      if (grains.length + n > GRAIN_MAX) return;
      for (const q of Wt.sandPuff(x, S.floorY + 2 - (S.sandLift ? S.sandLift(x) : 0), Math.random, n)) grains.push(q);
    }
    // f.swam: it has been moving since it last came to rest · f.dust: s since its last small cloud.
    function kick(f, v, dt) {
      const id = f.sp.id, m = f.beh && f.beh.mode;
      if (id === "crab") {
        if (Math.abs(f.vx || 0) > 4 && f.y >= S.floorY) { f.dust = (f.dust || 0) + dt; if (f.dust >= 0.5) { f.dust = 0; puff(f.x, 3); } }
        return;
      }
      if (id === "parrot" && m === "roam" && v > 6 && f.y > S.floorY - NEAR_SAND) { f.dust = (f.dust || 0) + dt;
        if (f.dust >= 0.35) { f.dust = 0; puff(f.x - (f.face < 0 ? -1 : 1) * f.sp.len * 0.25, 3); } }
      if (v > 8) f.swam = true;
      else if (v < 3 && f.swam) { f.swam = false; if ((m === "sleep" || m === "away" || m === "rest") && f.y > S.floorY - NEAR_SAND) puff(f.x, 8); }
    }
    function drift(dt, off) {
      const box = { W: S.W, floorY: S.floorY };
      if (!S.reduced) for (const s of specks()) { s.sw = 0; if (eddies.length) Wt.swirl(s, eddies, dt); Wt.speckStep(wakes.length ? Wt.pushed(s, wakes) : s, dt, cur, box); }
      for (let i = grains.length - 1; i >= 0; i--) { if (eddies.length) Wt.swirl(grains[i], eddies, dt); if (Wt.grainStep(grains[i], dt, cur)) grains.splice(i, 1); }
      const near = [];
      for (const f of S.fish.values()) {
        if (f.riding) continue;
        if (f.sp.id !== "crab") near.push({ x: f.x, y: f.y, vx: f.vx || 0, len: f.sp.len, wide: f.sp.id === "manta", beat: Math.sin(f.wagP || 0) });
        if (!off) kick(f, Math.hypot(f.vx || 0, f.vy || 0), dt);
      }
      // The user's finger's wake bends the plants it passes too, as a fast fish does (Round 12).
      for (const h of hands) { const k = 1 - (S.t - h.born) / Wt.RIPPLE_WAKE_S; if (k > 0 && !off) near.push({ x: h.x, y: h.y, vx: h.ux * h.force * 2 * k, len: 40 }); }
      const pl = S.plants ? S.plants() : [];
      pl.forEach((p, i) => { const was = bends[i] || 0; bends[i] = was + ((off ? 0 : Wt.plantBend(p.x, p.top, p.base, near)) - was) * Math.min(1, dt * 4); });
      bends.length = pl.length;
    }
    // How far plant i tips (a shear, + = toward +x): the current, plus the fish passing it.
    // ---------- glow ----------
    // Night plankton (CRWater glowK, twinkle, shedRate, sparkStep). At night each speck flashes now and then and flares
    // where a wake stirs it; a swimming fish leaves sparks behind its tail; the vent's column sparks now and then; a
    // raindrop sparkles where it lands. Each lit point is one soft sprite drawn OVER the others (source-over: wherever
    // they overlap the alpha stays ≤ 1) and the canvas's opacity is the palette's plankton alpha, so no spot is ever
    // brighter than one spark's peak (the contrast test's model). Its canvas sits above the veil: the veil must not dim
    // it. Off by day, under the plan limit and the frame rate never rises for it; reduced motion: a still frame shows
    // about 1 in 4 specks faintly.
    const SPARK_MAX = S.phone ? 45 : 90, SPR = 32;
    const glowCv = mk(1, 1); glowCv.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;";
    if (S.insertGlow) S.insertGlow(glowCv);
    const gg = glowCv.getContext("2d"), sparks = [];
    let sprite = null, glowShown = false, glowOp = "";
    const glowK = () => (S.night ? Wt.glowK(S.night()) : 0);
    function makeSprite() {
      const c = rgba(S.P.plankton || "rgba(0,0,0,0)"), cv = mk(SPR, SPR), g = cv.getContext("2d"), r = SPR / 2, rgb = `${c.r},${c.g},${c.b}`;
      const gr = g.createRadialGradient(r, r, 0, r, r, r);
      gr.addColorStop(0, `rgba(${rgb},1)`); gr.addColorStop(0.25, `rgba(${rgb},0.7)`); gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr; g.fillRect(0, 0, SPR, SPR);
      sprite = cv;
      const op = String(c.a);
      if (op !== glowOp) { glowOp = op; glowCv.style.opacity = op; }
    }
    // A spark at x, y while the plankton is lit (the vent, the rain).
    function sparkAt(x, y) { if (sparks.length < SPARK_MAX && !S.reduced && !S.muted() && glowK() > 0) sparks.push(Wt.spark(x + rnd(-2, 2), y + rnd(-2, 2))); }
    // Once a step, after the drift (a wake's push on a speck is its stir).
    function glowStep(dt, off) {
      const K = off ? 0 : glowK();
      if (!(K > 0)) { sparks.length = 0; if (snow) for (const s of snow) s.lum = 0; return; }
      const fade = Math.exp(-dt / 1.2);
      specks().forEach((s, i) => { s.lum = Math.max(Wt.twinkle(i, S.t) * 0.6, Math.min(1, Math.max(Math.hypot(s.px || 0, s.py || 0), s.sw || 0) / 20), (s.lum || 0) * fade); });
      for (let i = sparks.length - 1; i >= 0; i--) if (Wt.sparkStep(sparks[i], dt, cur)) sparks.splice(i, 1);
      for (const f of S.fish.values()) {
        if (f.sp.id === "crab" || f.riding) { f.shed = 0; continue; }
        f.shed = Math.min(4, (f.shed || 0) + Wt.shedRate(Math.hypot(f.vx || 0, f.vy || 0), f.sp.speed, f.sp.id === "manta") * dt);
        const tail = f.x - (f.face < 0 ? -1 : 1) * f.sp.len * 0.45 * (f.depth || 1);
        for (; f.shed >= 1; f.shed--) if (sparks.length < SPARK_MAX) sparks.push(Wt.spark(tail + rnd(-3, 3), f.y + rnd(-3, 3)));
      }
    }
    // Every frame (and every still frame); nothing is drawn, not even a clear, while nothing was and nothing is lit.
    function drawGlow() {
      const still = !!S.reduced, K = S.muted() ? 0 : glowK(), pts = [];
      if (K > 0 && snow) snow.forEach((s, i) => { const l = still ? (i % 4 === 0 ? 0.4 : 0) : s.lum || 0; if (l > 0.01) pts.push([s.x, s.y, l, 10]); });
      if (K > 0 && !still) for (const q of sparks) if (q.lum > 0.01) pts.push([q.x, q.y, q.lum, 12]);
      if (!pts.length && !glowShown) return;
      gg.setTransform(1, 0, 0, 1, 0, 0); gg.globalAlpha = 1; gg.clearRect(0, 0, w, h);
      glowShown = pts.length > 0; stats.glow = pts.length;
      if (!glowShown) return;
      if (!sprite) makeSprite();
      gg.setTransform(RES, 0, 0, RES, 0, 0);
      for (const [x, y, l, d] of pts) { gg.globalAlpha = Math.min(1, l * K); gg.drawImage(sprite, x - d / 2, y - d / 2, d, d); }
      gg.globalAlpha = 1; gg.setTransform(1, 0, 0, 1, 0, 0);
    }
    const shear = (i) => Wt.currentLean(cur) + (bends[i] || 0);
    // Where a small fish steps aside to, with the shark close and coming its way (scene.js aim(): roaming or idling
    // only, after the limit, a trip, food, the follower and the gulp). A shark asleep or away scares no one.
    function fleeTarget(f) {
      if (S.reduced || S.muted() || !S.personalityOf || !Wt.flees(S.personalityOf(f.sp.id))) return null;
      for (const s of S.fish.values()) {
        const m = s.beh && s.beh.mode;
        if (s.sp.id !== "shark" || s === f || s.riding || m === "sleep" || m === "away") continue;
        const p = Wt.fleePoint({ x: f.x, y: f.y, len: f.sp.len }, { x: s.x, y: s.y, face: s.face, len: s.sp.len }, { W: S.W, floorY: S.floorY });
        if (p) return p;
      }
      return null;
    }

    // On the far canvas, under the bubbles: the specks, the sand in the water, the vent's mouth in the sand, each
    // betta's nest, the surface rings.
    function drawFar(g) {
      if (!S.W) return;
      const P = S.P, v = vent(), TAU = Math.PI * 2, b = rgba(P.bubble);
      g.fillStyle = `rgb(${b.r},${b.g},${b.b})`;   // never brighter than a bubble
      for (const s of specks()) { const d = 1.4 + 1.4 * s.z; g.globalAlpha = b.a * (0.45 + 0.55 * s.z); g.fillRect(s.x - d / 2, s.y - d / 2, d, d); }
      // The motes a stir knocks loose: short streaks along their way, so the water's curl shows.
      g.strokeStyle = g.fillStyle; g.lineWidth = 1.2; g.lineCap = "round";
      for (const m of motes) { const k = 1 - m.age / m.life, v = Math.hypot(m.vx, m.vy), tl = Math.min(9, v * 0.06);
        g.globalAlpha = b.a * Math.min(1, k * 1.5);
        if (tl < 1) { g.fillRect(m.x - 0.8, m.y - 0.8, 1.6, 1.6); continue; }
        g.beginPath(); g.moveTo(m.x - (m.vx / v) * tl, m.y - (m.vy / v) * tl); g.lineTo(m.x, m.y); g.stroke(); }
      g.lineCap = "butt";
      g.fillStyle = P.sand[0];
      for (const q of grains) { g.globalAlpha = Math.max(0, 1 - q.age / Wt.PUFF_S) * 0.85; g.fillRect(q.x - q.r, q.y - q.r, q.r * 2, q.r * 2); }
      g.globalAlpha = 0.55; g.fillStyle = P.rock;
      g.beginPath(); g.ellipse(v.x, v.y, 4, 1.6, 0, 0, TAU); g.fill();
      g.globalAlpha = 1;
      for (const f of S.fish.values()) if (f.sp.id === "betta" && f.nest >= 1)
        for (const b of Wt.nestBubbles(f.nest, Wt.nestSpot(S.W, S.nestSide ? S.nestSide() : -1))) S.D.bubble(g, b.x, b.y, b.r, P);
      g.strokeStyle = P.bubbleEdge; g.lineWidth = 1;
      for (const r of rings) {
        const k = Math.min(1, (S.t - r.born) / (r.big ? 0.9 : 0.5)), rx = r.big ? 6 + k * 18 : 2 + k * 6;
        g.globalAlpha = (1 - k) * 0.8;
        g.beginPath(); g.ellipse(r.x, 1.5, rx, rx * 0.3, 0, 0, TAU); g.stroke();
      }
      g.globalAlpha = 1;
    }

    return { resize, setColors, draw, unmount, redraw: () => { dirty = true; }, step, drawFar, gulpTarget, ate, stir, wash, sand: (x, n) => { if (!S.reduced) puff(x, n); }, current: () => cur, bursts: () => bursts, shear, fleeTarget,
      shift: (dx) => { for (const r of rings) r.x += dx; for (const q of grains) q.x += dx; for (const q of sparks) q.x += dx; for (const q of eddies) q.x += dx; for (const q of motes) q.x += dx; },
      dev: { gulp: () => { for (const f of S.fish.values()) if (f.sp.id === "betta") f.gulpAt = 0; }, rings: () => rings.length, vent: () => (S.W ? vent() : null),
        specks: () => specks(), grains: () => grains, sparks: () => sparks, glowK: () => glowK(), wakes: () => wakes, eddies: () => eddies, motes: () => motes, puff: (x) => puff(x, 8) },
      weather: () => ({ wx: wxNow(), windK, flashing: flashWas, light: lit(S.t) }),
      stats: () => ({ ...stats, tileAvgMs: stats.tiles ? stats.tileMs / stats.tiles : 0, mute, bubbles: S.bubbles ? S.bubbles.length : 0, bursts, rings: rings.length, specks: snow ? snow.length : 0, grains: grains.length, wakes: wakes.length, sparks: sparks.length, eddies: eddies.length, motes: motes.length }) };
  }

  return { create, TILE, RES };
})();
