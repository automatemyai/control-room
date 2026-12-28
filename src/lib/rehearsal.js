"use strict";
// A rehearsal of the move on a scratch home (SPEC "The move: the switch" › Rehearsal). ONE switch, CR_REHEARSAL=<name>,
// keeps a scratch copy of the app off everything it would otherwise share with the real one on the same Mac:
//   the phone's port        CR_PORT, never the real app's (server.js, bin/restarter.js, the move's ticket)
//   every tmux server       TMUX_TMPDIR=<home>/tmux: tmux keeps the default socket and each -L socket in there
//                           (measured 2026-12-28), so the agents' server and the run windows' are the rehearsal's own
//   the link schemes        not registered (main.js)
//   launchd                 no job is loaded, unloaded or started (main.js): job FILES are still written, in the scratch home
//   the move's `open`       carries the switch on to the app it opens (carry → lib/move.js shellScript)
// It is refused unless the home folder is a scratch one: HOME and CFFIXED_USER_HOME both name it (HOME alone leaves
// Electron's settings folder in the real home, measured 2026-12-28) and it is not this user's own.
// The updater needs no switch: a build made for a rehearsal is not a release and names no feed.
// Node only: never loaded by a page.
const os = require("os");
const path = require("path");

const NAME = /^[a-z0-9-]{1,24}$/;
const TAKEN = new Set([4180, 4181]); // the real app's phone port and link router
const MAX_HOME = 60;                 // a socket's path holds ~104 bytes: <home>/tmux/tmux-<uid>/<name> must fit
const CARRY = ["HOME", "CFFIXED_USER_HOME", "CR_REHEARSAL", "CR_PORT", "TMUX_TMPDIR", "CR_INSTALL_TO"];
const plain = (v) => typeof v === "string" && v !== "" && !/[\x00-\x1f]/.test(v);

// → { on: false }                               no switch: the app as it always was
//   { on: false, refused: why }                 the switch is set and something is not right: the caller must not run
//   { on: true, name, port, tmuxDir, carry }    carry: the "NAME=value" pairs an app opened from here must get
function read({ env = process.env, home = os.homedir(), realHome = os.userInfo().homedir } = {}) {
  const name = env.CR_REHEARSAL;
  if (name === undefined || name === "") return { on: false };
  const no = (refused) => ({ on: false, refused });
  if (!NAME.test(name)) return no("the rehearsal's name is not a plain word");
  if (!plain(home) || !home.startsWith("/") || path.resolve(home) !== home) return no("the scratch home is not a whole path");
  const real = path.resolve(String(realHome || "/"));
  if (home === real || real.startsWith(home + "/") || home === "/") return no("the home folder is the real one");
  if (env.HOME !== home || env.CFFIXED_USER_HOME !== home) return no("HOME and CFFIXED_USER_HOME must both name the scratch home");
  if (home.length > MAX_HOME) return no("the scratch home's path is too long for a tmux socket");
  const port = /^\d{4,5}$/.test(String(env.CR_PORT || "")) ? Number(env.CR_PORT) : 0;
  if (port < 1024 || port > 65535 || TAKEN.has(port)) return no("CR_PORT must be a free port of the rehearsal's own");
  const tmuxDir = path.join(home, "tmux");
  if (env.TMUX_TMPDIR !== undefined && env.TMUX_TMPDIR !== tmuxDir) return no("TMUX_TMPDIR names another folder");
  if (env.CR_INSTALL_TO !== undefined && !(plain(env.CR_INSTALL_TO) && env.CR_INSTALL_TO.startsWith(home + "/"))) return no("CR_INSTALL_TO is outside the scratch home");
  const all = { ...env, TMUX_TMPDIR: tmuxDir };
  return { on: true, name, port, tmuxDir, carry: CARRY.filter((k) => plain(all[k])).map((k) => `${k}=${all[k]}`) };
}

// The phone's port: the rehearsal's own, else the app's.
const portOr = (usual, opts) => { const r = read(opts); return r.on ? r.port : usual; };

// One "NAME=value" pair fit to hand to `open --env`.
const carryOk = (v) => typeof v === "string" && /^[A-Z][A-Z0-9_]*=[^\x00-\x1f]+$/.test(v);

module.exports = { read, portOr, carryOk, CARRY, TAKEN, MAX_HOME };
