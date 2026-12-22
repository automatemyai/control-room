"use strict";
// Broadcast: the saved messages (plain defaults; config `prompts` swaps in a team's own wording by id; instruction only, a team's rules live in its own docs) and the roll-up of replies.
// Pure; shared with the renderer, which loads this file as a plain script.

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const SAVED = [
  { id: "wrap", label: "Wrap up", rollup: "needs", text:
    "Wrap-up: finish what you owe that doesn't need me; start nothing new. If another agent blocks you, message it now. " +
    "Rewrite your handoff note; copy each open question to me into it word for word with its time and what yes and no " +
    "would each do next. Questions go above your last line, under For you. End with 'Ready to clear.' and I'll clear " +
    "you. Only if a clear would break work in flight: 'Not ready:' and why." },
  { id: "back", label: "Back at the desk", rollup: "next", text:
    "I'm back. Re-read your notes and check for half-done work; start nothing yet. Reply: Next: the one thing you'd do " +
    "next, and why (one line). Could also: up to 3 options. Blocked: what another agent owes you (message it now) or what " +
    "I must answer first. Phrase each so I can answer yes or no." },
  { id: "tidy", label: "Tidy up", rollup: "needs", text:
    "Tidy-up round. 1) Prune your notes: drop what's stale or answered, and close any wait on a fact you can now " +
    "verify yourself. 2) Sweep your recent work: fix only small, safe bugs; list bigger ones. 3) Delete scratch " +
    "files you no longer need. Reply 'clear', or a short list of what needs me." },
  { id: "hold", label: "Hold", rollup: "all", everyone: true, text:
    "HOLD. Stop now: no database writes, no live sends ({sends}), no new " +
    "commands. Mid-step? Finish only what keeps data consistent, or stop and say where. Reply: what you were doing, " +
    "anything half-done, and anything you wrote or sent in the last 10 minutes. Then wait for me." },
  { id: "context", label: "Context check", rollup: "needs", needsLead: true, text:
    "Context check. If you're past about 60% full, or mostly carrying old unrelated work: save your notes, then message " +
    "the {lead} 'compact me' with your wake line. Otherwise reply 'clear'." },
];

const BY_ID = Object.fromEntries(SAVED.map((m) => [m.id, m]));

// Hold's list of live sends when config holdSends is unset.
const HOLD_SENDS = "email, texts, payments, pushes";

// The saved messages this user gets: lead is the lead agent's key (the integrator add-on), else null. Without a lead
// the Context check is left out (nobody answers "compact me"); with one, its text names the lead. sends is config
// holdSends (the live sends Hold names), else HOLD_SENDS. over is config `prompts` after promptsFrom: a text there
// replaces the default before the filling.
function savedFor(lead, sends, over) {
  const fill = (t) => t.replace("{lead}", lead).replace("{sends}", sends || HOLD_SENDS), o = over || {};
  return SAVED.filter((m) => !m.needsLead || lead).map((m) => ({ ...m, text: fill((o[m.id] && o[m.id].text) || m.text) }));
}

// Config `prompts`: a team's own wording for a saved message or its card hint, by id ({ wrap: { text, hint } }).
// A text is one line of at most 700 characters ({lead} and {sends} are filled as in the defaults), a hint one line of
// at most 40. An unknown id or a bad part is dropped and the default stands.
function promptsFrom(v) {
  const out = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  const line = (s, max) => { const t = typeof s === "string" ? s.trim() : ""; return t && t.length <= max && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(t) ? t : ""; };
  for (const m of SAVED) {
    const o = v[m.id];
    if (!o || typeof o !== "object" || Array.isArray(o)) continue;
    const text = line(o.text, 700), hint = line(o.hint, 40);
    if (text || hint) out[m.id] = { ...(text ? { text } : {}), ...(hint ? { hint } : {}) };
  }
  return out;
}

// Default recipients: every unmuted agent; Hold: every agent. Wrap up skips the lead agent while it is
// working (SPEC: exclude it mid-flush; a working lead is the closest signal the app has).
function defaultRecipients(kind, roster, muted, status, lead = null) {
  const all = (roster || []).map((a) => a.key);
  if (BY_ID[kind] && BY_ID[kind].everyone) return all;
  return all.filter((k) => !(muted && muted[k]) && !(kind === "wrap" && lead && k === lead && status && status[k] === "working"));
}

