"use strict";
// The flush view, derived (SPEC "Flush view"). No state file and nothing new from the Integrator: who is in
// a flush comes from the first line of the Integrator's get-ready message in each lane's transcript
// ("flush 1200: full" | "flush 1200: notes" | "flush 1200: released"); the Integrator's own progress from
// the project's queue commits (read-only git, never a fetch); each lane's stage from its transcript.
// Pure: main feeds it transcript items (one small track per agent) and git log text.

const { isSignedOff } = require("../../lib/turns");
const { runAgo } = require("../../lib/ui");

const STEPS = ["Getting ready", "Committing", "Pushing", "Checks", "Notes round", "Pushing notes",
  "Clearing lanes", "Clearing Integrator", "Done"];
const DONE = 8;
const STALE_MS = 6 * 60 * 60 * 1000;      // a flush with nothing new for 6 hours is history, not a flush
const COMPACTING_MS = 30 * 60 * 1000;     // a /compact with no boundary after this long is not compacting
// Push two (the docs round) on origin/main this long ago = the flush is over, compacted or not (2026-11-05: flush
// 1202 came back as "Compacting lanes 0 of 2" after the lanes restarted; A and the Integrator never compacted).
const SETTLE_MS = 30 * 60 * 1000;
const MAX_MSGS = 40;
const MAX_INT_ATS = 200;                  // the Integrator's newest message times kept per lane (when the notes round began)
const IDLE_WARN_MS = 5 * 60 * 1000;     // the Integrator with no turn this long while its flush runs: say so
const HOLD_MS = 60 * 60 * 1000;         // a queue read this old holds nobody (the project's own held-lane rule, ruled 2026-12-15)

// "flush 1200: full" on the first line → { n, kind }; anything else → null. "cancelled" (or "canceled") ends that flush.
function parseFlushLine(text) {
  const first = String(text ?? "").split("\n").find((l) => l.trim()) || "";
  const m = first.trim().match(/^flush\s+(\d{1,7})\s*:\s*(full|notes|released|docs|fix|cancell?ed)\b/i);
  return m ? { n: Number(m[1]), kind: m[2].toLowerCase().replace("canceled", "cancelled") } : null;
}

// Is a flush running for this session, from its own transcript lines (self-clear's advice and runner; moved from the
// project copy, ruled 2026-12-16)? Newest first: a compact ends it; else the newest "flush N: …" first line that `sender`
// sent this session (a cross-session message naming it) or this session sent with SendMessage (it is the sender) decides:
// released/cancelled = over, any other part = running unless older than FLUSH_STALE_MS. Prose quoting a flush line is not one.
const FLUSH_STALE_MS = 60 * 60 * 1000;
function inFlush(lines, now = Date.now(), sender = "Integrator") {
  if (!sender) return false;
  const tag = `from-name="${sender}"`;
  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i];
    if (!raw || (raw.indexOf("compact_boundary") < 0 && raw.indexOf("flush ") < 0)) continue;
    let e;
    try { e = JSON.parse(raw); } catch { continue; }
    if (!e) continue;
    if (e.subtype === "compact_boundary") return false;
    let mark = null;
    const c = e.message && e.message.content;
    if (e.type === "user") {
      const text = typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x && x.type === "text").map((x) => x.text).join("\n") : "";
      const at = text.indexOf(tag);
      if (at >= 0) mark = parseFlushLine(text.slice(text.indexOf(">", at) + 1).slice(0, 200));
    } else if (e.type === "assistant" && Array.isArray(c)) {
      for (const x of c) if (x && x.type === "tool_use" && x.name === "SendMessage" && x.input) mark = parseFlushLine(x.input.message) || mark;
    }
    if (!mark) continue;
    const t = Date.parse(e.timestamp);
    if (!Number.isFinite(t)) return false;
    return mark.kind !== "released" && mark.kind !== "cancelled" && now - t < FLUSH_STALE_MS;
  }
  return false;
}

// ---------- per-agent track, fed every transcript item in order ----------

function createTrack() {
  return { msgs: [], intAts: [], integratorAt: 0, userAt: 0, reply: "", replyAt: 0, compactAt: 0, compactCmdAt: 0 };
}

const fromIntegrator = (it) => !it.idle && /^Integrator\b/.test(String(it.from || "")); // an idle notice names it too: not a message

