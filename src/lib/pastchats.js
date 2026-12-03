"use strict";
// A lane's chat across sessions (ruled 2026-11-10 8:24 AM CST): a /clear or a fresh session starts a new transcript,
// but the chat keeps the earlier ones above a divider. main.js holds the earlier items in memory and the list of earlier
// transcripts in the store ("pastChats", never in the records the pages receive), so a restart rebuilds the history.

const MAX_PAST = 4; // earlier sessions remembered per lane
const WAKE = "Cleared. Read your handoff note and continue."; // the self-clear script's wake line (the project's docs/self-clear.md)

// The divider between two sessions: "Cleared" when the same process went on (a /clear), "New session" otherwise.
// tokens: the ended session's last context reading, shown as "148k cleared" (ruled 2026-11-10 9:09 AM CST).
function dividerItem(label, at, seq, tokens = null) {
  return { kind: "note", text: label, divider: true, ts: at, id: `divider:${at}`, seq, ...(Number.isFinite(tokens) ? { tokens } : {}) };
}


// A new process started within SWITCH_MS after an account switch reads "Switched to margaret@" (ruled 2026-11-14
// 8:01 AM CST: "needs both a way to show cleared and to show the account changed"). switches: the store's
// accountSwitches ({ at, to }); started: the new process's startedAt (ms, 0 = unknown: then now counts).
const SWITCH_MS = 30 * 60 * 1000;
function switchedTo(switches, started, now) {
  const last = Array.isArray(switches) ? switches[switches.length - 1] : null;
  if (!last || !Number.isFinite(last.at) || typeof last.to !== "string" || !last.to) return null;
  const t = started || now;
  if (t < last.at || t - last.at > SWITCH_MS) return null;
  const i = last.to.indexOf("@");
  return i > 0 ? last.to.slice(0, i + 1) : last.to;
}
function labelFor(oldPid, newPid, { switches = null, started = 0, now = Date.now() } = {}) {
  if (oldPid && newPid && oldPid === newPid) return "Cleared";
  const to = newPid ? switchedTo(switches, started, now) : null;
  return to ? `Switched to ${to}` : "New session";
}

// The stored list with the session that just ended added last (one entry per path, oldest dropped past MAX_PAST).
function remember(past, path, label, at, max = MAX_PAST, tokens = null) {
  const list = (Array.isArray(past) ? past : []).filter((p) => p && p.path !== path);
  list.push({ path, label, at, ...(Number.isFinite(tokens) ? { tokens } : {}) });
  return list.slice(-max);
}

// The newest `max` of a list of items (the earlier sessions, held apart from the live session's own window).
const capped = (list, max) => (list.length > max ? list.slice(list.length - max) : list);

const isWake = (text) => String(text || "").trim() === WAKE;

module.exports = { MAX_PAST, SWITCH_MS, WAKE, dividerItem, labelFor, remember, capped, isWake };