const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const clean = (l) => String(l).replace(/^[\s>*_`#-]+|[\s*_`]+$/g, "").replace(/\*\*/g, "").trim();
const lines = (t) => String(t ?? "").split("\n").map(clean).filter(Boolean);
const firstLine = (t) => lines(t)[0] || "";

// Clear: the first line says so, and no line asks the user anything. A longer reply ("Ready for flush." then what is
// next) stays clear (the user, 2026-11-11 11:36 AM CST: "A lot of them were just saying they were ready and
// didn't need me" counted as needing the user).
const CLEAR = /^(clear|all clear|ready (for|to) (the )?(flush|compact|clear|switch|go|leave)|ready|nothing( needs you| for you| needed( from you)?| to report)?|none|no blockers)\b/;
const ASKS = /\bfor you\b|\?\s*$|\bneeds? your\b|\bneed you to\b|\bblocked\b|\bwaiting on you\b|\byour (yes|call|answer|word)\b/i;
// Or the LAST line is the sign-off and the summary above it asks nothing (ruled 2026-12-11 7:29 AM CST: a summary,
// then "Ready to clear." on its own line, counted 6 of 11 Wrap up replies as needing the user).
const SIGNOFF = /^ready to (clear|compact)$/;
function isClear(text) {
  const ls = lines(text);
  if (!ls.length) return false;
  if (SIGNOFF.test(norm(ls[ls.length - 1]).replace(/[.!]+$/, ""))) return !ls.slice(0, -1).some((l) => ASKS.test(l));
  const m = norm(ls[0]).replace(/[.!]+$/, "").match(CLEAR);
  if (!m) return false;
  return ![norm(ls[0]).slice(m[0].length), ...ls.slice(1)].some((l) => ASKS.test(l));
}

// "Next: …", "Could also: …" (inline or bullets below), "Blocked: …".
function parseBack(text) {
  const out = { next: "", could: [], blocked: [] };
  let cur = null;
  for (const l of lines(text)) {
    const m = l.match(/^(next|could also|blocked)\s*:\s*(.*)$/i);
    if (m) {
      cur = m[1].toLowerCase() === "next" ? "next" : m[1].toLowerCase() === "blocked" ? "blocked" : "could";
      if (m[2]) { if (cur === "next") out.next = m[2]; else out[cur].push(m[2]); }
      continue;
    }
    if (cur === "next" && !out.next) out.next = l;
    else if (cur === "could" || cur === "blocked") out[cur].push(l);
  }
  if (!out.next) out.next = firstLine(text);
  out.blocked = out.blocked.filter((b) => !/^(none|nothing|no)\.?$/i.test(b));
  return out;
}

// The reply to one broadcast in one agent's chat items. A reply is the agent's last text before the next
// prompt (the user's, or a peer's). done once that turn ended: a later prompt arrived, or the agent stopped
// after the broadcast reached it. rec: { status, since }.
function replyFor(items, sent, rec) {
  const want = norm(sent.text).slice(0, 60);
  const list = items || [];
  let i = -1;
  for (let k = list.length - 1; k >= 0; k--) {
    const it = list[k];
    if (it && it.kind === "user" && (!it.ts || it.ts >= sent.at - 10000) && norm(it.text).startsWith(want)) { i = k; break; }
  }
  if (i < 0) return { arrived: false, done: false, text: "" };
  let text = "", ended = false;
  for (let k = i + 1; k < list.length; k++) {
    const it = list[k];
    if (it.kind === "user" || (it.kind === "note" && it.peer)) { ended = true; break; }
    if (it.kind === "assistant") text = it.text;
  }
  const at = list[i].ts || sent.at;
  const stopped = !!rec && rec.status !== "working" && rec.status !== "needs" && (rec.since || 0) >= at;
  return { arrived: true, done: ended || stopped, text };
}

