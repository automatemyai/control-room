"use strict";
// Agent state machine. Driven only by Claude Code's own hook signals (see SPEC "States"), never by
// what an agent writes. Pure functions: every call returns a new record, or the same one when ignored.

const NEEDS_NOTIFICATIONS = { permission_prompt: "permission", elicitation_dialog: "question" };

function initialRecord() {
  return {
    status: "read",       // working | unread | peer | needs | compacted | read
    fromPeer: false,      // the current/last turn was started by another agent
    peerFrom: null,       // that agent's key when known (ev.peer_key), kept through the peer status
    unseen: false,        // a turn the user started finished and the user has not looked since
    seen: false,          // The user has looked since the current status was set: its new-for-you marks are gone, its words stay
    peerAsk: false,       // a peer turn's final reply asked the user ("For you", applyPeerAsk); kept until the user looks
    needsKind: null,      // permission | question, while status is needs
    needsAgent: null,     // subagent id that raised needs-you (null = the main thread)
    ask: null,            // AskUserQuestion tool_input (questions + options) while that question is open
    since: null,          // ms epoch of the last status change
    sessionId: null,
    transcriptPath: null,
    lastPrompt: null,     // head of the user's latest prompt (peer prompts never land here)
    lastPromptAt: null,   // ms of that prompt (the row's preview: the user's words or the newer reply)
    lastTool: null,       // summary of the latest tool call in the current turn
    waitingOn: {},        // peer key -> ms when this agent first messaged it without an answer since
    compactedAt: null,    // ms of a finished compact that is still the last thing it did (cleared by prompt/Stop)
    flushBack: null,      // { n, woke, wokeAt } once its part in flush n ended (markFlushBack); ended by the user's send (clearFlushBack)
                          // or by later real activity after the wake: a peer turn, or a reply that asks the user
    needsTool: null,      // the tool a PermissionRequest named, while that dialog is the open needs-you
    compacting: null,     // { at, trigger } from PreCompact until PostCompact / SessionStart compact (applyHookSignal)
    compactEndAt: null,   // ms of the last compact end the hooks saw (a late PreCompact older than it is ignored)
    ended: null,          // { at, reason } from SessionEnd until a SessionStart (laneRunning)
    failure: null,        // { at, type } from StopFailure until the next prompt or turn end
    lastStop: null,       // the newest own-session Stop: { at, sessionId, signoff?, hookActive?, bgTasks?, bgIds?, bgNames?, crons? } (keys only when the
                          // hook wrote them: an older hook has no signoff; lib/turns.js stopSignoff, bgtasks.js, schedules.js)
    hookCompactedAt: null, // ms of the last PostCompact / SessionStart compact (the "Compacted" mark; flush compactedAfter)
    lastStart: null,      // { at, source, sessionId, fresh } of the last SessionStart startup / resume (the switch's restart watch)
    clearStart: null,     // { at, sessionId } of the last SessionStart clear (sessions.js trustedStatus)
  };
}

const IDLE_NOTICE = "[Cross-session idle notice]";
const NONE = Object.freeze({});

function toMs(ts) {
  const n = typeof ts === "number" ? ts : Date.parse(ts);
  return Number.isFinite(n) ? n : Date.now();
}

// The subtitle shows the user's latest words: a paste reads "Pasted text"; injected wrappers keep the last one.
function subtitleFrom(head, prevText) {
  if (typeof head !== "string" || !head.trim()) return prevText;
  const t = head.trimStart();
  if (t.startsWith("<pasted_content")) return "Pasted text";
  if (/^<[a-z][a-z_-]*[\s>]/i.test(t)) return prevText; // task-notification, system-reminder, command wrappers…
  return head;
}

// Waiting-on bookkeeping, kept apart from the status ordering guard: a late SendMessage record still counts.
// ev.target_key (SendMessage target), ev.peer_key (sender of a peer prompt) and ev.idle_key (the peer an idle notice
// names) are resolved by the caller. The rule (ruled 2026-11-05 5:18 PM CST: the Researcher's row kept "Waiting on C"
// with C idle since 5:11): a wait on X exists only while the latest send to X asked for an answer (notify_when_idle)
// and nothing from X came since. A message or an idle notice from X ends it; so does a later send to X that asks for
// no answer.
// lead: the lead agent's key (the integrator add-on), else null.
function nextWaiting(prev, ev, at, selfKey, lead = null) {
  const w = prev.waitingOn || NONE;
  const drop = (k) => { const { [k]: _done, ...rest } = w; return rest; };
  if (ev.event === "PostToolUse" && ev.tool_name === "SendMessage" && ev.target_key && ev.target_key !== selfKey) {
    if (ev.send_wants_reply === true) {
      if (w[ev.target_key] && w[ev.target_key] <= at) return w; // still the first unanswered ask
      return { ...w, [ev.target_key]: at };
    }
    return w[ev.target_key] && w[ev.target_key] <= at ? drop(ev.target_key) : w; // a one-way send: no longer waiting
  }
  const from = ev.event === "UserPromptSubmit" ? (ev.from_peer && ev.peer_key) || ev.idle_key || null : null;
  if (from && w[from] && w[from] <= at) return drop(from);
  // The lead answers "compact me" by typing the wake line into the pane, which arrives as a typed prompt.
  if (lead && ev.event === "UserPromptSubmit" && !ev.from_peer && w[lead] && w[lead] <= at) return drop(lead);
  return w;
}

// ---------- the listening hooks (cr-hook.mjs since 2026-11-05; SPEC "Hook signals") ----------
// Shapes measured on the real log (2026-11-05 7:27-9:36 PM CST, 2.1.285): PreCompact / PostCompact extra.trigger
// "manual" (the docs say `reason`: both read), then SessionStart extra.source "compact"; SessionEnd extra.reason;
// StopFailure extra.error (the docs say error_type: both read) + plan_limit; PermissionRequest tool_name. A manual /compact sends no UserPromptSubmit and no Stop.

const COMPACTING_MS = 30 * 60 * 1000; // as addons/flush/lib.js: a compact with no end after this long is not compacting
// A StopFailure of these is the plan's limit: the lane pauses (hookLimit) and the reset time still comes from the
// transcript's limit row (lib/limits.js), never from the hook.
const LIMIT_ERRORS = new Set(["rate_limit", "billing_error"]);
// A per-minute 429 is also "rate_limit" (measured 2026-11-05, mock API): the hook's plan_limit yes/no, read from the
// notice text, tells them apart. Unknown (an older hook) counts as the limit, as before.
const isLimitFailure = (f) => LIMIT_ERRORS.has(f.type) && !(f.type === "rate_limit" && f.plan === false);
const FAILURE_WORDS = { authentication_failed: "sign-in failed", overloaded: "Claude overloaded", server_error: "server error",
  max_output_tokens: "reply too long", invalid_request: "bad request", rate_limit: "rate limited (not your plan limit)" };
const extraOf = (ev) => (ev.extra && typeof ev.extra === "object" ? ev.extra : NONE);
const hookWord = (v) => (typeof v === "string" && v ? v : null);

