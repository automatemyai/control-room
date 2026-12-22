"use strict";
// Reading one turn out of a chat's items (transcript.js kinds). Pure; shared with the renderer, which loads
// this file as a plain script. A turn starts at a prompt: the user's message ("user") or a peer's (a peer "note").

{ // block scope: the renderer loads several lib files as plain scripts in one global scope
const isPrompt = (it) => !!it && (it.kind === "user" || (it.kind === "note" && it.peer));
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const QUIET_KINDS = new Set(["ctx", "model", "mode", "todo"]); // rows that are not activity

// The sign-off is the reply's LAST line, exactly (ruled 2026-11-05 6:31 PM CST: the Integrator wrote its notes summary,
// then "Ready to compact." on its own line, and the app said it "replied instead"). A reply opening "Not ready:" never counts.
const lastLine = (text) => { const ls = String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean); return ls.length ? ls[ls.length - 1] : ""; };
const signedOff = (text, re) => notReadyReason(text) === null && re.test(lastLine(text));
// "Ready to compact." with any run of trailing periods, or none.
const isReadyToCompact = (text) => signedOff(text, /^Ready to compact\.*$/);
// The Clear button's sign-off (ruled 2026-11-10 8:46 AM CST: clear is the new default), same rule.
const isReadyToClear = (text) => signedOff(text, /^Ready to clear\.*$/);
// The flush sign-off is being renamed from "Ready to compact." to "Ready to clear." (ruled 2026-11-13, via the
// Integrator), so Compact and the flush read EITHER line. Clear still needs its own: only "Ready to clear." promises
// the handoff note the clear script reads.
const isSignedOff = (text) => isReadyToCompact(text) || isReadyToClear(text);
const wordFits = (s, word) => s === word || (word === "compact" && s === "clear");

// The way out: a reply starting "Not ready:" (any case) → its reason, first line, trimmed, capped; else null.
// The first line or the last line (a summary may come first, as with the sign-off).
function notReadyReason(text) {
  const t = String(text ?? ""), ls = t.split("\n").map((l) => l.trim()).filter(Boolean);
  for (const l of [ls[0], ls[ls.length - 1]]) {
    const m = /^not ready:[ \t]*(.*)/i.exec(l || "");
    if (m) return m[1].trim().slice(0, 200);
  }
  return null;
}

// The lane's own newest Stop (state.js lastStop: { at, signoff, hookActive }) as the turn's sign-off → "compact" | "switch" |
// "not_ready" | null, or undefined when it cannot decide and the transcript path decides as before (SPEC "Hook signals"):
// - no Stop, a Stop from an older hook (no signoff key), or one before `after` (ms; the ask, or the turn's prompt);
// - the transcript already shows the turn going on after it: any row other than the quiet kinds newer than the Stop, or
//   a Stop-hook summary at or after it that blocked (a Stop hook sent that reply back);
// - a "compact" or "clear" sign-off from a Stop a Stop hook may still send back (the project's canon-gates fourth gate returns
//   "Ready to compact." and "Ready to clear." while the notes are unchecked; it never sends back a Stop with stop_hook_active, the hook's hookActive)
//   until the transcript shows that Stop's hook summary did not block. The other sign-offs are never sent back.
// from: the first item index of the turn being read.
const HOOK_SLACK_MS = 2000;
function stopSignoff(stop, items, { after = 0, from = 0 } = {}) {
  if (!stop || !Object.prototype.hasOwnProperty.call(stop, "signoff") || !Number.isFinite(stop.at) || stop.at < after) return undefined;
  const list = items || [];
  let cleared = false;
  for (let k = Math.max(0, from); k < list.length; k++) {
    const it = list[k];
    if (!it || !Number.isFinite(it.ts) || QUIET_KINDS.has(it.kind)) continue;
    if (it.kind === "stophook") {
      if (it.ts >= stop.at - HOOK_SLACK_MS) { if (it.blocked) return undefined; cleared = true; }
      continue;
    }
    if (it.ts > stop.at) return undefined;
  }
  if ((stop.signoff === "compact" || stop.signoff === "clear") && stop.hookActive !== true && !cleared) return undefined;
  return stop.signoff;
}

// The quiet note when a held compact is dropped (verdict from compactVerdict, name the lane's).
// word: "compact" | "clear", the button that held it.
function compactDropNote(name, v, word = "compact") {
  if (v.interrupted) return `Didn't ${word}: a new message reached ${name} first.`;
  const why = notReadyReason(v.reply) ?? (v.signoff === "not_ready" ? "" : null); // the Stop can land before the reply row
  return why !== null ? `Didn't ${word}: ${name} isn't ready. ${why}`.trim() : `Didn't ${word}: ${name} replied instead. Read its reply.`;
}

