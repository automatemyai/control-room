"use strict";
// Claude account switch (SPEC "Account switch"): the pure parts. Main only (src/main/account.js); the page gets
// display words in the snapshot's `account`, never anything from a keychain item.

const crypto = require("crypto");
const { compactVerdict, notReadyReason, signedOff } = require("./turns");
const { latestUsage } = require("./status");

// The fixed message every running lane gets on the user's Prepare click (the user, 2026-11-05; "stop any background tasks"
// added 2026-11-05 after a background shell kept a lane busy, so the watchdog could not restart it, for 25+ minutes).
// "note which ones to start again" added on the user's 1:53 PM CST 11-19 yes ("IF THEY ARE NEEDED").
const SWITCH_NOTE = "Account switch coming: stop at a safe point, stop any background tasks (write in your notes which ones " +
  "to start again after the switch, only if they are still needed), save your notes, and reply only " +
  "'Ready to switch.' (or 'Not ready:' and why).";
// One lane's note: SWITCH_NOTE naming the background tasks that lane runs now (ruled 2026-12-11 1:23 PM CST: the ask and
// Ask again name them, so the agent knows which ones hold the switch). names: each task's own description (the row's
// list, lib/bgtasks.js withCount). One line, at most NOTE_NAMES of them, then "and N more". The first 60 characters stay
// SWITCH_NOTE's: laneAnswer finds either form by them (lib/turns.js compactVerdict).
const NOTE_NAMES = 5, NAME_MAX = 80;
const noteName = (s) => {
  const t = String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/"/g, "'").replace(/\s+/g, " ").trim();
  return t.length > NAME_MAX ? t.slice(0, NAME_MAX - 1) + "…" : t;
};
function switchNote(names) {
  const list = (Array.isArray(names) ? names : []).map(noteName).filter(Boolean);
  if (!list.length) return SWITCH_NOTE;
  const shown = list.slice(0, NOTE_NAMES).map((n) => `"${n}"`).join(", ");
  const more = list.length > NOTE_NAMES ? ` and ${list.length - NOTE_NAMES} more` : "";
  return SWITCH_NOTE.replace("stop any background tasks (", `stop any background tasks (running now: ${shown}${more}; `);
}
const isReadyToSwitch = (text) => signedOff(text, /^Ready to switch\.*$/); // the reply's last line, as the compact sign-off

// Claude Code's keychain service names: the default config dir uses the bare name; a CLAUDE_CONFIG_DIR adds the first
// 8 hex of SHA-256 over the dir as given (measured 2026-11-05: ~/.control-room/claude-jg → d9747738).
const LIVE_SERVICE = "Claude Code-credentials";
const serviceFor = (configDir) => (configDir ? `${LIVE_SERVICE}-${crypto.createHash("sha256").update(String(configDir)).digest("hex").slice(0, 8)}` : LIVE_SERVICE);
// Control Room's own rollback copy of one account's sign-in.
const copyService = (email) => `Control Room · Claude ${email}`;

// "someone@example.com" → "someone@"
const shortEmail = (email) => { const s = String(email || ""); const i = s.indexOf("@"); return i > 0 ? s.slice(0, i + 1) : s; };

// ---------- .claude.json: exchange the oauthAccount blocks, every other key kept as it was ----------

