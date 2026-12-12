"use strict";
// Our own edge swipe back (SPEC "Phone"): the home-screen app keeps one history entry, so iOS has nothing to swipe
// back to and never slides its snapshot of the page (tank included). A drag that starts within EDGE px of the left
// edge on the Chat, Flush or Notes screen moves ONLY that screen; the screen it returns to shows beneath with a slight
// parallax, clipped to the strip left of the moving edge, so the one live tank behind both stays still. Past COMMIT
// of the width, or a fast flick right, it completes and calls phone.js's back(); otherwise it springs back.
// The direction locks on the first ~10px (CRUi.gestureAxis): a vertical drag scrolls the chat as before.

(function () {
  const EDGE = 24, COMMIT = 0.35, FLICK = 0.5, PARALLAX = 0.3, MS = 260;
  const screenOf = (v) => document.querySelector(v === "chat" ? ".stage" : v === "flush" ? ".pflushview" : v === "notes" ? ".pnotes" : ".rail");
  const reduced = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let g = null;

  function place(dx, ease) {
    const w = g.w, under = -(w - dx) * PARALLAX, t = ease ? `transform ${MS}ms cubic-bezier(.2,.8,.2,1), clip-path ${MS}ms cubic-bezier(.2,.8,.2,1)` : "none";
    g.top.style.transition = t; g.under.style.transition = t;
    g.top.style.transform = `translateX(${dx}px)`;
    g.under.style.transform = `translateX(${under}px)`;
    // Only the strip left of the moving edge: the glass screen on top never shows the list through itself.
    g.under.style.clipPath = `inset(0 ${Math.max(0, w - (dx - under))}px 0 0)`;
    // The list's bottom bar is not inside the list: it rides and clips with it, or it would pop in once the swipe ends.
    if (g.bar) { g.bar.style.transition = t; g.bar.style.transform = g.under.style.transform; g.bar.style.clipPath = g.under.style.clipPath; }
  }
  function clear(s) {
    for (const el of [s.top, s.under, s.bar].filter(Boolean)) { el.style.transition = el.style.transform = el.style.clipPath = ""; }
    document.body.classList.remove("swiping"); delete document.body.dataset.under;
  }
  function finish(done) {
    const s = g; g = null;
    if (!s.moving) { clear(s); return; }
    const end = () => { if (done) back(); clear(s); };
    if (reduced()) { end(); return; }
    g = s; place(done ? s.w : 0, true); g = null;
    setTimeout(end, MS);
  }

  document.addEventListener("touchstart", (e) => {
    const v = document.body.dataset.pv;
    if (g || e.touches.length !== 1 || (v !== "chat" && v !== "flush" && v !== "notes") || e.touches[0].clientX > EDGE) return;
    if (e.target.closest?.(".menu, #bc, .bv-slot")) return;
    // A sheet is open: a swipe that starts in the gap beside it (a Settings page's swipe right) never takes the chat behind.
    if (document.querySelector(".menu.settings-menu, .menu.confirm, .menu.psheet")) return;
    // A file's viewer (files.js) or the enlarged live view (browserview.js) is on top: the swipe moves it alone and
    // closes it (back() closes the viewer first), never the chat.
    const over = (typeof fcViewer !== "undefined" && fcViewer) || (typeof bvOverlay !== "undefined" && bvOverlay);
    if (over) {
      g = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp, axis: null, moving: false, dx: 0, v: 0,
        top: over.el, under: document.createElement("div"), from: "overlay", w: innerWidth };
      return;
    }
    const from = v === "chat" && typeof PV !== "undefined" ? PV.from : "agents";
    g = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp, axis: null, moving: false, dx: 0, v: 0,
      top: screenOf(v), under: screenOf(from === "flush" ? "flush" : "agents"), from, w: innerWidth,
      bar: (v === "chat" && from !== "flush" && document.querySelector(".ptabs")) || null };
  }, { passive: true });

  document.addEventListener("touchmove", (e) => {
    if (!g) return;
    const dx = e.touches[0].clientX - g.x, dy = e.touches[0].clientY - g.y;
    if (!g.axis) g.axis = CRUi.gestureAxis(dx, dy);
    if (!g.axis) return;
    if (g.axis === "y") { const s = g; g = null; if (s.moving) clear(s); return; }
    e.preventDefault(); // sideways from the edge: ours, not the log's
    if (!g.moving) {
      g.moving = true;
      document.activeElement?.blur?.();
      if (g.from === "overlay") { /* only the overlay moves */ } else {
      document.body.dataset.under = g.from === "flush" ? "flush" : "agents";
      document.body.classList.add("swiping");
      if (g.from !== "flush" && typeof renderRail === "function") renderRail();
      }
    }
    const now = e.timeStamp, d = Math.max(0, dx);
    g.v = (d - g.dx) / Math.max(1, now - g.t); g.t = now; g.dx = d;
    place(d, false);
  }, { passive: false });

  const end = () => { if (g) finish(g.moving && (g.dx > g.w * COMMIT || (g.v > FLICK && g.dx > 30))); };
  document.addEventListener("touchend", end);
  document.addEventListener("touchcancel", () => { if (g) finish(false); });
})();