// Whether the held "/compact" goes out, for the turn the compact notes message started.
// note: the text sent; after: ms it was sent; quietMs: how long the agent has looked idle (a fallback only
// while no Stop-hook summary was seen after the note: a blocked stop leaves it looking idle as it goes on). → { state: "wait" | "send" | "drop", reply }
// isReady: the sign-off that sends (default "Ready to compact." or "Ready to clear."; the account switch passes its own, lib/account.js), and
// word its hook word ("compact" | "switch" | "clear"). stop: the lane's lastStop (state.js): once it is after the note and the
// transcript does not contradict it (stopSignoff), its sign-off decides at once, before any summary row or quiet wait.
// The turn ends at a Stop-hook summary that did not block with nothing after it. A blocked one (the project's
// canon-gates hook refusing the first sign-off) means the agent goes on, so its LAST reply decides.
const QUIET_FALLBACK = 20000;
function compactVerdict(items, { note, after, quietMs = 0, isReady = isSignedOff, word = "compact", stop = null }) {
  const list = items || [], want = norm(note).slice(0, 60);
  let i = -1;
  for (let k = list.length - 1; k >= 0; k--) {
    const it = list[k];
    if (it && it.kind === "user" && (!it.ts || it.ts >= after - 10000) && norm(it.text).startsWith(want)) { i = k; break; }
  }
  if (i < 0) return { state: "wait", reply: "" };
  let reply = "", ended = false, interrupted = false, sawHook = false;
  for (let k = i + 1; k < list.length; k++) {
    const it = list[k];
    if (!it) continue;
    if (isPrompt(it)) { interrupted = true; break; }
    if (it.kind === "assistant") { reply = it.text; ended = false; }
    else if (it.kind === "tool" || it.kind === "thinking") ended = false;
    else if (it.kind === "stophook") { ended = !it.blocked; sawHook = true; }
  }
  if (interrupted) return { state: "drop", reply, interrupted: true };
  const noteAt = Number.isFinite(list[i].ts) ? list[i].ts : after;
  const s = stopSignoff(stop, list, { after: Math.max(after || 0, noteAt || 0), from: i + 1 });
  if (s !== undefined) return { state: wordFits(s, word) ? "send" : "drop", reply, signoff: s, byStop: true };
  if (!ended && !(!sawHook && quietMs >= QUIET_FALLBACK && reply)) return { state: "wait", reply };
  return { state: isReady(reply) ? "send" : "drop", reply };
}

// The compact shortcut (ruled 2026-11-05 6:35 PM CST): the lane's latest reply already signed off and nothing
// happened since → { at } (ms of the sign-off, or 0 when the row had no time), else null. Nothing since = after that
// reply only rows that are not activity (context size, model, mode, todo, a Stop-hook summary that did not block);
// any prompt, peer note, tool call, thinking, other reply or quiet note (Compacted, a slash command, Interrupted) means
// the usual notes round. The lane must also be idle: not working, not needs-you, no dialog open.
// lastStop (state.js, the record's): when the transcript has nothing newer than it and no compact since, its sign-off
// decides (stopSignoff); otherwise the transcript, as before.
// word: "compact" (default) or "clear" (the Clear button's shortcut, ruled 2026-11-10 9:10 AM CST), with its sign-off.
function readySignOff(items, { status, dialog, lastStop = null, compactedAt = 0, hookCompactedAt = 0 } = {}, word = "compact") {
  const isReady = word === "clear" ? isReadyToClear : isSignedOff;
  if (status === "working" || status === "needs" || dialog) return null;
  const list = items || [];
  if (lastStop && Math.max(compactedAt || 0, hookCompactedAt || 0) < lastStop.at) {
    let p = list.length - 1;
    while (p >= 0 && !isPrompt(list[p])) p--;
    const s = stopSignoff(lastStop, list, { after: p >= 0 && Number.isFinite(list[p].ts) ? list[p].ts : 0, from: p + 1 });
    if (s !== undefined) return wordFits(s, word) ? { at: lastStop.at } : null;
  }
  for (let k = list.length - 1; k >= 0; k--) {
    const it = list[k];
    if (!it || QUIET_KINDS.has(it.kind)) continue;
    if (it.kind === "stophook") { if (it.blocked) return null; continue; }
    if (it.kind !== "assistant" || !isReady(it.text)) return null;
    let at = Number.isFinite(it.ts) ? it.ts : 0;
    for (let j = k + 1; !at && j < list.length; j++) if (list[j] && list[j].kind === "stophook" && Number.isFinite(list[j].ts)) at = list[j].ts;
    return { at };
  }
  return null;
}

// The reason the safety check or a permission rule refused a step in the turn that holds this code block,
// or "". The block is found by its text in an assistant reply (the latest such reply); the turn runs from
// the prompt before it to the prompt after it. Unsure (block not found) → "".
function refusalInTurn(items, blockText) {
  const list = items || [], want = norm(blockText);
  if (!want) return "";
  let at = -1;
  for (let k = list.length - 1; k >= 0; k--) {
    const it = list[k];
    if (it && it.kind === "assistant" && norm(it.text).includes(want)) { at = k; break; }
  }
  if (at < 0) return "";
  let from = at, to = at;
  while (from > 0 && !isPrompt(list[from - 1])) from--;
  while (to < list.length - 1 && !isPrompt(list[to + 1])) to++;
  let reason = "";
  for (let k = from; k <= to; k++) {
    const it = list[k];
    if (it && it.kind === "result" && typeof it.denied === "string" && it.denied) reason = it.denied;
  }
  return reason;
}

const api = { stopSignoff, signedOff, isReadyToCompact, isReadyToClear, isSignedOff, notReadyReason, compactDropNote, compactVerdict, readySignOff, refusalInTurn, QUIET_FALLBACK };
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRTurns = api;
}
