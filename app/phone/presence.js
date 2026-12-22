"use strict";
// The phone's presence (lib/presence.js; ruled 2026-11-05 10:45 PM CST): this page tells the Mac it is in use, visible
// plus ms since the user's last touch, key or send here, every 30 s while visible, on the user's input (at most every
// 15 s) and on hiding. The last input is kept on the phone, so a reload or a Mac restart knows it. The reply carries
// alerts held back while the user had the phone in hand: a short note. (The "While you were away" card that lived here
// was removed, 2026-12-08.)

(() => {
  // ---------- presence ----------
  const INPUT_KEY = "cr.phone.lastInput", BEAT_MS = 30000, INPUT_BEAT_MS = 15000;
  let lastInput = 0, savedAt = 0, beatAt = 0, beatTimer = null, noteTimer = null;
  try { lastInput = Number(localStorage.getItem(INPUT_KEY)) || 0; } catch { /* none kept */ }
  const visible = () => document.visibilityState === "visible";

  async function beat() {
    clearTimeout(beatTimer); beatTimer = null;
    beatAt = Date.now();
    const v = visible();
    if (v) beatTimer = setTimeout(beat, BEAT_MS);
    let r;
    try { r = await window.crPresence(v, lastInput ? Math.max(0, Date.now() - lastInput) : null); } catch { return; }
    if (r && Array.isArray(r.notes) && r.notes.length) note(r.notes);
  }
  function input() {
    const t = Date.now();
    lastInput = t;
    if (t - savedAt > 5000) { savedAt = t; try { localStorage.setItem(INPUT_KEY, String(t)); } catch { /* memory only */ } }
    if (visible() && t - beatAt > INPUT_BEAT_MS) beat();
  }
  // Not "scroll": the page scrolls itself as a chat streams in. A finger scroll starts with a touch.
  for (const ev of ["pointerdown", "touchstart", "touchmove", "keydown", "input"]) {
    document.addEventListener(ev, input, { capture: true, passive: true });
  }
  // Alerts the Mac held back while the user was using the phone: "A Data Ingest needs you", for a few seconds.
  function note(list) {
    let t = document.getElementById("paway-note");
    if (!t) { t = document.createElement("div"); t.id = "paway-note"; t.className = "poff-toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    const a = list[list.length - 1];
    t.textContent = `${a.title} ${a.body}` + (list.length > 1 ? ` (+${list.length - 1} more)` : "");
    t.classList.add("on");
    clearTimeout(noteTimer); noteTimer = setTimeout(() => t.classList.remove("on"), 4000);
  }

  // Back to the front: the Mac hears the page first (its last input as it was), then coming back counts as input.
  document.addEventListener("visibilitychange", async () => {
    if (!visible()) { beat(); return; }
    await beat(); input();
  });
  // Loaded (or reloaded): report straight away, so a Mac that restarted knows the user was here.
  document.addEventListener("DOMContentLoaded", () => { beat(); });
  // The Mac answers again after a drop or a restart: tell it straight away rather than at the next beat.
  window.addEventListener("cr-conn", (e) => { if (e.detail && e.detail.back && visible()) beat(); });
})();
