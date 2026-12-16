"use strict";
// A lane's chat across sessions (ruled 2026-11-10 8:24 AM CST): a /clear or a fresh session starts a new transcript,
// but the chat keeps the earlier ones above a divider. main.js holds the earlier items in memory and the list of earlier
// transcripts in the store ("pastChats", never in the records the pages receive), so a restart rebuilds the history.

const MAX_PAST = 200; // earlier sessions remembered per lane (paths only: cheap)
const LOAD_AT_START = 4; // how many of them the app reads at start; the rest load as the user scrolls up (splitLoad)
const WAKE = "[Cleared] Read your handoff note and continue."; // the self-clear script's wake line (the project's docs/self-clear.md)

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

// At app start: the newest LOAD_AT_START remembered sessions are read now, the rest wait, oldest first (main.js t.older).
function splitLoad(list, n = LOAD_AT_START) {
  const all = Array.isArray(list) ? list : [];
  const cut = Math.max(0, all.length - n);
  return { load: all.slice(cut), older: all.slice(0, cut) };
}

// A session replaced while its start's read still waits (or is mid-read): none of its own lines are held either, so the
// replacing session reads those sessions and the replaced one (entry, the newest). null: the read had finished.
function carryLoad(waiting, entry) {
  return Array.isArray(waiting) && waiting.length ? [...waiting.filter((p) => p && p.path !== entry.path), entry] : null;
}

// Once, at start: earlier sessions the store never kept (it kept only 4 per lane until 2026-12-03), rebuilt from the
// events log, which names each event's pane and transcript. seen: the lane's pane's transcripts in first-seen order
// ({ path, at: ms }); each one ended when the next began. Only sessions older than the oldest remembered are added
// (t.older reads oldest first, so a newer one slotted in would load out of order). → the list to store
function backfill(past, seen, current, max = MAX_PAST) {
  const list = Array.isArray(past) ? past.filter(Boolean) : [];
  const known = new Set(list.map((p) => p.path));
  const oldest = list.length ? Math.min(...list.map((p) => (Number.isFinite(p.at) ? p.at : Infinity))) : Infinity;
  const end = (seen || []).findIndex((s) => s.path === current);
  const before = end >= 0 ? seen.slice(0, end + 1) : (seen || []);
  const add = [];
  for (let i = 0; i + 1 < before.length; i++) {
    const { path } = before[i], at = before[i + 1].at;
    if (path === current || known.has(path) || !Number.isFinite(at) || at >= oldest) continue;
    known.add(path);
    add.push({ path, label: "New session", at });
  }
  return add.length ? [...add, ...list].slice(-max) : past; // nothing added: the same list back
}

// The events log's lines → pane → its transcripts in first-seen order ({ path, at }). accept(path): a real transcript.
function panePaths(lines, accept = () => true) {
  const out = new Map(), seen = new Set();
  for (const line of lines) {
    if (!line.includes('"transcript_path":"')) continue;
    let ev; try { ev = JSON.parse(line); } catch { continue; }
    if (!ev || typeof ev.pane !== "string" || typeof ev.transcript_path !== "string" || ev.agent_id) continue;
    const id = ev.pane + "\n" + ev.transcript_path, at = Date.parse(ev.ts);
    if (seen.has(id) || !Number.isFinite(at) || !accept(ev.transcript_path)) continue;
    seen.add(id);
    if (!out.has(ev.pane)) out.set(ev.pane, []);
    out.get(ev.pane).push({ path: ev.transcript_path, at });
  }
  return out;
}

// Seqs for one older session read in front of everything held: below `floor` (the lowest seq handed out so far, 0 at
// first), rising within the block so paging order holds, never 0. → { seqs, floor: the new lowest }
function seqsBelow(floor, n) {
  const f = Math.min(0, Number.isFinite(floor) ? floor : 0), start = f - n;
  return { seqs: Array.from({ length: n }, (_, i) => start + i), floor: start };
}

// The earlier sessions held, kept to `max` items but cut only between whole sessions (a half-kept session would leave a
// gap above it once the one before it loads); the newest earlier session is always kept whole, whatever its size.
// pastOf(divider) → its stored entry. → { prior, back: the cut sessions' entries, oldest first, to load again on scroll-up }
function capSessions(list, max, pastOf) {
  if (list.length <= max) return { prior: list, back: [] };
  let cut = list.length - max;
  while (cut < list.length && !list[cut - 1].divider) cut++;
  if (cut >= list.length) {
    cut = list.length - 1;
    while (cut > 0 && !list[cut - 1].divider) cut--;
  }
  const back = [];
  for (let i = 0; i < cut; i++) { const p = list[i].divider ? pastOf(list[i]) : null; if (p) back.push(p); }
  return { prior: list.slice(cut), back };
}

// The newest `max` of a list of items (the earlier sessions, held apart from the live session's own window).
const capped = (list, max) => (list.length > max ? list.slice(list.length - max) : list);

// Or the wake typed when he is waiting (lib/selfclear.js REPLY_WAKE_LINE; a test holds them equal).
const REPLY_WAKE = "[Cleared] The user's last message may still be waiting on you: read your handoff note, then give them the answer or question in full, or carry on their request.";
// The untagged lines typed before 12-16 (old transcripts).
const OLD_WAKES = ["Cleared. Read your handoff note and continue.", "Cleared. The user's last message may still be waiting on you: read your handoff note, then give them the answer or question in full, or carry on their request."];
const isWake = (text) => { const t = String(text || "").trim(); return t === WAKE || t === REPLY_WAKE || OLD_WAKES.includes(t); };

module.exports = { MAX_PAST, LOAD_AT_START, splitLoad, carryLoad, backfill, panePaths, seqsBelow, capSessions, SWITCH_MS, WAKE, REPLY_WAKE, dividerItem, labelFor, remember, capped, isWake };
