"use strict";
// The integrator add-on: one optional *lead* agent, named by config `integrator` (a roster key).
// Core reads the lead in a few places: the typed "compact me" answer ends a wait on it (lib/state.js nextWaiting), it may
// post under From lanes (lib/notes.js mayPost), Wrap up skips it while it works and the Context check names it
// (lib/broadcast.js), and it leads the aquarium's school. Off, or a key not in the roster → no lead.

// cfg: the config object; roster: lib/agents.js rows. → the lead's key, else null.
function leadKey(cfg, roster) {
  const k = cfg && typeof cfg.integrator === "string" ? cfg.integrator : "";
  return k && (roster || []).some((a) => a && a.key === k) ? k : null;
}

module.exports = { leadKey };
