"use strict";
// Visible window note (SPEC "Visible window note"; keeper/browsers.md "Headless by default"). An agent whose own browser
// entry runs Chrome with a visible window hears it ONCE per entry, in its chat, at its turn's end. Pure: main.js keeps the
// state in the store and does the typing.
//
// state: { [entryId]: { chat, name, at, done? } }. done: "sent" | "dropped" — an id never gets a second note.
// Rules: an entry is noted only while it is seen headed (a closed browser, one gone headless, or one whose entry now says
// "window" is dropped, never noted late); a note waits for the agent's turn to end (status "idle") and is dropped after
// WAIT_MS without one; an id whose entry is gone is forgotten. Never blocks or closes anything.

const WAIT_MS = 10 * 60 * 1000;
// Sent under the "Visible window" button row (lib/buttontag.js, source automatic): the label line is the door's.
const LABEL = "Visible window";

// The note as typed. user: the config's userName ("" → "the user"); browser: the login's display name.
function noteText(browser, user) {
  const who = String(user || "").trim() || "the user";
  const b = String(browser || "").trim();
  return `You opened Chrome with a visible window${b ? ` (${b})` : ""}. Use --headless=new unless ${who} asked for a window or headless can't do this task; if so, say which in chat. Otherwise close it and reopen headless.`;
}

// live: [{ id, chat, name, window }] every live entry; headed: Set of ids running a visible window; statusOf(chat) → status.
// → { state, send: [{ id, chat, text }] }. A send is marked "sent" here; a send that fails is marked back by unsent().
function step(state, { live, headed, statusOf, now, user }) {
  const next = {};
  const send = [];
  const byId = new Map((live || []).map((e) => [e.id, e]));
  for (const [id, s] of Object.entries(state || {})) if (byId.has(id)) next[id] = { ...s }; // gone → forgotten
  for (const e of byId.values()) {
    const s = next[e.id];
    const noteable = !!e.chat && !e.window && headed.has(e.id);
    if (!s) { if (noteable) next[e.id] = { chat: e.chat, name: e.name || "", at: now }; continue; }
    if (s.done) continue;
    if (!noteable) { s.done = "dropped"; continue; }
    if (now - s.at > WAIT_MS) { s.done = "dropped"; continue; }
    if (statusOf(s.chat) === "idle") { s.done = "sent"; send.push({ id: e.id, chat: s.chat, text: noteText(s.name, user) }); }
  }
  return { state: next, send };
}

// The composer refused (its box was busy): due again on the next step, still inside WAIT_MS.
function unsent(state, id) {
  const s = state && state[id];
  if (s && s.done === "sent") delete s.done;
  return state;
}

module.exports = { step, unsent, noteText, WAIT_MS, LABEL };
