"use strict";
// An answer to a question asked before the lane's latest clear (ruled 2026-12-11 8:11 AM CST, every clear, not only
// Wrap up): the cleared session never saw the question, so the user's first message after the clear gets one fixed
// first line naming it, and the lane matches it to its handoff note's OPEN ASKS. Pure.

const WAKE = "[Cleared] Read your handoff note and continue."; // lib/pastchats.js WAKE (a test holds them equal)
// lib/selfclear.js REPLY_WAKE_LINE (a test holds them equal): the wake typed when he is waiting; never his either.
const REPLY_WAKE = "[Cleared] The user's last message may still be waiting on you: read your handoff note, then give them the answer or question in full, or carry on their request.";
// The untagged lines typed before 12-16 (old transcripts).
const OLD_WAKES = ["Cleared. Read your handoff note and continue.", "Cleared. The user's last message may still be waiting on you: read your handoff note, then give them the answer or question in full, or carry on their request."];
const ASKS = /\bfor you\b|\?\s*$|\bneeds? your\b|\bneed you to\b|\bwaiting on you\b|\byour (yes|call|answer|word)\b/i;
const SIGNOFF = /^(ready to (clear|compact)|not ready:|clearing now\b)/i; // the sign-off lines are no part of the question
const MAX_Q = 300;

const clean = (l) => String(l).replace(/^(?:[\s>*_`#•-]+|\d+[.)]\s+)+|[\s*_`]+$/g, "").replace(/\*\*/g, "").trim();
const linesOf = (t) => String(t ?? "").split("\n").map(clean).filter(Boolean);
const isDivider = (it) => !!it && it.kind === "note" && it.divider && String(it.text || "").trim() === "Cleared";
// A user row that is his words: not the wake line, not a typed command (the clear's own "/clear"), not a Switchboard
// label's text (the transcript takes the label off and keeps it as button; ", his words" stays his).
const isHis = (it) => { const t = String((it && it.text) || "").trim(); return !!it && it.kind === "user" && t !== WAKE && t !== REPLY_WAKE && !OLD_WAKES.includes(t) && !t.startsWith("/") && !/^\[(?:Control Room|Switchboard)(?::| ·) /.test(t) && !(it.button && !it.button.his); };

// The question in one reply: the lines under "For you" (the heading's own text too), else every line ending in "?".
function questionOf(text) {
  const ls = linesOf(text).filter((l) => !SIGNOFF.test(l));
  const at = ls.findIndex((l) => /^for you\b/i.test(l));
  let q = [];
  if (at >= 0) q = [ls[at].replace(/^for you\b[\s:·—-]*/i, ""), ...ls.slice(at + 1)].filter(Boolean);
  if (!q.length) q = ls.filter((l) => /\?\s*$/.test(l));
  const s = q.join(" ").replace(/\s+/g, " ").replace(/"/g, "'").trim();
  return s.length > MAX_Q ? s.slice(0, MAX_Q - 1).trimEnd() + "…" : s;
}

// items: the lane's chat, earlier sessions included (main.js chatItems). → { question, at } when the last turn before the
// newest "Cleared" divider asked the user something and nothing since answered or replaced it; else null.
function askBeforeClear(items) {
  const list = Array.isArray(items) ? items : [];
  let d = -1;
  for (let i = list.length - 1; i >= 0; i--) if (isDivider(list[i])) { d = i; break; }
  if (d < 0) return null;
  for (let i = d + 1; i < list.length; i++) {
    const it = list[i];
    if (isHis(it)) return null; // he already wrote to the new session
    if (it && it.kind === "assistant" && linesOf(it.text).some((l) => ASKS.test(l))) return null; // a newer question
  }
  for (let i = d - 1; i >= 0; i--) {
    const it = list[i];
    if (isHis(it)) return null; // the turn before the clear ended without a question
    if (it && it.kind === "assistant" && linesOf(it.text).some((l) => ASKS.test(l))) {
      const question = questionOf(it.text);
      return question ? { question, at: it.ts || 0 } : null;
    }
  }
  return null;
}

// The fixed first line (docs: the project's self-clear rules); time(ms) → "7:29 AM", zone → "Central".
const prefixLine = (ask, time, zone) =>
  `[Control Room · re your question at ${time(ask.at)}${zone ? " " + zone : ""}, before your clear] "${ask.question}"`;

// His text with the line before it, or as it was: a slash command, an empty text, or no open question.
function withAsk(text, items, time, zone) {
  const t = String(text ?? "");
  if (!t.trim() || /^\s*\//.test(t)) return t;
  const ask = askBeforeClear(items);
  return ask ? `${prefixLine(ask, time, zone)}\n\n${t}` : t;
}

module.exports = { WAKE, REPLY_WAKE, askBeforeClear, questionOf, prefixLine, withAsk };
