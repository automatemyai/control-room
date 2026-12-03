"use strict";
// Switch when the flush ends (SPEC "Account switch"; agreed with the Integrator and the user 2026-11-05 2:33 PM CST):
// once the armed flush is done, no lane is messaged. The swap waits until EVERY running lane (lanes, desk,
// Integrator) has sat idle for a whole minute: Claude Code's session status "idle", its prompt box on screen and
// empty (no permission, question or menu open), not in needs-you, and no background shell (lib/bgtasks.js). Any lane
// leaving that state, or doing anything at all (its transcript moved), starts the minute again. Pure.

const HOLD_MS = 60 * 1000;
const GIVE_UP_MS = 2 * 60 * 60 * 1000;

// One lane: { key, short, status ("idle" | "busy" | … | null), box ({ found, empty } | null), needs, bg, sig }.
// → "" when it is idle, else what it waits on: "busy" | "prompt" | "bg" | "text".
function laneWait(l) {
  if (!l) return "busy";
  if (l.needs || !l.box || !l.box.found) return "prompt";
  if (Number(l.bg) > 0) return "bg";
  if (l.status !== "idle") return "busy";
  if (!l.box.empty) return "text";
  return "";
}

const list = (names) => (names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const PHRASE = {
  busy: (n) => `Waiting for ${list(n)} to go idle`,
  prompt: (n) => `${list(n)} ${n.length === 1 ? "has" : "have"} a prompt open`,
  bg: (n) => `${list(n)} ${n.length === 1 ? "has a background task" : "have background tasks"} running`,
  text: (n) => `${list(n)} ${n.length === 1 ? "has" : "have"} text in the prompt box`,
};

// One tick. prev: the last result's clock ({ since, sigs }) or null; lanes: the running lanes now.
// → { clock: { since, sigs }, due, text, waiting: [{ key, short, why }] }.
function idleStep(prev, lanes, now, hold = HOLD_MS) {
  const sigs = Object.fromEntries((lanes || []).map((l) => [l.key, String(l.sig ?? "")]));
  const waiting = (lanes || []).map((l) => ({ key: l.key, short: l.short || l.key, why: laneWait(l) })).filter((w) => w.why);
  if (waiting.length) {
    const parts = ["prompt", "bg", "text", "busy"].map((k) => [k, waiting.filter((w) => w.why === k).map((w) => w.short)])
      .filter(([, n]) => n.length).map(([k, n]) => PHRASE[k](n));
    return { clock: { since: null, sigs }, due: false, text: parts.join(" · "), waiting };
  }
  const before = prev && prev.sigs ? prev.sigs : null;
  const same = !!before && Object.keys(before).length === Object.keys(sigs).length && Object.keys(sigs).every((k) => before[k] === sigs[k]);
  const since = prev && prev.since !== null && prev.since !== undefined && same ? prev.since : now;
  const left = Math.max(0, hold - (now - since));
  return { clock: { since, sigs }, due: left === 0, text: left === 0 ? "All idle · switching" : `All idle · switching in ${Math.ceil(left / 1000)} s`, waiting: [] };
}

module.exports = { laneWait, idleStep, HOLD_MS, GIVE_UP_MS };
