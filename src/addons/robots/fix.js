"use strict";
// "Have X fix it" (SPEC "Robots"), the pure half: one fix per robot, from the user's click to an answer, so the button's
// "X is fixing…" can never go stale. Main (src/main/robots.js) keeps the records in the store (`robotFixes`, keyed by
// robot id; each carries its lane and the sent message's time), sends through the composer without opening the chat,
// and calls step() on every refresh with what it sees. Nothing here touches a file, a pane or the clock.
//
// phase: "sending" (the send is on its way) · "held" (refused for now: a prompt open or text in its box; main retries
// when the lane is free) · "sent" (typed, not yet seen in the lane's chat) · "working" (the lane took it) · "done"
// (outcome: ran | idle | lost | timeout | refused). Every phase but done ends within TIMEOUT_MS.

const MIN = 60000, HOUR = 60 * MIN;
const TIMEOUT_MS = 2 * HOUR;   // The user 2026-11-05 10:10 PM CST: "No word from C" after 2 hours
const LOST_MS = 3 * MIN;       // typed, never seen in its chat, and the lane idle this long: it never arrived
const RETRY_MS = 20000;        // a held message is tried again at most this often
const KEEP_MS = 12 * HOUR;     // a finished fix's words stay on the row this long (or until a new fix)
const SLACK_MS = 5000;         // hook and transcript times vs main's clock
const BUSY = new Set(["working", "needs"]);

// Refusals that mean "not now" (held, sent when free), not "never": a prompt open, or the user's own text in its box.
const HOLD_RE = /^(Waiting on your answer to a prompt|A prompt or menu is open|Its input box already has text|Not sent: a prompt opened|Not sent: its input box changed)/;
const holdable = (error) => HOLD_RE.test(String(error || ""));

// The user's click. robot: the panel row ({ id, lastRun }); lane: the owner key ("C", "Integrator").
function begin(robot, lane, now) {
  return { robot: robot.id, lane, startedAt: now, msgAt: null, phase: "sending", baseRun: robot.lastRun || null,
    deliveredAt: null, triedAt: now, why: null, outcome: null, doneAt: null };
}

const done = (fix, outcome, now) => ({ ...fix, phase: "done", outcome, doneAt: now });
const active = (fix) => !!fix && fix.phase !== "done";

// The composer's answer to a send (or a held retry): { ok } or { ok: false, error }.
function sent(fix, r, now) {
  if (!active(fix)) return fix;
  if (r && r.ok) return { ...fix, phase: "sent", msgAt: now, why: null };
  const error = String((r && r.error) || "Not sent.");
  if (holdable(error)) return { ...fix, phase: "held", why: error, triedAt: now };
  return done(fix, { kind: "refused", error }, now);
}

// A held fix may be tried again: not while its lane waits on a prompt, and not more often than RETRY_MS.
function retryDue(fix, lane, now) {
  return !!fix && fix.phase === "held" && !!lane && lane.status !== "needs" && now - (fix.triedAt || 0) >= RETRY_MS;
}

// The app started again with this fix stored. A send cut off mid-way may or may not have arrived: it is treated as
// sent at the click, so the chat decides (seen → working; never seen → lost). A held fix keeps waiting.
function restore(fix) {
  if (!fix || typeof fix !== "object" || typeof fix.robot !== "string" || !fix.lane || !Number.isFinite(fix.startedAt)) return null;
  return fix.phase === "sending" ? { ...fix, phase: "sent", msgAt: fix.startedAt } : fix;
}

// Its message in the lane's chat: a user item (a queued one counts) at or after the send whose text starts as ours.
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
function seenIn(items, text, after) {
  const want = norm(text).slice(0, 120);
  if (!want || !Number.isFinite(after)) return false;
  return (items || []).some((it) => it && it.kind === "user" && Number.isFinite(it.ts) && it.ts >= after - SLACK_MS && norm(it.text).startsWith(want));
}