// Is this lifecycle event the lane's own session? A `claude -p` run from a lane's shell inherits its TMUX_PANE, so its
// SessionStart / SessionEnd / failures resolve to the lane by pane: only the lane's known session counts (the record's,
// or ctx.laneSessionId from ~/.claude/sessions), and a SessionStart from a new one only once the lane's session ended.
function ownSession(prev, ev, ctx) {
  const sid = ev.session_id || null;
  if (!sid || !prev.sessionId || sid === prev.sessionId || sid === ctx.laneSessionId) return true;
  return ev.event === "SessionStart" && !!prev.ended;
}
// The lane's own session just ended (a /clear: SessionStart of the new one 70 ms after SessionEnd, measured 2026-11-07
// 03:51Z, before the session file is read again): a SessionStart within seconds of it is the lane's. Later, the session
// file has caught up; a stranger's start then stays foreign even on an offline lane.
const CLEAR_START_MS = 5 * 1000;
const foreignSession = (prev, ev, ctx) => !!ev.session_id && !!ctx.laneSessionId && ev.session_id !== ctx.laneSessionId && ev.session_id !== prev.sessionId
  && !(ev.event === "SessionStart" && prev.ended && Math.abs(toMs(ev.ts) - prev.ended.at) <= CLEAR_START_MS);

// A session the record does not hold, while ~/.claude/sessions names none for the lane (an offline lane, or a start the
// 2 s tmux poll has not read yet): "hold" it until the session file confirms it or ADOPT_HOLD_MS pass; then "apply" only
// if the lane's pane runs claude (no session file to judge by: the old rule), else "drop" (a claude in another tmux
// server's %0 took an offline lane's record this way). Once the lane's session is known, foreignSession decides.
const ADOPT_HOLD_MS = 15 * 1000;
function adoptVerdict(prev, ev, ctx, now) {
  const sid = ev && ev.session_id;
  if (!sid || (prev && sid === prev.sessionId) || ctx.laneSessionId) return "apply";
  if (now - toMs(ev.ts) < ADOPT_HOLD_MS) return "hold";
  return ctx.laneRunning ? "apply" : "drop";
}

// ~/.claude/sessions names the lane's session and the record holds another one's end or failure: a stranger's (adopted
// before foreignSession) or a session the lane has since left, so neither shows.
function applyLaneSession(rec, laneSessionId) {
  if (!rec || !laneSessionId || !rec.sessionId || rec.sessionId === laneSessionId || (!rec.ended && !rec.failure)) return rec;
  return { ...rec, ended: null, failure: null };
}

// The lifecycle events that never change the status itself: compacting, session end and start. → a new record, or
// null when ev is not one of them. Their own order guards replace applyEvent's `since` guard.
function applyHookSignal(prev, ev, at, ctx) {
  const x = extraOf(ev), main = !ev.agent_id;
  const endCompact = (r) => (r.compacting && r.compacting.at <= at ? { ...r, compacting: null, compactEndAt: Math.max(r.compactEndAt || 0, at) } : r);
  switch (ev.event) {
    case "PreCompact": {
      if (!main || !ownSession(prev, ev, ctx) || (prev.compactEndAt && at <= prev.compactEndAt) || (prev.compacting && prev.compacting.at >= at)) return prev;
      return { ...prev, compacting: { at, trigger: hookWord(x.trigger) || hookWord(x.reason) } };
    }
    case "PostCompact": return main && ownSession(prev, ev, ctx) ? hookCompacted(endCompact(prev), at, ctx) : prev;
    case "SessionEnd": {
      if (!ownSession(prev, ev, ctx) || (prev.ended && prev.ended.at >= at)) return prev;
      return { ...endCompact(prev), ended: { at, reason: hookWord(x.reason) } };
    }
    case "SessionStart": {
      if (!ownSession(prev, ev, ctx)) return prev;
      if (x.source === "compact") return hookCompacted(endCompact(prev), at, ctx);
      if (prev.ended && prev.ended.at > at) return prev;
      // startup / resume: the lane's process (re)started. fresh = a new session id, or the same one after its SessionEnd
      // (the watchdog resumes the same UUID): the account switch's restart watch reads it (lib/account.js laneProgress).
      const begun = x.source === "startup" || x.source === "resume"
        ? { lastStart: { at, source: x.source, sessionId: ev.session_id || null, fresh: !!ev.session_id && (ev.session_id !== prev.sessionId || !!prev.ended) } } : null;
      if (begun) prev = { ...prev, ...begun };
      if (x.source === "clear") prev = { ...prev, clearStart: { at, sessionId: ev.session_id || null } };
      // startup / resume / clear (any other source too): a fresh session, so no turn, dialog or compact is running.
      const stale = (prev.status === "working" || prev.status === "needs") && at >= (prev.since || 0);
      const sid = ev.session_id || prev.sessionId, tp = ev.transcript_path || prev.transcriptPath;
      if (!stale && !prev.ended && !prev.failure && !(prev.compacting && prev.compacting.at <= at) && sid === prev.sessionId && tp === prev.transcriptPath) return prev;
      let r = { ...endCompact(prev), ended: null, failure: null, sessionId: sid, transcriptPath: tp };
      if (stale) r = { ...r, status: "read", needsKind: null, needsAgent: null, ask: null, lastTool: null, since: at, seen: false };
      // A new session id (a /clear, a fresh start): the chat shown is the new, empty one, so the old session's finished
      // turn and prompt have nothing to point at (ruled 2026-11-06 8:30 PM CST: the fixer /clears itself and read
      // "did something" over an empty chat).
      if (ev.session_id && prev.sessionId && ev.session_id !== prev.sessionId) {
        r = { ...r, unseen: false, peerAsk: false, lastPrompt: null, lastPromptAt: null };
        if (r.status === "unread" || r.status === "peer") r = { ...r, status: "read", since: Math.max(r.since || 0, at) };
      }
      return r;
    }
    default: return null;
  }
}

// A turn the user stopped (Esc, the Stop button) sends no Stop hook, so the record would read "working" until the lane's
// next turn ended (ruled 2026-11-13 3:21 PM CST: lane E read "thinking for 4m" while idle at its prompt, and Stop did
// nothing because nothing was running). Claude Code's own session record decides: it says "idle", it said so after
// this turn began, and it has held for IDLE_SETTLE_MS (a Stop hook still on its way wins: `since` stays the turn's
// start, so that Stop applies as usual and marks the turn unread). info: sessionsByKey's row for the lane.
const IDLE_SETTLE_MS = 5000;
function applyIdleSession(rec, info, now = Date.now()) {
  if (!rec || rec.status !== "working" || !info || info.status !== "idle") return rec;
  if (rec.sessionId && info.sessionId && rec.sessionId !== info.sessionId) return rec;
  const at = info.statusAt;
  if (!Number.isFinite(at) || at <= (rec.since || 0) || now - at < IDLE_SETTLE_MS) return rec;
  if (rec.compacting && rec.compacting.at >= (rec.since || 0)) return rec; // a compact inside the turn: its own events end it
  return applyStopped(rec, at);
}
// The Stop button saw its own Esc end the turn (composer.js interrupt → true): "working" ends at once, with no settle
// wait (ruled 2026-11-13 3:27 PM CST: the button stayed a Stop for seconds after the turn had stopped). `since`
// stays the turn's start, as above.
function applyStopped(rec, at = Date.now()) {
  if (!rec || rec.status !== "working") return rec;
  return { ...rec, status: "read", needsKind: null, needsAgent: null, ask: null, lastTool: null, stoppedAt: at };
}

