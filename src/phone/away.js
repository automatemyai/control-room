"use strict";
// "While you were away" (SPEC "Phone · While you were away", a trial): a card at the top of the Agents list when
// The user comes back after 15 minutes or more away from both the Mac and the phone. One line per lane that did
// something meanwhile (main's lib/away.js: its latest reply's first line, trimmed; no AI call). × dismisses it for
// that absence; a line opens that chat (the user's tap). Asked for on load and whenever the app comes back to the front.
// Presence (lib/presence.js; ruled 2026-11-05 10:45 PM CST: the card fired while the user was on the phone the whole
// time): this page tells the Mac it is in use, visible plus ms since the user's last touch, key or send here, every
// 30 s while visible, on the user's input (at most every 15 s) and on hiding. The last input is kept on the phone, so a
// reload or a Mac restart knows it. The reply carries alerts held back while the user had the phone in hand: a short note.

(() => {
  const KEY = "cr.phone.awayDismissed";
  const STATE_LABEL = { needs: "needs you", working: "working", done: "" };
  let card = null;
  const dismissed = () => { try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; } };

  function draw() {
    const el = document.getElementById("paway"); if (!el) return;
    if (!card || card.since === dismissed()) { el.hidden = true; el.innerHTML = ""; return; }
    const rows = card.lines.map((l) => `<button type="button" class="aw-l${l.state === "needs" ? " needs" : ""}" data-aw="${esc(l.key)}">` +
      `<span class="aw-n"><b>${esc(l.name)}</b>${STATE_LABEL[l.state] ? `<span class="aw-s">${esc(STATE_LABEL[l.state])}</span>` : ""}</span>` +
      `<span class="aw-t">${esc(l.text)}</span></button>`).join("");
    el.hidden = false;
    el.innerHTML = `<div class="aw-head"><b>While you were away</b><span class="aw-since">since ${esc(centralTime(card.since))}</span>` +
      `<button type="button" class="aw-x" data-aw-x aria-label="Dismiss">×</button></div>${rows}`;
  }

  async function ask() {
    try { card = await window.cr.awayRecap(); } catch { return; } // signed out or the Mac away: no card
    draw();
  }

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

  document.addEventListener("click", (e) => {
    if (e.target.closest?.("[data-aw-x]")) {
      e.stopPropagation();
      try { localStorage.setItem(KEY, String(card ? card.since : 0)); } catch { /* shown again next time */ }
      card = null; draw(); return;
    }
    const l = e.target.closest?.("[data-aw]");
    if (l) { e.stopPropagation(); openHere(l.dataset.aw); }
  }, true);
  // Back to the front: the Mac hears the page first (its last input as it was), the card is asked, and only then does
  // coming back count as the user's input, so the card can still show the absence the user is returning from.
  document.addEventListener("visibilitychange", async () => {
    if (!visible()) { beat(); return; }
    await beat(); await ask(); input();
  });
  // Loaded (or reloaded): report first, so a Mac that restarted knows the user was here before the card is asked.
  document.addEventListener("DOMContentLoaded", async () => { await beat(); ask(); });
  // The Mac answers again after a drop or a restart: tell it straight away rather than at the next beat.
  window.addEventListener("cr-conn", (e) => { if (e.detail && e.detail.back && visible()) beat(); });
})();
