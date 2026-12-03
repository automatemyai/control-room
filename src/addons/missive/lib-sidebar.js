"use strict";
// His own Missive sidebar (SPEC "Missive and Control Room as one place", item 6): the pure rules. Node only (main
// and the phone server); the sidebar page has its own small scripts (door-sidebar.js, and
// a partner add-on's chat half when one is on).
// 🚨 No Mac powers. Nothing here acts on his Mac: it checks the key, reads what his two writes carry (a message to the
// desk or a thread's agent, an ask's tap, both to lane C's chat route) and lists the lane replies that name a thread.
// The key and the desk token are secrets: nothing here logs them or puts them in an error message.

const crypto = require("crypto");
const { UUID_RE } = require("../../lib/deeplink");
// The page's writes to a chat (say, stop, model, an attached file) are checked by core's rules, the same ones the
// Mac and phone Inbox calls go through.
const { threadId, sayArgs, stopArgs, modelArgs, uploadArgs, MAX_FILES, MAX_FILE_BYTES } = require("../../lib/threadargs");

const CTZ = require("../../lib/central.js");
// The key in his personal integration's address: 32 random bytes, base64url (43 characters).
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
// The agreed marker: a line of its own in a lane's reply, naming one Missive conversation (its subject may follow the uuid).
const MARKER_RE = /^[ \t]*\[missive-thread:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?: [^\r\n]*)?\][ \t]*$/gm;
const MAX_ITEMS = 20;
const MAX_LINE = 140;

const newKey = () => crypto.randomBytes(32).toString("base64url");

// Constant time, whatever the lengths: both sides hashed to 32 bytes, then timingSafeEqual.
function keyMatches(given, actual) {
  if (typeof given !== "string" || typeof actual !== "string" || !KEY_RE.test(actual)) return false;
  const h = (s) => crypto.createHash("sha256").update(s, "utf8").digest();
  return crypto.timingSafeEqual(h(given.slice(0, 256)), h(actual));
}

const sidebarUrl = (origin, key) => `${origin}/missive/?key=${key}`;

// answer: { id: the ask's message id, choice: the button's exact string, skip?: thread ids he unticked }.
function answerArgs(b) {
  if (!b || typeof b !== "object" || typeof b.id !== "string" || !b.id || b.id.length > 100) return null;
  if (typeof b.choice !== "string" || !b.choice || b.choice.length > 2000) return null;
  const skip = Array.isArray(b.skip) ? b.skip.filter((x) => typeof x === "string" && UUID_RE.test(x)).slice(0, 40) : [];
  return { id: b.id, choice: b.choice, skip };
}

// The threads a reply names, lower case.
function threadsIn(text) {
  const out = new Set();
  for (const m of String(text || "").matchAll(MARKER_RE)) out.add(m[1].toLowerCase());
  return out;
}

// The reply's first line he would read: not a marker, markdown heading/quote/list marks and emphasis dropped.
function firstLine(text) {
  for (const raw of String(text || "").split("\n")) {
    if (/^[ \t]*\[missive-thread:.*\][ \t]*$/.test(raw)) continue;
    const s = raw.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/, "").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
    if (s) return s.length > MAX_LINE ? s.slice(0, MAX_LINE - 1) + "…" : s;
  }
  return "";
}

// "10:42 AM" today (Central), else "Nov 5, 10:42 AM".
function centralTime(ms, now = Date.now()) {
  if (!Number.isFinite(ms)) return "";
  return CTZ.sameDay(ms, now) ? CTZ.time(ms) : CTZ.monthDay(ms) + ", " + CTZ.time(ms);
}

// The lane replies (assistant prose) in the loaded transcripts that name this thread, newest first.
// agents: [{ key, name }]; itemsOf(key) → transcript items.
function lanesOnThread(thread, { agents, itemsOf, now = Date.now(), max = MAX_ITEMS }) {
  const id = threadId(thread);
  if (!id) return [];
  const out = [];
  for (const a of agents || []) {
    let items;
    try { items = itemsOf(a.key) || []; } catch { items = []; }
    for (const it of items) {
      if (!it || it.kind !== "assistant" || typeof it.text !== "string" || !it.text.includes("[missive-thread:")) continue;
      if (!threadsIn(it.text).has(id)) continue;
      const at = Number.isFinite(it.ts) ? it.ts : null;
      out.push({ key: a.key, name: a.name, at, time: centralTime(at, now), line: firstLine(it.text) });
    }
  }
  out.sort((x, y) => (y.at || 0) - (x.at || 0));
  return out.slice(0, max);
}

module.exports = { KEY_RE, MARKER_RE, MAX_ITEMS, newKey, keyMatches, sidebarUrl, threadId, sayArgs, answerArgs, stopArgs, modelArgs, uploadArgs, MAX_FILES, MAX_FILE_BYTES, threadsIn, firstLine,
  centralTime, lanesOnThread };
