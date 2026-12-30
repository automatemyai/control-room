"use strict";
// Pulling back a message Switchboard still holds (SPEC "Sub-agents, + menu…" · Pull back a waiting message): a
// "Send when free" / ⌘Enter message, or the ring's held /compact. Pure; the renderer loads it as a plain script.
// The hold lives in the page of the door that made it (chat.js `held`), so that page decides any race: an entry its
// flushHeld is typing right now, or one no longer held (typed or dropped), answers "Already sent".

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const ALREADY = "Already sent";

// Cancels entry id from a lane's held list. sending: ids flushHeld is typing into the pane now.
// → { list, entry } (list without it), or { error } when it is no longer ours to pull back.
function cancel(list, id, sending) {
  const all = Array.isArray(list) ? list : [];
  const entry = all.find((h) => h && h.id === id);
  if (!entry || (sending && sending.has && sending.has(id))) return { error: ALREADY };
  return { list: all.filter((h) => h !== entry), entry };
}

// "Send now" on a waiting bubble (ruled 2026-11-20 3:53 PM CST): only a message waiting for the lane to be free
// or to finish. Never the ring's compact or clear, one waiting on a prompt (nothing can be typed into it), one
// waiting for the Mac to be back, or one already told to go.
// Nor one waiting for its agent to come up (whenUp): there is nothing to type into yet.
function mayPush(h) { return !!h && !h.note && !h.whenBack && !h.whenUp && !h.afterPrompt && !h.now; }

// The user's click on it: the entry stops waiting and moves ahead of every other held message (behind any being typed
// now). prompt: a prompt opened meanwhile, so it waits for the user's answer instead. → { list, entry } | { error }.
function sendNow(list, id, sending, { prompt = false } = {}) {
  const all = Array.isArray(list) ? list : [];
  const entry = all.find((h) => h && h.id === id);
  const typing = (h) => !!(sending && sending.has && sending.has(h.id));
  if (!entry || typing(entry)) return { error: ALREADY };
  if (!mayPush(entry)) return { list: all, entry };
  const next = { ...entry, after: 0 };
  for (const f of ["whenFree", "whenUp", "now", "afterPrompt", "failed", "err", "clearable"]) delete next[f]; // a Retry starts clean
  Object.assign(next, prompt ? { afterPrompt: true } : { now: true });
  const rest = all.filter((h) => h !== entry);
  return { list: [...rest.filter(typing), next, ...rest.filter((h) => !typing(h))], entry: next };
}

// The draft after putting a pulled-back message in: appended after a blank line when the box has text.
function putBack(cur, back) {
  const a = String(cur || "").replace(/\s+$/, ""), b = String(back || "").trim();
  if (!b) return String(cur || "");
  return a.trim() ? a + "\n\n" + b : b;
}

// What goes back into the draft for a held entry: its own draft (text + attachments) when it kept one, else its
// text (a broadcast's). A held compact gives nothing back. Attachments already in the draft are not doubled.
function restore(draft, entry) {
  const d = draft || {}, files = Array.isArray(d.files) ? d.files : [];
  if (!entry || entry.note) return { text: d.text || "", files };
  const back = entry.draft || { text: entry.text, files: [] };
  const have = new Set(files.map((f) => f.path));
  return { text: putBack(d.text, back.text), files: [...files, ...(back.files || []).filter((f) => f && !have.has(f.path))] };
}

// The quiet composer note once a held compact is cancelled (its notes message already went).
function compactCancelNote(name, word = "Compact") { return `${word} cancelled. Nothing more goes to ${name}.`; }

// How a Send is held, if at all (compose.js sendDraft). locked: a flush lock (unless "Send anyway"); prompt: the lane
// waits on a prompt (needs-you, or its card), so the message is never refused but held until it is answered (the user
// 2026-11-05); afterTurn: ⌘⏎ on a working lane; offline: the phone can't reach the Mac ("Send when back", the user
// 2026-11-05 6:10 PM CST), which wins: what the page knows of a lock or prompt is stale until it is back. coming: the
// background restarter is starting the agent (lib/comingup.js), so the message waits until it is up (SPEC § Coming up).
// → { whenBack } | { whenUp } | { whenFree } | { afterPrompt } | {} (after the turn) | null (send now).
function holdKind({ locked = false, prompt = false, afterTurn = false, working = false, offline = false, coming = false } = {}) {
  if (offline) return { whenBack: true };
  if (coming) return { whenUp: true };
  if (locked) return { whenFree: true };
  if (prompt) return { afterPrompt: true };
  if (afterTurn && working) return {};
  return null;
}