// Returns true when the track changed. Items without a time cannot be ordered against git and are skipped.
function applyTrackItem(t, it) {
  if (!t || !it || !Number.isFinite(it.ts)) return false;
  const at = it.ts;
  if (it.kind === "note" && it.peer && fromIntegrator(it)) {
    t.integratorAt = Math.max(t.integratorAt, at);
    (t.intAts ||= []).push(at); if (t.intAts.length > MAX_INT_ATS) t.intAts.shift();
    const f = parseFlushLine(it.head);
    if (f) { t.msgs.push({ ...f, at }); if (t.msgs.length > MAX_MSGS) t.msgs.shift(); }
    return true;
  }
  if (it.kind === "user") { t.userAt = Math.max(t.userAt, at); return true; }
  if (it.kind === "assistant") { t.reply = it.text; t.replyAt = at; return true; }
  if (it.kind === "note" && it.text === "Compacted") { t.compactAt = Math.max(t.compactAt, at); return true; }
  // Claude Code echoes a /compact after its boundary with the EARLIER time, so the max time is the typed one.
  if (it.kind === "note" && /^\/compact\b/.test(it.text)) { t.compactCmdAt = Math.max(t.compactCmdAt, at); return true; }
  return false;
}

// "Ready to compact." or "Ready to clear." as the last reply, after the user's last message, with no compact since: its time, else 0.
// stop: the lane's newest own Stop (lib/state.js lastStop). When it carries a sign-off (the hook's) and is newer than the
// track's last reply, the user's last message and its last compact, it decides at once ("compact" → its time, else 0); the
// transcript otherwise (an older hook, or a reply after it: a Stop hook sent the sign-off back and the lane went on).
function signedOffAt(t, stop = null) {
  if (t && stop && Object.prototype.hasOwnProperty.call(stop, "signoff") && Number.isFinite(stop.at)
    && stop.at >= t.replyAt && stop.at > t.userAt && stop.at > t.compactAt) return stop.signoff === "compact" || stop.signoff === "clear" ? stop.at : 0;
  if (!t || !isSignedOff(t.reply) || t.replyAt < t.userAt || t.compactAt >= t.replyAt) return 0;
  return t.replyAt;
}
const compactedAfter = (t, at) => !!t && !!at && t.compactAt > at;
// hookAt: the lane's PreCompact time while the hooks say it compacts (state.js compactingNow), else 0. It covers a
// compact the transcript never echoes (auto) and starts at once; the /compact row stays the fallback (no hook seen).
const compacting = (t, since, now, hookAt = 0) => !!t && ((hookAt > Math.max(t.compactAt, since || 0) && now - hookAt < COMPACTING_MS)
  || (t.compactCmdAt > Math.max(t.compactAt, since || 0) && now - t.compactCmdAt < COMPACTING_MS));

// ---------- git ----------

// `git log --format=%ct%x09%H%x09%s` (the hash is optional) → [{ at (ms), subject, sha? }], newest first.
function parseGitLog(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(/^(\d{9,11})\t(?:([0-9a-f]{40})\t)?(.*)$/);
    if (m) out.push(m[2] ? { at: Number(m[1]) * 1000, subject: m[3], sha: m[2] } : { at: Number(m[1]) * 1000, subject: m[3] });
  }
  return out;
}

// `git log -g --date=unix --format=%gd%x09%H <remote ref>` → [{ at (ms), sha }]: when this Mac saw the ref move.
function parseRefLog(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    const m = line.match(/@\{(\d{9,11})\}\t([0-9a-f]{40})\s*$/);
    if (m) out.push({ at: Number(m[1]) * 1000, sha: m[2] });
  }
  return out;
}

// origin/main's commits, each timed when main TOOK it (the remote ref's reflog), not when it was committed. Flush 1413
// (2026-12-17): closed 3:04 PM, gate-fixed on its branch, main moved 3:14 PM; the gate fix's "flush 1413: fix" at
// 3:05 read as after push one and the view restarted at "Fix · Getting ready". A commit is in the first entry at or
// after it in the (linear) log; one no entry covers keeps its commit time, and a time only ever moves later.
function pushTimes(log, reflog) {
  const idx = new Map((log || []).map((c, i) => [c.sha, i]));
  const ents = (reflog || []).filter((e) => e.sha && idx.has(e.sha)).map((e) => ({ i: idx.get(e.sha), at: e.at }));
  if (!ents.length) return log || [];
  return log.map((c, i) => {
    let at = Infinity;
    for (const e of ents) if (e.i <= i && e.at < at) at = e.at;
    return Number.isFinite(at) && at > c.at ? { ...c, at } : c;
  });
}

