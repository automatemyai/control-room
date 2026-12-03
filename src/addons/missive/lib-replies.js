"use strict";
// "Replied" in his Missive sidebar (ruled 2026-11-12): the threads he wrote to from the sidebar whose
// agent has answered since and he has not looked. Pure: what is kept, and a thread's state from its chat.
// 🚨 Order, never clocks: the Mac's clock and lane C's server's can differ, so "answered" is an assistant message AFTER
// his message in the chat's own order. His message is found by a hash of its words (never the words themselves); until
// it shows in the chat the thread is still working, so an older answer is never taken for a new one.

const crypto = require("crypto");

const MAX_KEEP = 12;
const KEEP_MS = 24 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const hashOf = (text) => crypto.createHash("sha256").update(String(text ?? "").trim(), "utf8").digest("hex").slice(0, 32);

// What the file holds → a clean list [{ id, hash, at }], newest first; anything else dropped.
function clean(list, now = Date.now()) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.filter((e) => e && typeof e === "object" && UUID_RE.test(String(e.id)) && /^[0-9a-f]{32}$/.test(String(e.hash))
    && Number.isFinite(e.at) && Math.abs(now - e.at) < KEEP_MS && !seen.has(e.id) && seen.add(e.id))
    .map((e) => ({ id: e.id, hash: e.hash, at: e.at })).sort((a, b) => b.at - a.at).slice(0, MAX_KEEP);
}

// His message landed on a thread: that thread is watched again from this message on.
function track(list, id, text, now = Date.now()) {
  return clean([{ id, hash: hashOf(text), at: now }, ...clean(list, now).filter((e) => e.id !== id)], now);
}

// A thread's chat (oldest first) → { state: "working" | "replied", at? (the answer's createdAt) }.
function stateOf(entry, messages) {
  const list = Array.isArray(messages) ? messages : [];
  let mine = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (m && m.author === "user" && typeof m.body === "string" && hashOf(m.body) === entry.hash) { mine = i; break; }
  }
  if (mine < 0) return { state: "working" };
  for (let i = mine + 1; i < list.length; i++) {
    const m = list[i];
    if (m && m.author === "assistant") return { state: "replied", at: typeof m.createdAt === "string" ? m.createdAt : null };
  }
  return { state: "working" };
}

module.exports = { MAX_KEEP, KEEP_MS, hashOf, clean, track, stateOf };
