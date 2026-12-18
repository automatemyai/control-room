// Page comments (SPEC "Files in chat" › Comments on a page): the helper main appends to an HTML file's Page view
// (main/chatfiles.js serve). It runs inside the sealed frame, in the page's own world, and does three things only:
// draws the numbered pins (a closed shadow root on <html>, so the page's styles and its body's children are untouched),
// keeps each pin on its spot as the page or any box inside it scrolls, and in comment mode turns a click or tap into
// "a note here" for the viewer. It talks to the viewer by postMessage alone and has no other power than the page's.
// 🚨 The page's own script shares this world and could fake a message; the viewer takes only bounded numbers and short
// text from it (lib/pagenotes.js cleanAnchor), so the worst a page can do is put a pin in the wrong place.
// Never write the closing script tag's text in this file: main inlines it.
(function () {
  "use strict";
  if (window.__crNotes) return;
  window.__crNotes = 1;
  var P = window.parent;
  if (!P || P === window) return;
  var on = false, pins = [], draft = null, editN = null, lastAt = "", host = null, root = null, queued = false, tick = 0;
  var clamp01 = function (v) { return v < 0 ? 0 : v > 1 ? 1 : v; };
  function post(m) { m.crNotes = 1; try { P.postMessage(m, "*"); } catch (e) { /* the viewer is gone */ } }

  // An element's place as child indices from <body>, which survives a reload of the same file.
  function pathOf(el) {
    var out = [];
    while (el && el !== document.body) {
      var p = el.parentElement;
      if (!p) return null;
      out.unshift(Array.prototype.indexOf.call(p.children, el));
      el = p;
    }
    return el === document.body ? out : null;
  }
  function elOf(path) {
    var el = document.body;
    for (var k = 0; k < path.length && el; k++) el = el.children[path[k]];
    return el || null;
  }
  function snippet(el) {
    var t = "";
    for (var n = el, up = 0; n && up < 4 && !t; n = n.parentElement, up++) {
      t = (n.getAttribute && (n.getAttribute("aria-label") || n.getAttribute("alt") || n.getAttribute("placeholder"))) || n.innerText || "";
      t = String(t).replace(/\s+/g, " ").trim();
    }
    // A container's text runs its children together ("Title v2 Made-up data In the inbox …"): a short lead only, cut at a word.
    if (t.length <= 60) return t;
    var cut = t.slice(0, 60), sp = cut.lastIndexOf(" ");
    return (sp > 30 ? cut.slice(0, sp) : cut) + "…";
  }
  function anchorAt(x, y) {
    var el = document.elementFromPoint(x, y);
    if (!el || el === host) return null;
    if (el === document.documentElement || !document.body.contains(el)) el = document.body;
    var r = el.getBoundingClientRect(), path = pathOf(el) || [];
    var se = document.scrollingElement || document.documentElement;
    return { p: path, fx: r.width ? clamp01((x - r.left) / r.width) : 0, fy: r.height ? clamp01((y - r.top) / r.height) : 0,
      dx: Math.round(x + window.scrollX), dy: Math.round(y + window.scrollY), w: Math.round(window.innerWidth),
      h: Math.round(se.scrollHeight), t: snippet(el), g: String(el.tagName || "").toLowerCase() };
  }

  // Where an anchor is now (frame coordinates; off the frame is fine, the page's scroll brings it in), or null when a box
  // inside the page clips it or it is hidden.
  function spotOf(a) {
    var el = elOf(a.p), x, y;
    if (el) {
      var r = el.getBoundingClientRect();
      if (!r.width && !r.height) return null; // hidden now (a closed tab, a collapsed section)
      x = r.left + a.fx * r.width; y = r.top + a.fy * r.height;
      for (var n = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
        var cs = getComputedStyle(n);
        if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
        var c = n.getBoundingClientRect();
        if (x < c.left - 1 || x > c.right + 1 || y < c.top - 1 || y > c.bottom + 1) return null;
      }
    } else { x = a.dx - window.scrollX; y = a.dy - window.scrollY; }
    return { x: x, y: y };
  }

  var CSS = ":host{all:initial}" +
    ".pins{position:absolute;left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483647}" +
    ".pin{position:absolute;box-sizing:border-box;width:26px;height:26px;margin:-26px 0 0 0;border-radius:13px 13px 13px 2px;" +
    "display:grid;place-items:center;background:#1c1c1e;color:#fff;border:2px solid #fff;" +
    "font:600 12px/1 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.28);" +
    "pointer-events:auto;cursor:pointer;user-select:none;-webkit-user-select:none}" +
    ".pin.draft{background:#0a84ff}" +
    ".pin.hit{background:#0a84ff;transform:scale(1.2);transition:transform .2s}";
  function ensureHost() {
    if (host && host.isConnected) return;
    els = {};
    host = document.createElement("cr-notes");
    root = host.attachShadow({ mode: "closed" });
    root.innerHTML = "<style>" + CSS + "</style><div class=\"pins\"></div>";
    root.addEventListener("click", function (e) {
      var pin = e.target.closest && e.target.closest(".pin");
      if (!pin || !pin.dataset.n) return;
      e.preventDefault(); e.stopPropagation();
      var b = pin.getBoundingClientRect();
      post({ t: "pin", n: Number(pin.dataset.n), x: b.left, y: b.bottom });
    });
    document.documentElement.appendChild(host);
  }
  // The layer sits in the document, not fixed to the frame, so a page scroll carries the pins in the same frame as the
  // page (no lag, no redraw); only a box scrolling inside the page moves them by hand. Each pin's element is kept and
  // moved, never rebuilt, so hover holds and a click on a pin is never lost to a redraw (his ask 12-18: nothing jumpy).
  var els = {};
  function draw() {
    queued = false;
    if (!pins.length && !draft) { if (host) host.remove(); els = {}; return; }
    ensureHost();
    var box = root.querySelector(".pins"), o = box.getBoundingClientRect(), seen = {};
    var all = pins.concat(draft ? [{ n: 0, a: draft }] : []);
    for (var k = 0; k < all.length; k++) {
      var key = String(all[k].n || "d"), s = spotOf(all[k].a), el = els[key];
      if (!s) { if (el) el.style.display = "none"; seen[key] = 1; continue; }
      if (!el) {
        el = els[key] = document.createElement("div");
        el.className = "pin" + (all[k].n ? "" : " draft");
        if (all[k].n) { el.dataset.n = String(all[k].n); el.textContent = String(all[k].n); }
        box.appendChild(el);
      }
      // A pin is 26px wide to the right of its spot: at the page's right edge it shifts left, never widening the page.
      var maxX = document.documentElement.clientWidth - 28;
      var L = (Math.min(s.x, maxX) - o.left).toFixed(1) + "px", T = (s.y - o.top).toFixed(1) + "px";
      if (el.style.left !== L) el.style.left = L;
      if (el.style.top !== T) el.style.top = T;
      if (el.style.display) el.style.display = "";
      seen[key] = 1;
    }
    for (var id in els) if (!seen[id]) { els[id].remove(); delete els[id]; }
    // The open note's box follows its pin as the page or a box scrolls (frame coordinates; "" when it is out of view).
    if (editN !== null) {
      var ed = editN === 0 ? draft : null;
      for (var j = 0; !ed && j < pins.length; j++) if (pins[j].n === editN) ed = pins[j].a;
      var sp = ed && spotOf(ed), at = sp ? Math.round(sp.x) + "," + Math.round(sp.y) : "";
      if (at && at !== lastAt) { lastAt = at; post({ t: "move", x: sp.x, y: sp.y }); }
    }
  }
  function soon() { if (!queued) { queued = true; requestAnimationFrame(draw); } }
  window.addEventListener("scroll", soon, { capture: true, passive: true });
  window.addEventListener("resize", soon);

  // Comment mode: the page's own clicks are held back (scrolling and touch are not), a click is a note's spot.
  var STYLE_ID = "cr-notes-cursor";
  function setMode(v) {
    on = !!v;
    var st = document.getElementById(STYLE_ID);
    if (on && !st) {
      st = document.createElement("style"); st.id = STYLE_ID;
      st.textContent = "html.cr-notes-on, html.cr-notes-on * { cursor: crosshair !important; }";
      (document.head || document.documentElement).appendChild(st);
    }
    document.documentElement.classList.toggle("cr-notes-on", on);
  }
  var HELD = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "submit"];
  HELD.forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (!on || e.target === host) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (type !== "click") return;
      var a = anchorAt(e.clientX, e.clientY);
      if (!a) return;
      draft = a; draw();
      var x = e.clientX, y = e.clientY;
      requestAnimationFrame(function () { requestAnimationFrame(function () { post({ t: "at", a: a, x: x, y: y }); }); });
    }, true);
  });
  window.addEventListener("keydown", function (e) { if (e.key === "Escape" && (on || draft)) post({ t: "esc" }); }, true);

  // From the viewer: { crNotes, on, pins: [{ n, a }], draft: a | null }.
  window.addEventListener("message", function (e) {
    var m = e.data;
    if (e.source !== P || !m || m.crNotes !== 1 || !Array.isArray(m.pins)) return;
    setMode(m.on);
    pins = m.pins.filter(function (x) { return x && x.a && Array.isArray(x.a.p); }).slice(0, 200);
    draft = m.draft && Array.isArray(m.draft.p) ? m.draft : null;
    var e2 = typeof m.edit === "number" && m.edit >= 0 ? m.edit : null;
    if (e2 !== editN) { editN = e2; lastAt = ""; }
    clearInterval(tick);
    if (pins.length || draft) tick = setInterval(soon, 400); // a page that changes its own layout moves the spots
    draw();
    if (typeof m.go === "number") goTo(m.go);
  });
  // A note picked in the viewer's list: the page (and any box inside it) scrolls its pin to the middle, and it is marked.
  function goTo(n) {
    var pin = null;
    for (var k = 0; k < pins.length; k++) if (pins[k].n === n) pin = pins[k];
    if (!pin) return;
    var el = elOf(pin.a.p);
    // A tall element (a PDF's page, a picture): its middle may be far from the pin, so the pin's own spot is centred.
    var tall = el && el !== document.body && el.getBoundingClientRect().height > window.innerHeight / 2 ? spotOf(pin.a) : null;
    if (tall) window.scrollBy({ top: tall.y - window.innerHeight / 2, behavior: "smooth" });
    else if (el && el !== document.body) el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    else window.scrollTo({ top: Math.max(0, pin.a.dy - window.innerHeight / 2), behavior: "smooth" });
    for (var key in els) els[key].classList.toggle("hit", key === String(n));
  }
  post({ t: "ready" });
})();
