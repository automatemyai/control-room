"use strict";
// Tells the lane how a run went (SPEC "Run and Copy" › Tells the lane): the one send that follows the user's Run click, with no
// second click (ruled 2026-11-06 4:47 PM CST). begin() is called only by run-actions.js's start, after the user's confirm.
// Every LOOK_MS: a finished run whose lane is free (not working, no prompt waiting on the user) gets its note through the
// composer's own send, which refuses a dialog on screen or any text in the lane's box, so the user's draft is never typed over;
// a refusal holds the note and it is tried again when free. The note's words and its life: lib/runnote.js. Records live
// in the store (`runNotes`), so a relaunch neither loses nor repeats one. The note text is built here from the run's
// own files, never from the page.

const N = require("../lib/runnote");
const Button = require("../lib/buttontag");

const LOOK_MS = 3000;
const DONE = Object.freeze({ status: "done" });

// deps: { runner, send(key, text) → Promise<{ ok, error? }>, lane(key) → { status } | null, store?, now?, timers?, log? }
function createRunNotes(d) {
  const now = d.now || Date.now, log = d.log || ((m) => console.error("runnotes:", m));
  const notes = {}; // run id -> note
  for (const [id, n] of Object.entries((d.store && d.store.get("runNotes")) || {})) { const r = N.restore(n); if (r && r.id === id) notes[id] = r; }
  const save = () => { if (d.store) d.store.set("runNotes", { ...notes }); };
  let looking = false, timer = null;

  function begin(run) {
    if (!run || !run.id || !run.key) return;
    notes[run.id] = N.begin(run.id, run.key, now());
    save();
  }

  async function sendOne(id) {
    const n0 = notes[id];
    let text = n0.text;
    if (typeof text !== "string") {
      try { text = N.noteText(await d.runner.output(id), d.who); } catch (e) { log(e.message); return; }
    }
    notes[id] = { ...n0, phase: "sending", triedAt: now() };
    save();
    let r;
    try { r = await d.send(n0.key, text, n0.button || Button.of("run")); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
    if (notes[id] && notes[id].phase === "sending") notes[id] = N.sent(notes[id], r, now());
    save();
  }

  // One look over the notes still to send. One send at a time (each types into a pane).
  async function look() {
    if (looking) return;
    looking = true;
    try {
      const t = now();
      let changed = false;
      for (const id of Object.keys(notes)) {
        let n = notes[id];
        if (N.expired(n, t)) { delete notes[id]; changed = true; continue; }
        if (!N.active(n)) continue;
        let run = null;
        if (typeof n.text === "string") run = DONE; // a told note has no run: due as soon as the lane is free
        else try { run = d.runner.info(d.runner.get(id), await d.runner.windows()); } catch { run = null; }
        if (!run) { notes[id] = { ...n, phase: "dropped", why: "the run is gone", doneAt: t }; changed = true; continue; }
        const lane = d.lane(n.key);
        if (N.due(n, run, lane, t)) { await sendOne(id); continue; }
        const next = N.step(n, run, lane, t);
        if (next !== n) { notes[id] = n = next; changed = true; }
      }
      if (changed) save();
    } catch (e) { log(e.message); } finally { looking = false; }
  }

  // A note with its words already written and no run behind it (an add-on's, e.g. the Sent note): the same life —
  // sent once when the lane is free, never over the user's typing, kept across a relaunch. A second tell for one id is ignored.
  // button (lib/buttontag.js of()): the note goes under that tag, so the chat draws one quiet line, never the user's bubble.
  function tell(id, key, text, button = null) {
    if (typeof id !== "string" || !id || typeof key !== "string" || !key || typeof text !== "string" || !text || notes[id]) return false;
    notes[id] = { ...N.begin(id, key, now()), text, ...(button ? { button } : {}) };
    save();
    return true;
  }

  return {
    begin,
    tell,
    look,
    // The user sent the output themself ("Send full output"): the note would only repeat it.
    superseded(id) { if (notes[id]) { notes[id] = N.superseded(notes[id], now()); save(); } },
    get: (id) => notes[id] || null,
    start() { const ti = d.timers || globalThis; timer = ti.setInterval(() => { look(); }, LOOK_MS); },
    stop() { if (timer) (d.timers || globalThis).clearInterval(timer); },
  };
}

module.exports = { createRunNotes };
