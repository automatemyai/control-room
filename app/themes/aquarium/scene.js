"use strict";
// Aquarium scene (SPEC "Themes"): the whole window is the tank (layer: "window"), seen through frosted glass
// (theme.css). One creature per agent. Working agents swim around (bubbles come from a vent in the sand: water.js); one that needs the user hurries
// to its own row, comes close behind the glass (drawn crisp, on the near canvas) and pulses orange; compacted ones
// nap on the sand; idle ones hover in the water just past the sidebar, level with their row; muted ones drift low.
// Everything else is drawn on the far canvas, softened by one CSS blur. Logic and colors: src/lib/aquarium.js;
// drawing: draw.js. One timer-paced animation frame loop, paused while the window is hidden; under reduced motion
// the tank is drawn still, each creature parked by its row.

(() => {
  /* global Themer, CRAquarium, CRWater, AquaDraw, AquaEvents, AquaLimit, AquaBoard, AquaGags, AquaWater, closeMenu */
  const load = (src) => new Promise((ok, fail) => {
    const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => fail(new Error("aquarium: can't load " + src));
    document.head.appendChild(s);
  });
  Promise.all([globalThis.CRAquarium ? 0 : load("../lib/aquarium.js"), globalThis.AquaDraw ? 0 : load("themes/aquarium/draw.js"),
    globalThis.AquaEvents ? 0 : load("themes/aquarium/events.js"), globalThis.AquaLimit ? 0 : load("themes/aquarium/limit.js"),
    globalThis.AquaBoard ? 0 : load("themes/aquarium/board.js"), globalThis.AquaGags ? 0 : load("themes/aquarium/gags.js"),
    (globalThis.CRWater ? Promise.resolve() : load("../lib/aquariumwater.js")).then(() => (globalThis.AquaWater ? 0 : load("themes/aquarium/water.js")))])
    .then(() => Themer.registerScene("aquarium", { layer: "window", mount }))
    .catch((e) => console.error(e.message));

  const SAND = 54;          // sand height, px (the mail app's floor picture matches it: sprites.js FLOOR_SAND); the phone's is the closed composer's (44px row, padding, home bar): 80
  const SOFT = 1.6;           // px of blur on the far canvas: the frosted glass
  const MAX_BUBBLES = 120;
  // A touch screen (the phone page): at most 30 frames a second, to spare its battery and GPU.
  const PHONE = matchMedia("(pointer: coarse)").matches;

  function mount(layer, ctx) {
    const A = CRAquarium, D = AquaDraw;
    const el = (tag, css) => { const e = document.createElement(tag); e.style.cssText = css; return e; };
    const full = "position:absolute;left:0;top:0;width:100%;height:100%;";
    // bg: water and sand, painted once per size or mode · (water.js: shafts, the net of light) · far: plants, fish,
    // bubbles (soft) · near: whoever needs the user
    const bg = el("canvas", full), fg = el("canvas", full + `filter:blur(${SOFT}px);`), near = el("canvas", full);
    // Night: a veil over the water and fish (and the near canvas's fish), never over the UI (A.nightVeil).
    const veil = el("div", full + "pointer-events:none;");
    layer.append(bg, fg, veil, near);
    const gb = bg.getContext("2d"), gf = fg.getContext("2d"), gn = near.getContext("2d");
    let g = gf, nearDrawn = false;
    // Just the tank (tankOn below): fs is the far canvases' pixel scale, 1 behind the frosted glass, the screen's own
    // while only the tank shows (no blur then, so it must be drawn sharp).
    let tank = false, fs = 1, tankBar = null, tankOut = 0;

    let W = 0, H = 0, dpr = 1, floorY = 0, mode = ctx.dark() ? "dark" : "light", P = A.PALETTE[mode];
    let reduced = ctx.reducedMotion();
    const fish = new Map();
    let agents = [], looks = null, box = null, rectsDirty = true, homes = new Map(), cover = null, coverAt = -1;
    const bubbles = [], zs = [], notes = [], pops = [];
    const clamState = { open: 0, next: 12, until: 0 }, chestState = { open: 0 };
    let tre = null, treAt = -1;
    let turtle = null, turtleAt = A.nextVisit(Date.now(), Math.random());
    let pointer = null, follower = null, flushDone = false;
    let t = 0, last = 0, timer = 0, raf = 0, alive = true, fps = 20;
    const stats = { frames: 0, ms: 0, max: 0, since: performance.now() };
    const rand = (a, b) => a + Math.random() * (b - a);
    const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
    // The food the user's click drops (the tin on the sand switches it; A.FOODS). Kept in localStorage only as a convenience.
    const FOOD_KEY = "cr.aquarium.food";
    let food = (() => { try { return A.validFood(localStorage.getItem(FOOD_KEY)); } catch { return "pellets"; } })();
    function switchFood() {
      food = A.nextFood(food);
      try { localStorage.setItem(FOOD_KEY, food); } catch {}
      if (reduced) still(); else schedule();
    }
    const ev = AquaEvents.create({ A, D, fish, food: () => food, get t() { return t; }, get W() { return W; }, get H() { return H; }, get floorY() { return floorY; },
      get P() { return P; }, get reduced() { return reduced; }, schedule: () => schedule(), visit: () => { if (!turtle) visit(); },
      drawCreature: (id, sp, s, glow) => drawCreature(id, sp, s, glow), extras: () => (ctx.extras ? ctx.extras() : null), treasure: () => treasure(),
      onEat: (key) => { board.eat(key); wat.ate(fish.get(key)); } });
    // The plan limit (limit.js): its overlays sit over the far canvas and the veil, under the near canvas.
    const lim = AquaLimit.create({ A, D, fish, get t() { return t; }, get W() { return W; }, get H() { return H; }, get floorY() { return floorY; },
      get P() { return P; }, get reduced() { return reduced; }, schedule: () => schedule(), addBubble: (x, y, r, v) => addBubble(x, y, r, v),
      extras: () => (ctx.extras ? ctx.extras() : null), rest: (f) => (f.sp.id === "crab" ? 0 : restHeight(f)), insert: (e) => layer.insertBefore(e, near),
      drawCreature: (id, sp, s, glow) => drawCreature(id, sp, s, glow), freeSpot: (w, h, sc) => freeSpot(w, h, sc) });
    // A w×h spot of open water (no UI over it: every probe point hits only the tank's own containers), for the limit's
    // sign. session: from the sand upward; week: from the top down. Inside the chat area on desktop; null if none.
    const OPEN = ".app, .rail, .rows, .stage, .pane, .log, .log-wrap, .empty";
    function freeSpot(w, h, sc) {
      if (fixedTank || W < 500) return null;   // the phone's list: the banner says it
      const l = layer.getBoundingClientRect(), st = document.querySelector(".stage");
      const r = st ? st.getBoundingClientRect() : l, x0 = r.left - l.left + w / 2 + 12, x1 = r.right - l.left - w / 2 - 12;
      const free = (cx, cy) => [[0, 0], [-w / 2, -h / 2], [w / 2, -h / 2], [-w / 2, h / 2], [w / 2, h / 2], [0, -h / 2], [0, h / 2]].every(([dx, dy]) => {
        const e = document.elementFromPoint(l.left + cx + dx, l.top + cy + dy);
        return !!e && e.matches(OPEN);
      });
      const ys = []; for (let y = 70; y <= floorY - h; y += 24) ys.push(y);
      if (sc !== "week") ys.reverse();
      for (const y of ys) for (let x = x1; x >= x0; x -= 40) if (free(x, y)) return { x, y };
      return null;
    }
    // The feeding leaderboard's sign and card (board.js); fixedTank is read late, so through a getter.
    const board = AquaBoard.create({ A, D, cr: window.cr, fish, layer, get t() { return t; }, get W() { return W; }, get floorY() { return floorY; },
      get mode() { return mode; }, get fixedTank() { return fixedTank; }, box: () => { if (rectsDirty) refreshRects(); return box; } });
    AquaBoard.show = () => board.show();   // Settings › Appearance › Feeding leaderboard (both doors)
    // Things to click (gags.js): a tap on a prop plays one of its short gags instead of dropping food.
    const gags = AquaGags.create({ A, D, get t() { return t; }, get W() { return W; }, get P() { return P; }, get mode() { return mode; },
      get reduced() { return reduced; }, schedule: () => schedule(), addBubble: (x, y, r, v) => addBubble(x, y, r, v) });
    // Every clickable prop's drawn bounds now (A.propsOf): the wreck, clam, chest, the crab on the sand, the visiting
    // turtle, each plant, and the day's season and holiday props.
    function props() {
      const crab = [...fish.values()].find((f) => f.placed && f.sp.id === "crab" && !tripping(f));
      const sn = seasonRead(), sp = seasonSpots();
      return A.propsOf({ wreck: wreckPlace(), treasure: treasure(), tin: treasure().tin,
        crab: crab && { x: crab.x, y: crab.y + bobOf(crab), len: crab.sp.len * crab.depth, wall: crab.wall },
        turtle: turtle && { x: turtle.x, y: turtle.y, len: A.SPECIES.turtle.len * 0.85 },
        weeds: WEEDS.map(([x, h, w]) => { const by = floorY + 9 - sandLift(W * x); return { x: W * x, top: by - h, base: by, w }; }),
        season: sn.season ? sp.season : [], holiday: sn.season && sn.holiday ? sp.holiday : null });
    }
    // Every tappable fish's drawn bounds now (A.fishBox): in the tank and plain to see. Not the crab (a prop), a fish
    // riding the mail app's path or on its way there, nor one still a dot in the background or faded out.
    const NO_GAG = {};
    function fishBoxes() {
      const out = [];
      for (const f of fish.values()) {
        if (!f.placed || f.sp.id === "crab" || f.riding || tripping(f) || f.sunk || (f.grow ?? 1) < 0.6 || (f.alpha ?? 1) < 0.35) continue;
        const hop = f.hop > 0 ? -Math.sin(f.hop * Math.PI) * 5 : 0;
        out.push(A.fishBox({ key: f.key, id: f.sp.id, x: f.x, y: f.y + bobOf(f) + hop, len: f.sp.len * f.depth }));
      }
      return out;
    }
    // The water's own light (water.js): the shafts, then the net of light, between the background and the fish.
    let sky = CRWater.lightOf(12, 0), nightLvl = 0, nightForce = null;
    // The user's weather (SPEC "Themes" › Weather): ctx.extras().weather, read every 5 s; __aquarium.weather() overrides.
    let wxForce, wxAt = -1e9, wx = null;
    function weatherNow() {
      if (wxForce !== undefined) return wxForce;
      const now = Date.now();
      if (now - wxAt < 5000) return wx;
      wxAt = now;
      const x = ctx.extras ? ctx.extras() : null;
      return (wx = x && x.weather ? x.weather : null);
    }
    const wat = AquaWater.create({ weather: () => weatherNow(), Wt: CRWater, get t() { return t; }, get W() { return W; }, get H() { return H; }, get floorY() { return floorY; },
      get P() { return P; }, get reduced() { return reduced; }, phone: PHONE, insert: (e) => layer.insertBefore(e, fg), light: () => sky, muted: () => lim.active(),
      // Night plankton (water.js "glow"): how deep the night is, and its canvas ABOVE the veil, under the near canvas.
      night: () => nightLvl, insertGlow: (e) => layer.insertBefore(e, near),
      // The air (water.js "air"): the vent stands clear of the clam, the chest and the Fed sign; the betta goes up for
      // a gulp only while it roams free (never on a trip, following the user, eating, or held between a phone chat's bars);
      // its nest floats in the top corner away from the sidebar.
      D, fish, bubbles, addBubble: (x, y, r, v, quiet) => addBubble(x, y, r, v, quiet), sandLift: (x) => sandLift(x),
      avoid: () => { const s = treasure(); return [s.clam, s.chest, box ? box.x + 43 : null]; },
      ventOff: () => lim.quiet() || lim.reviving(),
      canGulp: (f) => f.beh.mode === "roam" && !tripping(f) && follower !== f && f.feedI == null && !(f.chew > 0) && !lim.reviving() && !(cover && f.fz && f.fz.to.front),
      nestSide: () => (box && box.x + box.width / 2 < W / 2 ? 1 : -1),
      // The drift (water.js "drift"): where each plant stands, and who gives the shark room.
      plants: () => WEEDS.map(([x, h]) => { const by = floorY + 9 - sandLift(W * x); return { x: W * x, top: by - h, base: by }; }),
      personalityOf: A.personalityOf });
    let weedT = 0; // the plants' own clock: slower while the tank sleeps
    // The window on the screen (SPEC item 7 "Fish hold the screen"): org is its last seen place and size; pushed is how
    // far a drag carried the tank since the last step; lean is the weeds' tilt against it; sizedAt (ms) the last resize.
    let org = null, pushed = { x: 0, y: 0 }, lean = 0, sizedAt = 0, dune = null;
    // Read every step and every resize. A resize: every fish, bubble and the turtle holds its place on the SCREEN while
    // the glass grows or shrinks (one left outside swims back in: step). A drag: the tank rides along. Desktop only.
    function track() {
      if (fixedTank) return;
      const m = A.tankMove(org, { x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight });
      org = m.at;
      if (m.sized) sizedAt = performance.now();
      if (m.drag && !reduced) { pushed.x += m.drag.x; pushed.y += m.drag.y; }
      const s = m.shift;
      if (!s) return;
      for (const f of fish.values()) { if (f.riding || !f.placed) continue; f.x += s.x; f.y += s.y; f.tx += s.x; f.ty += s.y; }
      for (const q of bubbles) { q.x += s.x; q.y += s.y; }
      for (const q of zs) { q.x += s.x; q.y += s.y; }
      for (const q of pops) { q.x += s.x; q.y += s.y; }
      wat.shift(s.x);
      for (const n of notes) { n.from.x += s.x; n.from.y += s.y; }
      if (turtle) { turtle.x += s.x; turtle.y += s.y; }
    }
    // The mail app's sand beside ours (ctx.extras().tank): the dune this window's sand rises in to meet it, or none.
    function readDune() {
      const x = !fixedTank && ctx.extras ? ctx.extras() : null, d = A.duneOf(x && x.tank);
      if ((d && d.side + d.rise) === (dune && dune.side + dune.rise)) return false;
      dune = d; return true;
    }
    const sandLift = (x) => A.duneAt(x, W, dune);   // how far the dune lifts the sand at x
    // Day and night (Central time): the veil's color and opacity, refreshed every minute.
    function night() {
      const hour = A.centralHour(Date.now()), level = nightForce != null ? nightForce : A.nightLevel(hour), v = A.nightVeil(mode, level);
      nightLvl = level;
      veil.style.background = v.color; veil.style.opacity = String(v.alpha);
      sky = CRWater.lightOf(hour, level);
    }
    const nightTimer = setInterval(night, 60000);

    // ---------- sizing, colors, caustics ----------
    function resize() {
      const w = layer.clientWidth, h = layer.clientHeight;
      if (!w || !h) return;
      track();
      W = w; H = h; dpr = Math.min(window.devicePixelRatio || 1, 2); floorY = H - (fixedTank ? 80 : SAND) - bottomCover();
      // The soft layers need no retina pixels; only the near canvas draws sharp.
      fs = tank ? dpr : 1;
      for (const c of [bg, fg]) { c.width = Math.round(W * fs); c.height = Math.round(H * fs); }
      near.width = Math.round(W * dpr); near.height = Math.round(H * dpr); nearDrawn = true;
      wat.resize();
      paintBackground();
      rectsDirty = true;
      // Sizing a canvas clears it, and this runs after the frame's own draw: draw again now, so a live resize never
      // shows a frame without its fish and plants.
      if (reduced) still(); else drawFrame();
    }
    // The phone: how far the tank (100lvh) runs past the visible screen, so its sand sits on the screen's own bottom,
    // behind the glass meters. innerHeight is the layout viewport: the keyboard and a rotation's stale lvh change nothing.
    function bottomCover() {
      if (!fixedTank) return 0;
      const l = layer.getBoundingClientRect(), vh = window.innerHeight || document.documentElement.clientHeight;
      return vh ? Math.max(0, Math.round(l.bottom - vh)) : 0;
    }
    function paintBackground() {
      if (!W) return;
      gb.setTransform(fs, 0, 0, fs, 0, 0);
      gb.filter = "none";
      D.background(gb, W, H, floorY, P, { rays: false });   // the light is water.js's moving shafts
      if (dune) D.dune(gb, W, H, floorY, P, dune.rise, sandLift);
    }
    function setMode() {
      mode = ctx.dark() ? "dark" : "light"; P = A.PALETTE[mode];
      wat.setColors(); paintBackground(); night(); lim.setColors(); if (reduced) still(); else if (!timer && !raf) drawFrame();
    }

    // ---------- where things are ----------
    const rowsEl = document.getElementById("rows");
    // The phone scrolls its list over a still tank: homes are fixed spots in the water (sidebar order, top to
    // bottom), never a row's place, so nothing in the scene moves with the list.
    const fixedTank = !!(rowsEl && rowsEl.closest(".pscroll"));
    function refreshRects() {
      rectsDirty = false;
      if (fixedTank) {
        box = null; homes = new Map();
        const n = Math.max(agents.length, 1), top = 70, span = Math.max(floorY - 60 - top, 40);
        agents.forEach((a, i) => { const f = fish.get(a.key); if (f) homes.set(a.key, { x: W - f.sp.len * 0.6 - 14 - (i % 2) * 26, y: top + ((i + 0.5) / n) * span }); });
        return;
      }
      const l = layer.getBoundingClientRect(), r = rowsEl ? rowsEl.getBoundingClientRect() : null;
      box = r ? { x: r.left - l.left, y: r.top - l.top, width: r.width, height: r.height } : null;
      homes = new Map();
      for (const a of agents) {
        const f = fish.get(a.key);
        homes.set(a.key, f ? A.homeOf(ctx.rowRect(a.key), box, f.sp.len) : null);
      }
    }
    // Floor spots: one per agent across the sand, in sidebar order.
    function slotX(f) { const n = Math.max(agents.length, 1); return 14 + ((f.index + 0.5) / n) * (W - 28); }
    const restHeight = (f) => ({ manta: 6, octopus: 14, jelly: 16, shark: 8 }[f.sp.id] || f.sp.len * 0.24);

    // The phone's open chat: its fish keeps to the water between the chat's header and composer (A.openBand).
    function measureCover() {
      const pane = document.querySelector(".stage .pane");
      if (!pane) return null;
      const l = layer.getBoundingClientRect(), edge = (sel, side) => { const e = pane.querySelector(sel), r = e && e.getBoundingClientRect(); return r && r.height ? r[side] - l.top : null; };
      return { head: edge(".phead", "bottom"), foot: edge(".ask-slot", "top") ?? edge(".composer", "top") };
    }
    function target(f) {
      const p = aim(f), mid = { top: 60, bottom: Math.max(80, floorY - 70) };
      if (!cover || !(f.fz && f.fz.to.front) || f.sp.id === "crab" || lim.active() || tripping(f)) return p;
      const band = A.openBand(mid.top, mid.bottom, cover.head, cover.foot, f.sp.len);
      return { x: p.x, y: clamp(p.y, band.top, band.bottom) };
    }
    // The doorway in this layer's px for a fish on its way out: { top, low } for its centre, or null (no limit known).
    function doorY(f) { const d = f.door; if (!d) return null;
      const low = H - d.lo - 12, top = Math.min(H - d.hi + 12, low - 1); return { top, low }; }
    // The shy one (the puffer) backs away from the user's pointer while it roams or idles; null for everyone else.
    const shy = (f) => (A.personalityOf(f.sp.id) === "shy" && pointer && pointer.left == null ? A.shyPoint(f, pointer, { W, floorY, len: f.sp.len }) : null);
    function aim(f) {
      const b = f.beh, h = homes.get(f.key), L = f.sp.len;
      const home = h ? { x: Math.min(h.x, W - L * 0.5), y: h.y } : { x: slotX(f), y: floorY - 40 };
      const lt = lim.target(f);   // the plan limit overrides everything while it shows (and its revival)
      if (lt) return lt;
      // On a trip into the mail app's window: wander out through the edge that faces it at its own pace, rising and sinking as
      // it goes, and wait just past it until the mail app's path arrives (main sends the mail app's copy in once it is gone; ride).
      // It crosses on whatever heading it has: nothing is bent level at the seam. Sent after the user's cursor (f.aimM: main's
      // aim(), the cursor in the mail app in this layer's px), it heads straight for it, out through the edge.
      // The doorway (f.door: main's door(), the height both windows share above the higher sand) is the only way out:
      // it heads for a height inside it, and doorY() below holds it this side of the edge at any other height.
      if (tripping(f) && f.sp.id !== "crab") { const left = f.trip === "left", d = doorY(f);
        if (f.aimM) return { x: left ? Math.min(f.aimM.x, -L) : Math.max(f.aimM.x, W + L), y: clamp(H - f.aimM.fromBottom + 6, d ? d.top : 8, d ? d.low : H - 4) };
        const s = performance.now() / 1000, lane = f.tripY ?? (f.tripY = f.y);
        return { x: left ? -L * 2 : W + L * 2, y: clamp(lane + Math.sin(s * 0.45 + f.seed) * 42 + Math.sin(s * 0.17 + f.seed * 2) * 26, d ? d.top : 60, d ? d.low : Math.max(61, floorY - 40)) }; }
      if (f.sp.id === "crab") { const fed = reduced ? null : ev.target(f); return fed ? { x: fed.x, y: floorY + 7 } : crabTarget(f, home); }
      // Food beats following (ruled 2026-11-13 11:39 AM CST: "Fed N" must count the pellets): the fish beside the user's
      // pointer is the one right at the user's click, and it used to hold its post there and eat none of the drop.
      const fed = reduced ? null : ev.target(f);
      if (fed) return fed;
      if (follower === f && pointer) return { x: pointer.x + (f.x < pointer.x ? -22 : 22), y: pointer.y + 6 };
      // The betta on its way up for a gulp of air (water.js): after everything above, and never while it needs the user.
      if (b.mode !== "attention" && !reduced) { const up = wat.gulpTarget(f); if (up) return up; }
      // Small fish give the shark room (water.js fleeTarget): a quick step aside, only while roaming or idling.
      // (Not from a shark it is schooling with.)
      const si = schoolIndex(f);
      if ((b.mode === "roam" || b.mode === "home") && !(f.chew > 0) && !(si != null && school.shark)) { const aside = wat.fleeTarget(f); if (aside) { f.fleeAt = t; return aside; } }
      // The flush's school (A.schoolOf): the leader loops the middle water, the rest keep their slots behind it. The
      // shy one still backs away from the user's pointer.
      if (si != null) return shy(f) || schoolSpot(si);
      switch (b.mode) {
        case "attention": return { x: home.x - 4, y: home.y };
        case "roam":
          if (reduced) return home;
          if (t > f.retarget || Math.hypot(f.tx - f.x, f.ty - f.y) < 14) {   // its species' own way round (A.roamNext)
            const n = A.roamNext(f.sp.id, { x: f.x, y: f.y, dir: f.pdir }, { W, floorY, len: L });
            f.retarget = t + n.hold; f.tx = n.x; f.ty = n.y; f.pdir = n.dir;
          }
          return shy(f) || { x: f.tx, y: f.ty };
        case "sleep": return A.sleepSpot(f.index, agents.length, W, floorY, L);
        case "away": return { x: slotX(f), y: floorY - restHeight(f) + 2 };
        case "rest":
          if (reduced) return { x: slotX(f), y: floorY - 34 };
          if (t > f.retarget) { f.retarget = t + rand(7, 13); f.tx = clamp(slotX(f) + rand(-30, 30), 14, W - 14); f.ty = rand(floorY - 58, floorY - 22); }
          return { x: f.tx, y: f.ty };
        default: // home: a long lazy drift through the middle water (desktop: loosely at its row's height)
          if (reduced) return home;
          { const away = shy(f); if (away) return away; }
          if (cover && f.fz && f.fz.to.front) { const band = A.openBand(60, Math.max(80, floorY - 70), cover.head, cover.foot, L); return A.lazyPoint(f.seed, t, W, band.top, band.bottom); }
          return A.lazyPoint(f.seed, t, W, 60, Math.max(80, floorY - 70), fixedTank || !h ? null : h.y);
      }
    }

    // ---------- the school (SPEC "Themes" › School) ----------
    // While a flush runs, the fish of the lanes in it swim as one (A.schoolOf). Only a fish that is working or idle
    // (roam, home) and in this window swims in it: one that needs the user, sleeps, rests, is away, or is on a trip into
    // The mail app is out until it is back. Rebuilt every step; null when there is none (always under reduced motion).
    let school = null, schoolForce = null;
    function readSchool() {
      school = null;
      if (reduced || lim.active() || lim.reviving()) return;
      let keys = schoolForce;
      if (!keys) { const x = ctx.extras ? ctx.extras() : null; keys = A.schoolOf(x && x.flush, agents, x && x.lead); }
      const ms = keys.map((k) => fish.get(k)).filter((f) => f && f.placed && f.sp.id !== "crab" && (f.beh.mode === "roam" || f.beh.mode === "home") && !tripping(f));
      if (ms.length < 2) return;
      const x = ctx.extras ? ctx.extras() : null, n = x && x.flush ? x.flush.n : 0;
      school = { idx: new Map(ms.map((f, i) => [f.key, i])), shark: ms.some((f) => f.sp.id === "shark"), len: Math.max(...ms.map((f) => f.sp.len)),
        pace: A.schoolPace(ms.map((f) => f.sp.id)), lead: A.schoolLead(n, t, W, 60, Math.max(80, floorY - 70)) };
    }
    // Its place in the school (0: the leader), or null: not in it, or busy with something that outranks it.
    function schoolIndex(f) { const i = school ? school.idx.get(f.key) : null, m = f.beh.mode; return i != null && (m === "roam" || m === "home") ? i : null; }
    const schoolSpot = (i) => (i === 0 ? { x: school.lead.x, y: school.lead.y } : A.schoolSlot(i, school.lead, school.lead.dir, school.len, { W, floorY }));

    // The crab lives on the sand; when it needs the user it climbs the glass on the right up to its row.
    // The glass it climbs is the sidebar's edge, so it ends up level with its row, claws toward it.
    function crabTarget(f, home) {
      const sandY = floorY + 7, dw = A.duneWidth(W, dune), lo = 20 + (dune && dune.side === "left" ? dw : 0), hi = Math.max(lo + 1, W - 20 - (dune && dune.side === "right" ? dw : 0)), wallX = f.wallX = box ? Math.min(box.x + box.width + 15, W - 11) : W - 11;
      if (f.beh.mode === "attention") return f.x < wallX - 3 ? { x: wallX, y: sandY } : { x: wallX, y: home.y };
      if (f.y < sandY - 4) return { x: wallX, y: sandY };     // climb down first
      if (f.beh.mode === "roam" && !reduced) {
        if (t > f.retarget || Math.abs(f.tx - f.x) < 6) { f.retarget = t + rand(2, 5); f.tx = rand(lo, hi); }
        return { x: f.tx, y: sandY };
      }
      return { x: clamp(home.x, lo, hi), y: sandY };   // never on the dune
    }

    // ---------- carry over (Themer.sceneSnapshot / sceneRestore) ----------
    let carried = null; // a restored state, applied to each fish as sync creates it
    function snapshot() {
      return A.packScene({ fish: [...fish.values()].filter((f) => f.placed), W, H, t, weedT, turtle, limit: lim.snapshot() });
    }
    function restore(s) {
      const v = A.validScene(s);
      if (!v) return false;
      carried = v; t = v.t; weedT = v.weedT || 0;
      if (v.turtle && W) turtle = { x: v.turtle.fx * W, y: v.turtle.fy * H, dir: v.turtle.dir === -1 ? -1 : 1, wag: v.turtle.wag || 0 };
      lim.restore(v.limit);
      for (const f of fish.values()) carryInto(f);
      if (reduced) still(); else { if (!timer && !raf) drawFrame(); schedule(); }
      return true;
    }
    function carryInto(f) {
      const c = carried && W ? A.carriedFish(carried, f.key, W, H) : null;
      if (!c) return;
      Object.assign(f, c);
      f.placed = true; f.fz = null;
      delete carried.fish[f.key];
    }

    // ---------- creatures ----------
    function sync(list) {
      const seen = new Set();
      list.forEach((a, index) => {
        seen.add(a.key);
        let f = fish.get(a.key);
        if (!f) {
          const sp = A.speciesFor(a.key);
          f = { key: a.key, sp, x: 0, y: 0, vx: 0, vy: 0, face: -1, faceA: -1, depth: 0.9, alpha: 0, bd: 0.9, ba: 0, fz: null, tx: 0, ty: 0, retarget: 0, front: 0,
            seed: Math.random() * 10, wagP: Math.random() * 6, zAt: 0, loop: 0, hop: 0, puff: 0, glow: 0, placed: false,
            perkAt: t + rand(4, 9), pulse: 0, walk: 0, wall: 0 };
          fish.set(a.key, f);
          carryInto(f);
        }
        if (f.sp.id !== A.speciesFor(a.key).id) f.sp = A.speciesFor(a.key);   // the fish table arrived after it was made
        f.trip = a.tripAway || false; f.aimM = a.tripAim || null; f.door = a.tripDoor || null;
        // The doorway went while it was visiting (main's sunk() and back()): it shrinks into the background where it
        // is, then grows back out of it at a spot in this tank's open water. Never in at an edge with nothing beside it.
        f.sunk = !!a.tripSunk;
        if (a.tripReturn && f.backAt !== a.tripReturn) { f.backAt = a.tripReturn;
          if (W && f.sp.id !== "crab") { const L = f.sp.len; f.x = f.tx = rand(L, Math.max(L + 1, W - L)); f.y = f.ty = rand(70, Math.max(80, floorY - 60));
            f.vx = f.vy = 0; f.retarget = t + rand(3.5, 8); f.grow = 0; } }
        // The mail app's path for this trip (main's trip()); a re-steer is a new one (its `entered` changes).
        const mp = a.tripPath || null;
        if (!mp) f.path = f.pathMap = null;
        else if (!f.path || f.path.entered !== mp.entered) { f.path = mp; f.pathMap = new Map(mp.frames.map((q) => [q[0], q])); }
        if (!f.trip) { f.gone = false; f.tripY = null; f.path = f.pathMap = null; f.pathDone = null; f.riding = false; }
        f.index = index; f.base = A.behaviour(a); f.beh = A.focused(f.base, A.focusOf(a.key, openNow()));
      });
      for (const k of [...fish.keys()]) if (!seen.has(k)) fish.delete(k);
    }

    function place(f) {
      const fo = A.focusOf(f.key, openNow());
      f.beh = A.focused(f.base, fo); f.fz = A.focusEase(null, fo, 0);
      if (f.sp.id === "crab" && f.beh.mode === "attention") { f.x = box ? Math.min(box.x + box.width + 15, W - 11) : W - 11; f.wall = 1; }
      const p = target(f);
      f.x = f.tx = p.x; f.y = f.ty = p.y; f.ba = f.beh.alpha; f.bd = f.beh.depth;
      f.alpha = f.ba * fo.alpha; f.depth = f.bd * fo.depth; f.front = fo.front; f.placed = true;
      f.glow = f.beh.glow ? 1 : 0;
      if (lim.active() && reduced) lim.settleAll();
    }

    // On a trip into the mail app's window until the path it rode has ended back in this window (ride).
    function tripping(f) { return !!f.trip && f.pathDone !== (f.path ? f.path.entered : 0); }
    const FAR = { depth: 1, alpha: 1, front: 0 };   // a fish on a trip: as far and soft as the mail app's copies are drawn (an open chat's: NEAR)
    const NEAR = { depth: 1.35, alpha: 1, front: 1 }; // a fish coming to eat: as near as an open chat's (A.focusOf)
    // Its own slow bob, as drawFish adds it (lb: the limit's body for it).
    function bobOf(f, lb = lim.body(f)) { const m = f.beh.mode;
      return reduced ? 0 : lb.bob != null ? lb.bob : m === "away" ? 0 : m === "sleep" ? Math.sin(t * 0.55 + f.seed) * 2.6 : Math.sin(t * 1.1 + f.seed) * 1.6; }
    // ONE giant tank (ruled 2026-11-13 11:54 AM CST: a fish was cut at the seam and came out at another angle). Once
    // its nose is past the edge the fish IS the mail app's path (f.path: [k, x, y, flip, tilt] every `step` s from `entered`,
    // The mail app's px; + ox, and + H + oy, are this layer's): this copy plays the same samples the mail app's does, so the two
    // halves at the seam are one fish at one place, angle and turn, and it swims through any gap between the windows.
    // f.y is then the DRAWN height (drawFish adds no bob). When the path ends, wholly inside this window again, it
    // steers on live from the path's last place and speed. The phone has no seam: its fish waits past the edge.
    function ride(f) {
      const p = f.path;
      if (!f.trip || !p || !f.gone || f.pathDone === p.entered || Date.now() < p.entered) { f.riding = false; return; }
      const L = f.sp.len, left = f.trip === "left", upright = f.sp.id === "jelly" || f.sp.id === "octopus";
      const e = (Date.now() - p.entered) / 1000 / p.step, k = Math.floor(e), n = p.frames.length, z = p.frames[n - 1];
      const turn = (v) => { if (!upright) { f.faceA = clamp(v, -1, 1); f.face = Math.sign(f.faceA) || f.face; } };
      if (Date.now() >= p.end || k >= z[0]) {   // the path is over: this copy is the fish again
        const y = p.frames[n - 2], span = Math.max(1, z[0] - y[0]) * p.step;
        f.pathDone = p.entered; f.riding = false; f.gone = false;
        if (!fixedTank) { f.x = z[1] + p.ox; f.y = H + p.oy + z[2] - bobOf(f); f.vx = (z[1] - y[1]) / span; f.vy = (z[2] - y[2]) / span; turn(z[3]); }
        // A path cut short inside the mail app (its 60 s cap), or the phone: in at the edge.
        if (fixedTank || (left ? f.x < -L / 2 : f.x > W + L / 2)) { f.x = left ? -L / 2 : W + L / 2; f.vx = (left ? 1 : -1) * f.sp.speed; f.vy = 0; f.face = f.faceA = left ? 1 : -1; }
        f.y = clamp(f.y, 8, H - 4);
        return;
      }
      f.riding = true;
      const a = fixedTank ? null : f.pathMap.get(k), b = a && f.pathMap.get(k + 1);
      if (!b) { f.x = left ? -L * 3 : W + L * 3; f.vx = f.vy = 0; f.rideTilt = 0; return; }   // deep in the mail app: out of sight here
      const u = e - k, mix = (i) => a[i] + (b[i] - a[i]) * u;
      f.x = mix(1) + p.ox; f.y = H + p.oy + mix(2); f.vx = (b[1] - a[1]) / p.step; f.vy = (b[2] - a[2]) / p.step; turn(mix(3)); f.rideTilt = mix(4);
    }

    // The open chats' fish come nearer the front (A.focusOf): every open pane on desktop, the open chat on the phone.
    // Only the tank showing: no chat is in front of anything, so everyone is as usual.
    function openNow() { if (tank) return new Set(); try { return new Set((ctx.open && ctx.open()) || []); } catch { return new Set(); } }

    function step(dt) {
      t += dt;
      track();
      // Dragged: the weeds lean and the fish lag a little against the travel, then settle (the user's 12:28 PM CST).
      const push = pushed; pushed = { x: 0, y: 0 };
      const want = clamp(push.x / Math.max(dt, 0.008) / 2600, -0.3, 0.3);
      lean += (want - lean) * Math.min(1, dt * (want ? 7 : 3.5)); if (!want && Math.abs(lean) < 0.004) lean = 0;
      const lag = { x: clamp(push.x, -60, 60) * 0.16, y: clamp(push.y, -60, 60) * 0.16 };
      // A resize has ended: a burst of bubbles off the sand.
      if (sizedAt && performance.now() - sizedAt > 350) { sizedAt = 0;
        if (!lim.active()) for (let i = 0; i < 26; i++) addBubble(rand(8, W - 8), floorY - rand(0, 26), rand(1.4, 3.4), rand(30, 70)); }
      const open = openNow();
      if (rectsDirty) refreshRects();
      if (!fixedTank || !open.size) cover = null;
      else if (!cover || t - coverAt > 0.5) { coverAt = t; cover = measureCover(); }
      if (pointer && pointer.left != null && t - pointer.left > 2) pointer = null;   // it left the window 2 s ago
      if (follower && (!pointer || t - pointer.at > 6)) follower = null;
      // A fish the user is pulling (grab) lets go if it left, set off for the mail app, or the limit came up.
      for (const [id, g] of grabs) { const gf = fish.get(g.key); if (!gf || gf.riding || tripping(gf) || lim.active()) letGo(id); }
      const list = [...fish.values()];
      readSchool();
      for (const f of list) {
        ride(f);
        // A fish leaving for the mail app gives up its pellet (aim sends it to the edge, never to the pellet), so it neither
        // rushes nor holds the pellet from the others.
        if (tripping(f) && f.feedI != null) { f.feedI = null; f.chew = 0; }
        // An open chat's fish keeps its focus on a trip (ruled 2026-11-10): near and sharp in both windows.
        // Just the tank: every fish is near and large all the time (ruled 7:04 PM CST 2026-11-14), not only eating.
        const fo = tripping(f) ? (tank || A.focusOf(f.key, open).front ? NEAR : FAR) : tank || held(f) || (!reduced && ev.eating(f)) ? NEAR : A.focusOf(f.key, open);
        f.beh = A.focused(f.base, fo);
        if (!f.placed) place(f);
        f.fz = A.focusEase(f.fz, fo, dt);
        const b = f.beh, sp = f.sp;
        let speed = lim.active() || lim.reviving() ? Math.max(sp.speed, 26) : sp.speed * b.speed;   // the limit moves everyone alike (limit.js speedMul)
        if (sp.id === "jelly" || sp.id === "octopus") { f.pulse = Math.max(0, Math.sin(t * (b.mode === "roam" ? 2.2 : 1.2) + f.seed)); speed *= 0.35 + f.pulse * 1.3; }
        // In the school everyone keeps one pace (the slowest member's); one fallen more than two body lengths behind
        // its slot swims half as fast again until it is back. The pulsing ones keep their bursts.
        const si = !lim.active() && !lim.reviving() ? schoolIndex(f) : null;
        if (si != null) { const q = schoolSpot(si), far = si > 0 && Math.hypot(q.x - f.x, q.y - f.y) > sp.len * 2;
          speed = (sp.id === "jelly" || sp.id === "octopus" ? speed : school.pace) * (far ? 1.5 : 1); }
        if (f.gulpGo) speed = Math.max(speed, sp.speed * 1.6);   // up for air: briskly
        const gr = grabOf(f);
        if (gr) {   // The user is pulling it round the tank (A.dragStep): held to the user's finger on a spring, nose first
          const ds = A.dragStep(f, { x: gr.x + gr.ox, y: gr.y + gr.oy }, dt, { W, H, len: sp.len * f.depth, floor: floorY - sandLift(f.x) });
          Object.assign(f, ds); f.glide = null; f.dart = null; churn(f);
          if (f.feedI != null) { f.feedI = null; f.chew = 0; }
        } else if (f.glide && !f.riding) {   // flung: it glides on, fins still, slowed by the water (A.glideStep)
          const gs = A.glideStep(f, f.glide, dt, { W, H, len: sp.len * f.depth, floor: floorY - sandLift(f.x) }, sp.speed);
          f.x = gs.x; f.y = gs.y; f.vx = gs.vx; f.vy = gs.vy; f.face = gs.face; f.faceA = gs.faceA; f.glide = { vx: gs.vx, vy: gs.vy, age: gs.age };
          churn(f);
          if (gs.hit && gs.hit.v > 120) thump(f, gs.hit);
          if (gs.done) { f.glide = null; f.churn = null; f.shake = 1; f.retarget = 0; }
        } else if (!f.riding) {   // riding the mail app's path, ride() has already put it where that path is
          const p = target(f), out = tripping(f), px = f.x, py = f.y;
          if (f.fleeAt === t) speed = Math.max(speed, sp.speed * 1.7);   // out of the shark's way: quickly
          // Left outside by a resize: it swims back in, briskly; never snapped to the edge.
          if (px < -sp.len || px > W + sp.len || py < -sp.len || py > H + sp.len) speed = Math.max(speed, sp.speed * 1.8);
          // Following the user's pointer, or sent after the user's cursor in the mail app: quicker.
          const eats = !reduced && ev.speedMul(f) > 1;   // heading for a pellet
          if ((follower === f && !eats) || (out && f.aimM)) speed = Math.max(speed, sp.speed * 1.8);
          // A slow one (away 0.2×, asleep 0.45×, resting 0.35×) rushes from its full cruising pace: at its own it sinks
          // slower than the pellet does and never catches one.
          if (eats) speed = Math.max(speed, sp.speed);
          speed *= ev.speedMul(f) * lim.speedMul(f);
          // Steering and facing are lib/aquarium.js steer() (the one copy; the mail app's trips use it too): it faces the way it
          // swims, turns before it reverses; following, it looks at the pointer; needing the user, it looks at its row (left)
          // once there. A little personal space, not for the crab on the sand, a fish at its row, or one chewing.
          const push = sp.id === "crab" || b.mode === "attention" || f.chew > 0 ? null : A.spacing(f, list, speed);
          const st = A.steer(f, p, { speed, dt, len: sp.len, push, look: follower === f && pointer && !out && !eats ? (pointer.x > f.x ? 1 : -1) : 0,
            settle: b.mode === "attention" ? -1 : 0, turns: sp.id !== "jelly" && sp.id !== "octopus" && sp.id !== "crab" });
          f.vx = st.vx; f.vy = st.vy; f.face = st.face; f.faceA = st.faceA;
          f.x += f.vx * dt; f.y += f.vy * dt;
          if (f.tickle > 0) { f.x -= f.vx * dt * 0.8; f.y -= f.vy * dt * 0.8; }   // tickled: it squirms nearly in place
          if (f.dart) {   // startled by the user's finger (A.scareOf): the dart fades over about half a second
            f.x += f.dart.vx * dt; f.y += f.dart.vy * dt; const k = Math.exp(-4 * dt); f.dart.vx *= k; f.dart.vy *= k;
            if (Math.hypot(f.dart.vx, f.dart.vy) < 4) f.dart = null; }
          if ((lag.x || lag.y) && !out && sp.id !== "crab" && b.mode !== "attention" && !lim.active()) { f.x -= lag.x; f.y -= lag.y; }
          // The glass keeps it in; one already outside (a resize left it there) is only kept from straying further.
          const far = out ? sp.len * 2.5 : 20;
          f.x = clamp(f.x, Math.min(-far, px), Math.max(W + far, px)); f.y = clamp(f.y, Math.min(8, py), Math.max(H - 4, py));
          // No doorway at this height: the edge is a wall until it has risen or sunk into the doorway.
          const dy = out && !f.gone ? doorY(f) : null;
          if (dy && (f.y < dy.top - 12 || f.y > dy.low + 12)) f.x = clamp(f.x, sp.len / 2 + 1, W - sp.len / 2 - 1);
          // Its nose reaches the edge: the mail app's copy enters from exactly here: this place, DRAWN height, velocity and turn.
          if (out && !f.gone && (f.trip === "left" ? f.x < sp.len / 2 : f.x > W - sp.len / 2)) {
            f.gone = true; try { window.cr?.sideTankGone?.(f.key, { x: f.x, fromBottom: H - (f.y + bobOf(f)), vx: f.vx, vy: f.vy, faceA: f.faceA, near: fo.front > 0 }); } catch {} }
        }
        // its own state eases at its own pace; coming forward or receding eases in and out over A.FOCUS_EASE s
        const z = f.fz.cur;
        f.ba += (b.alpha - f.ba) * Math.min(1, dt * 1.5);
        f.bd += (b.depth - f.bd) * Math.min(1, dt * 1.2);
        f.alpha = f.ba * z.alpha; f.depth = f.bd * z.depth; f.front = z.front;
        f.glow += ((b.glow ? 1 : 0) - f.glow) * Math.min(1, dt * 2);
        f.grow = (f.grow ?? 1) + ((f.sunk ? 0 : 1) - (f.grow ?? 1)) * Math.min(1, dt * (f.sunk ? 2.2 : 1.1));   // into, or out of, the background
        f.puff += ((sp.id === "puffer" && b.mode === "attention" ? 1 : sp.id === "puffer" && b.full ? 0.7 : 0) - f.puff) * Math.min(1, dt * 3);
        const swim = Math.hypot(f.vx, f.vy);
        f.heldK = (f.heldK || 0) + ((held(f) ? 1 : 0) - (f.heldK || 0)) * Math.min(1, dt * (held(f) ? 10 : 2.5));
        // Swung on the spring: the body pitches with the swing (lean) and the tail lashes (whip); both settle once still.
        f.dragLean = (f.dragLean || 0) + ((held(f) ? f.lean || 0 : 0) - (f.dragLean || 0)) * Math.min(1, dt * 12);
        f.whipK = Math.max((held(f) ? f.whip || 0 : 0), (f.whipK || 0) * Math.exp(-3 * dt));
        if (f.whipK > 0.01) f.wagP += dt * Math.PI * 2 * sp.wag * 2.5 * f.whipK;
        // After a glide: one quick shake, then it swims on. A startled dart: quick beats.
        if (f.shake > 0) { f.shake = Math.max(0, f.shake - dt / 0.5); f.wagP += dt * Math.PI * 2 * sp.wag * 3 * f.shake; }
        if (f.dart) f.wagP += dt * Math.PI * 2 * sp.wag * 2;
        // Tickled (A.rubStep): it squirms for TICKLE_S, fins going like mad, then scoots off away from the user's finger.
        if (f.tickle > 0) { f.tickle = Math.max(0, f.tickle - dt); f.wagP += dt * Math.PI * 2 * sp.wag * 4;
          if (sp.id === "puffer") f.puff = Math.max(f.puff, 0.5);
          if (sp.id === "jelly" || sp.id === "octopus") f.pulse = Math.max(f.pulse || 0, Math.abs(Math.sin(t * 12 + f.seed)));
          if (f.tickle === 0 && f.tickleFrom) {
            const dx = f.x - f.tickleFrom.x, dy = f.y - f.tickleFrom.y, d = Math.hypot(dx, dy), k = A.TICKLE_KICK * (sp.id === "jelly" ? 0.35 : 1);
            const ux = d > 4 ? dx / d : (Math.random() < 0.5 ? -1 : 1), uy = d > 4 ? dy / d : 0;
            f.dart = { vx: ux * k, vy: uy * k * 0.6 - 30 }; f.tickleFrom = null; f.retarget = 0; } }
        if (f.heldK > 0.01) { f.wagP += dt * Math.PI * 2 * sp.wag * 3.2 * f.heldK;   // fins flapping frantically
          if (sp.id === "jelly" || sp.id === "octopus") f.pulse = Math.max(f.pulse || 0, Math.abs(Math.sin(t * 9 + f.seed)) * f.heldK);
          if (sp.id === "puffer") f.puff = Math.max(f.puff, f.heldK); }
        f.wagP += dt * Math.PI * 2 * sp.wag * (f.glide ? 0.15 : b.mode === "attention" ? 2.4 : b.mode === "sleep" || b.mode === "away" ? 0.25 : 0.6 + Math.min(1.4, swim / sp.speed));
        if (sp.id === "crab") {
          f.walk += dt * Math.min(14, Math.abs(f.vx) + Math.abs(f.vy)) * 0.9;
          f.wall += ((Math.abs(f.x - (f.wallX || W - 11)) < 5 && f.y < floorY - 2 ? 1 : 0) - f.wall) * Math.min(1, dt * 5);
        }
        if (f.loop > 0) f.loop = Math.max(0, f.loop - dt * (Math.PI * 2 / 1.3));
        if (f.hop > 0) f.hop = Math.max(0, f.hop - dt / 0.7);
        if (b.perk && t > f.perkAt) { f.hop = 1; f.perkAt = t + rand(6, 11); }
        // No fish trails bubbles (real fish do not breathe out air: ruled 2026-11-13 6:06 PM CST); sleepers send up slow z's.
        if (b.zzz && t > f.zAt) { f.zAt = t + rand(2.4, 3.4); zs.push({ x: f.x + 4, y: f.y - 8, s: rand(7, 10), born: t }); }
      }
      // The air (water.js): every bubble rises and pops at the surface, the vent breathes, the betta gulps.
      wat.step(dt);
      for (let i = zs.length - 1; i >= 0; i--) { const z = zs[i]; z.y -= 7 * dt; z.x += 3 * dt; if (t - z.born > 4) zs.splice(i, 1); }
      for (let i = notes.length - 1; i >= 0; i--) {
        const n = notes[i], to = fish.get(n.to);
        if (!to) { notes.splice(i, 1); continue; }
        if ((t - n.born) / n.dur >= 1) { pops.push({ x: to.x, y: to.y - 10, born: t }); to.hop = 1; notes.splice(i, 1); }
      }
      for (let i = pops.length - 1; i >= 0; i--) if (t - pops[i].born > 0.5) pops.splice(i, 1);
      // the clam opens now and then and lets a few bubbles out
      if (t > clamState.next && !lim.quiet()) {
        clamState.until = t + 2.4; clamState.next = t + rand(18, 32);
        const sp = treasure(); for (let i = 0; i < 6; i++) addBubble(sp.clam + rand(-3, 3), sp.y - 5 - i * 7, rand(1.2, 2.8), rand(20, 30));
      }
      gags.step((k) => fish.get(k));
      const gc = gags.clamOpen(), gh = gags.chestOpen();   // a gag drives the lid itself, exactly (its own easing)
      if (gc != null) clamState.open = gc; else clamState.open += ((t < clamState.until || ev.clamOpen() ? 1 : 0) - clamState.open) * Math.min(1, dt * 4);
      if (gh != null) chestState.open = gh; else chestState.open += ((ev.chestOpen() ? 1 : 0) - chestState.open) * Math.min(1, dt * 4);
      ev.step(dt);
      lim.step(dt);
      seasonStep(dt);
      weedT += dt * lim.weedRate();
      // the hourly visitor (not while the limit shows: the week's turtle is in its shell on the sand)
      if (!turtle && Date.now() >= turtleAt && !lim.blocksVisits()) visit();
      if (turtle) {
        turtle.x += turtle.dir * 13 * dt * (1 - gags.turtleShell()); turtle.y += Math.sin(t * 0.4) * 2 * dt; turtle.wag += dt * Math.PI * 2 * 0.5;
        if (turtle.x < -70 || turtle.x > W + 70) { turtle = null; turtleAt = A.nextVisit(Date.now(), Math.random()); }
      }
    }

    // Where the clam and the chest stand (A.treasureSpot), lifted onto the dune, and whether they are drawn SHARP on
    // the near canvas: only while every probe point over them is open water, so they never cover a panel, a row or
    // text (there they stay soft on the far canvas, behind the glass like the rest of the sand). Once a second.
    function treasure() {
      if (tre && t - treAt < 1) return tre;
      treAt = t;
      if (rectsDirty) refreshRects();
      const sp = A.treasureSpot(box, W, floorY, fixedTank);
      sp.y -= sandLift(sp.clam);
      sp.tin = A.tinSpot(sp, box, W);   // the food tin beside them (it stands on the same sand line)
      const l = layer.getBoundingClientRect(), xs = [sp.clam, sp.chest == null ? sp.clam : sp.chest, sp.tin ? sp.tin.x : sp.clam];
      const x0 = Math.min(...xs) - 12 * A.PROP_K, x1 = Math.max(...xs) + 12 * A.PROP_K, y0 = sp.y - 17 * A.PROP_K, y1 = sp.y + 4 * A.PROP_K;
      sp.near = !!W && [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1], [(x0 + x1) / 2, (y0 + y1) / 2]]
        .every(([x, y]) => A.emptyWater(document.elementFromPoint(l.left + x, l.top + y)));
      return (tre = sp);
    }
    // The shipwreck (SPEC "Themes" › Shipwreck): soft on the far canvas, behind the glass like the plants. Its stage
    // (A.wreckStage) is read every 5 s: the Central day and the highest flush number this window has seen (kept in
    // localStorage only as a convenience, so the stage never drops within a session). A piece that grows while this
    // window watches sparkles once and lets 4 bubbles go; a reload or the first read plays nothing.
    const WRECK = A.wreckPieces(), WRECK_N = "cr.aquarium.wreckN";
    let wreckN = (() => { try { return Number(localStorage.getItem(WRECK_N)) || 0; } catch { return 0; } })();
    let wreckForce = null, wreckAt = -1e9, wreckSt = -1;
    const sparkles = [];
    function wreckPlace() {
      const x = W * (fixedTank ? 0.3 : 0.44), w = fixedTank ? W * 0.36 : Math.min(200, W * 0.24);
      return { x, w, y: floorY + 9 - sandLift(x) };
    }
    function wreckStage() {
      const now = performance.now();
      if (now - wreckAt < 5000 && wreckSt >= 0) return wreckSt;
      wreckAt = now;
      const x = ctx.extras ? ctx.extras() : null, n = x && x.flush && Number.isFinite(x.flush.n) ? x.flush.n : 0;
      if (n > wreckN) { wreckN = n; try { localStorage.setItem(WRECK_N, String(n)); } catch {} }
      const st = wreckForce ?? A.wreckStage(A.centralDay(Date.now()), wreckN);
      if (wreckSt >= 0 && st > wreckSt && !reduced && W) {
        const at = wreckPlace();
        for (let i = wreckSt; i < Math.min(st, WRECK.length); i++) {
          const q = D.wreckSpot(at.x, at.y, at.w, WRECK[i]);
          sparkles.push({ x: q.x, y: q.y, born: t });
          for (let j = 0; j < 4; j++) addBubble(q.x + rand(-3, 3), q.y - 4 - j * 6, rand(1.2, 2.4), rand(22, 34));
        }
        schedule();
      }
      return (wreckSt = st);
    }
    function drawWreck() {
      const at = wreckPlace(), rock = gags.wreckRock();
      if (rock) { g.save(); g.translate(at.x, at.y); g.rotate(rock); g.translate(-at.x, -at.y); }
      D.wreck(g, at.x, at.y, at.w, wreckStage(), P, reduced ? 0 : weedT, WRECK, mode);
      gags.drawWreck(g, at);
      if (rock) g.restore();
      for (let i = sparkles.length - 1; i >= 0; i--) {
        const sp = sparkles[i], k = (t - sp.born) / 1.6;
        if (k >= 1) { sparkles.splice(i, 1); continue; }
        const r = 4 + k * 14, rg = g.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, r);
        rg.addColorStop(0, P.pearlGlow); rg.addColorStop(1, "rgba(255,255,255,0)");
        g.globalAlpha = 1 - k; g.fillStyle = rg; g.beginPath(); g.arc(sp.x, sp.y, r, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
      }
    }
    // Seasons and holidays (SPEC "Themes" › Seasons): props on the sand from the Central day alone (A.seasonOf), read
    // every 30 s; __aquarium.season() overrides the day. Soft on the far canvas like the plants. The movers (a fall leaf
    // sinking, a valentine heart rising, the new year's bottle breathing) are quiet: they never raise the frame rate,
    // and none runs under reduced motion or while the limit is quiet. The Central day turning Dec 31 → Jan 1 while
    // this window watches celebrates once.
    let seasonForce = null, seasonAt = -1e9, seasonNow = { season: null, holiday: null }, seasonDay = "";
    const movers = [];
    let leafAt = 0, heartAt = 0, fizzAt = 0;
    function seasonRead() {
      const now = performance.now();
      if (now - seasonAt < 30000) return seasonNow;
      seasonAt = now;
      const day = seasonForce || A.centralDay(Date.now());
      if (seasonDay && /-12-31$/.test(seasonDay) && /-01-01$/.test(day)) celebrate();
      if (day !== seasonDay) { movers.length = 0; leafAt = t + rand(4, 12); heartAt = t + rand(3, 8); }
      seasonDay = day;
      return (seasonNow = A.seasonOf(day));
    }
    function seasonSpots() {
      const at = (u) => { const x = W * u; return { x, y: floorY + 9 - sandLift(x) }; };
      return { season: (fixedTank ? [0.9] : [0.2, 0.62]).map(at), holiday: at(fixedTank ? 0.53 : 0.8) };
    }
    function seasonStep(dt) {
      if (reduced || !W || lim.quiet()) { movers.length = 0; return; }
      const { season, holiday } = seasonRead(), sp = seasonSpots();
      if (season === "fall" && t > leafAt && !movers.some((m) => m.kind === "leaf")) {
        leafAt = t + rand(40, 90);
        movers.push({ kind: "leaf", x: rand(W * 0.1, W * 0.9), y: -10, ph: rand(0, 6), c: P.season.leaf[Math.floor(rand(0, 3))], landed: 0 });
      }
      if (holiday === "valentine" && t > heartAt) { heartAt = t + rand(30, 60); movers.push({ kind: "heart", x: sp.holiday.x, y: sp.holiday.y - 10, ph: rand(0, 6), y0: sp.holiday.y - 10 }); }
      if (holiday === "newyear" && t > fizzAt) { fizzAt = t + rand(0.5, 0.9); addBubble(sp.holiday.x + 14 + rand(-1, 1), sp.holiday.y - 9, rand(0.7, 1.3), rand(16, 24), true); }
      for (let i = movers.length - 1; i >= 0; i--) {
        const m = movers[i];
        if (m.kind === "leaf") {
          const floor = floorY + 8 - sandLift(m.x);
          if (!m.landed) { m.y += 11 * dt; m.x += Math.sin(t * 0.9 + m.ph) * 9 * dt; if (m.y >= floor) { m.y = floor; m.landed = t; } }
          else if (t - m.landed > 22) movers.splice(i, 1);
        } else if (m.kind === "heart") { m.y -= 12 * dt; m.x += Math.sin(t * 1.3 + m.ph) * 6 * dt; if (m.y < 20) movers.splice(i, 1); }
      }
    }
    function drawSnow() {
      if (seasonRead().season !== "winter") return;
      for (const [u, rx, ry, dy] of [[0.08, 18, 14, 8], [0.66, 13, 9, 9]]) { const x = W * u; if (sandLift(x) <= 2) D.snowCap(g, x, floorY + dy, rx, ry, P); }
    }
    function drawSeason() {
      const { season, holiday } = seasonRead();
      if (!season) return;
      const sp = seasonSpots(), tt = reduced ? 0 : weedT;
      const tiltAt = (x, y, a, fn) => big(x, y, () => { if (a) { g.save(); g.translate(x, y); g.rotate(a); g.translate(-x, -y); } fn(); if (a) g.restore(); });
      sp.season.forEach((q, i) => tiltAt(q.x, q.y, gags.seasonTilt(i), () => D.seasonProp(g, q.x, q.y, season, i, P)));
      if (holiday) { const hg = gags.holiday(), hx = sp.holiday.x, hy = sp.holiday.y;
        tiltAt(hx, hy, hg ? hg.tilt : 0, () => D.holidayProp(g, hx, hy, holiday, P, { t: tt, night: Math.max(nightLvl, hg ? hg.glow : 0) }));
        big(hx, hy, () => gags.drawHoliday(g, hx, hy));
        const at = wreckPlace(); D.wreckDressing(g, at.x, at.y, at.w, holiday, P, tt); }
      for (const m of movers) {
        if (m.kind === "leaf") { g.globalAlpha = m.landed ? Math.max(0, Math.min(1, (m.landed + 22 - t) / 2)) : 1;
          D.leaf(g, m.x, m.y, m.landed ? 0.3 : Math.sin(t * 1.6 + m.ph) * 0.7, m.c, P.season.stem); }
        else { g.globalAlpha = Math.max(0, Math.min(1, (m.y - 20) / 80)) * 0.9; g.save(); g.translate(m.x, m.y); g.scale(0.45, 0.45);
          D.holidayProp(g, 0, 0, "valentine", P); g.restore(); }
      }
      g.globalAlpha = 1;
    }
    // The small props on the sand are drawn A.PROP_K larger, scaled about the sand point they stand on (their gags too).
    function big(x, y, fn) { g.save(); g.translate(x, y); g.scale(A.PROP_K, A.PROP_K); g.translate(-x, -y); fn(); g.restore(); }
    function drawTreasure() {
      const sp = treasure();
      big(sp.clam, sp.y, () => { D.clam(g, sp.clam, sp.y, clamState.open, P); gags.drawClam(g, sp.clam, sp.y); });
      if (sp.chest != null) big(sp.chest, sp.y, () => { D.chest(g, sp.chest, sp.y, chestState.open, P); gags.drawChest(g, sp.chest, sp.y); });
      if (sp.tin) big(sp.tin.x, sp.tin.y, () => { D.tin(g, sp.tin.x, sp.tin.y, gags.tinLid(), P, (gg, x, y) => ev.drawFood(gg, food, x, y, 0.6, P)); gags.drawTin(g, sp.tin.x, sp.tin.y, food); });
    }

    // quiet: the vent's column and a fish's own one or two, which never raise the frame rate (schedule); the rest are bursts.
    function addBubble(x, y, r, v, quiet) { if (bubbles.length < MAX_BUBBLES) bubbles.push({ x, y, r, v, w: Math.random() * 6, burst: !quiet, span: Math.max(200, y) }); }
    function visit() { const dir = Math.random() < 0.5 ? 1 : -1; turtle = { x: dir > 0 ? -60 : W + 60, y: rand(90, Math.max(100, floorY - 90)), dir, wag: 0 }; }

    // ---------- drawing ----------
    const WEEDS = [[0.05, 66, 7], [0.11, 44, 6], [0.3, 34, 5], [0.57, 50, 6], [0.86, 80, 8], [0.93, 48, 6], [0.97, 30, 5]];
    function drawFrame() {
      if (!W) return;
      const t0 = performance.now();
      wat.draw();
      g = gf;
      g.setTransform(fs, 0, 0, fs, 0, 0);
      g.clearRect(0, 0, W, H);
      g.globalAlpha = 1;
      const pl = P.plants;
      // Rooted on the dune where there is one. Each leans against a drag, with the current, and the way a passing
      // fish goes (water.js shear): a shear about its root, where a POSITIVE k tips it toward −x.
      WEEDS.forEach(([x, h, w], i) => { const by = floorY + 9 - sandLift(W * x), k = reduced ? 0 : lean - wat.shear(i) + gags.plantShear(i);
        if (k) { g.save(); g.transform(1, 0, k, 1, -k * by, 0); }
        D.seaweed(g, W * x, by, h, w, reduced ? 0 : weedT, i * 1.7, pl[i % pl.length]);
        if (k) g.restore();
        gags.drawPlant(g, i, W * x, by - h, by); });
      drawSnow();
      drawWreck();
      drawSeason();
      const sharp = treasure().near;
      if (!sharp) drawTreasure();
      if (turtle) { g.save(); g.translate(turtle.x, turtle.y); g.scale(turtle.dir * 0.85, 0.85); g.globalAlpha = 0.85; drawCreature("turtle", A.SPECIES.turtle, { wag: turtle.wag, shell: gags.turtleShell() }, 0); g.restore(); }
      const list = [...fish.values()].sort((a, b) => a.depth - b.depth);
      // A fish coming to the glass crossfades from the soft far layer to the sharp near one.
      // So does an open chat's fish (f.front).
      const near = (f) => Math.max(f.glow, f.front || 0, ev.front(f), lim.front(f));
      for (const f of list) if (near(f) < 0.98) drawFish(f, 1 - near(f));
      gags.drawFishFx(g, (k) => fish.get(k));
      ev.drawFar(g);
      lim.drawFar(g);
      g.globalAlpha = 1;
      wat.drawFar(g);
      for (const q of bubbles) D.bubble(g, q.x, q.y, q.r, P);
      g.fillStyle = P.zzz;
      for (const z of zs) { g.globalAlpha = Math.max(0, 1 - (t - z.born) / 4); g.font = `600 ${z.s.toFixed(1)}px -apple-system, sans-serif`; g.fillText("z", z.x, z.y); }
      if (reduced) {   // still frame: a quiet "z z" over each sleeper
        g.font = "600 12px -apple-system, sans-serif"; g.globalAlpha = 0.8;
        for (const f of list) if (f.beh.zzz) g.fillText("z z", f.x + 4, f.y - 14);
      }
      g.globalAlpha = 1;
      // near: only what is close to the glass (a fish that needs the user, a peer's message bubble)
      const close = list.filter((f) => near(f) > 0.02);
      const sign = !fixedTank && !!box;
      if (close.length || notes.length || pops.length || ev.nearBusy() || lim.nearBusy() || nearDrawn || sign || sharp) {
        g = gn;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, W, H);
        if (sharp) drawTreasure();
        for (const f of close) drawFish(f, near(f));
        g.globalAlpha = 1;
        for (const n of notes) {
          const from = n.from, to = fish.get(n.to), k = Math.min(1, (t - n.born) / n.dur), e = k * k * (3 - 2 * k);
          const x2 = to.x, y2 = to.y - 8, cx = (from.x + x2) / 2, cy = Math.min(from.y, y2) - 40;
          const x = (1 - e) ** 2 * from.x + 2 * (1 - e) * e * cx + e * e * x2, y = (1 - e) ** 2 * from.y + 2 * (1 - e) * e * cy + e * e * y2;
          D.note(g, x, y, 6, P);
        }
        for (const p of pops) {
          const k = (t - p.born) / 0.5;
          g.globalAlpha = Math.max(0, 1 - k); g.strokeStyle = P.bubbleEdge; g.lineWidth = 1; g.beginPath(); g.arc(p.x, p.y, 4 + k * 8, 0, Math.PI * 2); g.stroke();
        }
        g.globalAlpha = 1;
        ev.drawNear(g);
        if (sign) board.draw(g);
        lim.drawNear(g);
        nearDrawn = close.length > 0 || notes.length > 0 || pops.length > 0 || ev.nearBusy() || lim.nearBusy() || sharp;
        g = gf;
      }
      const ms = performance.now() - t0;
      stats.frames++; stats.ms += ms; stats.max = Math.max(stats.max, ms);
    }

    function drawCreature(id, sp, s, glow) {
      const c = sp[mode];
      const colors = glow > 0.01 ? { ...c, body: D.mix(c.body, P.needs, glow * 0.6), fin: D.mix(c.fin, P.needs, glow * 0.45), belly: D.mix(c.belly, P.needs, glow * 0.4) } : c;
      D.creature(g, id, sp.len, { mode, c: colors, t, ...s });
    }

    function drawFish(f, share) {
      const b = f.beh, sp = f.sp, L = sp.len, mod = ev.body(f), lift = ev.front(f), lb = lim.body(f);
      // Sleepers hover with a slow bob of a few px; only the not-running rest flat and still. The limit sets its own.
      // Riding the mail app's path (ride), f.y is already the drawn height and the tilt is the path's.
      const bob = f.riding ? 0 : bobOf(f, lb);
      const hop = f.hop > 0 ? -Math.sin(f.hop * Math.PI) * 5 : 0;
      const pulse = b.glow ? (reduced ? 1 : 0.5 + 0.5 * Math.sin(t * Math.PI * 2 / 1.8)) : 0;
      const glow = f.glow * (0.35 + 0.65 * pulse);
      g.save();
      g.translate(f.x, f.y + bob + hop);
      const grow = reduced ? (f.sunk ? 0 : 1) : f.grow ?? 1;   // a dot in the background up to its own size
      g.globalAlpha = clamp(share * f.alpha * P.fishAlpha * (0.8 + 0.2 * Math.min(1, f.depth)) * Math.min(1, grow * 2.5), 0, 1);
      if (glow > 0.02) {   // a soft warm light in the water around it, nothing on the UI
        const r = L * 0.95 * f.depth, rg = g.createRadialGradient(0, 0, 0, 0, 0, r);
        rg.addColorStop(0, P.glow); rg.addColorStop(1, "rgba(255,150,80,0)");
        const a = g.globalAlpha; g.globalAlpha = a * glow; g.fillStyle = rg; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill(); g.globalAlpha = a;
      }
      if (sp.id === "crab") {
        const cb = f.wall < 0.5 ? gags.crabBody() : null;   // a gag on the sand (wave, scuttle)
        if (cb) g.translate(cb.dx, -cb.lift);
        g.rotate(-f.wall * Math.PI / 2 + lb.twitch * 0.25);
        g.scale(f.depth, f.depth * (lb.roll ? Math.cos(lb.roll) : 1));   // the week: on its back
        const wave = b.mode === "attention" || f.hop > 0 ? 1 : b.mode === "roam" ? 0.3 : 0.15 + 0.15 * Math.sin(t * 0.8 + f.seed);
        drawCreature("crab", sp, { walk: f.walk + (cb ? cb.walk : 0), claw: lb.eyes ? 0.1 + Math.abs(lb.twitch) : cb ? cb.claw : wave, closed: lb.eyes === "closed" || (!lb.eyes && (b.mode === "sleep" || b.mode === "away")),
          xeyes: lb.eyes === "x" }, lb.eyes ? 0 : glow);
        g.restore(); return;
      }
      const upright = sp.id === "jelly" || sp.id === "octopus";
      let tilt = A.tiltOf(f.vx, f.vy, upright);
      if (b.mode === "attention" && !reduced) tilt += Math.sin(t * 11) * 0.09;
      if (b.mode === "sleep") tilt = upright ? 0 : 0.04 * Math.sin(t * 0.4 + f.seed);
      if (b.mode === "away") tilt = upright ? 0 : 0.18;
      if (lb.eyes) tilt = (upright ? 0 : 0.05 * Math.sin(t * 0.5 + f.seed)) + lb.twitch * 0.35;   // the limit: still, but for a twitch
      if (f.riding) tilt = f.rideTilt || 0;
      const flip = upright ? 1 : A.flipOf(f.faceA);
      const dz = f.depth * (1 + 0.25 * lift) * (0.05 + 0.95 * grow);   // a glass tap brings it a little nearer
      const fg = gags.fishBody(f) || NO_GAG;   // its gag, when the user tapped it (gags.js fishBody)
      if (fg.dx || fg.dy) g.translate(fg.dx || 0, fg.dy || 0);
      if (fg.alpha != null) g.globalAlpha *= fg.alpha;
      g.scale(flip * dz * mod.sx * (1 + 0.06 * lb.twitch) * (fg.sx ?? 1), dz * mod.sy * (lb.roll ? Math.cos(lb.roll) : 1) * (fg.sy ?? 1));   // roll π: belly-up
      g.rotate(tilt + (f.loop > 0 ? -(Math.PI * 2 - f.loop) : 0) + (fg.rot || 0));
      const hk = f.heldK || 0;   // held: wide frantic flaps and a wriggle
      if (hk > 0.01) g.rotate(Math.sin(t * 19 + f.seed) * 0.13 * hk * (1 - 0.6 * Math.min(1, f.whipK || 0)) + (upright ? 0 : f.dragLean || 0));
      if (f.shake > 0) g.rotate(Math.sin(t * 40) * 0.08 * f.shake);
      if (f.tickle > 0) g.rotate(Math.sin(t * 34 + f.seed) * 0.2 * Math.min(1, f.tickle / 0.2));   // tickled: a squirm
      const wag = fg.wag ?? Math.sin(f.wagP) * ((b.mode === "attention" ? 0.5 : 0.32) + 0.38 * hk) * mod.wag * lb.wag;
      drawCreature(sp.id, sp, { wag: sp.id === "manta" ? f.wagP * (lb.eyes ? 0.2 : 1) : wag, puff: lb.eyes ? 0 : fg.puff ?? f.puff, pulse: upright ? fg.pulse ?? f.pulse * (lb.eyes ? 0.2 : 1) : 0,
        flare: fg.flare || 0, closed: lb.eyes === "closed" || (!lb.eyes && ((b.mode === "sleep" && !(f.stretch > 0) && f.feedI == null) || b.mode === "away")), xeyes: lb.eyes === "x" }, lb.eyes ? 0 : glow);
      g.restore();
    }

    // ---------- loop ----------
    // Paced on animation frames only (never a timer then a frame, which lands between vsyncs and drops frames):
    // every vsync at 60 fps, every other at 30. The still tank (15 fps) uses a timer, so it wakes nothing in between.
    function tick(now) {
      raf = 0;
      if (last && now - last < 1000 / fps - 2) { raf = requestAnimationFrame(tick); return; }
      frame(now);
    }
    function frame(now) {
      raf = 0;
      const dt = Math.min(0.1, last ? (now - last) / 1000 : 1 / fps);
      last = now;
      step(dt); drawFrame();
      schedule();
    }
    function schedule() {
      if (!alive || reduced || timer || raf || (document.hidden && !globalThis.__aquariumForce)) return;
      const moving = [...fish.values()].some((f) => f.glide || f.dart || f.tickle > 0 || f.shake > 0 || f.whipK > 0.01);
      const busy = lean || sizedAt || follower || grabs.size || moving || notes.length || sparkles.length || turtle || wat.bursts() > 12 || ev.busy() || lim.busy() || gags.busy();
      fps = Math.min(PHONE ? 30 : 60, busy ? 60 : A.fpsFor([...fish.values()].map((f) => f.beh), lim.still() ? "still" : null));
      if (fps >= 30) raf = requestAnimationFrame(tick);
      else timer = setTimeout(() => { timer = 0; raf = requestAnimationFrame(frame); }, 1000 / fps - 4);
    }
    function stop() { clearTimeout(timer); cancelAnimationFrame(raf); timer = raf = 0; last = 0; }
    // Still frame (reduced motion): everyone parked, drawn once per change.
    function still() { stop(); if (!W) return; if (rectsDirty) refreshRects(); for (const f of fish.values()) place(f); drawFrame(); }
    function restart() { stop(); if (reduced) still(); else schedule(); }

    // ---------- listeners ----------
    const ro = new ResizeObserver(resize); ro.observe(layer);
    if (fixedTank) addEventListener("resize", resize);   // a rotation can settle innerHeight after the layer's own resize
    const mqDark = matchMedia("(prefers-color-scheme: dark)"), mqMotion = matchMedia("(prefers-reduced-motion: reduce)");
    const onDark = () => setMode();
    const onMotion = () => { reduced = ctx.reducedMotion(); wat.redraw(); restart(); };
    const onVis = () => { if (document.hidden) stop(); else restart(); };
    const onScroll = () => { rectsDirty = true; if (reduced) still(); };
    // The layer takes no clicks: the pointer is read from the window around it. Over empty water, the nearest calm fish comes to look.
    // Read at the window (capture, passive): a message, its text selection and its clicks keep every event. One read per
    // frame at most (rAF): the latest move wins.
    let moveEv = null, moveRaf = 0;
    const onMove = (e) => {
      if (reduced) return;
      // The user's finger (or the mouse, button held) swiping through bare water stirs it (CRWater.swipeStep, stirAt). Read on
      // every move, not once a frame, so a fast swipe still stirs along its whole path.
      // Every finger on its own (Round 12: two fingers pull two fish, or one pulls while another swirls the water).
      const swipe = swipes.get(e.pointerId), down = downs.get(e.pointerId);
      if (swipe && (e.buttons & 1 || e.pointerType === "touch")) {
        const l = layer.getBoundingClientRect(), x = e.clientX - l.left, y = e.clientY - l.top;
        // A press on a fish that moves past A.TAP_PX becomes a drag (Round 11): the user pulls it round the tank.
        if (!grabs.has(e.pointerId) && down && down.fish && Math.hypot(x - down.x, y - down.y) > A.TAP_PX) { const f = fish.get(down.fish.key);
          if (f && !held(f) && !(f.tickle > 0) && !f.riding && !tripping(f) && !lim.active()) { grabs.set(e.pointerId, { key: f.key, x, y, ox: f.x - down.x, oy: f.y - down.y, trail: [] }); f.churn = null; if (follower === f) follower = null; } }
        const gr = grabs.get(e.pointerId);
        if (gr) { gr.x = x; gr.y = y; const at = performance.now(); gr.trail.push({ x, y, at }); while (gr.trail.length > 2 && at - gr.trail[0].at > A.HAND_WIN) gr.trail.shift(); rubOn(e.pointerId, gr.key, x, y); schedule(); return; }
        rubOn(e.pointerId, A.fishAt(x, y, fishBoxes(), PHONE)?.key, x, y);   // rubbing a fish from the water tickles too
        const st = CRWater.swipeStep(swipe.last, x, y, t);
        if (st.ring) { swipe.last = st.last; stirAt(x, y, st); }
      }
      moveEv = e;
      if (!moveRaf) moveRaf = requestAnimationFrame(readMove);
    };
    const readMove = () => {
      moveRaf = 0;
      const e = moveEv; moveEv = null;
      if (!e || reduced || !alive) return;
      // Anywhere in the window, the sidebar's rows included (A.followsPointer).
      if (!A.followsPointer(e.target) || lim.active()) { pointer = null; return; }
      const l = layer.getBoundingClientRect();
      pointer = { x: e.clientX - l.left, y: e.clientY - l.top, at: t };
      if (!follower) {
        let best = null, bd = 1e9;
        for (const f of fish.values()) {
          if (!["roam", "home", "rest"].includes(f.beh.mode) || held(f) || f.sp.id === "crab" || A.personalityOf(f.sp.id) === "shy") continue;
          const d = Math.hypot(f.x - pointer.x, f.y - pointer.y);
          if (d < bd) { bd = d; best = f; }
        }
        if (best && bd < 220) follower = best;
      }
      schedule();
    };
    // The pointer left the window. With a fish following it, main hears which (if the user went into the mail app, that fish is the
    // one that crosses: the mail add-on's tank holder's follow), and it keeps heading for where the pointer left for 2 s more.
    const onLeave = () => {
      if (!follower || !pointer || fixedTank || !window.cr?.sideTankFollow) { pointer = null; return; }
      try { Promise.resolve(window.cr.sideTankFollow(follower.key)).catch(() => {}); } catch {}
      pointer = { ...pointer, left: t };
    };
    // While the limit shows, a tap on a fish over the water makes it twitch. Read at the window (capture, passive):
    // the tap still reaches whatever is under it.
    // Otherwise a primary click or tap on empty water (A.emptyWater) drops food there (ev.drop), on release and only
    // for a real tap (A.isTap): a scroll swipe, a drag to select or a long press on the phone drops nothing.
    // One entry per finger (pointerId): where it went down, its swipe, the fish it holds.
    const downs = new Map(), swipes = new Map(), grabs = new Map(), rubs = new Map();
    // Tickle (ruled 7:33 PM CST 2026-11-14): a finger rubbing back and forth over one fish (A.rubStep), holding it or
    // swiping from the water, makes it squirm (f.tickle) and then scoot off. A held fish is let go, no fling.
    function rubOn(id, key, x, y) {
      const f = key && fish.get(key);
      if (!f || f.tickle > 0 || f.riding || tripping(f) || f.sp.id === "crab" || lim.active()) { rubs.delete(id); return; }
      const rb = rubs.get(id)?.key === key ? rubs.get(id) : { key, r: null };
      const o = A.rubStep(rb.r, x, y, performance.now()); rb.r = o.r; rubs.set(id, rb);
      if (!o.tickled) return;
      rubs.delete(id);
      for (const [gid, g] of grabs) if (g.key === f.key) grabs.delete(gid);
      f.glide = null; f.dart = null; f.vx *= 0.2; f.vy *= 0.2; f.tickle = A.TICKLE_S; f.tickleFrom = { x, y };
      if (follower === f) follower = null;
      for (let i = 0; i < 4; i++) addBubble(f.x + rand(-6, 6), f.y - rand(2, 8), rand(0.6, 1.2), rand(30, 50), true);   // giggles
      schedule();
    }
    // When the last water press went down, until its finger lifts: iOS may cancel the pointer just before it starts
    // its own selection, so pressing() still answers for PRESS_GRACE ms after a cancel.
    let pressAt = 0; const PRESS_GRACE = 1500;
    const grabOf = (f) => { for (const g of grabs.values()) if (g.key === f.key) return g; return null; };
    const held = (f) => !!grabOf(f);
    // Let go of the fish that finger was pulling: it leaves at the speed it is seen moving, or the user's finger's if that is
    // faster (A.handV, A.flingOf), so it never brakes in the user's hand; it glides on, slowed by the water, then shakes
    // itself and swims on as before. A hard fling leaves a splash of bubbles. Let go held still, it simply swims on.
    function letGo(id) { const g = grabs.get(id); grabs.delete(id); const f = g && fish.get(g.key);
      if (!f) return;
      const v = A.flingOf(f.vx, f.vy, A.handV(g.trail, performance.now())), sp = Math.hypot(v.vx, v.vy); f.vx = v.vx; f.vy = v.vy; f.retarget = 0;
      f.glide = sp > f.sp.speed * A.GLIDE_END && !reduced ? { vx: v.vx, vy: v.vy, age: 0 } : null;
      if (f.glide && sp > 600) { for (let i = 0, n = Math.min(6, Math.round(sp / 350)); i < n; i++) addBubble(f.x + rand(-10, 10), f.y + rand(-8, 8), rand(0.8, 1.8), rand(30, 60), true); } }
    // A pulled or flung fish churns the water it goes through (Round 15): every CRWater.RIPPLE_GAP px of its travel is
    // one stir (stirAt), with the bigger wake of a body (CRWater.churnWake).
    function churn(f) {
      if (reduced) return;
      if (!f.churn) { f.churn = { x: f.x, y: f.y, at: t }; return; }
      const st = CRWater.swipeStep(f.churn, f.x, f.y, t);
      if (st.ring) { f.churn = st.last; stirAt(f.x, f.y, st, f); }
    }
    // A flung fish strikes the glass or the sand: the water rolls back off it in two eddies, with a few bubbles, sized
    // by how hard; sand flies off the bottom; it gives a quick shake (no stars: it is not hurt).
    function thump(f, hit) {
      const k = Math.min(1, hit.v / 1200), len = f.sp.len * f.depth;
      const back = { x: hit.x, y: hit.y, ux: hit.floor ? 0 : Math.sign(f.glide ? f.glide.vx : 1) || 1, uy: hit.floor ? -1 : 0 };
      wat.wash(back, hit.v, len); wat.wash(back, hit.v, len); wat.wash(back, hit.v, len);
      for (let i = 0, n = 1 + Math.round(k * 4); i < n; i++) addBubble(hit.x + rand(-8, 8), hit.y + rand(-8, 4), rand(0.7, 1.6), rand(30, 55), true);
      if (hit.floor) wat.sand(hit.x, 4 + Math.round(k * 6));
      f.shake = Math.max(f.shake || 0, 0.4 + 0.6 * k);
    }
    // One stir of the user's swipe (CRWater.swipeStep): no ring is drawn (rings are the surface's). The wake pushes specks,
    // bubbles and plants; eddies curl off either side and carry them round, with the motes they knock loose
    // (wat.wash); a few fine bubbles behind a fast cut, sand stirred near the bottom, and fish close by startled.
    // by: the fish making it, when it is one the user pulls or flung (churn): a wider, harder wake, bigger eddies, bubbles
    // off its tail from a lower speed, and the others dart out of its way.
    function stirAt(x, y, st, by) {
      const len = by ? by.sp.len * by.depth : 0;
      wat.stir(by ? CRWater.churnWake(st.wake, st.speed, len) : st.wake); wat.wash(st.wake, st.speed, len);
      if (st.speed > (by ? 420 : 700) && Math.random() < 0.6) addBubble(x - st.wake.ux * len * 0.4 + rand(-4, 4), y - st.wake.uy * len * 0.4 + rand(-3, 3), rand(0.7, 1.5), rand(35, 60), true);
      if (y > floorY - 26) wat.sand(x, 3);
      const hand = { x, y, ux: st.wake.ux, uy: st.wake.uy, speed: st.speed };
      for (const f of fish.values()) {
        if (f === by || held(f) || f.riding || tripping(f) || f.glide || f.sp.id === "crab" || lim.active()) continue;
        const k = A.scareOf({ x: f.x, y: f.y, len: f.sp.len * f.depth }, hand);
        if (!k) continue;
        const m = f.sp.id === "jelly" ? 0.35 : 1;   // a jelly cannot dart: the water only pushes it
        f.dart = { vx: k.vx * m, vy: k.vy * m };
        if (f.sp.id === "puffer") f.puff = Math.max(f.puff, 0.6);   // a fright: it puffs a little
      }
    }
    // No press-and-hold door (ruled 7:35 PM CST 2026-11-14: it fought the iPhone's text selection; the way in is
    // the fish under the usage meters, app.js TANK_DOOR, or Settings).
    // Under reduced motion only the food tin answers (it still switches, drawn still).
    const onDown = (e) => {
      downs.delete(e.pointerId); swipes.delete(e.pointerId); rubs.delete(e.pointerId);
      if (!A.followsPointer(e.target)) return;
      let down = null;
      const l = layer.getBoundingClientRect(), x = e.clientX - l.left, y = e.clientY - l.top;
      if (reduced) {
        const p = e.button === 0 && A.emptyWater(e.target) ? A.propAt(x, y, props(), PHONE) : null;
        if (p && p.id === "tin") downs.set(e.pointerId, { x, y, cx: e.clientX, cy: e.clientY, at: performance.now(), id: e.pointerId, prop: p });
        return;
      }
      if (lim.active()) lim.tap(x, y);
      else if (e.button === 0 && A.emptyWater(e.target)) down = { x, y, cx: e.clientX, cy: e.clientY, at: performance.now(), id: e.pointerId, sign: board.hit(x, y) };
      // A fish's body → a prop → a fish's padded box → food (A.tapTarget); a fish or prop hit drops none.
      if (down && !down.sign) Object.assign(down, A.tapTarget(A.fishAt(x, y, fishBoxes(), PHONE), A.propAt(x, y, props(), PHONE)));
      if (down) { downs.set(e.pointerId, down); swipes.set(e.pointerId, { last: { x, y, at: t } }); pressAt = performance.now(); }
    };
    const onUp = (e) => {
      pressAt = 0;
      if (grabs.has(e.pointerId)) letGo(e.pointerId);
      const d = downs.get(e.pointerId); downs.delete(e.pointerId); swipes.delete(e.pointerId); rubs.delete(e.pointerId);
      if (d && e.pointerId === d.id && A.isTap(d, { cx: e.clientX, cy: e.clientY, at: performance.now() })) {
        if (d.sign) board.toggle();
        else if (d.fish) { const f = fish.get(d.fish.key);   // its gag; the octopus jets off from its ink
          if (f) gags.playFish(f); }
        else if (d.prop && d.prop.id === "tin") { switchFood(); gags.play(d.prop); }
        else if (d.prop) { if (gags.play(d.prop) === "wave") { const c = [...fish.values()].find((f) => f.sp.id === "crab"); if (c) c.hop = 1; } }
        else ev.drop(d.x, d.y, PHONE);
      }
    };
    const onCancel = (e) => { downs.delete(e.pointerId); swipes.delete(e.pointerId); rubs.delete(e.pointerId); if (grabs.has(e.pointerId)) letGo(e.pointerId); };
    mqDark.addEventListener("change", onDark); mqMotion.addEventListener("change", onMotion);
    document.addEventListener("visibilitychange", onVis);
    rowsEl?.addEventListener("scroll", onScroll, { passive: true });
    const outer = null; // the phone's list (.pscroll) scrolls over a still tank: its scroll moves nothing here
    window.addEventListener("pointermove", onMove, { passive: true, capture: true });
    window.addEventListener("pointerdown", onDown, { passive: true, capture: true });
    window.addEventListener("pointerup", onUp, { passive: true, capture: true });
    window.addEventListener("pointercancel", onCancel, { passive: true, capture: true });
    document.documentElement.addEventListener("pointerleave", onLeave, { passive: true });

    // The flush's "Done": a burst of bubbles from the sand and a loop from every fish.
    function celebrate() {
      if (reduced) return;
      for (let i = 0; i < 70; i++) addBubble(rand(8, W - 8), floorY - rand(0, H * 0.55), rand(1.6, 4.2), rand(40, 90));
      for (const f of fish.values()) if (f.beh.mode !== "away") { if (f.sp.id === "crab") f.hop = 1; else f.loop = Math.PI * 2; }
      schedule();
    }

    // A peer's message: a little bubble floats to this fish from another one (now and then from the lead agent's fish).
    function peer(key) {
      const to = fish.get(key);
      if (!to || reduced) return;
      const others = [...fish.values()].filter((f) => f !== to && f.beh.mode !== "away");
      if (!others.length) return;
      const ex = ctx.extras ? ctx.extras() : null, boss = ex && ex.lead ? fish.get(ex.lead) : null;
      const from = boss && boss !== to && boss.beh.mode !== "away" && Math.random() < 0.4 ? boss : others[Math.floor(Math.random() * others.length)];
      notes.push({ from: { x: from.x, y: from.y - 6 }, to: key, born: t, dur: 1.8 });
      schedule();
    }

    // ---------- just the tank ----------
    // The user 2026-11-13 7:22 PM CST: "push everything out of the way except the aquarium and interact directly with
    // it". Every surface of the app steps back (theme.css html.aq-tank) and goes inert, so no click, focus or key
    // reaches a chat the user cannot see; the far canvas loses its blur and is drawn at the screen's own pixels; the whole
    // window is empty water (clicks land on .app), so food drops and a fish follows anywhere. A small Back pill (its
    // text names a lane that needs the user: A.tankNeeds) or Escape brings the app back. Never kept across a reload. The scene
    // itself still takes no event: the key guard is settings-menu.js's (A.tankKey).
    const root = document.documentElement, app = layer.parentElement;
    function tankPill() {
      if (!tankBar) return;
      const needs = A.tankNeeds(agents);
      tankBar.classList.toggle("needs", !!needs);
      tankBar.querySelector("span").textContent = needs ? `${needs} · Back` : "Back";
    }
    function tankOn() {
      if (tank || !alive || !app) return;
      tank = true; clearTimeout(tankOut); root.classList.remove("aq-tank-out");
      try { if (typeof closeMenu === "function") closeMenu(); } catch {}
      try { document.activeElement?.blur?.(); } catch {}
      for (const c of app.children) if (c !== layer) c.inert = true;
      root.classList.add("aq-tank");
      tankBar = document.createElement("button"); tankBar.type = "button"; tankBar.className = "aq-tankbar";
      tankBar.setAttribute("aria-label", "Back to Control Room"); tankBar.innerHTML = "<i></i><span>Back</span>";
      tankBar.onclick = () => tankOff();
      document.body.appendChild(tankBar);
      fg.style.filter = "none";
      tankPill(); resize(); schedule();
    }
    function tankOff() {
      if (!tank) return;
      tank = false;
      for (const c of app.children) if (c !== layer) c.inert = false;
      root.classList.add("aq-tank-out"); root.classList.remove("aq-tank");
      tankOut = setTimeout(() => root.classList.remove("aq-tank-out"), 500);
      tankBar?.remove(); tankBar = null;
      fg.style.filter = `blur(${SOFT}px)`;
      rectsDirty = true;
      if (alive) { resize(); schedule(); }
    }
    globalThis.AquaTank = { on: tankOn, off: tankOff, showing: () => tank,
      // A press that began on bare water (or holds a fish) is down: settings-menu.js keeps iOS's long-press text
      // selection and callout from fighting it (ruled 7:33 PM CST 2026-11-14).
      pressing: () => downs.size > 0 || grabs.size > 0 || (pressAt > 0 && performance.now() - pressAt < PRESS_GRACE) };   // Settings › Appearance › Just the tank (both doors)

    night();
    readDune();
    resize();

    // Dev hooks for the snapshot check (nothing runs unless called).
    globalThis.__aquarium = {
      stats: () => ({ follower: follower && follower.key, pointer, frames: stats.frames, avgMs: stats.frames ? stats.ms / stats.frames : 0, maxMs: stats.max, seconds: (performance.now() - stats.since) / 1000, fps, water: wat.stats(),
        fish: [...fish.values()].map((f) => ({ key: f.key, sp: f.sp.id, mode: f.beh.mode, x: Math.round(f.x), y: Math.round(f.y) })) }),
      turtle: (x) => { visit(); if (x != null) turtle.x = x; }, celebrate,
      // wreck(stage) shows the wreck at that stage (a rise sparkles), wreck(null) goes back to the day's; → the stage.
      // weather({ sky, rain, storm, wind }) or null (none) forces one; "live" goes back to the real weather; no argument reads it.
      weather: (w) => { if (w !== undefined) { wxForce = w === "live" ? undefined : w && typeof w === "object" ? { sky: +w.sky || 0, rain: +w.rain || 0, storm: !!w.storm, wind: Number.isFinite(+w.wind) ? +w.wind : null } : null; wxAt = -1e9; wat.redraw(); restart(); } return wat.weather(); },
      // night(level 0..1) holds the whole scene at that night (veil, light, plankton), night(null) goes back to Central time.
      night: (lv) => { if (lv !== undefined) { nightForce = lv == null ? null : Math.max(0, Math.min(1, +lv || 0)); night(); restart(); } return { level: nightLvl, plankton: wat.dev.glowK() }; },
      // season("YYYY-MM-DD") shows that day's season and holiday, season(null) goes back to today's; → { season, holiday }.
      season: (d) => { if (d !== undefined) { seasonForce = typeof d === "string" ? d : null; seasonAt = -1e9; } const v = seasonRead(); restart(); return v; },
      wreck: (st) => { if (st !== undefined) { wreckForce = st == null ? null : Math.max(0, Math.min(A.WRECK_FULL, st | 0)); wreckAt = -1e9; } const v = wreckStage(); restart(); return v; }, peer, restart, events: ev.dev, board: board.dev, water: wat.dev,
      // gag(id, i) plays that prop's next gag (→ its name or null); props() → every prop's box; gags: what plays.
      gag: (id, i = 0) => { const v = gags.play({ id, i }); restart(); return v; }, props: () => props(), gags: gags.dev,
      // food() → the tin's food; food("next") switches it as a tap on the tin would; drop(x, y) drops a pinch there.
      food: (k) => { if (k === "next") switchFood(); return food; }, drop: (x, y) => { ev.drop(x, y, PHONE); restart(); },
      // fishGag(key) plays that fish's gag as a tap would (→ its name or null); fishBoxes() → every tappable fish's box.
      fishGag: (key) => { const f = fish.get(key), v = f ? gags.playFish(f) : null; restart(); return v; }, held: () => [...grabs.values()].map((g) => g.key), fishBoxes: () => fishBoxes(),
      // limit({ scope, resetsAt }) shows that limit, limit(null) ends it (the revival), limit() goes back to the app's;
      // limitState() says where it is; tap(x, y) taps the water there.
      // school(keys) forces a school of those fish, school(null) goes back to the flush's; → who is in it now.
      school: (keys) => { if (keys !== undefined) schoolForce = Array.isArray(keys) ? keys : null; readSchool(); return school ? [...school.idx.keys()] : []; },
      snapshot, restore, limit: (cur) => { lim.dev(cur); restart(); }, limitState: (all) => lim.state(all), tap: (x, y) => lim.tap(x, y),
    };

    return {
      snapshot, restore,
      update(state) {
        agents = state.agents || [];   // a fish on a trip into the mail app keeps its place in the list and swims out (aim)
        sync(agents);
        if (readDune()) paintBackground();
        rectsDirty = true;
        if (fixedTank && W) { const fy = H - (fixedTank ? 80 : SAND) - bottomCover(); if (Math.abs(fy - floorY) > 2) { floorY = fy; paintBackground(); } }
        for (const c of A.changes(looks, agents)) {
          const f = fish.get(c.key);
          if (!f) continue;
          if (c.type === "peer") peer(c.key);
          else if (c.type === "done" && !reduced && f.sp.id !== "crab") f.loop = Math.PI * 2;
          else if (c.type === "alert") f.hop = 1;
          else if (c.type === "wake") ev.wake(f);
        }
        looks = A.looksOf(agents);
        ev.update(agents);
        tankPill();
        lim.poll(true);
        const done = !!document.querySelector("#flush .fl-done");
        if (done && !flushDone) celebrate();
        flushDone = done;
        if (reduced) still(); else { if (!timer && !raf) drawFrame(); schedule(); }
      },
      unmount() {
        tankOff(); clearTimeout(tankOut); root.classList.remove("aq-tank-out"); delete globalThis.AquaTank;
        alive = false; stop(); clearInterval(nightTimer); board.stop(); delete AquaBoard.show; ro.disconnect(); wat.unmount();
        removeEventListener("resize", resize);
        mqDark.removeEventListener("change", onDark); mqMotion.removeEventListener("change", onMotion);
        document.removeEventListener("visibilitychange", onVis);
        rowsEl?.removeEventListener("scroll", onScroll); outer?.removeEventListener("scroll", onScroll); window.removeEventListener("pointermove", onMove, { capture: true }); window.removeEventListener("pointerdown", onDown, { capture: true }); window.removeEventListener("pointerup", onUp, { capture: true }); window.removeEventListener("pointercancel", onCancel, { capture: true }); lim.unmount(); document.documentElement.removeEventListener("pointerleave", onLeave); cancelAnimationFrame(moveRaf);
        delete globalThis.__aquarium;
      },
    };
  }
})();
