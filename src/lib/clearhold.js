"use strict";
// The Clear button's wait, kept by the Mac (main/actions.js), not by the page that was tapped (a report 2026-12-12: a
// Clear tapped on the phone stalled when the phone slept, because the page held it; the notes then aged past the
// runner's limit). One hold per agent: { note, after, at, idleSeen? }. Nothing here reads a file or a clock it was
// not handed.

const Turns = require("./turns");

// Idle this long with the notes message unanswered: the hold can no longer finish (the message never landed, or the
// turn ended with nothing to read).
const IDLE_GIVE_UP_MS = 90 * 1000;

// What the page is told about a failure is dropped after this long.
const SAID_TTL_MS = 10 * 60 * 1000;

// One look at a waiting hold. rec: the agent's record (status, dialog, since, lastStop); items: its chat.
// h.word: "clear" (unset) or "compact" (a Compact asked over the link, 2026-12-16: the Mac keeps that wait too).
// → { act: "wait", idleSeen } | { act: "clear" | "compact" } | { act: "drop", note }
const wordOf = (h) => (h && h.word === "compact" ? "compact" : "clear");
function step(h, { items, rec, now, name }) {
  const r = rec || {}, word = wordOf(h), Word = word === "compact" ? "Compact" : "Clear";
  // Working, or a prompt open: the turn is still going, and the idle clock starts over.
  if (r.status === "working" || r.status === "needs" || r.dialog) return { act: "wait", idleSeen: 0 };
  const idle = () => {
    const seen = h.idleSeen || now;
    if (now - seen >= IDLE_GIVE_UP_MS) return { act: "drop", note: `Didn't ${word}: ${name} never answered the notes message. Click ${Word} again.` };
    return { act: "wait", idleSeen: seen };
  };
  if (!((r.since || 0) > (h.after || 0))) return idle(); // the turn the notes message starts has not begun
  const v = Turns.compactVerdict(items, { note: h.note, after: h.after, quietMs: r.since ? now - r.since : 0,
    stop: r.lastStop || null, ...(word === "clear" ? { isReady: Turns.isReadyToClear, word } : {}) });
  if (v.state === "wait") return idle();
  if (v.state === "send") return { act: word };
  return { act: "drop", note: Turns.compactDropNote(name, v, word) };
}

// The saved holds, read back after a restart: only well-formed ones.
function fromStore(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, h] of Object.entries(raw)) {
    if (!h || typeof h.note !== "string" || !h.note || !Number.isFinite(h.after) || !Number.isFinite(h.at)) continue;
    out[key] = { note: h.note, after: h.after, at: h.at, ...(h.word === "compact" ? { word: "compact" } : {}) };
  }
  return out;
}
const toStore = (holds) => Object.fromEntries(Object.entries(holds).map(([k, h]) => [k, { note: h.note, after: h.after, at: h.at, ...(h.word === "compact" ? { word: "compact" } : {}) }]));

module.exports = { step, wordOf, fromStore, toStore, IDLE_GIVE_UP_MS, SAID_TTL_MS };
