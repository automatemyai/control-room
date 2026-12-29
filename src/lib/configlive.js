"use strict";
// A change to ~/.control-room/config.json (main/config.js watchConfig), sorted into what takes effect at once and what
// needs a restart (SPEC "Settings take effect"). LIVE keys are read again on every push (main.js snapshot) or through a
// function each time they are used; every other key is captured once at startup (the roster by ~15 modules, the
// add-ons, the phone door, the tmux session…), so a change to one shows the "Settings changed" pill.
// userName is NOT live: the permission server, the phone server and Run's notes take it by value at startup.

const LIVE = Object.freeze(["groupNames", "compactPrep", "prompts", "holdSends", "fish", "selfClear", "leanStart", "linkAgentMessages", "moveToSwitchboard"]);

function same(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k]));
}

// { live: [changed live keys], restart: [changed startup keys] }, each sorted. Key order inside a value never counts.
function configChange(old, next, live = LIVE) {
  const o = old && typeof old === "object" ? old : {}, n = next && typeof next === "object" ? next : {};
  const keys = [...new Set([...Object.keys(o), ...Object.keys(n)])].sort();
  const changed = keys.filter((k) => !same(o[k], n[k]));
  return { live: changed.filter((k) => live.includes(k)), restart: changed.filter((k) => !live.includes(k)) };
}

module.exports = { LIVE, configChange, same };