// One Stop line → lastStop: only the keys the hook wrote (an older hook writes no signoff: the transcript decides then).
const SIGNOFFS = new Set(["compact", "clear", "switch", "not_ready"]);
function stopOf(ev, at) {
  const s = { at, sessionId: ev.session_id || null };
  if (Object.prototype.hasOwnProperty.call(ev, "signoff")) s.signoff = SIGNOFFS.has(ev.signoff) ? ev.signoff : null;
  if (typeof ev.hook_active === "boolean") s.hookActive = ev.hook_active;
  if (Number.isInteger(ev.bg_tasks) && ev.bg_tasks >= 0) s.bgTasks = ev.bg_tasks;
  if (Array.isArray(ev.bg_list)) {
    const idOf = (t) => t && (t.id || t.task_id || t.taskId || t.shell_id);
    s.bgIds = ev.bg_list.map(idOf).filter((id) => typeof id === "string").slice(0, 10);
    // Each id's description (the hook's, 12-07): the bar names a task only the Stop knows (bgtasks.js withCount).
    const names = {};
    for (const t of ev.bg_list) if (typeof idOf(t) === "string" && typeof t.description === "string" && t.description) names[idOf(t)] = t.description.slice(0, 80);
    if (Object.keys(names).length) s.bgNames = names;
  }
  if (Number.isInteger(ev.crons) && ev.crons >= 0) s.crons = ev.crons;
  return s;
}

// PostCompact or SessionStart source=compact (both fire for one compact, seconds apart; 16 of 16 manual compacts
// measured): the compact is done, so "Compacted" at once (applyCompacted's effect) and hookCompactedAt for the flush
// (addons/flush/lib.js compactedAfter). The transcript's boundary stays the fallback; after this it is a no-op (applyCompacted).
const COMPACT_PAIR_MS = 60 * 1000;
function hookCompacted(r, at, ctx) {
  if (r.hookCompactedAt && Math.abs(at - r.hookCompactedAt) < COMPACT_PAIR_MS) return r; // the pair's second event
  const marked = { ...r, hookCompactedAt: at };
  return applyCompacted(marked, at, { focused: !!ctx.focused, hook: true });
}

// ctx.focused: this agent's chat is the focused pane AND the app window has focus. ctx.key: this agent's key.
// ctx.laneSessionId: the session ~/.claude/sessions names for the lane's process (ownSession). ctx.lead: the lead agent's key.
function applyEvent(rec, ev, ctx = {}) {
  if (!ev || typeof ev !== "object") return rec;
  let prev = rec || initialRecord();
  // Another process that shares the lane's pane id: a claude in another tmux server's %0 (2026-11-06 2:27 PM CST: a
  // test claude's prompt adopted its session into A's record, then its StopFailure read "Stopped: server error" on an
  // idle A), or a `claude -p` prompt from the lane's shell. Once ~/.claude/sessions names the lane's session, an event
  // from neither that session nor the record's is not the lane's.
  if (foreignSession(prev, ev, ctx)) return rec;
  const at = toMs(ev.ts);
  // A new session (restart, /clear) starts with no open asks.
  if (ev.session_id && prev.sessionId && ev.session_id !== prev.sessionId && Object.keys(prev.waitingOn || {}).length) {
    prev = { ...prev, waitingOn: {} };
  }
  const waitingOn = nextWaiting(prev, ev, at, ctx.key, ctx.lead || null);
  if (waitingOn !== (prev.waitingOn || NONE)) prev = { ...prev, waitingOn };
  const signal = applyHookSignal(prev, ev, at, ctx);
  if (signal) return signal === rec ? rec : signal;
  // The lane's own turn moving on (a tool, a prompt, a turn end) is past any compact that started before it: PostCompact
  // does not fire when a compact fails, so this ends Compacting… too.
  if (prev.compacting && !ev.agent_id && prev.compacting.at < at && /^(PostToolUse|PostToolUseFailure|Stop|UserPromptSubmit|StopFailure)$/.test(ev.event)) {
    prev = { ...prev, compacting: null, compactEndAt: Math.max(prev.compactEndAt || 0, at) };
  }
  // The newest own-session Stop, kept whatever its order (the sign-off checks, the flush, bg tasks and crons read it).
  if (ev.event === "Stop" && !ev.agent_id && ownSession(prev, ev, ctx) && !(prev.lastStop && prev.lastStop.at >= at)) prev = { ...prev, lastStop: stopOf(ev, at) };
  // Hooks run async, so two events of one short turn can land in the log out of order.
  // An event older than the current state cannot change the status.
  if (prev.since && at < prev.since) return prev === rec ? rec : prev;
  let next = null;

  switch (ev.event) {
    case "UserPromptSubmit": {
      const head = typeof ev.prompt_head === "string" ? ev.prompt_head : "";
      const fromPeer = !!ev.from_peer || head.trimStart().startsWith(IDLE_NOTICE);
      const mine = fromPeer ? null : subtitleFrom(ev.prompt_head, null);
      next = { ...prev, status: "working", fromPeer, peerFrom: fromPeer ? ev.peer_key || null : null, needsKind: null, needsAgent: null, ask: null, since: at, lastTool: null, compactedAt: null, failure: null,
        // turnAt: when this stretch of work began, for the row's ticking time (2026-11-05: timed from the live step, it
        // restarted at every step and never passed a few seconds). A prompt typed while it works continues the stretch.
        turnAt: prev.status === "working" && Number.isFinite(prev.turnAt) ? prev.turnAt : at,
        lastPrompt: mine ?? prev.lastPrompt, lastPromptAt: mine == null ? prev.lastPromptAt ?? null : at };
      break;
    }
    case "Stop": {
      // A replayed Stop (the events offset lagged the saved records): the same moment again, already finished.
      if (at === prev.since && prev.status !== "working" && prev.status !== "needs") return prev === rec ? rec : prev;
      const base = { ...prev, needsKind: null, needsAgent: null, ask: null, since: at, compactedAt: null, failure: null };
      const fb = prev.flushBack;
      // A peer turn finishing must not hide an earlier unread answer to the user. After the wake it is real activity:
      // "Back from flush" ends for good (ruled 2026-11-05); before the wake the mark waits for the lane's own wake.
      if (prev.fromPeer) next = { ...base, status: prev.unseen ? "unread" : "peer", flushBack: fb && fb.woke ? null : fb };
      // After its flush, until the user sends it something: its own turns (the wake, re-reading, prep) end "Back from flush",
      // never unread for finishing a flush (an earlier unread answer stays unread). wokeAt: the wake's end.
      else if (fb) next = { ...base, status: prev.unseen ? "unread" : "read", flushBack: fb.woke ? fb : { ...fb, woke: true, wokeAt: at } };
      // "Ready to switch." answers the account switch's own note, nothing of the user's: the row keeps the read or unread
      // it had before (field report 2026-12-15: every unmuted row turned unread at a switch). "Not ready:" is an answer.
      else if (ev.signoff === "switch" && !ev.agent_id) next = { ...base, status: prev.unseen ? "unread" : "read" };
      else next = { ...base, status: "unread", unseen: true };
      break;
    }
    case "Notification": {
      let kind = NEEDS_NOTIFICATIONS[ev.notification_type];
      // Claude Code also sends permission_prompt ~6s after an AskUserQuestion dialog opens: still a question.
      if (kind === "permission" && prev.status === "needs" && prev.needsKind === "question" && prev.ask) kind = "question";
      // The same dialog a PermissionRequest already raised (measured: it comes ~6 s first): keeps its start and tool.
      if (kind === "permission" && prev.status === "needs" && prev.needsKind === "permission" && prev.needsTool && (ev.agent_id ?? null) === (prev.needsAgent ?? null)) break;
      if (kind) next = { ...prev, status: "needs", needsKind: kind, needsAgent: ev.agent_id ?? null, needsTool: null, since: at };
      break; // idle_prompt and anything unknown: ignored
    }
    case "PermissionRequest": {
      // Fires as a permission dialog shows (not for auto-approved tools, nor in auto mode; not for questions, plan
      // approval or MCP elicitation): the earlier trigger beside Notification permission_prompt and the screen parse.
      // Clearing stays with them (PostToolUse on its thread, a prompt, Stop, the screen's input box).
      if (!ownSession(prev, ev, ctx)) break;
      if (prev.status === "needs" && prev.needsKind === "question" && prev.ask) break; // a question's dialog stays a question
      next = { ...prev, status: "needs", needsKind: "permission", needsAgent: ev.agent_id ?? null, needsTool: hookWord(ev.tool_name), since: at };
      break;
    }
    case "StopFailure": {
      // An API error ended the turn (it sends this instead of Stop): working ends at once. Its sub-agents' failures are
      // theirs. The limit errors pause the lane (hookLimit); any other reads "Stopped: …" until the next prompt.
      if (ev.agent_id || !ownSession(prev, ev, ctx)) break;
      const done = prev.status === "working" || prev.status === "needs";
      next = { ...prev, status: done ? "read" : prev.status, needsKind: null, needsAgent: null, ask: null, lastTool: null, since: at,
        failure: { at, type: hookWord(extraOf(ev).error ?? extraOf(ev).error_type), plan: typeof ev.plan_limit === "boolean" ? ev.plan_limit : null,
          ...(ev.too_old === true || (typeof ev.too_old === "string" && /^\d+\.\d+\.\d+$/.test(ev.too_old)) ? { tooOld: ev.too_old } : {}) } };
      break;
    }
    case "PreToolUse": {
      if (ev.tool_name === "AskUserQuestion") {
        const ask = ev.tool_input && typeof ev.tool_input === "object" ? ev.tool_input : null;
        next = { ...prev, status: "needs", needsKind: "question", needsAgent: ev.agent_id ?? null, needsTool: null, ask, since: at };
      }
      break;
    }
    case "PostToolUse":
    case "PostToolUseFailure": { // a failed tool sends only PostToolUseFailure (measured 2.1.285)
      // A tool finished, so the prompt that held it was answered. Only the thread that raised needs-you
      // clears it: a background subagent's tool finishing says nothing about the main thread's prompt.
      if (prev.status === "needs" && (ev.agent_id ?? null) === (prev.needsAgent ?? null)) {
        next = { ...prev, status: "working", needsKind: null, needsAgent: null, ask: null, since: at };
      }
      break;
    }
    default:
      break;
  }
  if (!next) return prev === rec ? rec : prev;
  next.seen = false; // a new status: its marks show until the user looks
  // A turn that ends in the chat the user is looking at (lookingAt) is seen as it ends.
  if (ev.event === "Stop" && ctx.focused) next = markRead(next);
  if (ev.session_id) next.sessionId = ev.session_id;
  if (ev.transcript_path) next.transcriptPath = ev.transcript_path;
  return next;
}

