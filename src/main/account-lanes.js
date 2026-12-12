"use strict";
// What the account switch (account.js) reads off main's live state, and its one write: the note, typed through the
// Broadcast path (actions.js, the user's click). Split out of main.js so the glue is tested against fakes (test/account-flow.test.js).

const path = require("path");
const { initialRecord, limitPaused } = require("../lib/state");
const { inputBox } = require("../lib/prompt");
const { projectDirName } = require("../lib/sessions");
const { bgCount, listBg, withCount } = require("../lib/bgtasks");
const Button = require("../lib/buttontag");

// deps: { agents (lib/agents.js AGENTS), nameOf(key), sessionOf(key) → { pid, sessionId, cwd, startedAt } | undefined,
//   isRunning(key), projectsDir, records, transcripts, capture(key) → Promise<screen with escapes> (never types),
//   statusOf(key) → Claude Code's session status, broadcast(kind, text, keys, onEach, opts) (actions.js), store,
//   lanePause(key) → limit | null, liveOf(transcript, working), now()? }
function accountLaneDeps(d) {
  const now = d.now || Date.now;
  const bgNow = (key) => { const t = d.transcripts[key], r = d.records[key]; return bgCount(t ? t.bg : null, r && r.lastStop, (d.sessionOf(key) || {}).startedAt || 0); };
  const transcriptOf = (s) => (s.cwd && s.sessionId ? path.join(d.projectsDir, projectDirName(s.cwd), `${s.sessionId}.jsonl`) : null);
  return {
    lanes: () => d.agents.map((a) => {
      const s = d.sessionOf(a.key) || {};
      return { key: a.key, name: d.nameOf(a.key), short: a.letter || d.nameOf(a.key), wdName: a.letter ? `${a.letter}: ${a.name}` : a.name,
        running: d.isRunning(a.key), pid: s.pid || null, sessionId: s.sessionId || null, startedAt: s.startedAt || 0,
        transcriptPath: transcriptOf(s) };
    }),
    // The armed switch's idle minute: Claude Code's own session status, the prompt box read off the pane (never typed
    // into), needs-you, and a signature that moves with any new transcript item.
    idleOf: async (key) => {
      let box = null;
      try { box = inputBox(await d.capture(key)); } catch { box = null; }
      const t = d.transcripts[key], last = t && t.items.length ? t.items[t.items.length - 1] : null;
      return { status: d.statusOf(key), box, needs: !!(d.records[key] && d.records[key].status === "needs"),
        sig: `${t ? t.path : ""}|${t ? t.items.length : 0}|${last ? last.id || last.ts || last.kind : ""}` };
    },
    // The same path as a Broadcast (typed as usual, the user's click); the per-lane result is read off the stored broadcast.
    // notes: { key: that lane's own text } for a lane whose note names its background tasks (lib/account.js switchNote); it
    // travels as a function, which no door can pass (actions.js broadcast).
    broadcast: async (keys, text, onEach, notes) => {
      const own = notes && Object.keys(notes).length ? { textOf: (key) => notes[key] } : {};
      const r = await d.broadcast("switch", text, keys, onEach, { button: Button.of("switch"), ...own }), b = (d.store.get("broadcasts") || [])[0];
      if (!r.ok || !r.broadcast || !b || b.id !== r.broadcast.id) throw new Error(r.error || "Not sent.");
      return b.results;
    },
    itemsOf: (key) => (d.transcripts[key] ? d.transcripts[key].items : []),
    quietMsOf: (key) => (d.records[key] && d.records[key].since ? now() - d.records[key].since : 0),
    // Background tasks: the watchdog restarts only an idle lane. The lane's newest Stop count when newer than the
    // transcript's last background-task row (lib/bgtasks.js bgCount), else the transcript's.
    bgOf: (key) => bgNow(key),
    // Their names, as the row's task chip lists them (main.js: the transcript's tasks, padded to the count from the Stop).
    bgNamesOf: (key) => {
      const t = d.transcripts[key], bg = t ? t.bg : null, stop = (d.records[key] || {}).lastStop || null;
      const ids = stop && Array.isArray(stop.bgIds) ? stop.bgIds.filter((id) => !(bg && bg.ended && bg.ended.has(id))) : null;
      return withCount(bg ? listBg(bg) : [], bgNow(key), ids, stop && stop.bgNames).map((x) => x.description || "Background task");
    },
    // The lane record's hook state: its own newest Stop (sign-off, counts) and SessionStart (lib/state.js).
    hookOf: (key) => d.records[key] || null,
    // Switching at the limit: no note; a lane stopped by the limit or idle is ready, a busy one blocks (lib/account.js limitLane).
    laneNow: (key) => {
      const r = d.records[key] || initialRecord(), lim = d.lanePause(key), t = d.transcripts[key];
      const live = d.liveOf(t, r.status === "working");
      return { paused: !!lim && limitPaused({ ...r, limit: lim }), status: r.status, needs: r.status === "needs", bg: bgNow(key),
        step: (live && live.label) || r.lastTool || "" };
    },
  };
}

module.exports = { accountLaneDeps };
