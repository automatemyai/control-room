"use strict";
// Updates (SPEC "Updates" · Carry over): what an update hands from the page that goes to the page that comes, on
// both doors: the open chats and focus, each chat's scroll place, the composer the user was typing in, the phone's screen,
// the veil's pulse phase and the theme scene's own state (ruled 2026-11-05 5:50 PM CST: "will the fish just freeze
// for a moment? … does it depend on which scroll position I am at?"). Pure; Node (tests, main) and both pages
// (globalThis.CRViewCarry). Mac relaunch: main keeps it in a small file for the next app; a reload: sessionStorage.

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const MAX_AGE_MS = 2 * 60 * 1000; // older than this is not "the same moment": ignored
const MAX_BYTES = 256 << 10;
const KEY = /^[A-Za-z][\w-]{0,40}$/;

// A place: { bottom: true } (pinned to the newest) or { bottom: false, anchor: { bid, off }, shown, seen } (the block
// that was at the top of the view, by its stable data-bid, and how far below the log's top edge it sat).
function cleanPlace(p) {
  if (!p || typeof p !== "object") return null;
  if (p.bottom === true) return { bottom: true };
  const a = p.anchor;
  if (!a || typeof a.bid !== "string" || !a.bid || a.bid.length > 200 || !Number.isFinite(a.off)) return { bottom: true };
  return { bottom: false, anchor: { bid: a.bid, off: a.off },
    shown: Number.isInteger(p.shown) && p.shown > 0 ? Math.min(p.shown, 5000) : undefined,
    seen: Number.isInteger(p.seen) && p.seen >= 0 ? p.seen : 0 };
}

// The ring's held clears and compacts ({ key, text, after, note, clear }), waiting for the lane's sign-off: an update
// mid-wait dropped them (ruled 2026-11-10 9:24 AM CST: the Integrator said "Ready to clear." and nothing cleared).
function cleanRings(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((r) => r && typeof r.key === "string" && KEY.test(r.key) && /^\/(clear|compact)$/.test(r.text)
    && Number.isFinite(r.after) && typeof r.note === "string" && r.note.length > 0 && r.note.length < 4000).slice(0, 16)
    .map((r) => ({ key: r.key, text: r.text, after: r.after, note: r.note, ...(r.clear ? { clear: true } : {}) }));
}

// The handoff as written ({ v: 1, at, ... }), every field checked; at = now.
function pack(s, now = Date.now()) {
  const panes = Array.isArray(s.panes) ? s.panes.filter((k) => typeof k === "string" && KEY.test(k)).slice(0, 8) : [];
  const places = {};
  for (const k of panes) { const p = cleanPlace(s.places && s.places[k]); if (p) places[k] = p; }
  const c = s.composer;
  return {
    v: 1, at: now, panes,
    focused: panes.includes(s.focused) ? s.focused : panes[0] || null,
    view: ["agents", "chat", "flush"].includes(s.view) ? s.view : null,
    places,
    composer: c && panes.includes(c.key) && Number.isInteger(c.start) && Number.isInteger(c.end) ? { key: c.key, start: c.start, end: c.end } : null,
    pulseT0: Number.isFinite(s.pulseT0) ? s.pulseT0 : null,
    scene: s.scene === undefined ? null : s.scene, // the theme scene's own snapshot (Themer.sceneSnapshot), passed as is
    rings: cleanRings(s.rings),
    // Settings open at the update (its page id): opened again on that page after it (the user, 2026-12-18 8:48 AM CST).
    settings: typeof s.settings === "string" && /^[a-z][a-z0-9-]{0,40}$/.test(s.settings) ? s.settings : null,
    // The update ran with Settings open on it (the user, 2026-12-21): no full-screen veil on either side, Settings
    // stays up and opens again at once, so the other Macs' Update buttons are one click away.
    quiet: s.quiet === true && typeof s.settings === "string",
  };
}

// A handoff read back (text or object): the packed value, or null when missing, not one, too big, from the future or
// older than maxAgeMs.
function fresh(raw, now = Date.now(), maxAgeMs = MAX_AGE_MS) {
  let h = raw;
  if (typeof raw === "string") { if (raw.length > MAX_BYTES) return null; try { h = JSON.parse(raw); } catch { return null; } }
  if (!h || typeof h !== "object" || h.v !== 1 || !Number.isFinite(h.at)) return null;
  if (h.at > now + 5000 || now - h.at > maxAgeMs) return null;
  return { ...pack(h, h.at) };
}

// What to do with one chat's saved place once its log is drawn: "bottom" (pinned to the newest: also when the
// block it anchored on is no longer in the chat) or "anchor" (put that block back at its offset).
function placeAction(place, anchorFound) {
  if (!place || place.bottom || !place.anchor) return "bottom";
  return anchorFound ? "anchor" : "bottom";
}

// A CSS animation's negative delay that resumes a loop of periodMs started at t0 (the veil's pulse).
function resumeDelay(t0, now, periodMs) {
  if (!Number.isFinite(t0) || !(periodMs > 0) || t0 > now) return 0;
  return -((now - t0) % periodMs);
}

const api = { pack, fresh, placeAction, resumeDelay, MAX_AGE_MS, MAX_BYTES };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRViewCarry = api;
}