// The transcript's "Compacted" note (compact_boundary) at ms `at`. Counts only when not mid-turn and not older
// than the last prompt/stop (since), so a replayed old boundary does nothing; the same one again is a no-op.
// ctx.focused: the user is looking at this chat as it compacts (lookingAt), so it is seen.
function applyCompacted(rec, at, ctx = {}) {
  const r = rec || initialRecord();
  if (!Number.isFinite(at) || r.compactedAt === at || r.status === "working" || r.status === "needs") return rec;
  // The hooks already marked this compact (hookCompacted): the boundary of the same compact changes nothing.
  if (!ctx.hook && r.hookCompactedAt && Math.abs(at - r.hookCompactedAt) < COMPACT_PAIR_MS) return rec;
  if (r.since && at < r.since) return rec;
  return { ...r, status: "compacted", compactedAt: at, since: at, seen: !!ctx.focused };
}

// A "For you" line in a reply: a heading, a bold line, or a line starting with it (case-insensitive).
const FOR_YOU = /^[ \t]*(?:>[ \t]*)?(?:#{1,6}[ \t]+)?(?:\*\*|__|\*|_)?[ \t]*for you\b/im;
const asksUser = (text) => typeof text === "string" && FOR_YOU.test(text);

// The current turn's final reply text, from parsed transcript items; null when the turn has no reply yet.
function finalReply(items) {
  for (let i = (items || []).length - 1; i >= 0; i--) {
    const it = items[i];
    if (!it) continue;
    if (it.kind === "assistant") return it.text;
    if (it.kind === "user" || (it.kind === "note" && it.peer)) return null; // the turn's start
  }
  return null;
}

// A reply that asks the user something ("For you" line in the turn's final reply) turns unread:
// - a peer turn (status peer, or unread from an earlier answer): "Asks you" (peerAsk);
// - the lane's own turn after its post-flush wake (Back from flush, read): "Finished", and Back from flush ends.
// Never once the user has seen the turn (seen): a transcript replay after a restart cannot re-mark what the user read.
function applyPeerAsk(rec, items) {
  if (!rec || rec.seen || (rec.status === "unread" && rec.peerAsk)) return rec;
  const fb = rec.flushBack;
  const peerTurn = rec.fromPeer && (rec.status === "peer" || rec.status === "unread");
  const afterWake = !rec.fromPeer && rec.status === "read" && !!fb && fb.woke && !!fb.wokeAt && (rec.since || 0) > fb.wokeAt;
  if ((!peerTurn && !afterWake) || !asksUser(finalReply(items))) return rec;
  return { ...rec, status: "unread", unseen: true, peerAsk: peerTurn, flushBack: fb && fb.woke ? null : fb };
}

// The user's own message landed mid-turn in a turn a peer started (a transcript "user" item newer than the turn's start): from
// here the turn is the user's, so the row says the normal working status and its end reads Finished, not Helped.
function applyHisMessage(rec, at) {
  if (!rec || rec.status !== "working" || !rec.fromPeer || !Number.isFinite(at) || at <= (rec.since || 0)) return rec;
  return { ...rec, fromPeer: false, peerFrom: null };
}

// A wait on X also ends once X's own record shows a finished turn after the ask (ruled 2026-11-05 5:49 PM CST: the
// Researcher kept "Waiting on C" after a relaunch; the idle notice is not always seen, and a wait stored before the
// rule never got a new event). doneAt(key) → ms of X's last finished turn (its Stop), or 0 while it works or needs the user.
// Main sweeps every lane with it each second, so stored stale waits clear on start too.
function applyPeerDone(rec, doneAt) {
  const w = rec && rec.waitingOn;
  if (!w || !Object.keys(w).length) return rec;
  let next = w;
  for (const [k, at] of Object.entries(w)) {
    const d = doneAt(k) || 0;
    if (d > at) { const { [k]: _done, ...rest } = next; next = rest; }
  }
  return next === w ? rec : { ...rec, waitingOn: next };
}
// X's last finished turn for applyPeerDone: its record's since while it is not working or needing the user.
const doneAtOf = (r) => (r && r.since && r.status !== "working" && r.status !== "needs" ? r.since : 0);

// A peer's message that reached this lane closes this lane's wait on that peer, however it arrived. A message sent
// while the lane is mid-turn lands as a transcript attachment, not a UserPromptSubmit, so nextWaiting never saw it
// (2026-11-05: A read E's 8:28 AM answer but its row said "Waiting on E" for hours; the Integrator read A's "ready"
// mid-flush and still showed "Waiting on A"). items: transcript items ({ kind: "note", peer, from, ts }); keyOf(name)
// → agent key. An idle notice from it (its note's from is the name the notice quotes) ends the wait too (the user
// 2026-11-05 5:18 PM CST): it has stopped, so nothing more is coming.
function applyPeerNotes(rec, items, keyOf) {
  const w = rec && rec.waitingOn;
  if (!w || !Object.keys(w).length) return rec;
  let next = w;
  for (const it of items || []) {
    if (!it || it.kind !== "note" || !it.peer || !Number.isFinite(it.ts)) continue;
    const k = keyOf(it.from);
    if (k && next[k] && next[k] <= it.ts) { const { [k]: _done, ...rest } = next; next = rest; }
  }
  return next === w ? rec : { ...rec, waitingOn: next };
}

// A lane's part in flush n ended (compacted after it, or released and compacted): from its next turn's end (the
// wake) its status line reads "Back from flush" and its own turns never turn it unread, until HE sends it a message
// (clearFlushBack; ruled 2026-11-04) or it does real work after the wake (a peer turn, a reply asking the user; Stop,
// applyPeerAsk). Once per flush (flushBackN). A wake of its own that already ended unread (it beat this call) becomes
// read; a peer turn is never the wake. lastCompactAt: the lane's latest compact boundary (ms).
function markFlushBack(rec, n, lastCompactAt = 0) {
  const r = rec || initialRecord();
  if (r.flushBackN === n) return rec;
  const woke = r.status === "unread" && !r.fromPeer && !!r.since && r.since > lastCompactAt && !!lastCompactAt;
  return { ...r, flushBackN: n, flushBack: woke ? { n, woke, wokeAt: r.since } : { n, woke }, ...(woke ? { status: "read", unseen: false, peerAsk: false } : {}) };
}

// The user sent this lane a message (the user's composer, phone or desktop, or a broadcast to it): "Back from flush" ends.
function clearFlushBack(rec) {
  return rec && rec.flushBack ? { ...rec, flushBack: null } : rec;
}

// The user looked at the chat (SPEC "When statuses appear and clear"). Only the new-for-you marks go: the unread dot
// and bold preview, the blue "Asks you", the grey helped ring and the compacted dot. The words stay ("Helped A · 7:44",
// "Compacted 6:12", "Back from flush") until the lane's next activity. A seen Finished reads as the idle form (its
// preview stays); a seen unread whose last turn was a peer's reads "Helped …". Needs-you and working stay as they are.
function markRead(rec) {
  if (!rec) return rec;
  if (rec.markedUnread || rec.snoozedUntil) rec = { ...rec, markedUnread: false, snoozedUntil: null }; // opening cancels a snooze
  if (rec.status === "working" || rec.status === "needs") return rec.unseen || rec.peerAsk ? { ...rec, unseen: false, peerAsk: false } : rec;
  if (rec.status === "unread") return { ...rec, status: rec.fromPeer ? "peer" : "read", unseen: false, peerAsk: false, seen: true };
  if (rec.seen && !rec.unseen && !rec.peerAsk) return rec;
  return { ...rec, seen: true, unseen: false, peerAsk: false };
}

// The user's "Mark as unread" (row menu: Mac right-click, phone long-press; ruled 2026-11-20). The row shows unread (blue
// dot, bold) whatever its words say, until the user next opens it (markRead). Working and needs-you rows show their own state:
// nothing to mark. Muted lanes too: the user's click beats the mute.
// "Restart agent" in a row's menu (SPEC "Restart agent"): a running agent that is not working and not waiting on the user.
const canRestart = (rec, running) => !!rec && !!running && rec.status !== "working" && rec.status !== "needs";
const canMarkUnread = (rec, muted) => !!rec && rec.status !== "working" && rec.status !== "needs" && look(rec, muted) !== "unread" && !limitPaused(rec);
function markUnread(rec) {
  if (!rec || rec.markedUnread || rec.status === "working" || rec.status === "needs") return rec;
  return { ...rec, markedUnread: true };
}

// The user's "Snooze 1 h" (row menu beside Mark as unread; ruled 7:18 AM CST 2026-11-21): an unread row (Asks you,
// Finished, marked unread) goes read now and comes back unread (markedUnread) an hour later. Opening the lane first
// cancels it (markRead). A lane working or asking at the hour shows that state and comes back when it is calm again;
// a row already unread by then (a newer turn) or a chat the user is looking at just drops the snooze.
const SNOOZE_MS = 60 * 60 * 1000;
const canSnooze = (rec, muted) => !!rec && look(rec, muted) === "unread" && !limitPaused(rec);
function snooze(rec, now = Date.now()) {
  if (!rec) return rec;
  return { ...markRead(rec), snoozedUntil: now + SNOOZE_MS };
}
function wakeSnooze(rec, now = Date.now(), looking = false) {
  if (!rec || !rec.snoozedUntil || now < rec.snoozedUntil) return rec;
  if (!looking && (rec.status === "working" || rec.status === "needs")) return rec;
  const r = { ...rec, snoozedUntil: null };
  return looking || r.status === "unread" || r.markedUnread ? r : { ...r, markedUnread: true };
}

// Is the user looking at this lane's chat right now (SPEC "When statuses appear and clear")? On the Mac: it is the focused
// pane, the window is frontmost, and the user is not away (screen locked or 5 min without input). On the phone: its chat is
// open and the page visible, reported within the last PHONE_FOCUS_MS. Either door; neither clobbers the other.
const PHONE_FOCUS_MS = 2 * 60 * 1000;
function lookingAt(key, { desktopKey = null, windowFocused = false, away = false, phone = null, now = Date.now() } = {}) {
  if (!key) return false;
  if (desktopKey === key && windowFocused && !away) return true;
  return !!phone && phone.key === key && now - (phone.at || 0) < PHONE_FOCUS_MS;
}

function setLastTool(rec, summary) {
  if (!rec || rec.lastTool === summary) return rec;
  return { ...rec, lastTool: summary };
}

// The row's look (its dot or ring). Muted agents show only working and needs-you. A seen helped or compacted lane
// keeps its words (statusLine) but loses its ring or dot.
function look(rec, muted) {
  if (limitPaused(rec)) return "read"; // cut off by the plan limit: nothing is happening, whatever the last hook said
  let s = rec ? rec.status : "read";
  if ((s === "peer" || s === "compacted") && rec.seen) s = "read";
  if (rec && rec.markedUnread && s !== "working" && s !== "needs") return "unread";
  return muted && (s === "unread" || s === "peer" || s === "compacted" || s === "read") ? "read" : s;
}

// Times shown to the user are on the Mac's clock, never the viewing device's.
// Loaded before this file on every door (lib/central.js).
const CENTRAL = typeof module !== "undefined" && module.exports ? require("./central.js") : globalThis.CRCentral;

function clock(ms) {
  if (!ms) return "";
  return CENTRAL.time(ms).replace(/\s?[AP]M$/, "");
}

// The Central calendar day of ms as a day count: days apart are calendar days, so a DST night (23 or 25 hours) and
// midnight land right.
function centralDayNo(ms) {
  const [y, m, d] = CENTRAL.dayKey(ms).split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
}

// A row's time for something that happened (ruled 2026-11-05 8:01 AM CST), like Messages, Central: today "7:44",
// yesterday "Yesterday", within 6 days the weekday "Tue", older "Nov 2". "" for no time.
function rowTime(at, now = Date.now()) {
  if (!at) return "";
  const days = centralDayNo(now) - centralDayNo(at);
  if (days <= 0) return clock(at);
  if (days === 1) return "Yesterday";
  if (days <= 6) return CENTRAL.weekday(at);
  return CENTRAL.monthDay(at);
}

// Woken after its flush and the user has sent it nothing since (SPEC "Flush view"): while it is not working and not
// waiting on the user, its status line reads "Back from flush".
const backFromFlush = (r) => !!r && !!r.flushBack && !!r.flushBack.woke && r.status !== "working" && r.status !== "needs";

// ---------- the plan limit (ruled 2026-11-05 4:33 PM CST: a lane cut off by "You've hit your session limit" kept
// reading "Thinking… 5m 12s") ----------
// r.limit: main's { scope: "session" | "week", resetsAt (ms | null), at (ms) } while the newest item in the lane's
// transcript is Claude Code's limit notice (lib/limits.js). A turn that started after it (a prompt or a dialog newer
// than the notice: the hook can land before the transcript row) ends the pause.
function limitPaused(r) {
  const l = r && r.limit;
  if (!l || !Number.isFinite(l.at)) return false;
  return !((r.status === "working" || r.status === "needs") && (r.since || 0) > l.at);
}

// A reset time in Central: "5:00 PM" today, "Wed 7:00 PM" another day (always the day for the week).
function resetWhen(ms, now = Date.now(), withDay = false) {
  if (!Number.isFinite(ms)) return "";
  const time = CENTRAL.time(ms);
  if (!withDay && CENTRAL.sameDay(ms, now)) return time;
  return CENTRAL.weekday(ms) + " " + time;
}

// The paused lane's words: "Paused · resets 5:00 PM", "Paused · week resets Wed 7:00 PM"; once that time has passed
// (the lane waits for its wake) "Paused · limit reset at 5:00 PM"; no time known: "Paused · session limit".
function limitWords(l, now = Date.now()) {
  const week = l && l.scope === "week", at = l && Number.isFinite(l.resetsAt) ? l.resetsAt : null;
  if (l && l.scope === "model") return `Paused · ${l.model || "model"} limit`; // one model's own limit: no reset time
  if (!at && l && l.billing) return "Paused · billing problem"; // StopFailure billing_error, no limit row yet
  if (!at) return "Paused · " + (week ? "weekly limit" : "session limit");
  const when = resetWhen(at, now, week);
  if (at <= now) return "Paused · limit reset at " + when;
  return "Paused · " + (week ? "week resets " : "resets ") + when;
}

// A StopFailure of a limit error as the lane's limit, until the transcript's limit row lands (main prefers that row: it
// carries the reset time). Same shape as main's laneLimit; scope "session" until the row says otherwise.
function hookLimit(r) {
  const f = r && r.failure;
  if (!f || !isLimitFailure(f) || !Number.isFinite(f.at)) return null;
  return { scope: "session", resetsAt: null, at: f.at, hook: true, ...(f.type === "billing_error" ? { billing: true } : {}) };
}

// "Stopped: server error" while the lane's last turn ended on an API error that is not the limit; null otherwise.
function failureWords(r) {
  const f = r && r.failure;
  if (!f || isLimitFailure(f)) return null;
  if (f.tooOld) return "Stopped: Claude Code too old" + (typeof f.tooOld === "string" ? ` (needs ${f.tooOld})` : "") + ". Update it, then restart";
  return "Stopped: " + (FAILURE_WORDS[f.type] || "error");
}

// Compacting from the hooks (PreCompact): { at, trigger } while no end came and under 30 min, else null. A compact
// boundary in the transcript at or after its start ends it too (applyCompacted's compactedAt).
function compactingNow(r, now = Date.now()) {
  const c = r && r.compacting;
  if (!c || !Number.isFinite(c.at) || now - c.at >= COMPACTING_MS) return null;
  return r.compactedAt && r.compactedAt >= c.at ? null : c;
}

// Is the lane running? The tmux pane (claude is its command) is the truth; a SessionEnd shows it offline at once, for
// up to ENDED_GRACE_MS while the pane still reads claude (the process exits just after the hook). Past that, or after a
// SessionStart, the pane wins: a SessionEnd never outlives a live process, and kill -9 / a crash send none at all.
const ENDED_GRACE_MS = 10 * 1000;
// A /clear or /resume ends one session and starts the next in the SAME process: never offline between the two (field
// report 12-08: the Start card flashed during a /clear's redraw, until its SessionStart landed).
const ENDS_IN_PLACE = new Set(["clear", "resume"]);
function laneRunning(r, paneRunning, now = Date.now()) {
  if (!paneRunning) return false;
  const e = r && r.ended;
  if (e && ENDS_IN_PLACE.has(e.reason)) return true;
  return !(e && Number.isFinite(e.at) && now - e.at < ENDED_GRACE_MS && now >= e.at);
}

// The offline row's tooltip: why its session ended, when a SessionEnd said so. "" without one.
const END_WORDS = { prompt_input_exit: "exited", clear: "cleared (/clear)", resume: "switched to another session", logout: "logged out", other: "ended" };
function endedWords(r) {
  const e = r && r.ended;
  if (!e || !Number.isFinite(e.at)) return "";
  return "Session " + (END_WORDS[e.reason] || (e.reason ? "ended (" + e.reason + ")" : "ended")) + " · " + clock(e.at);
}

// The one status line (ruled 2026-11-05 7:37 AM CST): the desktop row, the phone's Agents row and its chat header
// all read this, first true wins (SPEC "Status line"). ctx: running, now, labelOf (key → short name), stage (the
// lane's flush stage words, or null). → { kind, text, step?, since?, amber? }. step: the working row's live step
// (rows show it with its timer; the phone header says "Working · 2m"). r.live / r.subagents come from main's snapshot.
function statusLine(rec, { running = true, now = Date.now(), labelOf = (k) => k, stage = null } = {}) {
  if (!running) { const why = endedWords(rec); return { kind: "offline", text: "Offline", ...(why ? { title: why } : {}) }; }
  const r = rec || initialRecord(), live = r.live || null;
  // Cut off by the plan limit: no timer, no spinner, no wait chip (a stale "working" from the turn the limit ended).
  if (limitPaused(r)) return { kind: "paused", text: limitWords(r.limit, now), scope: r.limit.scope };
  if (r.status === "needs") return { kind: "needs", text: r.needsKind === "question" ? "Has a question" : "Needs your OK" };
  // PreCompact (manual or auto; an auto compact runs inside a working turn, so it outranks working).
  const cp = compactingNow(r, now);
  if (cp) return { kind: "compacting", text: "Compacting…", since: cp.at, ...(cp.trigger === "auto" ? { auto: true } : {}) };
  if (r.status === "working") {
    const step = (live && live.label) || r.lastTool || "Working";
    // A turn a peer's message started (not the user's): "Helping E · <step>" until it ends or the user's message lands mid-turn.
    const helping = r.fromPeer && r.peerFrom ? "Helping " + labelOf(r.peerFrom) : null;
    return { kind: "working", text: helping || "Working", step, since: (live && live.since) || r.since || 0, ...(helping ? { helping } : {}) };
  }
  const stopped = failureWords(r);
  if (stopped) return { kind: "stopped", text: stopped };
  if (live && live.compacting && live.since && now - live.since < COMPACTING_MS) return { kind: "compacting", text: "Compacting…", since: live.since || 0 };
  // A flush outranks a lane's own waits: its stage says where the lane is in it (rows show it via stageHtml).
  if (stage) return { kind: "stage", text: stage };
  // A wait on a lane is never a status here: it is a side fact, always the wait pill at the row's right (rowModel's
  // chip; ruled 2026-11-05 10:16 PM CST: "it IS a status, so should statuses change locations?" No: a thing never
  // moves). The row reads whatever else is true (idle: its newest message).
  if ((r.subagents || []).length) return { kind: "helpers", text: "Waiting on helpers" };
  // Something for the user beats news about a lane, and both beat "Back from flush" (ruled 2026-11-05). After a flush
  // The user's lane's own turns never turn unread, so an unread here is a real answer or a peer turn that asks the user.
  if (r.status === "unread") return r.peerAsk ? { kind: "asks", text: "Asks you · " + clock(r.since) }
    : { kind: "finished", text: "Finished " + clock(r.since) };
  if (r.snoozedUntil && now < r.snoozedUntil && !r.markedUnread) return { kind: "snoozed", text: "Snoozed until " + clock(r.snoozedUntil) };
  if (r.status === "peer") return { kind: "helped", text: "Helped " + (r.peerFrom ? labelOf(r.peerFrom) : "another lane") + " · " + clock(r.since) };
  if (backFromFlush(r)) return { kind: "back", text: "Back from flush" };
  switch (r.status) {
    default: if (r.compactedAt) return { kind: "compacted", text: "Compacted " + clock(r.compactedAt) };
      return { kind: "idle", text: r.since ? "Idle since " + clock(r.since) : "Idle" };
  }
}

// The status line's words, with the live step in place of "Working".
function activityText(rec, ctx = {}) {
  const l = statusLine(rec, ctx);
  return l.kind === "working" ? l.step : l.text;
}

// A reply as one plain line for a row: its first line with words in it (code fences, rules and table rules skipped),
// markdown marks dropped, clipped to max characters (the row ellipsizes the rest).
const FENCE = /^\s*(```|~~~)/, RULE = /^\s*(?:[-*_]\s*){3,}$/, TABLE_RULE = /^\s*\|?[\s:|-]*-{2,}[\s:|-]*$/;
function replyLine(text, max = 200) {
  const line = String(text ?? "").split("\n").find((l) => /\w/.test(l) && !FENCE.test(l) && !RULE.test(l) && !TABLE_RULE.test(l)) || "";
  let s = line.replace(/^\s*(?:>\s*)+/, "").replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")          // list item, task box
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")                         // links and images keep their words
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2").replace(/(^|[^\w*])[*_](?=\S)([^*_]*?\S)[*_](?![\w*])/g, "$1$2").replace(/`+/g, "");
  if (/^\s*\|/.test(s)) s = s.replace(/^\s*\||\|\s*$/g, "").replace(/\s*\|\s*/g, " · "); // a table row
  s = s.replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

// A row's second line (ruled 2026-11-05 7:54 AM CST): while it works or compacts, the live step (kind "live", its
// timer from since); else the newest message in its chat, like Messages: the latest reply's line (main's
// r.lastReply { text, at }), or "You: …" when the user's own prompt (lastPrompt, lastPromptAt) is newer. Peer prompts never
// count as the user's (they never reach lastPrompt). line: the row's statusLine. → { kind, text, since? } or null.
function rowPreview(rec, line) {
  const r = rec || initialRecord();
  if (line && line.kind === "working") return { kind: "live", text: line.step, since: line.since || 0 };
  if (line && line.kind === "compacting") return { kind: "live", text: line.text, since: line.since || 0 };
  const reply = r.lastReply && r.lastReply.text ? r.lastReply : null;
  const mine = String(r.lastPrompt || "").split("\n").map((l) => l.trim()).find(Boolean) || "";
  if (mine && (!reply || (r.lastPromptAt || 0) > (reply.at || 0))) return { kind: "you", text: "You: " + mine.replace(/\s+/g, " ") };
  return reply ? { kind: "reply", text: reply.text } : null;
}

const WAIT_AMBER_MS = 15 * 60 * 1000;
const STALL_MS = 10 * 60 * 1000; // a working lane on one step this long reads amber (rowModel "working")

function ago(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 1) return "<1m";
  return m < 60 ? m + "m" : Math.floor(m / 60) + "h " + (m % 60) + "m";
}