// The queue-read commits in a parsed log that carry a hash, newest first (main reads each one's manifest once).
const readCommits = (log) => (log || []).filter((c) => c.sha && READ.test(c.subject));

// The flush manifest as committed at a queue read (`{ entries: [{ agent, msg }] }`) → [{ key, subject }], or null when it
// is not one. key: the agent's roster key ("a" → "A", "integrator" → "Integrator"). subject: the commit subject git
// will show for that entry (its message's first paragraph on one line).
function parseManifest(text) {
  let j; try { j = JSON.parse(String(text ?? "")); } catch { return null; }
  if (!j || !Array.isArray(j.entries)) return null;
  const out = [];
  for (const e of j.entries.slice(0, 400)) {
    const a = String((e && e.agent) ?? "").trim(), subject = String((e && e.msg) ?? "").split(/\n\s*\n/)[0].replace(/\s*\n\s*/g, " ").trim();
    if (!a || !subject) continue;
    out.push({ key: a.length === 1 ? a.toUpperCase() : a[0].toUpperCase() + a.slice(1).toLowerCase(), subject });
  }
  return out;
}

// m[1] = the flush number git gives it; m[2] = "docs round" | "fix" when it belongs to flush m[3].
const READ = /^chore\(queue\): read flush (\d+)\b(?:.*?\b(docs round|fix) after (\d+))?/;
const CLOSE = /^chore\(queue\): close flush (\d+)\b(?:.*?\b(docs round|fix) after (\d+))?/;

// A close whose own subject drops the tag ("close flush 1225 — docs round, 5 entries") takes it from its read
// ("read flush 1225 — docs round after 1224"): git numbers both K, so the read names whose round or fix K is.
function matchIn(log, re) {
  if (re !== CLOSE) return (c) => c.subject.match(re);
  const tags = new Map();
  for (const c of log || []) { const r = c.subject.match(READ); if (r && r[2] && !tags.has(r[1])) tags.set(r[1], r); }
  return (c) => { const m = c.subject.match(CLOSE), t = m && !m[2] && tags.get(m[1]); return t ? [m[0], m[1], t[2], t[3]] : m; };
}

// Newest first, so the first match is the newest commit.
const findAt = (log, re, ok) => { const match = matchIn(log, re); for (const c of log || []) { const m = match(c); if (m && ok(m)) return c.at; } return 0; };

// The four commits of flush n's cycle: its read and close, and its docs round's (flush n+1 — docs round after n).
// A docs round only follows push one, so its read stands in for a close git never got (flush 1236, 2026-11-12: push
// one went out as gate-fix commits with no "close flush 1236", and the bar sat on "Testing" after the docs round).
function cycleOf(log, n) {
  const own = (m) => Number(m[1]) === n && !m[2], docs = (m) => m[2] === "docs round" && Number(m[3]) === n;
  const read = findAt(log, READ, own), docsRead = findAt(log, READ, docs), docsClose = findAt(log, CLOSE, docs);
  const close = findAt(log, CLOSE, own) || docsRead || docsClose;
  return { read, close, docsRead, docsClose };
}

// Push three: a fix found while flush n's cycle is open keeps n's number; git closes it as the next free k ("read|close
// flush 1204 — fix after 1202"), then its own docs round ("read|close flush 1205 — docs round after 1204"). → the same
// four commits for k, or null. There is no push four, so one fix per flush (the newest, should there be two).
function fixCycleOf(log, n) {
  let k = 0;
  for (const c of log || []) {
    const m = c.subject.match(READ) || c.subject.match(CLOSE);
    if (m && m[2] === "fix" && Number(m[3]) === n && Number(m[1]) > k) k = Number(m[1]);
  }
  if (!k) return null;
  const fix = (m) => m[2] === "fix" && Number(m[1]) === k, docs = (m) => m[2] === "docs round" && Number(m[3]) === k;
  return { k, read: findAt(log, READ, fix), close: findAt(log, CLOSE, fix), docsRead: findAt(log, READ, docs), docsClose: findAt(log, CLOSE, docs) };
}