// Wrap up ends in a clear (ruled 2026-12-11 8:11 AM CST): the keys whose Wrap up reply is done and signed off
// "Ready to clear." (its last line, no "Not ready:"), with no clear started yet, while the broadcast is under 2 hours old.
// replyOf(key) → replyFor's answer for that key.
const WRAP_CLEAR_MS = 2 * 60 * 60 * 1000;
function signsOffClear(text) {
  const ls = String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  return ls.length > 0 && /^Ready to clear\.*$/.test(ls[ls.length - 1]) && !ls.some((l) => /^not ready:/i.test(l));
}
// "Clear when done" (his yes 2026-12-17 7:08 AM CST): on by default for Wrap up, off for the rest, never for Hold.
const clearsByDefault = (kind) => kind === "wrap";
const canClear = (kind) => kind !== "hold";
// The switch decides (his 2026-12-17 8:31 AM CST): on, a lane is cleared as soon as its answer ends, unless it says
// "Not ready:"; off, never. No sign-off line is needed. The line a non-Wrap-up message gets when the switch is on:
const CLEAR_LINE = "You'll be cleared as soon as you finish this reply. Only if a clear would break work in flight: say 'Not ready:' and why.";
const saysNotReady = (text) => String(text ?? "").split("\n").some((l) => /^\W*not ready:/i.test(l.trim()));
const withClearLine = (text, kind, clear) => clear && kind !== "wrap" && canClear(kind) ? `${text}\n\n${CLEAR_LINE}` : text;
// A broadcast stored before the switch (no clear field) keeps the old rule: Wrap up clears.
const clearsOn = (b) => !!b && canClear(b.kind) && (b.clear === true || (b.clear === undefined && b.kind === "wrap"));

// A clear refused for its handoff note (the lane said "Ready to clear."; the script said no) is tried again once the
// lane has finished a turn since the refusal, where it fixes the note: up to CLEAR_TRIES in all. recOf(key) → { status, since }.
const CLEAR_TRIES = 3;
const noteRefusal = (c) => !!c && c.state === "refused" && /handoff note/.test(c.why || "") && (c.tries || 1) < CLEAR_TRIES;
function wrapClearsDue(b, replyOf, now, recOf) {
  if (!clearsOn(b) || !(now - (Number(b.at) || 0) < WRAP_CLEAR_MS)) return [];
  return (b.keys || []).filter((k) => b.results && b.results[k] === "sent").filter((k) => {
    const c = b.clears && b.clears[k];
    if (!c) { const r = replyOf(k); return !!r && r.done && !saysNotReady(r.text); }
    if (!noteRefusal(c) || !recOf) return false;
    const rec = recOf(k);
    return !!rec && rec.status !== "working" && rec.status !== "needs" && (rec.since || 0) > (c.at || 0);
  });
}

// entries: [{ key, done, text, error, clear? }] (clear: a Wrap up clear's state; refused reads "Not ready") → { waiting[], failed[], clear[], items[] }.
function rollUp(kind, entries) {
  const style = (BY_ID[kind] && BY_ID[kind].rollup) || "free";
  const out = { style, waiting: [], failed: [], clear: [], items: [] };
  for (const e of entries || []) {
    if (e.error) { out.failed.push({ key: e.key, error: e.error }); continue; }
    if (!e.done) { out.waiting.push(e.key); continue; }
    if (e.clear && e.clear.state === "refused") { out.items.push({ key: e.key, first: e.clear.why || "Didn't clear: the clear was refused", rest: [] }); continue; }
    if (style !== "next" && style !== "all" && isClear(e.text)) { out.clear.push(e.key); continue; }
    const ls = lines(e.text);
    const item = { key: e.key, first: ls[0] || "(no reply text)", rest: ls.slice(1) };
    if (style === "next") Object.assign(item, parseBack(e.text));
    out.items.push(item);
  }
  return out;
}

// ---------- the sheet and the sidebar pill (renderer views of the above; pure) ----------

// The cards, in the sheet's order (⌘1–⌘5 while it is open; four without a lead); SAVED keeps SPEC's order.
const HINTS = { wrap: "Before you step away", back: "Get ready, start nothing", tidy: "Small, safe fixes only",
  context: "Compact if past 60%", hold: "Stop everything now" };
