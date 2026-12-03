"use strict";
// Still fish pictures for the mail app's own window (the mail add-on's lib-aquarium.js): each species drawn once by AquaDraw, facing
// +x, into a canvas the size its fishRule gives it (len × 1.6 by len × 1.1, at 2× for sharp edges), and
// handed over as a data: PNG. The mail app's page only ever receives the pictures and the CSS that moves them, never code.

globalThis.AquaSprites = (() => {
  const SCALE = 2;
  // Control Room's far-canvas blur (scene.js SOFT, 1.6 CSS px) at SCALE: the mail app's copies are as soft as the tank's fish.
  const BLUR = "blur(3.2px)";
  function one(id, sp, mode, filter = BLUR) {
    const w = Math.round(sp.len * 1.6), h = Math.round(sp.len * 1.1), c = document.createElement("canvas");
    c.width = w * SCALE; c.height = h * SCALE;
    const g = c.getContext("2d");
    g.scale(SCALE, SCALE); g.translate(w / 2, h / 2); g.filter = filter;
    AquaDraw.creature(g, id, sp.len, { mode, c: sp[mode], t: 0, wag: 0, closed: false, puff: 0, pulse: 0, walk: 0 });
    return c.toDataURL("image/png");
  }
  // The floor along the mail app's bottom (lib-aquarium.js floorRule): the tank's own sand, rocks and shell
  // (AquaDraw.background without the water), its seaweed drawn still and softened like the tank's far layer, and two
  // closed clams, a shut chest beside each, and the shipwreck. FLOOR_W × FLOOR_H CSS px at 1×, the size lib-aquarium.js lays it at (a test holds them equal);
  // the plants' pattern repeats every half width.
  const FLOOR_W = 2560, FLOOR_H = 134, FLOOR_SAND = 54; // FLOOR_SAND: scene.js SAND, so the two sands meet at one height
  const WEEDS = [[0.05, 66, 7], [0.11, 44, 6], [0.3, 34, 5], [0.57, 50, 6], [0.86, 80, 8], [0.93, 48, 6], [0.97, 30, 5]];
  function floor(mode) {
    const W = FLOOR_W, H = FLOOR_H, floorY = H - FLOOR_SAND, P = CRAquarium.PALETTE[mode];
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d");
    AquaDraw.background(g, W, H, floorY, P, { water: false });
    g.filter = "blur(1.6px)";
    for (const half of [0, 0.5]) WEEDS.forEach(([x, h, w], i) => AquaDraw.seaweed(g, W * (half + x / 2), floorY + 9, h, w, 0, i * 1.7 + half * 5, P.plants[i % P.plants.length]));
    AquaDraw.clam(g, W * 0.36, floorY + 9, 0, P); AquaDraw.clam(g, W * 0.86, floorY + 9, 0, P);
    AquaDraw.chest(g, W * 0.36 + 34, floorY + 9, 0, P); AquaDraw.chest(g, W * 0.86 + 34, floorY + 9, 0, P);   // shut: no script runs in the mail app, so it never opens there   // inside the blur, like the tank's clam
    // The shipwreck at today's stage, still (no script runs in the mail app), at half the
    // tank's size so its mast clears the picture's top; fixed when the sprites are made (SPEC Known gaps).
    { const A = CRAquarium; let n = 0; try { n = Number(localStorage.getItem("cr.aquarium.wreckN")) || 0; } catch {}
      const { season, holiday } = A.seasonOf(A.centralDay(Date.now()));   // still, and fixed when made like the wreck
      if (season === "winter") { AquaDraw.snowCap(g, W * 0.08, floorY + 8, 18, 14, P); AquaDraw.snowCap(g, W * 0.66, floorY + 9, 13, 9, P); }
      AquaDraw.wreck(g, W * 0.62, floorY + 9, 100, A.wreckStage(A.centralDay(Date.now()), n), P, 0, A.wreckPieces(), mode);
      if (holiday) { AquaDraw.wreckDressing(g, W * 0.62, floorY + 9, 100, holiday, P, 0); AquaDraw.holidayProp(g, W * 0.8, floorY + 9, holiday, P); }
      [0.2, 0.5].forEach((u, i) => AquaDraw.seasonProp(g, W * u, floorY + 9, season, i, P)); }
    g.filter = "none";
    return c.toDataURL("image/png");
  }
  // The mail app's own creatures (CRAquarium.CRITTERS; the mail add-on's lib-scenes.js lays them out), each facing +x like the fish.
  const TAU = Math.PI * 2;
  function glow(g, x, y, r, color) {
    const k = g.createRadialGradient(x, y, 0, x, y, r); k.addColorStop(0, color); k.addColorStop(0.35, color + "aa"); k.addColorStop(1, color + "00");
    g.fillStyle = k; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  }
  function wavy(g, L, amp, width, color, lift = 0) {
    g.strokeStyle = color; g.lineWidth = width; g.lineCap = "round"; g.lineJoin = "round"; g.beginPath();
    for (let k = 0; k <= 18; k++) { const u = k / 18, x = L * (0.46 - u * 0.92), y = Math.sin(u * TAU * 1.1 + 0.4) * amp * u + lift * (1 - u * 0.6); k ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
  }
  const CRITTER_DRAW = {
    // A lumpy deep-water hunter: wide jaw, needle teeth, a glowing lure on a stalk.
    angler(g, L, s, P) { const H = L * 0.62, c = s.c;
      P.fanTail(g, -L * 0.32, L * 0.22, 0, c.fin);
      g.fillStyle = c.body; g.beginPath(); g.ellipse(-L * 0.02, H * 0.04, L * 0.38, H * 0.5, 0, 0, TAU); g.fill();
      g.fillStyle = c.belly; g.beginPath(); g.moveTo(L * 0.36, -H * 0.04); g.quadraticCurveTo(L * 0.5, H * 0.24, L * 0.16, H * 0.44); g.quadraticCurveTo(L * 0.3, H * 0.12, L * 0.36, -H * 0.04); g.fill();
      g.fillStyle = "#f2efe4"; for (let k = 0; k < 4; k++) { const x = L * (0.18 + k * 0.045); g.beginPath(); g.moveTo(x, H * 0.04); g.lineTo(x + L * 0.014, H * 0.17); g.lineTo(x + L * 0.028, H * 0.04); g.fill(); }
      g.strokeStyle = c.accent; g.lineWidth = 1.1; g.beginPath(); g.moveTo(L * 0.1, -H * 0.42); g.quadraticCurveTo(L * 0.28, -H * 0.86, L * 0.44, -H * 0.6); g.stroke();
      glow(g, L * 0.44, -H * 0.6, L * 0.11, c.glow);
      P.eye(g, L * 0.16, -H * 0.16, L * 0.04, s); },
    // A long ribbon of an eel with a fin along its back.
    eel(g, L, s, P) { const c = s.c;
      wavy(g, L, L * 0.08, L * 0.13, c.fin, -L * 0.03); wavy(g, L, L * 0.08, L * 0.1, c.body); wavy(g, L, L * 0.08, L * 0.035, c.belly, L * 0.02);
      P.eye(g, L * 0.4, -L * 0.03, L * 0.025, s); },
    // A small silver fish with big eyes and glowing spots along its belly.
    lantern(g, L, s, P) { const H = L * 0.42, c = s.c;
      P.forkTail(g, L, L * 0.2, 0, c.fin); P.bodyPath(g, L, H, 0.5); g.fillStyle = c.body; g.fill(); P.bodyPath(g, L, H, 0.5); P.belly(g, L, H, c.belly);
      for (let k = 0; k < 5; k++) glow(g, L * (0.22 - k * 0.12), H * 0.26, L * 0.06, c.glow);
      P.eye(g, L * 0.26, -H * 0.08, L * 0.085, s); },
    // A thin, deep, hatchet-shaped silver fish.
    hatchet(g, L, s, P) { const c = s.c;
      P.forkTail(g, L, L * 0.18, 0, c.fin);
      g.fillStyle = c.body; g.beginPath(); g.moveTo(L * 0.44, -L * 0.12); g.lineTo(L * 0.1, -L * 0.2); g.lineTo(-L * 0.36, -L * 0.07); g.lineTo(-L * 0.36, L * 0.05);
      g.quadraticCurveTo(-L * 0.05, L * 0.42, L * 0.3, L * 0.16); g.closePath(); g.fill();
      g.fillStyle = c.belly; g.beginPath(); g.moveTo(-L * 0.2, L * 0.1); g.quadraticCurveTo(L * 0.02, L * 0.36, L * 0.28, L * 0.14); g.lineTo(L * 0.2, L * 0.06); g.closePath(); g.fill();
      for (let k = 0; k < 4; k++) glow(g, L * (0.18 - k * 0.1), L * (0.18 + k * 0.012), L * 0.05, c.glow);
      P.eye(g, L * 0.3, -L * 0.06, L * 0.075, s); },
    // The cleaner: slim, pale blue, one dark stripe from its nose to its tail.
    wrasse(g, L, s, P) { const H = L * 0.3, c = s.c;
      P.forkTail(g, L, L * 0.18, 0, c.fin); P.bodyPath(g, L, H, 0.5); g.fillStyle = c.body; g.fill(); P.bodyPath(g, L, H, 0.5); P.belly(g, L, H, c.belly);
      g.save(); P.bodyPath(g, L, H, 0.5); g.clip(); g.fillStyle = c.accent; g.fillRect(-L * 0.5, -H * 0.12, L, H * 0.22); g.restore();
      P.eye(g, L * 0.32, -H * 0.12, L * 0.045, s); },
    // The ghost town's lone snail, on its foot, shell spiral up.
    snail(g, L, s, P) { const c = s.c;
      g.fillStyle = c.belly; g.beginPath(); g.ellipse(L * 0.06, L * 0.26, L * 0.44, L * 0.08, 0, 0, TAU); g.fill();
      g.strokeStyle = c.belly; g.lineWidth = 1.2; g.lineCap = "round"; g.beginPath(); g.moveTo(L * 0.4, L * 0.22); g.lineTo(L * 0.5, L * 0.02); g.moveTo(L * 0.34, L * 0.22); g.lineTo(L * 0.38, L * 0.04); g.stroke();
      g.fillStyle = c.body; g.beginPath(); g.arc(-L * 0.04, L * 0.02, L * 0.26, 0, TAU); g.fill();
      g.strokeStyle = c.accent; g.lineWidth = 1.4; g.beginPath();
      for (let k = 0; k <= 30; k++) { const a = k * 0.42, r = L * 0.24 * (1 - k / 34); const x = -L * 0.04 + Math.cos(a) * r, y = L * 0.02 + Math.sin(a) * r; k ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke(); },
    // A drifting clump of torn weed.
    weed(g, L, s) { const c = s.c; g.lineCap = "round";
      for (let k = 0; k < 9; k++) { const a = k * 0.7, r = L * (0.18 + (k % 3) * 0.07);
        g.strokeStyle = [c.body, c.fin, c.accent][k % 3]; g.lineWidth = 1.6; g.beginPath(); g.arc(Math.cos(a) * L * 0.06, Math.sin(a) * L * 0.05, r, a, a + 2.4); g.stroke(); } },
  };
  // bright: the lantern at night (lib-scenes.js isNight), each belly spot haloed and the whole fish lit faintly.
  function critter(id, mode, flip, bright = false) {
    const sp = CRAquarium.CRITTERS[id], w = Math.round(sp.len * 1.6), h = Math.round(sp.len * 1.1), c = document.createElement("canvas");
    c.width = w * SCALE; c.height = h * SCALE;
    const g = c.getContext("2d");
    g.scale(SCALE, SCALE); g.translate(w / 2, h / 2); if (flip) g.scale(-1, 1); g.filter = BLUR;
    if (bright) { g.globalAlpha = 0.3; glow(g, 0, 0, sp.len * 0.62, sp[mode].glow); g.globalAlpha = 1; }
    CRITTER_DRAW[id](g, sp.len, { mode, c: sp[mode], t: 0, wag: 0, closed: false }, AquaDraw.parts);
    if (bright) { const L = sp.len, H = L * 0.42; g.globalCompositeOperation = "lighter";
      for (let k = 0; k < 5; k++) glow(g, L * (0.22 - k * 0.12), H * 0.26, L * 0.15, sp[mode].glow); }
    return c.toDataURL("image/png");
  }
  // Inbox zero's whale (lib-scenes.js whaleRule, 520 × 190): a dark silhouette, very soft, facing +x; the
  // sheet passes it over faintly, so it reads as a shadow on the water.
  function whale() { const w = 520, h = 190, c = document.createElement("canvas"); c.width = w * SCALE; c.height = h * SCALE;
    const g = c.getContext("2d"); g.scale(SCALE, SCALE); g.filter = "blur(9px)"; g.fillStyle = "#06121a";
    g.beginPath(); g.moveTo(470, 92); g.bezierCurveTo(460, 40, 330, 30, 200, 52); g.bezierCurveTo(130, 64, 90, 84, 70, 92);
    g.bezierCurveTo(90, 104, 140, 122, 220, 128); g.bezierCurveTo(340, 140, 462, 132, 470, 92); g.fill();
    g.beginPath(); g.moveTo(80, 92); g.lineTo(18, 50); g.quadraticCurveTo(40, 92, 18, 136); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(330, 120); g.quadraticCurveTo(300, 168, 250, 172); g.quadraticCurveTo(290, 140, 300, 122); g.fill();
    return c.toDataURL("image/png"); }
  // The meetup's bubble and its clam, shut and open with a glowing pearl, at the sizes lib-scenes.js lays them.
  function small(w, h, paint) { const c = document.createElement("canvas"); c.width = w * SCALE; c.height = h * SCALE;
    const g = c.getContext("2d"); g.scale(SCALE, SCALE); g.filter = BLUR; paint(g); return c.toDataURL("image/png"); }
  // mode "dark" | "light" → { speciesId: "data:image/png;base64,…" } for every species, plus { floor }, the mail app's own
  // creatures (a mirrored "<id>b" for each crowd fish, which swims the other way), the bubble and the two clams.
  function make(mode) {
    const out = {}, P = CRAquarium.PALETTE[mode];
    // "<id>sharp": unblurred, for an open chat's fish on a trip (lib-aquarium.js tripRule), sharp as the near canvas.
    for (const [id, sp] of Object.entries(CRAquarium.SPECIES)) { out[id] = one(id, sp, mode); out[id + "sharp"] = one(id, sp, mode, "none"); }
    try { out.floor = floor(mode); } catch {}
    try {
      for (const id of Object.keys(CRAquarium.CRITTERS)) out[id] = critter(id, mode, false);
      for (const id of ["angler", "eel", "lantern", "hatchet"]) out[id + "b"] = critter(id, mode, true);
      out.lanternglow = critter("lantern", mode, false, true); out.lanternglowb = critter("lantern", mode, true, true);
      out.whale = whale();
      out.bubble = small(12, 12, (g) => AquaDraw.bubble(g, 6, 6, 4.6, P));
      out.clamshut = small(30, 18, (g) => AquaDraw.clam(g, 15, 13, 0, P));
      out.clamopen = small(30, 18, (g) => { AquaDraw.clam(g, 15, 13, 1, P); glow(g, 15, 12, 7, "#fff6d8"); });
    } catch {}
    // The tank's water (no fixed rays: the sheet's lightRule moves its own shafts) and its two caustic tiles, for the mail app's window.
    try {
      const c = document.createElement("canvas"); c.width = 400; c.height = 250;   // a smooth gradient: stretched to the window
      AquaDraw.paintWater(c.getContext("2d"), 400, 250, 250 * (1 - FLOOR_SAND / 900), P, { rays: false }); out.water = c.toDataURL("image/png");
      const m = P.caustic.match(/[\d.]+/g).map(Number), half = `rgba(${m[0]},${m[1]},${m[2]},${m[3] / 2})`;
      out.caustica = AquaDraw.causticTile(160, half, 3); out.causticb = AquaDraw.causticTile(160, half, 11);
    } catch {}
    return out;
  }
  return { make, floor, FLOOR_W, FLOOR_H };
})();