// docs/push-queue file names → agent keys with an entry ("c-triage-copy.md" → "C").
function entryKeys(names) {
  const keys = new Set();
  for (const n of names || []) {
    const m = String(n).match(/^([a-h]|integrator|researcher|assistant|fixer)-.+\.md$/i);
    if (!m) continue;
    const k = m[1].toLowerCase();
    keys.add(k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1));
  }
  return keys;
}

// ---------- who a queue read holds (the one source: this view and hooks/templates/flush-held.mjs) ----------

// An entry's commit is in: a subject equal to it, or (a very long one) a subject git cut that starts with its first 80.
const committedIn = (subject, subjects) => subjects.has(subject) || (subject.length > 80 && [...subjects].some((s) => s.startsWith(subject.slice(0, 80))));

// The entries a queue read froze (parseManifest's list), each with whether HEAD carries its commit since the read:
// [{ key, done }], or null when the list is unknown.
function landedIn(list, head, read) {
  if (!Array.isArray(list)) return null;
  const subjects = new Set((head || []).filter((c) => c.at >= read).map((c) => c.subject));
  return list.map((e) => ({ key: e.key, done: committedIn(e.subject, subjects) }));
}

// The newest queue read that still holds lanes: { n, at, sha }, or null when a close is newer, the read is HOLD_MS old,
// or there is none. head: parseGitLog of HEAD with hashes, newest first.
function openRead(head, now = Date.now()) {
  for (const c of head || []) {
    if (CLOSE.test(c.subject)) return null;
    const m = c.subject.match(READ);
    if (m) return now - c.at < HOLD_MS ? { n: Number(m[1]), at: c.at, sha: c.sha || "" } : null;
  }
  return null;
}

// The keys with at least one entry of that read not yet committed (free at COMMIT, ruled 2026-12-15).
function heldKeys(list, head, read) {
  const l = landedIn(list, head, read);
  return new Set((l || []).filter((e) => !e.done).map((e) => e.key));
}

// ---------- the view ----------

// Each agent's part in flush n from its messages: "full" (held) or "notes", the time it was told, and when it
// was released. Untouched → null.
// first: when it was first given a part (a later "fix" moves at, not first). since: a cancel of n; lines up to it are void.
function roleIn(t, n, since = 0) {
  let role = null, at = 0, released = 0, first = 0;
  for (const m of (t && t.msgs) || []) {
    if (m.n !== n || m.at <= since) continue;
    if (m.kind === "released") { if (role && m.at >= at) released = m.at; continue; }
    if (m.kind === "docs" || m.kind === "cancelled") continue; // docs: the notes round of this flush, no new part
    if (m.at >= at) { role = m.kind; at = m.at; released = 0; }
    if (!first || m.at < first) first = m.at;
  }
  return role ? { role, at, released, first } : null;
}

const lane = (group, stage, tone) => ({ group, stage, tone });