const CARD_ORDER = ["wrap", "back", "tidy", "context", "hold"];
const hintOf = (id, over) => (over && over[id] && over[id].hint) || HINTS[id] || "";
const cardsFor = (lead, over) => CARD_ORDER.filter((id) => !BY_ID[id].needsLead || lead)
  .map((id, i) => ({ id, label: BY_ID[id].label, hint: hintOf(id, over), kbd: "⌘" + (i + 1) }));
// The + menu's Prompts level, ONE list for every door (picker.js on the Mac and the phone; the mail sidebar reads it
// through main): the saved messages in the cards' order, each with its card's hint.
const promptsFor = (lead, sends, over) => { const saved = savedFor(lead, sends, over); return CARD_ORDER.map((id) => saved.find((m) => m.id === id)).filter(Boolean)
  .map((m) => ({ id: m.id, label: m.label, hint: hintOf(m.id, over), text: m.text })); };
const labelOf = (kind) => (BY_ID[kind] && BY_ID[kind].label) || "Message";

// The line beside TO.
function recipNote(kind, lead = null) {
  if (kind === "wrap" && lead) return `${lead} skipped while it works`;
  if (kind === "hold") return "Hold goes to everyone, muted too";
  return "Muted agents left off";
}

// Send waits this long for Undo; a Hold never waits.
const UNDO_MS = 3000;
const undoLeft = (startedAt, now, ms = UNDO_MS) => Math.max(0, ms - (now - startedAt));
const waitsForUndo = (kind) => kind !== "hold";

const joinNames = (l) => l.length <= 1 ? (l[0] || "") : l.slice(0, -1).join(", ") + " and " + l[l.length - 1];

// Who else got it (ruled 2026-11-12 9:01 AM CST), as the message's last line, so a lane knows which peers heard
// the same thing. Last, never first: replyFor finds the sent message by its first 60 characters. names: the
// recipients' short names, in sidebar order; one recipient adds nothing.
const withRecipients = (text, names) => {
  const l = (names || []).filter(Boolean);
  return l.length < 2 ? text : `${text}\n\nSent to: ${l.join(", ")}.`;
};

// The one amber line for ticked lanes in the flush's lock stages. locked: [{ name, stage }].
function lockLine(locked) {
  if (!locked || !locked.length) return "";
  const signed = locked.filter((l) => l.stage === "Signed off").map((l) => l.name);
  const waiting = locked.filter((l) => l.stage !== "Signed off").map((l) => l.name);
  const parts = [];
  if (waiting.length) parts.push(`${joinNames(waiting)} ${waiting.length > 1 ? "are" : "is"} waiting on the commit`);
  if (signed.length) parts.push(`${joinNames(signed)} ${signed.length > 1 ? "are" : "is"} signed off and would sign off again`);
  return parts.join("; ") + ". \u201cSend when free\u201d gives it to them after; the rest get it now.";
}

// The pill's counts for one summarized broadcast ({ kind, keys, rollup }). Every reply that is not "clear"
// needs the user (Back at the desk replies are yes/no questions; Hold replies are all read). Failed sends are left
// out of the total: they never reply. Nobody got it at all: the pill says "Not sent", never "0 of 0 replied".
function pillSummary(b) {
  const r = b.rollup, failed = r.failed.length, total = b.keys.length - failed, need = r.items.length;
  const replied = r.clear.length + need;
  return { label: labelOf(b.kind), total, replied, need, clear: r.clear.length, waiting: r.waiting.length, failed,
    pct: total > 0 ? Math.min(1, replied / total) : 0, text: total === 0 && failed ? "Not sent" : `${replied} of ${total} replied`, needText: need ? ` · ${need} need you` : "" };
}

// How long a broadcast's pill (and its row marks) stays without a dismiss: 2 hours after sending, or 15 minutes once
// every recipient has answered "clear" (nothing left for the user). A reply that needs the user keeps it up to the 2 hours.
// Before this, a pill stayed until a newer broadcast or the user's ×, so one sent before the replies could be read showed
// "0 of 9 replied" for good.
const PILL_MS = 2 * 60 * 60 * 1000;
const PILL_CLEAR_MS = 15 * 60 * 1000;
function pillLive(b, now) {
  if (!b) return false;
  if (b.local) return true; // in its undo window or being typed: always shown
  const age = now - (Number(b.at) || 0);
  if (!(age < PILL_MS)) return false;
  const s = pillSummary(b);
  return !(s.total > 0 && s.replied >= s.total && s.need === 0 && age >= PILL_CLEAR_MS);
}

