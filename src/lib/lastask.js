"use strict";
// "↑ You" (SPEC § Chat › Jump to you): the user's last message in a chat and the agent's reply to it, kept across every
// clear and restart (main.js stores it), so a chat whose history no longer holds that message can still show it.
// His message is exactly what fold.js draws as his bubble (never a button's send, a Run note, the self-clear wake line or
// a peer's message), so the two can never disagree. The reply is the last reply text after it.
// Shared with the renderer, which loads this file as a plain script after fold.js.

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const Fold = typeof module !== "undefined" && module.exports ? require("./fold") : globalThis.CRFold;
const CAP = 4000; // each text, kept and sent
const clipAsk = (t) => { const s = String(t ?? ""); return s.length > CAP ? s.slice(0, CAP).trimEnd() + "…" : s; };

// items: a chat's items in order → { text, ts, seq, reply, replyTs } | null (no message of his in them).
function lastAsk(items) {
  const list = items || [];
  const blocks = Fold.fold(list);
  let at = -1;
  for (let i = blocks.length - 1; i >= 0; i--) if (blocks[i].type === "user" && !blocks[i].queued) { at = i; break; }
  if (at < 0) return null;
  const his = blocks[at];
  let reply = null;
  for (let i = at + 1; i < blocks.length; i++) if (blocks[i].type === "text" && String(blocks[i].text || "").trim()) reply = blocks[i];
  let seq = null;
  for (let i = list.length - 1; i >= 0; i--) {
    const it = list[i];
    if (it && it.kind === "user" && (his.id ? it.id === his.id : it.ts === his.ts && it.text === his.text)) { seq = Number.isFinite(it.seq) ? it.seq : null; break; }
  }
  return { text: clipAsk(his.text), ts: his.ts || 0, seq, reply: reply ? clipAsk(reply.text) : "", replyTs: (reply && reply.ts) || 0 };
}

// The one to keep: what the chat holds now when it is the same message or a newer one, else what was kept (a chat that
// no longer holds his message, or holds none, never forgets it).
function keep(stored, found) {
  if (!found) return stored || null;
  if (!stored || (found.ts || 0) >= (stored.ts || 0)) return found;
  return stored;
}

const same = (a, b) => (!a && !b) || (!!a && !!b && a.ts === b.ts && a.text === b.text && a.reply === b.reply && a.replyTs === b.replyTs && a.seq === b.seq);

// What the doors get. here: the chat still holds it, so the doors jump to it (seq: where, for a phone that pages);
// otherwise the words themselves, for the card.
function askView(stored, here) {
  if (!stored || !stored.ts) return null;
  return here ? { ts: stored.ts, here: true, seq: stored.seq ?? null }
    : { ts: stored.ts, here: false, text: stored.text, reply: stored.reply, replyTs: stored.replyTs || 0 };
}

// The pill shows rarely (his 3:18–3:19 PM CST 12-04 "show up less often"): never while a message of his waits to send
// (queued or held), never within FRESH of his message, else while it is more than SCREENS screens above the view or
// not drawn at all. bottom: his block's bottom relative to the log's top; view: the log's height. Age is checked on
// each scroll and draw, the only moments the pill matters.
const FRESH = 5 * 60 * 1000, SCREENS = 2;
const showYou = ({ ask = null, drawn = false, bottom = 0, view: h = 0, queued = false, now = Date.now() } = {}) =>
  !!ask && !queued && !(ask.ts && now - ask.ts < FRESH) && (!drawn || -bottom > SCREENS * h);

// Where the room for the shown pill goes: under the last lines ("room"), above the live card last in the log ("lift"),
// or none. It follows the pill alone, never the ↓ button beside it (his 10:26 AM CST 12-05 recording: the room came and
// went with the ↓ button, and the 48 px it moved the end showed and hid that button, so the chat bounced up and down
// by itself). raise: the pill is lifted above the card only while it sits alone (beside ↓ it is in the ↓ capsule).
const youRoom = ({ show = false, card = false, beside = false } = {}) =>
  ({ room: show && !card, lift: show && card, raise: show && card && !beside });

// "You · 2:14 PM" today, "You · 2:14 PM Tue" this past week, "You · Nov 21, 2:14 PM" before that.
function youLabel(ts, now = Date.now()) {
  const C = typeof module !== "undefined" && module.exports ? require("./central") : globalThis.CRCentral;
  if (!ts) return "You";
  if (C.sameDay(ts, now)) return "You · " + C.time(ts);
  if (now - ts < 6 * 24 * 3600 * 1000) return `You · ${C.time(ts)} ${C.weekday(ts)}`;
  return "You · " + C.timeOrDate(ts, now);
}

const api = { lastAsk, keep, same, view: askView, showYou, youRoom, youLabel, CAP, FRESH, SCREENS };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRLastAsk = api;
}