// A working row's time: "12s" in the first minute, then as ago ("2m", "1h 5m").
function stepAge(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? s + "s" : ago(ms);
}

// The row chip: "Waiting on E · 12m" (oldest ask first), amber past 15 minutes. null when not waiting.
// who / since / amberAt: the same wait for the chat's bottom line, which ticks on its own (chat.js).
const WAIT_EXPIRE_MS = 3 * 60 * 60 * 1000; // an ask this old is history, not a stall
function waitingChip(rec, now = Date.now(), labelOf = (k) => k) {
  const all = (rec && rec.waitingOn) || {};
  const w = Object.fromEntries(Object.entries(all).filter(([, at]) => now - at < WAIT_EXPIRE_MS));
  const keys = Object.keys(w).sort((a, b) => w[a] - w[b]);
  if (!keys.length) return null;
  const age = now - w[keys[0]];
  const who = keys.map(labelOf).join(", "), since = w[keys[0]];
  return { text: "Waiting on " + who + " · " + ago(age), amber: age >= WAIT_AMBER_MS, who, since, amberAt: since + WAIT_AMBER_MS };
}

// The wait pill (ruled 2026-11-05 10:16 PM CST): ONE place for "Waiting on X", the pill slot at line 2's right,
// first of the pills, whatever line 2 says (idle, working, needs you, paused, compacting, stopped). It names the oldest
// lane waited on and counts the rest ("Waiting on E +1"; short form "E +1"); the full list, the age and any trouble go
// in its title. A target that is offline, paused by the plan limit or compacting cannot answer soon: the pill takes a
// muted warning tint (warn) and the title says why ("E is offline"); the wait still ends only by the clear rules.
// It turns amber from 15 min. null when not waiting or the waiter itself is offline (running false).
// ctx: now, labelOf (key → short name), running, peerOf (key → that lane's record with its running flag, or null).
function waitPill(rec, { now = Date.now(), labelOf = (k) => k, running = true, peerOf = () => null } = {}) {
  if (!running) return null;
  const w = waitingChip(rec, now, labelOf);
  if (!w) return null;
  const all = rec.waitingOn, keys = Object.keys(all).filter((k) => now - all[k] < WAIT_EXPIRE_MS).sort((a, b) => all[a] - all[b]);
  const why = keys.map((k) => {
    const p = peerOf(k);
    if (!p) return null;
    const name = labelOf(k);
    if (p.running === false) return name + " is offline";
    if (limitPaused(p)) return name + " is paused by the plan limit";
    if (compactingNow(p, now) || (p.live && p.live.compacting && p.live.since && now - p.live.since < COMPACTING_MS)) return name + " is compacting";
    return null;
  }).filter(Boolean);
  const more = keys.length - 1, who = labelOf(keys[0]);
  return { text: "Waiting on " + who + (more ? " +" + more : ""), who, more, target: keys[0], keys,
    since: w.since, amber: w.amber, amberAt: w.amberAt, warn: why.length > 0,
    title: w.text + " (messaged and no reply yet)" + (why.length ? " · " + why.join(" · ") : "") };
}