// Sidebar marks while the pill shows: key → "clear" (a mint check) or "need" (an orange "reply" chip).
function rowMarks(b) {
  const out = {};
  if (!b) return out;
  for (const k of b.rollup.clear) out[k] = "clear";
  for (const it of b.rollup.items) out[it.key] = "need";
  return out;
}

// Each recipient's freshness, one quiet line under its name (ruled 2026-11-12 8:16 AM CST: "some lanes are freshly
// cleared and don't need to be woken up just to clear again"). Fresh = a clear (or a new session) in the last 3 hours,
// no compact since, and context still under 30% → "Cleared 9m" in mint. Otherwise the context fill ("48%"), amber
// from 60% (the Context check card's line). Offline or no reading → nothing.
const FRESH_MS = 3 * 60 * 60 * 1000, FRESH_PCT = 30, CTX_HIGH = 60;
const agoShort = (ms) => ms < 60000 ? "now" : ms < 3600000 ? Math.floor(ms / 60000) + "m" : Math.floor(ms / 3600000) + "h";
function freshness(rec, now) {
  const r = rec || {};
  if (r.running === false) return { fresh: false, text: "", tone: "", pct: null };
  const pct = r.ctx && typeof r.ctx.pct === "number" ? Math.round(r.ctx.pct) : null;
  const starts = [r.clearStart && r.clearStart.at, r.lastStart && r.lastStart.fresh && r.lastStart.at].filter((n) => typeof n === "number");
  const at = starts.length ? Math.max(...starts) : null;
  if (at !== null && now - at < FRESH_MS && !((r.hookCompactedAt || 0) > at) && (pct === null || pct < FRESH_PCT))
    return { fresh: true, text: "Cleared " + agoShort(Math.max(0, now - at)), tone: "fresh", pct };
  if (pct === null) return { fresh: false, text: "", tone: "", pct };
  return { fresh: false, text: pct + "%", tone: pct >= CTX_HIGH ? "high" : "", pct };
}

// A send main refused, in the user's words. Main's "That agent is not running." (actions.js check) reads "it isn't
// running"; any other refusal passes through as main wrote it, less its full stop.
const NOT_RUNNING = "That agent is not running.";
const failWhy = (error) => (error === NOT_RUNNING ? "it isn't running" : String(error || "Not sent.").replace(/\.$/, ""));
// The toast after a broadcast that some recipients never got (failed: rollup.failed; nameOf(key): the short name).
// One: "Not sent to Main: it isn't running." Several, none running: "Not sent to Main, Desk: they aren't running."
// Mixed reasons point at the pill, whose list gives each reason. Nothing failed: "".
function notSentText(failed, nameOf) {
  const f = failed || [];
  if (!f.length) return "";
  const names = f.map((x) => nameOf(x.key)).join(", ");
  if (f.length === 1) return `Not sent to ${names}: ${failWhy(f[0].error)}.`;
  if (f.every((x) => x.error === NOT_RUNNING)) return `Not sent to ${names}: they aren't running.`;
  return `Not sent to ${names}. Click the Broadcast pill to see why.`;
}

const api = { NOT_RUNNING, failWhy, notSentText, SAVED, HOLD_SENDS, savedFor, promptsFrom, CARD_ORDER, cardsFor, promptsFor, defaultRecipients, isClear, parseBack, replyFor, rollUp, wrapClearsDue, CLEAR_TRIES, signsOffClear, saysNotReady, clearsByDefault, canClear, CLEAR_LINE, withClearLine, clearsOn, WRAP_CLEAR_MS, firstLine, labelOf, recipNote,
  UNDO_MS, undoLeft, waitsForUndo, lockLine, pillSummary, rowMarks, PILL_MS, PILL_CLEAR_MS, pillLive, freshness, withRecipients };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRBroadcast = api;
}
