"use strict";
// Tailscale back on after a boot (SPEC "Background restarter" › Tailscale after a boot). The phone door and every
// other view reach this Mac through Tailscale; a Mac that restarts with Tailscale open but stopped leaves them all
// dark until someone at the Mac turns it on. Where the phone door is set up (config phoneHost) the background
// restarter turns it on, once per boot, only while it reads stopped and signed in. Pure: bin/restarter.js runs it.
//
// Measured 2026-12-11 (Tailscale 1.106.4, the standalone Mac app): `status --json` reads BackendState "Stopped" while
// off and signed in, "Running" while on; a bare `up` on a stopped one turned it on in 0.24 s and `serve` came back
// by itself.

const WINDOW_MS = 10 * 60 * 1000; // only this long after a boot: later, off is the user's own choice
const TRIES = 3;
const FILE = "tailnet.json";      // in ~/.control-room/restarter/: { boot, done, tries, why, at }
const BINS = ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale"];

// `tailscale status --json` → its BackendState ("Running", "Stopped", "NeedsLogin", "Starting", "NoState"), or null.
function backendOf(stdout) {
  try { const j = JSON.parse(String(stdout)); return j && typeof j.BackendState === "string" ? j.BackendState : null; } catch { return null; }
}

const sameBoot = (prev, boot) => !!prev && typeof prev === "object" && prev.boot === boot;

// Is there anything to look at this tick? on: the phone door is set up; boot: kern.boottime's seconds; prev: the file.
function due({ on, boot, now, prev }) {
  if (!on || !Number.isFinite(boot) || !(now - boot * 1000 < WINDOW_MS)) return false;
  return !(sameBoot(prev, boot) && prev.done);
}

// backend: backendOf, or null (no answer: Tailscale not open yet, or not installed) → { state, up, log }.
// up: run `tailscale up` now, then after().
function decide({ boot, now, prev, backend }) {
  const tries = sameBoot(prev, boot) && Number.isFinite(prev.tries) ? prev.tries : 0;
  const st = { boot, done: false, tries, at: now };
  if (backend === "Stopped") return { state: st, up: true, log: [] };
  if (backend === "Running" || backend === "Starting") return { state: { ...st, done: true, why: tries ? "turned on" : "on" }, up: false, log: [] };
  if (backend === "NeedsLogin") return { state: { ...st, done: true, why: "signed out" }, up: false, log: ["Tailscale is signed out after the restart; left as is (sign in from its menu)"] };
  return { state: st, up: false, log: [] }; // no answer yet: looked at again next tick, inside the window
}

// The `up` came back: ok, or the error's first line.
function after({ state, ok, err, now }) {
  if (ok) return { state: { ...state, done: true, why: "turned on", tries: state.tries + 1, at: now }, log: ["Tailscale was off after the restart; turned on"] };
  const tries = state.tries + 1, gaveUp = tries >= TRIES;
  const why = String(err || "no answer").split("\n")[0].slice(0, 120);
  return { state: { ...state, tries, done: gaveUp, ...(gaveUp ? { why: "failed" } : {}), at: now },
    log: [gaveUp ? `Tailscale is off after the restart and would not turn on (${why}); given up for this boot` : `Tailscale would not turn on (${why}); trying again`] };
}

module.exports = { WINDOW_MS, TRIES, FILE, BINS, backendOf, due, decide, after };