// Has the turn a held entry waits for begun? after is this page's clock, since the Mac's: a phone even a second ahead
// of its Mac never sees that turn begin (the phone list's Clear that never cleared, 2026-12-11). So an entry also
// carries sinceAt, the Mac's own since when it was held (a clear or compact) or when the send before it went (any
// entry, compose.js flushHeld): any later since is a new turn, by one clock. sinceAt 0 means the Mac's since was not
// known then, and proves nothing.
function turnBegan(h, since) {
  if (!h || !h.after) return true;
  const s = since || 0;
  return s > h.after || (Number.isFinite(h.sinceAt) && h.sinceAt > 0 && s > h.sinceAt);
}

// May the first held entry go out now? Never during a prompt; one held for a prompt goes as soon as the prompt is
// gone (the lane may be working: Claude Code takes it at its next step); the others wait for the turn to end.
// Nothing goes while offline; a "when back" entry is first re-decided on fresh state (backOnline). A "when up" entry
// waits while its agent is coming up, then goes like a send-now.
function mayFlush(first, { status, dialog, offline = false, coming = false } = {}) {
  if (!first || offline || first.whenBack || status === "needs") return false;
  if (first.whenUp) return !coming && !dialog;
  return first.afterPrompt || first.now ? !dialog : status !== "working";
}

// Back online, on the fresh state: each "when back" entry, in its place in the list, becomes what a Send now would
// have been (kindNow: holdKind without offline). A send-now becomes { now } (out as soon as no prompt is open, even
// while the lane works: Enter's "a busy agent gets it at its next step"). Entries the user pulled back are already gone.
function backOnline(list, kindNow) {
  return (Array.isArray(list) ? list : []).map((h) => {
    if (!h || !h.whenBack) return h;
    const rest = { ...h };
    for (const f of ["whenBack", "whenUp", "whenFree", "afterPrompt", "now"]) delete rest[f];
    return { ...rest, ...(kindNow() || { now: true }) };
  });
}

// Held messages survive a reload, an Update and a restart (ruled 2026-11-12 9:52 AM CST: "will my two pending
// messages to A stay pending?"): phone/drafts.js keeps each lane's list in this page's storage. The user already pressed
// Send, so they come back held under the same rules (same × to pull back). The ring's held compact or clear is not
// kept here: it only means anything right after its notes message (updcarry.js carries it across an update).
// Ids are this page's own and are minted again; an attachment keeps its file path, not its preview.
function toStore(list) {
  const keep = (Array.isArray(list) ? list : []).filter((h) => h && typeof h.text === "string" && h.text && !h.note);
  return keep.map(({ id, draft, ...h }) => ({ ...h,
    ...(draft ? { draft: { text: String(draft.text || ""), files: (draft.files || []).filter(Boolean).map(({ name, path }) => ({ name, path })) } } : {}) }));
}
// A saved "isn't a command" card for a bare /word is not put back: main forgets the refusal when it restarts, so its
// "Send it again" would only refuse again ("/claer" under the Integrator's chat after every Update, 2026-12-18 8:35 AM CST).
const TYPO_CARD = (h) => !!h.failed && / isn't a command\./.test(h.failed) && /^\/\S+$/.test(h.text.trim());
function fromStore(raw) {
  try { return toStore(JSON.parse(raw)).filter((h) => !TYPO_CARD(h)); } catch { return []; }
}
// A send that went out drops the red "Not sent" card of the same text: it has been sent (the second, "anyway" send of an
// unknown /word left its first card behind for good). A bare /word's typo card goes with ANY later send: he typed the
// right one instead ("/claer" stayed under the Assistant's chat after his /clear, 2026-12-30 10:48 AM CST).
function sentDrop(list, text) {
  const all = Array.isArray(list) ? list : [], t = String(text || "").trim();
  return all.filter((h) => !(h && h.failed && (String(h.text || "").trim() === t || TYPO_CARD(h))));
}

const api = { cancel, turnBegan, mayPush, sendNow, putBack, restore, compactCancelNote, holdKind, mayFlush, backOnline, toStore, fromStore, sentDrop, ALREADY };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRHeld = api;
}