// The open dialog's words for a needs-you row: a permission's title, a question's first question (main's r.dialog, read
// off the screen; else the AskUserQuestion input the hook saw). "" when neither is known.
function dialogWords(r) {
  const d = r.dialog;
  if (d && d.kind === "permission") return d.title || d.prompt || "";
  if (!d && r.needsKind === "permission" && r.needsTool) return r.needsTool; // the PermissionRequest's tool, before the screen is read
  const qs = (d && d.kind === "question" && d.questions) || (r.ask && r.ask.questions) || [];
  return (qs[0] && qs[0].question) || "";
}

// The one row (ruled 2026-11-05 8:01 AM CST): the desktop sidebar, the phone's Agents list and both chat headers read
// this, so the surfaces cannot drift (SPEC "Agents"). statusLine decides which state wins; this maps it to line 1's one
// time and line 2's label and preview. ctx: statusLine's (running, now, labelOf, stage) plus dialogText (the open
// dialog's words, else dialogWords) and peerOf (waitPill's). → { kind, time, label, tone, preview, strong, empty, unread, chip, head, headTone, headTime }
//   time: { text, tone, since?, fmt?, amberAt? } or null. fmt "step" / "min": the renderer ticks it from since.
//   tone: working | needs | amber | blue | muted | offline | stage. chip: the wait pill (waitPill), on any state but offline.
//   head / headTone / headTime: the chat header's words, and whether " · <time>" follows them (headText).
function rowModel(rec, ctx = {}) {
  const m = rowModelOf(rec, ctx);
  // Marked unread by the user: bold and unread on any calm state (its words stay as they are).
  if (!(rec && rec.markedUnread) || !CALM.has(m.kind)) return m;
  return { ...m, unread: true, strong: !!m.preview && !m.empty };
}
const CALM = new Set(["idle", "finished", "asks", "helped", "back", "compacted", "helpers", "stopped"]);
function rowModelOf(rec, ctx = {}) {
  const r = rec || initialRecord(), now = ctx.now ?? Date.now(), labelOf = ctx.labelOf || ((k) => k);
  const line = statusLine(r, { ...ctx, now, labelOf });
  const chip = waitPill(r, { now, labelOf, running: ctx.running !== false, peerOf: ctx.peerOf });
  const p = rowPreview(r, null), at = Math.max((r.lastReply && r.lastReply.at) || 0, r.lastPromptAt || 0, r.compactedAt || 0, r.since || 0);
  const m = { kind: line.kind, time: at ? { text: rowTime(at, now), tone: "muted" } : null, label: null, tone: "muted", preview: p ? p.text : null,
    strong: false, empty: false, unread: false, chip, head: null, headTone: "muted", headTime: true };
  const ticking = (since, tone) => (since ? { text: stepAge(now - since), tone, since, fmt: "step" } : null);
  switch (line.kind) {
    case "offline": return { ...m, time: null, label: "Offline", tone: "offline", preview: null, head: "Offline", headTime: false, ...(line.title ? { title: line.title } : {}) };
    case "stopped": return { ...m, label: line.text, tone: "amber", head: line.text, headTone: "amber", headTime: false };
    case "paused": return withEmpty({ ...m, label: line.text, tone: "muted", head: line.text, headTime: false });
    case "needs": {
      const q = r.needsKind === "question", words = ctx.dialogText || dialogWords(r);
      const label = words ? (q ? "Asks: " : "Needs your OK: ") + words : q ? "Has a question" : "Needs your OK";
      return { ...m, label, tone: "needs", preview: null, head: line.text, headTone: "needs", headTime: false };
    }
    case "working": {
      const step = line.step || "Working", label = line.helping ? (step === "Working" ? line.helping : line.helping + " · " + step) : step;
      // Stalled (ruled 7:34 AM CST 2026-11-21): one step for STALL_MS tints label, time and header amber (stalled);
      // before then amberAt lets the renderer's tick tint them on the minute without a push (SPEC "Status line").
      const stallAt = line.since ? line.since + STALL_MS : 0, stalled = !!stallAt && now >= stallAt;
      const st = stalled ? { stalled: true } : stallAt ? { amberAt: stallAt } : {};
      const t = ticking(Number.isFinite(r.turnAt) && r.turnAt <= now ? r.turnAt : line.since, "working");
      return { ...m, time: t ? { ...t, ...st } : null, label, tone: "working", preview: null, ...st,
        head: line.helping || "Working", headTone: "working" };
    }
    case "compacting": return { ...m, time: ticking(line.since, "working"), label: line.text, preview: null, head: line.text };
    case "stage": return { ...m, label: line.text, tone: "stage", preview: null, head: line.text, headTime: false };
    case "helpers": return withEmpty({ ...m, label: line.text, head: line.text });
    case "asks": return withEmpty({ ...m, label: "Asks you", tone: "blue", unread: true, head: "Asks you" });
    case "finished": return withEmpty({ ...m, strong: true, unread: true, head: "Finished" });
    case "helped": { const who = "Helped " + (r.peerFrom ? labelOf(r.peerFrom) : "another lane"); return withEmpty({ ...m, label: who, head: who }); }
    case "snoozed": return withEmpty({ ...m, label: line.text, head: line.text });
    case "back": return withEmpty({ ...m, label: line.text, head: line.text });
    // The old conversation is behind the compact (its last reply is usually the "Ready to compact." sign-off), so the
    // row says only "Compacted" and its time (2026-11-05: "Compacted: Ready to compact." read as nonsense).
    case "compacted": return { ...m, label: "Compacted", preview: null, head: "Compacted" };
    // Idle with background tasks still running (ctx.tasks, counted as the row pill counts them): "Idle · task running",
    // no time (his yes 6:34 PM CST 12-04).
    default: return ctx.tasks > 0 ? withEmpty({ ...m, head: `Idle · ${ctx.tasks === 1 ? "task" : "tasks"} running`, headTime: false })
      : withEmpty({ ...m, head: "Idle", headTime: !!m.time });
  }
}