// input: { tracks: {key: track}, head: parsed `git log HEAD`, origin: parsed `git log origin/main`,
//          entries: Set of keys with a push-queue entry, needs: {key: true}, hookCompacting: {key: PreCompact ms}, now }
// → null (no flush, or a cancelled one), or { n, title, phase: "running" | "done", step, label, count, startedAt, doneAt, summary, lanes,
//   fix (push three only: its git number, or true before git has one),
//   stepFor, total (running only: "12m" on this step, "1h 48m" in all, lib/ui.js runAgo's words; "" when unknown) }.
// lanes[key] = { group: "flush" | "notes" | "free", stage, tone: go | lock | spin | done | needs }; stage null = its
// normal row. Integrator first in its group is the renderer's job.
// doneN: the highest flush main has already seen Done (kept in its store). It stays Done, so a lane restart or an
// app reload (tracks rebuilt from transcript tails) never reopens it.
// hookCompacted: {key: ms} of each lane's last PostCompact / SessionStart compact (lib/state.js hookCompactedAt): a compact
// the hooks saw counts as the track's compactAt at once (compactedAfter, the stages, partDone); the transcript boundary
// stays the fallback. stops: {key: lastStop} for signedOffAt. hookCleared: {key: ms} of each lane's last SessionStart
// clear (lib/state.js clearStart): a clear ends a lane's part exactly like a compact, and its stage reads "Cleared".
// manifests: { [queue-read commit time, ms]: parseManifest's list }: what that read froze. A held lane is locked only
// until every entry of its own has a commit in HEAD with that subject (ruled 2026-12-15: free at COMMIT, not at push).
function deriveFlush({ tracks: raw = {}, head = [], origin = [], entries = new Set(), manifests = {}, needs = {}, hookCompacting = {}, hookCompacted = {}, hookCleared = {}, stops = {}, now = Date.now(), doneN = 0, integrator = null } = {}) {
  const tracks = withHookCompacts(raw, hookCompacted, hookCleared);
  const ended = (t) => (t && t.clearedAt && t.clearedAt >= t.compactAt ? "Cleared" : "Compacted");
  const msgsOf = (k) => Object.values(tracks).flatMap((t) => (t.msgs || []).filter((m) => m.n === k));
  // Flushes never overlap and the newest number wins (Integrator ruling 2026-11-05 1:03 PM CST).
  let n = 0;
  for (const t of Object.values(tracks)) for (const m of t.msgs || []) if (m.kind !== "released" && m.n > n) n = m.n;
  if (!n) return null;
  // The docs round of flush n-1 is numbered n by the Integrator ("read flush 1203 — docs round after 1202"), and its
  // message may open "flush 1203: full" (2026-11-05: the view jumped to a new flush stuck on "Getting ready"). While
  // n-1 has pushed once and not twice, a message for n is n-1's docs round, so the view stays on n-1.
  // Git already names n as a docs round or a fix ("— docs round after 1202", "— fix after 1202"): the view is that
  // flush's, followed through a fix's own docs round (1205 → 1204 → 1202).
  for (let hop = 0; hop < 3; hop++) {
    const c = [...(origin || []), ...(head || [])].map((x) => x.subject.match(READ) || x.subject.match(CLOSE)).find((m) => m && Number(m[1]) === n && m[2]);
    if (!c) break;
    n = Number(c[3]);
  }
  const prior = cycleOf(origin, n - 1);
  const hasPrior = msgsOf(n - 1).some((m) => m.kind !== "released" && m.kind !== "cancelled");
  const isFix = msgsOf(n).some((m) => m.kind === "fix");
  if (hasPrior && prior.close && !prior.docsClose && !isFix) n -= 1; // a fix flush is its own flush, never folded back

  // "flush N: cancelled" ends that flush (sent to every lane in it), unless a part is given for N again after it.
  const own = msgsOf(n);
  const cancelAt = Math.max(0, ...own.filter((m) => m.kind === "cancelled").map((m) => m.at));
  if (cancelAt && !own.some((m) => m.at > cancelAt && m.kind !== "released" && m.kind !== "cancelled")) return null;

  const roles = {};
  for (const [k, t] of Object.entries(tracks)) { const r = roleIn(t, n, cancelAt); if (r) roles[k] = r; }
  if (!Object.keys(roles).length) return null;
  const held = Object.keys(roles).filter((k) => roles[k].role === "full" || roles[k].role === "fix");
  const startedAt = Math.min(...Object.values(roles).map((r) => r.first));
  const local = cycleOf(head, n), pushed = cycleOf(origin, n);
  const base = { read: local.read, close: local.close, pushOne: pushed.close, docsRead: local.docsRead, pushTwo: pushed.docsClose };
  const I = tracks.Integrator, R = tracks.Researcher;

  // Push three (Integrator ruling 2026-11-05 1:03 PM CST): "flush N: fix" after N's push one, or git's "fix after N".
  // Only the lanes it names go back to held; they and the Integrator's step follow the fix's own cycle, and its docs
  // round is the last push for everyone not yet past theirs.
  const fl = fixCycleOf(head, n), fo = fixCycleOf(origin, n);
  const fixLanes = new Set(held.filter((k) => roles[k].role === "fix" && base.pushOne && roles[k].at > base.pushOne));
  const third = !!(fixLanes.size || fl || fo);
  const fixA = { read: (fl && fl.read) || 0, close: (fl && fl.close) || 0, pushOne: (fo && fo.close) || 0,
    docsRead: (fl && fl.docsRead) || 0, pushTwo: (fo && fo.docsClose) || 0 };
  const cyc = third ? fixA : base;
  // A gate fix (PUSH-QUEUE step 6: a red Web check on the branch, before main moves): "flush N: fix" after N's close and
  // before push one. It is inside "Pushing", never a restart (flush 1413, 2026-12-17); its lanes read "Fixing gate".
  const gateLanes = new Set(third || base.pushOne || !base.close ? [] : held.filter((k) => roles[k].role === "fix" && roles[k].at > base.close));
  const finalOf = (k) => (fixLanes.has(k) ? fixA.pushTwo : base.pushTwo || fixA.pushTwo);
  const pushOneOf = (k) => (fixLanes.has(k) ? fixA.pushOne : base.pushOne);

  // Released after its last push: its part is over whether or not it compacts (the Integrator releases every lane once
  // the docs round is on origin/main; a lane that skips the compact is not the flush's business).
  const releasedAfter = (t, at) => !!at && ((t && t.msgs) || []).some((m) => m.n === n && m.kind === "released" && m.at > at);
  const isFree = (k) => !!roles[k].released && (compactedAfter(tracks[k], roles[k].released) || releasedAfter(tracks[k], finalOf(k)));
  const heldNow = held.filter((k) => !isFree(k));
  const stepList = third ? heldNow.filter((k) => fixLanes.has(k)) : heldNow;
  const count = (list, ok) => `${list.filter(ok).length} of ${list.length}`;
  // The entries a queue read froze, each with whether HEAD carries its commit since: [{ key, done }], or null when that
  // read's manifest is unknown (not read yet, or an older project with none).
  const landed = (read) => landedIn(read && manifests ? manifests[read] : null, head, read);
  // Is lane k out of the lock a queue read put on it? Its entries are all committed, the queue is closed, or the read is
  // an hour old. An unknown manifest holds it until the close.
  const unheld = (k, read, close) => {
    if (close || now - read > HOLD_MS) return true;
    const l = landed(read);
    return !!l && l.filter((e) => e.key === k).every((e) => e.done);
  };
  let step, cnt = "", settled = false;
  // A flush main saw Done stays Done, unless a push three opened after it (flush 1204, fix after 1202, came 2.5 hours on).
  if (n <= doneN && !third) step = DONE;
  else if (!cyc.read && !cyc.pushOne) { step = 0; cnt = count(stepList, (k) => entries.has(k)); }
  else if (!cyc.pushOne) {
    step = cyc.close ? 2 : 1;
    const l = step === 1 ? landed(cyc.read) : null;
    if (l && l.length) cnt = count(l, (e) => e.done); // "Committing · 3 of 11": entries, not lanes
  }
  else if (!cyc.docsRead && !cyc.pushTwo) {
    // Checks (the project's tests and build run after the push) until the Integrator writes to a held lane again (its docs-round message).
    const told = stepList.some((k) => tracks[k].integratorAt > cyc.pushOne);
    step = told ? 4 : 3;
    if (told) cnt = count(stepList, (k) => entries.has(k));
  } else if (!cyc.pushTwo) step = 5;
  // The Researcher compacts like any lane, in any order (ruled 2026-11-04 7:38 PM CST); the Integrator is last.
  const compactList = R && !heldNow.includes("Researcher") && !releasedAfter(R, finalOf("Researcher"))
    && !(roles.Researcher && (roles.Researcher.role === "notes" || isFree("Researcher")))
    ? [...heldNow, "Researcher"] : heldNow;
  if (step === undefined && cyc.pushTwo && now - cyc.pushTwo > SETTLE_MS) { step = DONE; settled = true; }
  // The Integrator compacts itself LAST, so once it has, the flush is over even if a lane never compacted
  // (2026-11-05: flush 1200 sat on "Compacting lanes 1 of 2" all morning).
  if (step === undefined && cyc.pushTwo && I && compactedAfter(I, cyc.pushTwo)) step = DONE;
  if (step === undefined && cyc.pushTwo && !compactList.every((k) => compactedAfter(tracks[k], finalOf(k)))) { step = 6; cnt = count(compactList, (k) => compactedAfter(tracks[k], finalOf(k))); }
  else if (step === undefined && cyc.pushTwo && I && !compactedAfter(I, cyc.pushTwo)) step = 7;
  else if (step === undefined) step = DONE;

  const last = Math.max(startedAt, ...Object.values(base), ...Object.values(fixA),
    // Only this flush's own lines count: the Integrator's ordinary messages later in the day kept it "fresh".
    ...Object.values(tracks).map((t) => Math.max(t.compactAt || 0, ...(t.msgs || []).filter((m) => m.n === n).map((m) => m.at || 0))));
  if ((step !== DONE || settled) && now - last > STALE_MS) return null;

  const lanes = {};
  for (const [k, r] of Object.entries(roles)) {
    const t = tracks[k], p1 = pushOneOf(k), p2 = finalOf(k), read = fixLanes.has(k) ? fixA.read : base.read;
    if (r.role === "notes") {
      if (compactedAfter(t, r.at)) lanes[k] = lane("free", null, null);
      else lanes[k] = compacting(t, r.at, now, hookCompacting[k] || 0) ? lane("notes", "Compacting", "spin") : lane("notes", "Writing notes", "go");
    } else if (isFree(k)) lanes[k] = lane("free", null, null);
    else if (gateLanes.has(k)) lanes[k] = lane("flush", "Fixing gate", "go");
    else if (!p1 && read) lanes[k] = unheld(k, read, fixLanes.has(k) ? fixA.close : base.close) ? lane("flush", "Committed", "go") : lane("flush", "Waiting on commit", "lock");
    else if (!p1) lanes[k] = entries.has(k) ? lane("flush", "Waiting on commit", "lock") : lane("flush", "Getting ready", "go");
    else if (compactedAfter(t, p2)) lanes[k] = lane("flush", ended(t), "done");
    else if (compacting(t, p1, now, hookCompacting[k] || 0)) lanes[k] = lane("flush", "Compacting", "spin");
    else if (signedOffAt(t, stops[k] || null) > p1) lanes[k] = lane("flush", "Signed off", "lock");
    else lanes[k] = lane("flush", "Notes round", "go");
  }
  // The Integrator runs it: always in the flush group, unless something above already placed it.
  if (!roles.Integrator) {
    lanes.Integrator = compactedAfter(I, cyc.pushTwo) ? lane("flush", ended(I), "done")
      : cyc.pushTwo && compacting(I, cyc.pushTwo, now, hookCompacting.Integrator || 0) ? lane("flush", "Compacting", "spin") : lane("flush", "Running the flush", "go");
    // Is it really running it? (ruled 2026-11-14 7:29 AM CST: flush 1249 sat 25 min on commit prompts and an account
    // switch while the row still read "Running the flush".) Its window gone → "Integrator not running"; no turn for
    // IDLE_WARN_MS mid-flush → "Integrator idle N min". Both orange; Needs you below still wins.
    if (step !== DONE && integrator && lanes.Integrator.stage === "Running the flush") {
      if (!integrator.running) lanes.Integrator = lane("flush", "Integrator not running", "needs");
      else if (!integrator.working && Number.isFinite(integrator.since) && now - integrator.since >= IDLE_WARN_MS)
        lanes.Integrator = lane("flush", `Integrator idle ${Math.floor((now - integrator.since) / 60000)} min`, "needs");
    }
  }
  // Needs-you overrides any stage and carries no lock.
  for (const k of Object.keys(needs)) if (needs[k] && lanes[k] && lanes[k].group !== "free") lanes[k] = { ...lanes[k], stage: "Needs you", tone: "needs" };

  // A flush that OPENS with "flush N: fix" is an emergency flush (something live found broken): held like "full",
  // titled "Fix flush N". A fix after its push one is its push three: same title, the step reads "Fix · …".
  const first = own.filter((m) => m.kind !== "released" && m.kind !== "docs" && m.kind !== "cancelled").sort((a, b) => a.at - b.at)[0];
  const emergency = !!first && first.kind === "fix";
  const label = third && step !== DONE ? `Fix · ${STEPS[step]}` : gateLanes.size && step === 2 ? `${STEPS[step]} · Fixing gate` : STEPS[step];
  const view = { n, title: (emergency ? "Fix flush " : "Flush ") + n, phase: step === DONE ? "done" : "running", step, label, count: cnt, startedAt, lanes };
  if (third) view.fix = fl || fo ? (fl || fo).k : true;
  // The strip's two times (SPEC "Run strips" › The caption), from the signals above; a running view only, so the done
  // moment is never rebuilt by a minute passing. Each step's beginning: 0 the flush's start · 1 the queue read · 2 the
  // close · 3 push one · 4 the Integrator's first message to a held lane after push one · 5 the docs read · 6 push two ·
  // 7 the last lane's compact (else push two). A push three counts from the fix's own start.
  if (step !== DONE) {
    const fixAt = Math.min(...[...fixLanes].map((k) => roles[k].at));
    const began = third ? (Number.isFinite(fixAt) && fixAt) || fixA.read || 0 : startedAt;
    const toldAt = Math.min(...stepList.flatMap((k) => ((tracks[k] && tracks[k].intAts) || []).filter((a) => a > cyc.pushOne)));
    const lastCompact = Math.max(0, ...compactList.map((k) => (tracks[k] && tracks[k].compactAt) || 0));
    const at = [began, cyc.read, cyc.close, cyc.pushOne, Number.isFinite(toldAt) ? toldAt : 0, cyc.docsRead, cyc.pushTwo, Math.max(cyc.pushTwo, lastCompact)][step] || 0;
    const ago = (t) => (t ? runAgo(now - t) : "");
    view.stepFor = ago(at); view.total = ago(began);
  }
  if (step === DONE) {
    const done = [I, R].filter(Boolean).map((t) => t.compactAt);
    view.doneAt = Math.max(cyc.pushTwo, ...done);
    const who = new Set([...Object.keys(roles), "Integrator", "Researcher"]);
    const out = [...who].filter((k) => compactedAfter(tracks[k], startedAt)), ms = view.doneAt - startedAt, compacted = out.length;
    const cleared = out.filter((k) => ended(tracks[k]) === "Cleared").length, pushes = third ? 3 : 2;
    const ends = [cleared && `${cleared} cleared`, compacted - cleared && `${compacted - cleared} compacted`].filter(Boolean);
    view.summary = { ms, pushes, compacted, cleared,
      text: `${durationText(ms)} · ${pushes} pushes · ${ends.join(" · ") || "0 lanes cleared"}` };
  }
  return view;
}

