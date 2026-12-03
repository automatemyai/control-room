"use strict";
// A deliberately small Aquarium scene for Missive's integration frame. It is decoration only: no fetches, storage,
// messages or Missive actions. Shared Control Room fish art and species assignments; calm motion because /missive/
// does not receive Mac agent state. The desktop position only phases the paths so adjacent windows feel continuous.
// The open fish (This thread's fry, or the desk fish on Desk) swims near, larger and sharp; the rest recede, softer
// and dimmer, easing over the Mac's 2.2 s (A.focusOf, A.focusEase).
/* global CRAquarium, CRAquariumSidebar, AquaDraw */
(function () {
  if (document.documentElement.getAttribute("data-skin") !== "aquarium") return;
  var A = CRAquarium, S = CRAquariumSidebar, D = AquaDraw;
  if (!A || !S || !D) return;
  var desk = document.documentElement.getAttribute("data-desk") || null;   // the desk agent's key, from a partner page half
  try { A.setAssign(JSON.parse(document.documentElement.getAttribute("data-fish") || "{}")); } catch (e) { A.setAssign({}); }   // config fish
  var canvas = document.createElement("canvas");
  canvas.className = "ms-aquarium";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  var g = canvas.getContext("2d"), fish = [], open = new Set(), focus = {}, W = 0, H = 0, dpr = 1, timer = 0, last = 0, drawn = 0, winPhase = NaN;
  var media = matchMedia("(prefers-reduced-motion: reduce)");
  var dark = matchMedia("(prefers-color-scheme: dark)");

  function resize() {
    W = innerWidth; H = innerHeight; dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(W * dpr)); canvas.height = Math.max(1, Math.round(H * dpr));
    canvas.style.width = W + "px"; canvas.style.height = H + "px"; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function sync() {
    var tab = (document.querySelector("[data-ms-tab].on") || {}).getAttribute;
    tab = tab ? document.querySelector("[data-ms-tab].on").getAttribute("data-ms-tab") : "desk";
    var lanes = Array.prototype.map.call(document.querySelectorAll("[data-ms-lane]"), function (el) { return el.getAttribute("data-ms-lane"); });
    var thread = document.getElementById("main").getAttribute("data-ms-thread");
    open = new Set([S.openKey(tab, thread, desk)].filter(Boolean));
    fish = S.keysFor(thread, lanes, desk).map(function (key, i, all) {
      var sp = A.speciesFor(key), seed = Array.prototype.reduce.call(key, function (n, c) { return (n * 33 + c.charCodeAt(0)) % 997; }, 17) / 997;
      return { key: key, species: sp, seed: seed, slot: (i + 0.5) / all.length };
    });
  }
  // No water, sand or seaweed of its own (ruled 2026-11-10): the page is see-through and Missive's tank,
  // drawn by the Missive Aquarium sheet, shows behind it, so the sand runs on unbroken. Only the calm fish are drawn.
  function draw(now) {
    var mode = dark.matches ? "dark" : "light", floor = H - 42, t = now / 1000;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    var world = S.worldPoint(0, 0, { screenX: window.screenX, screenY: window.screenY });
    var dt = drawn && now > drawn ? Math.min(0.25, (now - drawn) / 1000) : 0; drawn = now;
    // The window's place shifts the paths, eased (S.easePhase): moving Missive's window never jumps a fish.
    winPhase = S.easePhase(winPhase, (world.x + world.y * 0.31) / 520, dt);
    var seen = {};
    fish.forEach(function (f) {
      var to = A.focusOf(f.key, open);
      f.fo = (focus[f.key] = media.matches ? A.focusEase(null, to, 0) : A.focusEase(focus[f.key] || null, to, dt)).cur; seen[f.key] = 1;
    });
    for (var k in focus) if (!seen[k]) delete focus[k];
    // The near fish last, so it swims in front of the ones that recede.
    fish.slice().sort(function (a, b) { return a.fo.front - b.fo.front; }).forEach(function (f) {
      var i = fish.indexOf(f), fo = f.fo, size = 0.78 * fo.depth, blur = S.FAR_BLUR * (1 - fo.front);
      var span = Math.max(70, W - 52), phase = t * (0.07 + f.seed * 0.025) + winPhase + f.seed * 6.28;
      var x = 26 + span * (0.5 + 0.43 * Math.sin(phase));
      var top = 72, bottom = Math.max(top + 1, floor - 38), y = top + (bottom - top) * (0.18 + 0.64 * f.slot) + Math.sin(phase * 0.73 + i) * 18;
      // Facing follows the way it swims and turns through edge-on, never a snap from one side to the other.
      var c = Math.max(-1, Math.min(1, Math.cos(phase) * 5)), face = Math.abs(c) < 0.12 ? 0.12 * (c < 0 ? -1 : 1) : c, colors = f.species[mode];
      g.save(); g.globalAlpha = 0.78 * fo.alpha; if (blur > 0.05) g.filter = "blur(" + blur.toFixed(2) + "px)";
      g.translate(x, y); g.scale(face * size, size);
      D.creature(g, f.species.id, f.species.len, { mode: mode, c: colors, t: t, wag: Math.sin(t * f.species.wag * Math.PI * 2) * 0.18, closed: false, puff: 0, pulse: 0, walk: t });
      g.restore();
    });
  }
  function loop(now) {
    timer = 0;
    var fps = S.fpsFor({ hidden: document.hidden, reduced: media.matches, fish: fish.length });
    if (!fps) return;
    if (media.matches) { draw(0); last = 0; return; } // reduced motion: one still frame per change
    if (!last || now - last >= 1000 / fps) { draw(now); last = now; }
    timer = requestAnimationFrame(loop);
  }
  function start() { if (!timer && !document.hidden) timer = requestAnimationFrame(loop); }
  new MutationObserver(function () { sync(); start(); }).observe(document.getElementById("main"), { childList: true, subtree: true, attributes: true });
  addEventListener("resize", function () { resize(); draw(performance.now()); });
  document.addEventListener("visibilitychange", function () { if (document.hidden && timer) { cancelAnimationFrame(timer); timer = 0; } else start(); });
  media.addEventListener && media.addEventListener("change", start); dark.addEventListener && dark.addEventListener("change", start);
  resize(); sync(); draw(0); start();
})();