// No label and no message at all: "No messages yet" in the preview's place (muted, never bold).
const withEmpty = (m) => (m.label || m.preview ? m : { ...m, preview: "No messages yet", strong: false, empty: true });

// The chat header's line as plain text: "Working · 2m", "Idle · 7:44", "Offline" (the renderer ticks the time).
const headText = (m) => m.head + (m.headTime && m.time ? " · " + m.time.text : "");

const api = { applyLaneSession, applyIdleSession, applyStopped, IDLE_SETTLE_MS, adoptVerdict, ADOPT_HOLD_MS, hookLimit, failureWords, compactingNow, laneRunning, endedWords, ENDED_GRACE_MS, initialRecord, applyEvent, applyCompacted, applyPeerAsk, applyPeerNotes, applyHisMessage, applyPeerDone, doneAtOf, markFlushBack, clearFlushBack, backFromFlush, asksUser, markRead, markUnread, canMarkUnread, canRestart, SNOOZE_MS, canSnooze, snooze, wakeSnooze, lookingAt, PHONE_FOCUS_MS, setLastTool, look, limitPaused, statusLine, activityText, replyLine, rowPreview, rowModel, headText, rowTime, stepAge, clock, waitingChip, waitPill, ago, STALL_MS };
// Shared with the renderer, which loads this file as a plain script (no Node there).
if (typeof module !== "undefined" && module.exports) module.exports = api;
else globalThis.CRState = api;