// One look. obs: { lane: { status, since } | null (not running), seen: its message is in the chat, robot: { health,
// lastRun, exit } | null }. First match wins: the robot ran again (its result) · two hours passed · the lane's turn.
function step(fix, obs, now) {
  if (!active(fix)) return fix;
  const o = obs || {}, r = o.robot, lane = o.lane;
  if (r && r.health !== "running" && Number.isFinite(r.lastRun) && r.lastRun > fix.startedAt && r.lastRun > (fix.baseRun || 0))
    return done(fix, { kind: "ran", ok: r.health !== "failed" && r.health !== "notloaded", exit: Number.isFinite(r.exit) ? r.exit : null, at: r.lastRun }, now);
  if (now - fix.startedAt >= TIMEOUT_MS) return done(fix, { kind: "timeout" }, now);
  if (fix.phase === "sending" || fix.phase === "held") return fix;
  const idleSince = lane && !BUSY.has(lane.status) && Number.isFinite(lane.since) ? lane.since : null;
  if (fix.phase === "sent") {
    const took = o.seen || (lane && BUSY.has(lane.status) && Number.isFinite(lane.since) && lane.since >= fix.msgAt - SLACK_MS);
    if (took) {
      // Seen only after its turn already ended (a short turn between two looks): finished.
      if (idleSince !== null && idleSince > fix.msgAt) return done({ ...fix, deliveredAt: fix.msgAt }, { kind: "idle", at: idleSince }, now);
      return { ...fix, phase: "working", deliveredAt: now };
    }
    // Never seen: a lane that is idle (or gone) for LOST_MS after the send never got it. A busy one may still queue it.
    if ((!lane || idleSince !== null) && now - fix.msgAt >= LOST_MS) return done(fix, { kind: "lost" }, now);
    return fix;
  }
  // working: the turn that took it ended and the lane is idle.
  if (idleSince !== null && idleSince > fix.msgAt) return done(fix, { kind: "idle", at: idleSince }, now);
  return fix;
}

// A fix its lane finished, on a robot still Failed or Stale that has not run since the lane finished: the robot leaves
// "Needs a look" (and the sidebar, the counts, the gear's dot) until its next run judges the fix (the user 12:06 AM
// CST 2026-11-27: "a fixed robot should disappear off the list so it doesn't draw attention"). launchd keeps the old
// exit code until that run; a run that fails again brings it back. robot: the read's row (launchd's verdict).
const WAIT_MAX = 32 * 24 * HOUR; // a monthly robot's next run, at most
function awaiting(fix, robot) {
  const o = fix && fix.outcome;
  return !!fix && fix.phase === "done" && !!o && o.kind === "idle" && Number.isFinite(o.at) && !!robot
    && (robot.health === "failed" || robot.health === "stale") && !(Number.isFinite(robot.lastRun) && robot.lastRun > o.at);
}
// The row while it waits: neutral, in "Waiting on next run". who: the lane's label; when(ms): Central time words.
function waitingRow(fix, robot, who, when) {
  const at = when ? when(fix.outcome.at) : "";
  return { health: "waiting", note: `Fixed by ${who} ${at} · waits for next run`,
    why: `${who} finished a fix ${at}. Its next run (${robot.schedule || "as scheduled"}) shows whether it worked; a failure puts it back under Needs a look.` };
}

// A finished fix stays shown KEEP_MS; one its robot is still waiting on stays until that run (WAIT_MAX at most).
function expired(fix, now, robot) {
  if (!fix || fix.phase !== "done") return false;
  const age = now - (fix.doneAt || 0);
  if (age >= WAIT_MAX) return true;
  return age >= KEEP_MS && !awaiting(fix, robot);
}

// The row's words. who: the lane's short label ("C"); when(ms): Central time words. → { busy (the button stays
// "fixing", disabled), text, tone ("" | "ok" | "bad"), open (offer "Open chat") }.
function view(fix, who, when) {
  if (!fix) return null;
  const at = (ms) => (when ? when(ms) : "");
  switch (fix.phase) {
    case "sending": return { busy: true, text: `Sending to ${who}…`, tone: "", open: false };
    case "held": return { busy: true, text: `${who} is busy: sent when free`, tone: "", open: true };
    case "sent": case "working": return { busy: true, text: `${who} is fixing…`, tone: "", open: true };
  }
  const o = fix.outcome || {};
  if (o.kind === "ran") return { busy: false, text: o.ok ? `Ran again ${at(o.at)}: OK` : `Ran again ${at(o.at)}: failed${o.exit > 0 ? ` (code ${o.exit})` : ""}`,
    tone: o.ok ? "ok" : "bad", open: !o.ok };
  if (o.kind === "idle") return { busy: false, text: `${who} finished ${at(o.at)}`, tone: "", open: true };
  if (o.kind === "lost") return { busy: false, text: `Never reached ${who}`, tone: "bad", open: true };
  if (o.kind === "timeout") return { busy: false, text: `No word from ${who}`, tone: "bad", open: true };
  return { busy: false, text: `Not sent: ${String(o.error || "").replace(/^Not sent: /, "")}`, tone: "bad", open: true };
}

module.exports = { begin, active, sent, retryDue, restore, seenIn, step, awaiting, waitingRow, expired, view, WAIT_MAX, TIMEOUT_MS, LOST_MS, RETRY_MS, KEEP_MS };