// Each track with its compactAt raised to the hooks' compact or clear time, clearedAt set from the clear (copies; the
// tracks main keeps are not changed).
function withHookCompacts(tracks, hookCompacted, hookCleared = {}) {
  const out = {};
  for (const [k, t] of Object.entries(tracks || {})) {
    const h = Number(hookCompacted && hookCompacted[k]) || 0, c = Number(hookCleared && hookCleared[k]) || 0;
    let o = t && h > (t.compactAt || 0) ? { ...t, compactAt: h } : t;
    if (o && c > (o.compactAt || 0)) o = { ...o, compactAt: c, clearedAt: c };
    out[k] = o;
  }
  return out;
}

// Lanes whose part in the flush has ended: cleared or compacted after push two, or released / notes-only and done (free).
// Untouched lanes are not in view.lanes, so "free" here always means it took part.
function partDone(view) {
  if (!view || !view.lanes) return [];
  return Object.keys(view.lanes).filter((k) => view.lanes[k].group === "free" || view.lanes[k].stage === "Compacted" || view.lanes[k].stage === "Cleared");
}

// Is this agent's part in a running flush still open? → "" or the reason, in words another agent can be told
// ("flush 1260 is open"). Its part is open from the message that gave it one (full, fix or notes) until it ends
// (partDone); the Integrator's is open for the whole flush. A finished, stale or cancelled flush holds nobody.
// Used for what must never reach an agent mid-flush (SPEC "Agents' messages across Macs" › The open-flush hold).
function holdOf(view, key) {
  if (!view || view.phase !== "running" || !view.lanes || typeof key !== "string" || !Object.prototype.hasOwnProperty.call(view.lanes, key)) return "";
  return partDone(view).includes(key) ? "" : `flush ${view.n} is open`;
}

// "23 min", "1 hr 5 min" (hoisted: deriveFlush uses it).
function durationText(ms) {
  const m = Math.max(1, Math.round((ms || 0) / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`;
}

module.exports = { STEPS, DONE, STALE_MS, SETTLE_MS, HOLD_MS, readCommits, parseManifest, parseFlushLine, createTrack, applyTrackItem, signedOffAt, parseGitLog, parseRefLog, pushTimes, cycleOf, fixCycleOf,
  entryKeys, deriveFlush, partDone, holdOf, durationText, inFlush, FLUSH_STALE_MS, landedIn, openRead, heldKeys };