function parseConfig(text) {
  const obj = JSON.parse(String(text));
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("not a JSON object");
  return obj;
}
// The file's own indent and trailing newline, so a rewrite changes only the block it means to.
function styleOf(text) {
  const m = /^\{\r?\n([ \t]+)"/.exec(String(text));
  return { indent: m ? m[1] : 2, newline: /\n$/.test(String(text)) };
}
function render(obj, style) { return JSON.stringify(obj, null, style.indent) + (style.newline ? "\n" : ""); }

const emailOf = (text) => { try { const o = parseConfig(text).oauthAccount; return o && typeof o.emailAddress === "string" ? o.emailAddress : null; } catch { return null; } };
const oauthOf = (text) => { const o = parseConfig(text).oauthAccount; if (!o || typeof o !== "object") throw new Error("no oauthAccount"); return o; };

// text with its oauthAccount replaced (the key keeps its place; nothing else changes).
function withOauth(text, oauth) {
  const obj = parseConfig(text);
  obj.oauthAccount = oauth;
  return render(obj, styleOf(text));
}

// Both files' texts with their oauthAccount blocks exchanged.
function swapOauth(liveText, parkedText) {
  const a = oauthOf(liveText), b = oauthOf(parkedText);
  return { live: withOauth(liveText, b), parked: withOauth(parkedText, a) };
}

// ---------- the credential blob (kept in main's memory only) ----------

// A Claude Code credential blob: JSON with a claudeAiOauth object. Only its shape is checked.
function blobOk(secret) {
  try { const j = JSON.parse(String(secret)); return !!(j && j.claudeAiOauth && typeof j.claudeAiOauth === "object"); } catch { return false; }
}
// When its access token expires (ms), or 0 when unknown.
function blobExpires(secret) {
  try {
    const v = JSON.parse(String(secret)).claudeAiOauth.expiresAt;
    return typeof v === "number" && Number.isFinite(v) ? (v < 1e12 ? v * 1000 : v) : 0;
  } catch { return 0; }
}
// When its sign-in itself ends (ms): the refresh token's own expiry (refreshTokenExpiresAt, measured 2026-12-04 on
// both items: ~30 days out), after which nothing but /login brings it back. 0 when unknown. Only the number leaves.
function blobSignInEnds(secret) {
  try {
    const v = JSON.parse(String(secret)).claudeAiOauth.refreshTokenExpiresAt;
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? (v < 1e12 ? v * 1000 : v) : 0;
  } catch { return 0; }
}
// A comparison handle for one blob. Memory only, like the blob.
const fingerprint = (secret) => crypto.createHash("sha256").update(String(secret)).digest("hex");

// The clobber guard's call when the live item no longer holds what the switch wrote. A process still on the old
// account can refresh its token and write it back; a lane on the new account refreshes only near its token's expiry.
// → "ok" (unchanged) | "clobber" (changed while the new token was far from expiry: the old account wrote it) |
//   "refreshed" (changed near or after expiry: most likely the new account's own refresh, so it is kept, with a warning)
const REFRESH_SLACK_MS = 5 * 60 * 1000;
function guardCall({ expectedFp, liveFp, expiresAt, now }) {
  if (liveFp === expectedFp) return "ok";
  if (expiresAt && now < expiresAt - REFRESH_SLACK_MS) return "clobber";
  return "refreshed";
}

// ---------- the lanes' answers to the switch note ----------

// One lane's answer: "waiting" | "ready" | "notready" (reason) | "replied" (anything else) | "interrupted".
// stop: the lane's lastStop (lib/state.js): its own Stop after the note decides at once (lib/turns.js stopSignoff); without
// one the transcript and the quiet timer decide. A reason comes from the reply row, which can land after the Stop (re-read).
function laneAnswer(items, { note = SWITCH_NOTE, after, quietMs = 0, stop = null }) {
  const v = compactVerdict(items, { note, after, quietMs, isReady: isReadyToSwitch, word: "switch", stop });
  if (v.state === "wait") return { state: "waiting" };
  if (v.state === "send") return { state: "ready" };
  if (v.interrupted) return { state: "interrupted", reason: "A new message reached it first." };
  const why = notReadyReason(v.reply) ?? (v.signoff === "not_ready" ? "" : null);
  if (why !== null) return { state: "notready", reason: why || "No reason given." };
  return { state: "replied", reason: replyHead(v.reply) };
}

// Already ready for a new switch (2026-12-09 3:27 PM CST: "even if a lane says Ready to switch it's getting told to get
// ready again when I hit switch again"): a switch note from the last READY_KEEP_MS answered "Ready to switch." with no
// prompt since. Such a lane is counted ready at Prepare and not sent the note again.
const READY_KEEP_MS = 60 * 60 * 1000;
function alreadyReady(items, { now = Date.now(), quietMs = 0, stop = null } = {}) {
  return laneAnswer(items, { after: now - READY_KEEP_MS, quietMs, stop }).state === "ready";
}

// The first non-empty line of a reply, plain and short (shown inline: "Replied something else: <this>").
function replyHead(text) {
  const line = String(text ?? "").split("\n").map((l) => l.replace(/[*_`#>]+/g, "").trim()).find(Boolean) || "";
  return line.length > 140 ? line.slice(0, 139) + "…" : line;
}

// Whether a switch prepared at the Mac swaps by itself now: every asked lane the user did not skip has said
// "Ready to switch." and has no background task running (the watchdog restarts only an idle lane), and at least one
// such lane exists (skipping them all leaves it to the user's Switch now). lanes: the switch's lanes; bgOf(key) → count.
function autoSwapDue(lanes, bgOf = () => 0) {
  const asked = (lanes || []).filter((l) => l.state !== "offline" && !l.skipped);
  return asked.length > 0 && asked.every((l) => l.state === "ready" && !(bgOf(l.key) > 0));
}

// ---------- the suggestion (the user agreed 2026-11-05) ----------

const WEEK_AT = 98, SESSION_AT = 95, SESSION_LEFT_MS = 30 * 60 * 1000;
// usage: snapshot().usage ({ five_hour, seven_day: { pct, resetsAt (Unix s), justReset? } }). The week at 98% or more,
// or the 5-hour session at 95% or more while it resets more than 30 minutes from now. Never while a switch runs, never
// within quietUntil (readings from before a switch), never for a window the user dismissed (key = kind + its reset).
function suggestion(usage, { now = Date.now(), target, dismissed = null, quietUntil = 0, busy = false } = {}) {
  if (!usage || !target || busy || now < quietUntil) return null;
  const w = usage.seven_day, s = usage.five_hour, to = shortEmail(target);
  let out = null;
  if (w && !w.justReset && typeof w.pct === "number" && w.pct >= WEEK_AT) {
    out = { key: `week:${w.resetsAt}`, kind: "week", pct: w.pct, text: `Week is at ${Math.floor(w.pct)}% · Switch to ${to}?` };
  } else if (s && !s.justReset && typeof s.pct === "number" && s.pct >= SESSION_AT && typeof s.resetsAt === "number" && s.resetsAt * 1000 - now > SESSION_LEFT_MS) {
    out = { key: `session:${s.resetsAt}`, kind: "session", pct: s.pct, text: `Session is at ${Math.floor(s.pct)}% · Switch to ${to}?` };
  }
  if (!out || out.key === dismissed) return null;
  return { ...out, target };
}

// ---------- after the swap: each lane's way back ----------

// The lane's newest live session record for its session id (the watchdog resumes the same UUID in a new process).
// records: [{ pid, sessionId, startedAt, bridgeSessionId, status }]; alive(pid) → bool.
function recordFor(records, sessionId, alive) {
  let best = null;
  for (const r of records || []) {
    if (!r || r.sessionId !== sessionId || !alive(r.pid)) continue;
    if (!best || (r.startedAt || 0) > (best.startedAt || 0)) best = r;
  }
  return best;
}

// { restarted, rc, account } for a lane that ran at the swap (lane.pid: its process then).
// start: the lane's lastStart (lib/state.js, SessionStart startup / resume from its pane, own session); swapAt: ms. A
// fresh start after the swap (a new session id, or the same one after its SessionEnd) is the restart at once; the
// sessions-json pid stays the fallback (kill -9 sends no SessionEnd). Remote Control and the account have no event:
// they still come from the session record (bridgeSessionId) and `claude auth status`.
// noRc: Remote Control is turned off for it and the background restarter restarts here (SPEC "Remote Control"): no link is owed.
function laneProgress(lane, rec, liveEmail, target, { start = null, swapAt = 0, noRc = false } = {}) {
  const hooked = !!start && start.fresh === true && Number.isFinite(start.at) && !!swapAt && start.at > swapAt;
  const restarted = hooked || (!!rec && rec.pid !== lane.pid);
  return { restarted, rc: restarted && (noRc || (!!rec && !!rec.bridgeSessionId)), account: restarted && liveEmail === target };
}

const central = require("./central.js").time;

// Why a lane has not come back yet, as far as the files say. wd: { at (ms the watchdog last wrote its manifest) }, or { none: true } while the config names no watchdog
// and the background restarter is off; { at?, restarter: true } when it is on (its last tick; its words, and its place in Settings).
const WATCHDOG_LATE_MS = 3 * 60 * 1000;
// w: config groupNames' one / many, the app's word for an agent (unset = agent / agents).
const wordsOf = (w) => { const one = (w && w.one) || "agent"; return { one, many: (w && w.many) || "agents", a: (/^[aeiou]/i.test(one) ? "an " : "a ") + one }; };
// wait: the background restarter's own reason for this agent ("consent" | "rc"), named before the generic lines.
function notBackWhy({ rec, wd, logLine, now, bg = 0, w = null, wait = null }) {
  const { one, a } = wordsOf(w);
  if (wd && wd.none) return "Nothing on this Mac restarts an agent. Restart it yourself to move it to the new account."; // no watchdogDir in config
  const rs = !!(wd && wd.restarter), who = rs ? "the restarter" : "the watchdog";
  if (rs && !wd.at) return "The background restarter has no record of a run. Turn it off and on again in Settings › Quit and restart.";
  if (rs && now - wd.at > WATCHDOG_LATE_MS) return `The background restarter hasn't run since ${central(wd.at)}. Turn it off and on again in Settings › Quit and restart.`;
  if (rs && wait === "consent") return `Waiting on Claude Code's question "Continue this session as …?" in the ${one}'s window: answer it there. The restarter answers it only when both accounts are in one organization.`;
  if (rs && wait === "rc") return "Remote Control didn't turn on: the restarter typed /remote-control and restarts it with Remote Control next.";
  if (!wd || !wd.at) return `The ${one} watchdog has no record of a run. Is it loaded? (Settings › Robots)`;
  if (now - wd.at > WATCHDOG_LATE_MS) return `The ${one} watchdog hasn't run since ${central(wd.at)}. Is it loaded? (Settings › Robots)`;
  if (bg > 0) return `Background task running: ${who} restarts it once ${bg === 1 ? "the task ends" : `its ${bg} tasks end`}.`;
  if (logLine && !rs) return `Watchdog: ${logLine}`;
  if (rec && rec.status === "busy") return `Still busy: ${who} restarts ${a} only once it is idle.`;
  return `Waiting on ${who}: it restarts ${a} once it is idle with an empty prompt.`;
}

// ---------- usage per account (the user, 2026-11-05: the meters showed the old account's readings after a switch) ----------

// The plan usage that belongs to the live account: only status readings written by a process that started after the
// account went live (since, ms; 0 = no switch recorded, every reading counts), and written by that process (its ts at
// or after its startedAt: a resumed session keeps its status file, so the old process's last write is still there).
// statuses: [{ usage, ts, startedAt }]. → latestUsage's shape, or null.
function liveUsage(statuses, since = 0, now = Date.now()) {
  const mine = (statuses || []).filter((s) => s && (!since || ((s.startedAt || 0) >= since && (s.ts || 0) >= (s.startedAt || 0))));
  return latestUsage(mine, now);
}

// A reading kept for one account (store accountUsage[email]) → the meters' shape with windows past their reset read as
// "just reset" (latestUsage's rule), and `kept: true` so the page says it is that account's last reading.
function keptUsage(reading, now = Date.now()) {
  if (!reading || typeof reading !== "object") return null;
  const u = latestUsage([{ usage: { five_hour: reading.five_hour || null, seven_day: reading.seven_day || null }, ts: reading.ts || 0 }], now);
  return u ? { ...u, kept: true } : null;
}

// What the account screen shows for an account (its card's two meters): { session, week, ts }, each window
// { pct (rounded down), resetsAt (Unix s | null), reset (its window ended since the reading: 0%, "reset since") }, or
// null. A window past its reset reads as reset (latestUsage's rule).
function readingOf(reading, now = Date.now()) {
  const u = keptUsage(reading, now);
  if (!u) return null;
  const win = (w) => (w && typeof w.pct === "number" ? { pct: Math.floor(w.pct), resetsAt: w.justReset ? null : (w.resetsAt ?? null), reset: !!w.justReset } : null);
  const r = { session: win(u.five_hour), week: win(u.seven_day), ts: reading.ts || 0 };
  return r.session === null && r.week === null ? null : r;
}

// ---------- backfill: an account's reading from before the switch that moved it out of live ----------
// Readings per account (store accountUsage) began with that store; Control Room's own status files still hold older
// readings. For an account with no kept reading: the time it stopped being live is the newest logged switch FROM it,
// else (a switch from before the log) the store's accountSwitchedAt when there are exactly two accounts and it is the
// one not live. accountSwitchedAt is stamped when a switch ENDS, after the swap, so it is an upper bound: a reading
// between the swap and that stamp would be the new account's (the 2026-11-05 switch has none in that gap).
// → { before, after } (ms; readings with after <= ts < before), or null when nothing says when it left.
function leftLiveAt(email, { switches = [], switchedAt = 0, emails = [], live = null } = {}) {
  let before = 0;
  for (const e of switches || []) if (e && e.from === email && (e.at || 0) > before) before = e.at;
  if (!before && switchedAt && emails.length === 2 && emails.includes(email) && live && email !== live && !(switches || []).some((e) => e && e.from === email)) before = switchedAt;
  if (!before) return null;
  let after = 0; // the switch that made it live, when logged
  for (const e of switches || []) if (e && e.to === email && (e.at || 0) < before && (e.at || 0) > after) after = e.at;
  return { before, after };
}
// The newest status reading inside that span. statuses: [{ usage, ts }] (every status file) → { five_hour, seven_day, ts } | null.
function backfillReading(statuses, span) {
  if (!span) return null;
  let best = null;
  for (const s of statuses || []) {
    if (!s || !s.usage || !(s.usage.five_hour || s.usage.seven_day)) continue;
    const ts = s.ts || 0;
    if (ts < span.after || ts >= span.before) continue;
    if (!best || ts > best.ts) best = { five_hour: s.usage.five_hour || null, seven_day: s.usage.seven_day || null, ts };
  }
  return best;
}

// The switch log (store accountSwitches): newest last, at most 20. Each chat shows a note line at each one's time.
const MAX_SWITCHES = 20;
function addSwitch(list, ev) {
  return [...(Array.isArray(list) ? list : []), { at: ev.at, from: ev.from, to: ev.to }].slice(-MAX_SWITCHES);
}

// ---------- switch when the flush ends ----------

// An armed switch ({ n }: the flush it waits for) is due once that flush is done (every lane and the Integrator
// compacted), or once a later flush shows (it ended unseen). No view at all: not due (the view comes back with git).
function armDue(armed, view) {
  if (!armed || !view || typeof view.n !== "number") return false;
  return view.n > armed.n || (view.n === armed.n && view.phase === "done");
}

// ---------- switching while the live account is at its limit (the coordinator, 2026-11-05 5:05 PM CST) ----------
// Lanes stopped by the limit can't answer the note, so no lane is messaged: confirm, then swap. A lane paused by the
// limit or idle counts as ready; a lane that is genuinely busy still blocks, with its reason.
// s: { paused, status, needs, step, bg } (main's read of the lane) → { state: "paused" | "ready" | "busy", reason }.
function limitLane(s) {
  const x = s || {};
  if (x.paused) return { state: "paused", reason: "" };
  if (x.needs || x.status === "needs") return { state: "busy", reason: "Prompt open" };
  if (x.status === "working") return { state: "busy", reason: x.step ? `Working · ${x.step}` : "Working" };
  if (x.bg > 0) return { state: "busy", reason: "Background task running" };
  return { state: "ready", reason: "" };
}
// Due once every running lane the user did not skip is paused or ready (none at all: due too: nothing to wait for).
const limitSwapDue = (lanes) => (lanes || []).filter((l) => l.state !== "offline" && !l.skipped).every((l) => l.state === "paused" || l.state === "ready");
// "Cut off mid-task: A, Researcher." — the lanes the limit stopped, for the Integrator to wake after the switch.
const cutOffText = (shorts) => (shorts && shorts.length ? `Cut off mid-task: ${shorts.join(", ")}.` : "");

// The finished switch in one line.
// sched: the lanes' live session-only schedules at the swap (lib/schedules.js schedulesText), "" when none.
// cutOff: the lanes the plan limit had stopped, by short name.
function summaryText({ ok, to, lanes, restores = 0, warnings = [], sched = "", cutOff = [], w = null }) {
  const { one, many } = wordsOf(w), n = lanes.length, back = lanes.filter((l) => l.restarted && l.rc && l.account).length;
  const head = ok ? `Switched to ${shortEmail(to)}. ${back} of ${n} ${n === 1 ? one : many} back with Remote Control on.`
    : `Switched to ${shortEmail(to)}, but ${n - back} of ${n} ${n === 1 ? one : many} did not come back.`;
  const fix = restores ? ` The old account was written back ${restores} time${restores === 1 ? "" : "s"} and put right.` : "";
  const cut = cutOffText(cutOff);
  return head + (cut ? " " + cut : "") + (sched ? " " + sched : "") + fix + (warnings.length ? " " + warnings.join(" ") : "");
}

module.exports = { alreadyReady, READY_KEEP_MS, wordsOf, replyHead, autoSwapDue, liveUsage, keptUsage, readingOf, leftLiveAt, backfillReading, addSwitch, MAX_SWITCHES, armDue, SWITCH_NOTE, switchNote, isReadyToSwitch, LIVE_SERVICE, serviceFor, copyService, shortEmail, emailOf, oauthOf, withOauth,
  swapOauth, blobOk, blobExpires, blobSignInEnds, fingerprint, guardCall, laneAnswer,
  suggestion, recordFor, laneProgress, notBackWhy, summaryText, central, limitLane, limitSwapDue };
