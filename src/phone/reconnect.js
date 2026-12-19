"use strict";
// Mid-use, when the Mac goes away (SPEC "Phone · When the Mac goes away"). The shim's probe loop (lib/conn.js) sends
// a "cr-conn" event on every change; this draws it: a slim top banner ("Can't reach your Mac · reconnecting…", "Why?"
// after 2 minutes with the one-line tip and Try now), the rows dimmed with "as of 6:10 PM" in place of their ticking
// time, the chat header the same, and every button that needs the Mac (NEEDS_MAC) dimmed and answering "Needs the
// Mac" instead of acting. Send stays: compose.js turns it into "Send when back". Back: the banner says "Back" for 2 s,
// then held messages go out in order (compose.js flushHeld, on the fresh state the probe just drew). No full-screen
// takeover, no scroll change: the page in memory stays as it was. Nothing shows for the first GRACE_MS (15 s) of an
// outage (C.shown): a tailnet blip comes back before then, and the page never flashes the banner or "Back".
// It also registers the service worker (sw.js: alerts and the offline screen's shell) on every load.

(() => {
  const C = window.CRConn;
  const root = document.documentElement;
  // The taps that would ask the Mac to do something (Stop, mode, compact, mute, Allow/answers, Run, account switch,
  // Update, Broadcast send, email send/save/discard). Send itself is not here: it holds.
  const NEEDS_MAC = ['[data-send][data-act="stop"]', "[data-mode]", "[data-rowmode]", "[data-compact]", "[data-mute]", "[data-ans-send]", "[data-ans-dismiss]", "[data-ans-opt]",
    "[data-ans-other]", "[data-cb-run]", "[data-run-go]", "[data-run-back]", "[data-run-send]", "[data-cbr-stop]", "[data-cbr-sendout]", "[data-cbr-ans]", "[data-cbr-send]", "[data-cbr-retry]",
    "[data-acct-confirm]", "[data-acct-arm]", "[data-acct-prepare]", "[data-upd-go]", "[data-bc-send]", "[data-bc-send-free]",
    "[data-ed-send]", "[data-ed-send-go]", "[data-ed-save]", "[data-ed-discard-go]", '[data-sw="compact"]', '[data-sw="mute"]',
    "[data-pv-confirm]", "[data-pv-decline]", "[data-pv-forget]"].join(",");
  window.CR_NEEDS_MAC = NEEDS_MAC;

  const bar = document.getElementById("poffline");
  const $ = (sel) => bar && bar.querySelector(sel);
  let st = C.initial(), backUntil = 0, backTimer = null, graceTimer = null, whyOpen = false, toastTimer = null, barWas = "none";

  function draw() {
    // The banner follows the connection itself, never only this file's last copy of it: his 7:37 AM Central 2026-12-19
    // report showed "Can't reach your Mac" 15 s after a healthy stream opened while the stream stayed open and every
    // reply arrived (the loop closes the stream when it goes offline, and no "state offline" line ever reached the Mac).
    const live = window.crConn && typeof window.crConn.state === "function" ? window.crConn.state() : null;
    if (live && live.mode !== st.mode) {
      if (window.crConnNote) window.crConnNote("banner stale drew=" + st.mode + " live=" + live.mode);
      st = live;
    }
    const now = Date.now(), back = backUntil > now;
    root.classList.toggle("cr-offline", C.shown(st, now)); // dims the rows and headers (phone.css)
    if (!bar) return;
    const b = back ? { text: "Back", why: false, tone: "back" } : C.bannerOf({ ...st, back: false }, now);
    root.classList.toggle("cr-conn-bar", !!b);
    const word = b ? b.tone : "none";
    if (word !== barWas) { barWas = word; if (window.crConnNote) window.crConnNote("banner " + word + (b && b.tone === "off" ? " mode=" + st.mode + " reason=" + st.reason + " since=" + Math.round((now - (st.since ?? now)) / 1000) + "s" : "")); }
    bar.dataset.tone = b ? b.tone : "";
    if (!b) { whyOpen = false; bar.hidden = true; return; }
    bar.hidden = false;
    $("[data-off-t]").textContent = b.text;
    $("[data-off-why]").hidden = !b.why || whyOpen;
    $("[data-off-more]").hidden = !(b.why && whyOpen);
    $("[data-off-tip]").textContent = C.words(st.reason).tip;
    const at = st.lastSeen;
    root.style.setProperty("--cr-asof", JSON.stringify(at ? "as of " + C.asOf(at, now) : "not updated"));
    root.style.setProperty("--cr-bar-h", Math.ceil(bar.getBoundingClientRect().height + 4) + "px");
  }

  // Send ↔ Send when back in the open chat(s), and the held captions.
  function redrawComposers() {
    if (typeof panes === "undefined") return;
    for (const k of panes) { try { drawSend(k); } catch { /* not drawn yet */ } }
  }

  window.addEventListener("cr-conn", (e) => {
    const was = st.mode, wasShown = C.shown(st, Date.now());
    st = e.detail;
    clearTimeout(graceTimer);
    if (st.mode === "offline") graceTimer = setTimeout(draw, Math.max(0, (st.since ?? Date.now()) + C.GRACE_MS - Date.now()) + 30);
    if (was === "offline" && st.mode === "online") {
      if (wasShown) backUntil = Date.now() + C.BACK_MS;
      clearTimeout(backTimer); backTimer = setTimeout(draw, C.BACK_MS + 30);
      // Held "Send when back" messages, in order, per lane: re-decided on the fresh state, then sent (compose.js).
      if (typeof held !== "undefined") for (const k of Object.keys(held)) if ((held[k] || []).length) flushHeld(k);
    }
    if (st.mode === "offline" && was !== "offline") whyOpen = false;
    draw();
    if (was !== st.mode) redrawComposers();
  });
  // "Why?" appears 2 minutes in, without another event.
  setInterval(() => { if (st.mode === "offline") draw(); }, 5000);

  function toast(text) {
    let t = document.getElementById("poff-toast");
    if (!t) { t = document.createElement("div"); t.id = "poff-toast"; t.className = "poff-toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = text; t.classList.add("on");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("on"), 1800);
  }

  // Before any other handler (window capture runs ahead of document capture): a tap that needs the Mac does nothing.
  const blocked = (e) => window.crConn && window.crConn.offline() && e.target.closest && e.target.closest(NEEDS_MAC);
  window.addEventListener("click", (e) => {
    if (e.target.closest?.("[data-off-why]")) { whyOpen = true; draw(); return; }
    if (e.target.closest?.("[data-off-now]")) { window.crConn?.tryNow(); return; }
    if (!blocked(e)) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    toast("Needs the Mac");
  }, true);
  window.addEventListener("pointerdown", (e) => { if (blocked(e)) e.stopPropagation(); }, true);

  // The shell for the offline screen. A phone forgotten on the Mac drops it, and the two things kept for it.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    navigator.serviceWorker.ready.then((r) => {
      if (!r.active) return;
      r.active.postMessage({ type: "cr-ensure-shell" });
      // Direct mode (the cr-phone-api meta): the worker keeps this signed-in page itself, so the app opens while the
      // home Mac is off. Asked once per build of the page (cr.phone.kept); a page with no build stamp asks each load.
      const meta = (n) => { try { const m = document.querySelector(`meta[name="${n}"]`); return String((m && m.content) || ""); } catch { return ""; } };
      if (!meta("cr-phone-api")) return;
      const build = meta("cr-build");
      let kept = null;
      try { kept = localStorage.getItem("cr.phone.kept"); } catch { /* private mode */ }
      if (build && kept === build) return;
      r.active.postMessage({ type: "cr-ensure-app" });
      try { if (build) localStorage.setItem("cr.phone.kept", build); } catch { /* asked again next load */ }
    }).catch(() => {});
  }
  window.crForgotten = () => {
    try { localStorage.removeItem("cr.phone.lastSeen"); localStorage.removeItem("cr.phone.look"); localStorage.removeItem("cr.phone.kept"); } catch { /* none kept */ }
    try { navigator.serviceWorker?.controller?.postMessage({ type: "cr-clear-shell" }); } catch { /* no worker */ }
  };
  draw();
})();
