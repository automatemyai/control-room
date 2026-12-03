"use strict";
// Sub-agents a lane is running, from its transcript items (transcript.js). Main keeps one tracker per open
// transcript, so a new session (restart, /clear: a new transcript path) starts empty.
//
// Measured on Claude Code 2.1.285 transcripts (2026-11-04): every Agent call came back at once with
// toolUseResult.status "async_launched" + agentId, whether or not run_in_background was set (agents also pass
// it as the string "true"). It ends when a <task-notification> whose <task-id> is that agentId arrives (as a
// user row and/or a queued_command attachment); <tool-use-id> usually names the call too. A call whose result
// is not a launch ran in the foreground and ended with that result.

const MAX_AGE_MS = 2 * 60 * 60 * 1000; // older than this is history, not a running agent
const AGENT_TOOLS = new Set(["Agent", "Task"]);

const createSubs = () => new Map(); // toolId -> { toolId, agentId, description, since }

// Feeds one item; true when the set changed.
function applySubItem(subs, it, now = Date.now()) {
  if (!it || typeof it !== "object") return false;
  if (it.kind === "tool" && AGENT_TOOLS.has(it.name) && it.toolId) {
    if (subs.has(it.toolId)) return false;
    subs.set(it.toolId, { toolId: it.toolId, agentId: null, description: it.summary || "", since: it.ts || now });
    return true;
  }
  if (it.kind === "result" && it.toolId && subs.has(it.toolId)) {
    const s = subs.get(it.toolId);
    // A launch whose SubagentStop already came (a transcript replay after a tailer reset) is over, not running.
    if (it.async && it.agentId && !it.error && !(subs.ended && subs.ended.has(it.agentId))) { if (s.agentId === it.agentId) return false; s.agentId = it.agentId; return true; }
    subs.delete(it.toolId); // foreground agent finished, or the launch failed
    return true;
  }
  if (it.kind === "taskdone") {
    for (const [k, s] of subs) {
      if ((it.taskId && s.agentId === it.taskId) || (it.toolUseId && k === it.toolUseId)) { subs.delete(k); return true; }
    }
  }
  return false;
}

// The SubagentStop hook (cr-hook.mjs; SPEC "Hook signals"): its agent_id is the transcript's agentId (checked on the
// real log, 2026-11-05: all 7 SubagentStart ids appear as "agentId" in their lane's transcript). It ends a helper we
// track at once, before its <task-notification> row lands (that row can wait for the turn's end). A stop whose id
// matches nothing is ignored: after every Stop Claude Code sends one for an internal agent (agent_type "", no
// SubagentStart), on every lane. The id is kept (subs.ended, survives subs.clear()) so a transcript replay does not
// bring the helper back. → true when a helper ended.
const ENDED_MAX = 200;
function endSubByAgent(subs, agentId) {
  if (typeof agentId !== "string" || !agentId) return false;
  for (const [k, s] of subs) {
    if (s.agentId !== agentId) continue;
    subs.delete(k);
    if (!subs.ended) subs.ended = new Set();
    subs.ended.add(agentId);
    if (subs.ended.size > ENDED_MAX) subs.ended.delete(subs.ended.values().next().value);
    return true;
  }
  return false;
}

// Drops agents older than maxAge; true when any went.
function pruneSubs(subs, now = Date.now(), maxAge = MAX_AGE_MS) {
  let gone = false;
  for (const [k, s] of subs) if (now - s.since > maxAge) { subs.delete(k); gone = true; }
  return gone;
}

// For the renderer: oldest first.
function listSubs(subs) {
  return [...subs.values()].sort((a, b) => a.since - b.since)
    .map((s) => ({ id: s.agentId || s.toolId, toolId: s.toolId, description: s.description, since: s.since }));
}

module.exports = { createSubs, applySubItem, endSubByAgent, pruneSubs, listSubs, MAX_AGE_MS };
