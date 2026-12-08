"use strict";
// The dialog card's "Sending…" freeze (SPEC "Allow + question buttons" · After a click). Pure; the renderer loads it
// as a plain script (card.js, both doors). From the user's click the card stays exactly as the user clicked it while the keys go
// out: the screen passes through in-between states (the digit typed, the dialog half redrawn, a frame this app
// cannot read) and each one, drawn, moved the card. Only one of these ends the freeze: the prompt gone (collapse),
// a different prompt on screen (show it), or the time running out (show what is really there).

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const WAIT = 5000;     // after the answer call returns: how long an in-between screen may last
const IN_FLIGHT = 20000; // a call that never returns stops holding the card after this
const FAILED = "Didn't go through, try again";
const MISSED = "Didn't land — tap again."; // the answer call came back with the prompt still there (answerer.js MISSED)
// A typed answer goes into the terminal's one "Type something" line and is read back before Enter; past this many
// characters it is refused. Measured as it is sent: runs of white space count as one, the ends not at all.
const OTHER_MAX = 500;
const otherLen = (text) => String(text || "").replace(/\s+/g, " ").trim().length;
// What to say when a typed answer is too long to send, else "". name: the question's short header.
const tooLongText = (name, text) => (otherLen(text) > OTHER_MAX
  ? `Your typed answer to “${name}” is ${otherLen(text)} characters; ${OTHER_MAX} is the most this card can send. Shorten it, or send it as a message.` : "");

// A card of several questions shows one at a time (card.js askStepsHtml; ruled 1:35 PM CST 2026-12-01), then a
// Review step. These word and place its steps; nothing here changes what is sent (card.js answersFrom).
// picks: a Set of option indexes; other: the typed answer.
const stepName = (q, i) => (q && q.header) || "Question " + (i + 1);
const answeredAt = (q, picks, other) => !!((picks && picks.size > 0) || (!q.multiSelect && String(other || "").trim()));
function answerText(q, picks, other) {
  const typed = q.multiSelect ? "" : String(other || "").trim();
  if (typed) return typed;
  return [...(picks || [])].sort((a, b) => a - b).map((j) => (q.options[j] ? q.options[j].label : "")).filter(Boolean).join(", ");
}
// The step a move lands on: 0 … n - 1 are the questions, n the Review (only on a card this app can answer).
function stepAt(n, at, review) {
  const v = Math.floor(Number(at));
  return Math.max(0, Math.min(review ? n : n - 1, Number.isFinite(v) ? v : 0));
}

// d: the card on screen at the click; choice: what the user clicked ({ option: n } | { menu: i } | { q, j } | "send").
function start(d, choice, now) {
  return { fp: d.fp, kind: d.kind, title: d.title || "", labels: labelsOf(d), dialog: d, choice, at: now, back: null };
}

// The call came back { ok, moved }: from here the timer runs.
function returned(f, now) { return f && f.back === null ? { ...f, back: now } : f; }

function labelsOf(d) {
  if (!d) return "";
  if (d.kind === "permission") return (d.options || []).map((o) => o.n + ". " + o.label).join("\n");
  if (d.kind === "question") return (d.questions || []).map((q) => q.question).join("\n");
  if (d.kind === "menu") return (d.options || []).map((o) => o.label).join("\n");
  return "";
}

// The same prompt, maybe half redrawn: same fingerprint, or (a permission) the same title and options with the
// body read differently mid-redraw. Anything else readable is a different prompt.
function samePrompt(f, d) {
  if (!d || d.kind !== f.kind) return false;
  if (d.fp === f.fp) return true;
  return f.kind === "permission" && (d.title || "") === f.title && labelsOf(d) === f.labels;
}

// What the card does now. f: the freeze (or null); d: the card main reports on screen now (rec(k).dialog).
// → "show"     no freeze: draw d as usual
//   "hold"     keep the frozen card as it is
//   "gone"     the prompt left the screen: collapse the card, then draw d (nothing)
//   "release"  a different prompt (or the time ran out on an unreadable screen): drop the freeze, draw d
//   "failed"   the same prompt is still there after the wait: drop the freeze, draw d with FAILED
function decide(f, d, now, { wait = WAIT, inFlight = IN_FLIGHT } = {}) {
  if (!f) return "show";
  if (f.back === null) return now - f.at >= inFlight ? (samePrompt(f, d) ? "failed" : d ? "release" : "gone") : "hold";
  if (!d) return "gone";
  const late = now - f.back >= wait;
  if (samePrompt(f, d)) return late ? "failed" : "hold";
  if (d.kind === "unknown") return late ? "release" : "hold";
  return "release";
}

// When to look again with no state push (a screen that stopped changing): the end of the wait. null: no timer.
function deadline(f, { wait = WAIT, inFlight = IN_FLIGHT } = {}) {
  if (!f) return null;
  return f.back === null ? f.at + inFlight : f.back + wait;
}

// A bare number typed in the composer while a prompt is open answers it, as the same number does in the terminal
// (ruled 2026-11-05: "1" in the composer went to the agent as a message). d: the card on screen (rec(k).dialog).
// needs: the lane waits on the user, though no card is read yet (a permission card comes ~6 s after its dialog).
// → null (not a bare number, or no prompt: an ordinary message), { answer, choice } (the card's own click), or
//   { error } (kept in the box, said under it).
const TERMINAL = "Answer this one in the terminal.";
function digitAnswer(d, text, { needs = false } = {}) {
  const m = String(text ?? "").match(/^\s*([1-9])\s*$/);
  if (!m || (!d && !needs)) return null;
  if (!d) return { error: "Still reading the prompt. Try again in a moment." };
  const n = Number(m[1]);
  if (!d.answerable || d.kind === "unknown") return { error: TERMINAL };
  if (d.kind === "permission") {
    return d.options.some((o) => o.n === n) ? { answer: { option: n }, choice: { option: n } } : { error: `This prompt has no option ${n}.` };
  }
  if (d.kind === "question") {
    const q = d.questions[0];
    if (d.questions.length !== 1 || q.multiSelect) return { error: "Pick on the card above, then Send answers." };
    return n <= q.options.length ? { answer: { answers: [{ pick: [n - 1] }] }, choice: { q: 0, j: n - 1 } } : { error: `This question has no option ${n}.` };
  }
  return { error: TERMINAL };
}

// The stand-in card: needs-you arrives from the hook at once, the card from reading the pane a moment later. r: the
// lane's record (status, needsKind, since, dialog); answered: the needs-you start the user's own answer went out under (its
// stand-in never comes back while main clears it). → null | "question" | "permission".
function standIn(r, answered) {
  if (!r || r.status !== "needs" || r.dialog || (answered != null && answered === r.since)) return null;
  return r.needsKind === "question" ? "question" : "permission";
}

const api = { start, returned, decide, deadline, digitAnswer, standIn, WAIT, FAILED, MISSED, OTHER_MAX, otherLen, tooLongText, stepName, answeredAt, answerText, stepAt };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRAskFreeze = api;
}
