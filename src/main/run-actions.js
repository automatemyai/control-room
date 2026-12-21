"use strict";
// Run and Copy's calls, for both doors. A run takes two calls: a prepare stores the command main will run and
// returns it, with the lane's folder and the risk flags, for the confirm to show; the start, sent only by that
// confirm's Run tap or click, carries just the one-time token, never command text. No socket, CLI or file can start
// a run, and nothing runs on its own.
// - The app window (IPC, every handler checks guard.js's fromApp): cr:run-prepare / cr:run-start, token 30 min.
// - The phone (phone/routes.js): phoneRunPrepare / phoneRunStart. Its prepare also returns a WebAuthn challenge bound
//   to the token, and its start must carry a fresh Face ID assertion over that challenge (phone/auth.js runVerify:
//   user verification required, single use); token 2 min. A token works only at the door that prepared it.
// - A linked Mac (addons/link/door.js, SPEC "Run over the link"): peerRunPrepare / peerRunStart, token 2 min. No IPC
//   and no phone route reaches them: only the link door, for a request carrying that pair's key. The user's confirm
//   (Touch ID or Face ID) was made on the Mac or phone they sit at (addons/link/runs.js); this Mac cannot see it.
// The phone may also list runs, read output, Stop and Reply; never Open in Terminal (the Mac's screen) or the Mac's
// clipboard. Reply types one line + Enter into that run's crrun window only (runner.js reply), on the user's tap.

const crypto = require("crypto");
const { execFile } = require("child_process");
const { riskOf, blanksOf, spacedPathsOf } = require("../lib/shellcmd");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Runner, terminalScript, laneTerminalScript, LANE_CLIENTS_FMT, laneClientTty, focusTtyScript } = require("./runner");
const { MAX_STEPS } = require("../lib/runcard");
const { createRunNotes } = require("./runnotes");

const TOKEN_TTL = 30 * 60 * 1000;
const PHONE_TOKEN_TTL = 2 * 60 * 1000;
const MAX_COMMAND = 100000;
const NOT_APP = Object.freeze({ ok: false, error: "Not from the app window." });
const MAINTAIN_MS = 60 * 1000;

// deps: { runner, session? (the lanes' tmux session, for laneOpen), notes? (runnotes.js: tells the lane when a run ends), fromApp(event), validKey, cwdOf(key), paneOf?(key) (the lane's pane on cc), nameOf(key), tmuxBin, clipboard, ipc?, osascript?, tmux?(args) (tmux's output, for laneOpen's reuse),
//         phoneAuth?() (phone/auth.js, or null while the phone door is not set up), dbWords?() (config dbWriteWords, for the risk flag) }
function registerRunActions(deps) {
  const ipc = deps.ipc || require("electron").ipcMain;
  const osascript = deps.osascript || ((a) => new Promise((res, rej) => execFile("/usr/bin/osascript", a, { timeout: 10000 }, (err, out) => (err ? rej(err) : res(out)))));
  const pending = new Map(); // token -> { key, command, cwd, at, door: "mac" | "phone" | "link" }

  const wrap = (fn) => async (...args) => {
    try { return { ok: true, ...(await fn(...args)) }; } catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  };
  const ttlOf = (door) => (door === "mac" ? TOKEN_TTL : PHONE_TOKEN_TTL);
  const prune = () => { const now = Date.now(); for (const [t, p] of pending) if (now - p.at > ttlOf(p.door)) pending.delete(t); };

  // text: one command, or (Run all) a list of 2+ commands that run in order in one window, stopping at the first failure.
  function prepare(key, text, door) {
    if (!deps.validKey(key)) throw new Error("Unknown agent.");
    const steps = Array.isArray(text) ? text.map((c) => String(c ?? "").replace(/\s+$/, "")) : null;
    if (steps && (steps.length < 2 || steps.length > MAX_STEPS || steps.some((c) => !c.trim()))) throw new Error("Nothing to run.");
    const command = steps ? steps.join("\n") : String(text ?? "").replace(/\s+$/, "");
    if (!command.trim()) throw new Error("Nothing to run.");
    if (command.length > MAX_COMMAND) throw new Error("That command is too long.");
    const cwd = deps.cwdOf(key);
    if (!cwd) throw new Error(`Can't tell which folder ${deps.nameOf(key)} works in (no Claude Code session record), so nothing can run.`);
    prune();
    const token = crypto.randomBytes(18).toString("hex");
    // A blank left for the user to fill in ("PASTE_HERE"): the confirm shows it and offers to send the command back; it never starts.
    const blanks = blanksOf(command);
    // A path with a space left unquoted: the same refusal and Send back (lib/shellcmd.js spacedPathsOf).
    const spaced = spacedPathsOf(command, deps.exists || ((p) => fs.existsSync(path.resolve(cwd, p.replace(/^~(?=\/)/, os.homedir())))));
    pending.set(token, { key, command, steps, cwd, at: Date.now(), door, blanks, spaced });
    return { token, command, ...(steps ? { steps } : {}), cwd, lane: deps.nameOf(key), risks: riskOf(command, deps.dbWords ? deps.dbWords() : []), ...(blanks.length ? { blanks } : {}), ...(spaced.length ? { spaced } : {}) };
  }

  // Single use: the token is spent on the first look, even if the start then fails.
  function take(token, door) {
    const p = pending.get(String(token));
    pending.delete(String(token));
    if (!p || p.door !== door || Date.now() - p.at > ttlOf(door)) throw new Error("That confirm expired. Press Run on the block again.");
    return p;
  }
  // The user's Run click started it: the lane will hear how it went (runnotes.js), with no other click.
  const start = async (p) => {
    if (p.blanks && p.blanks.length) throw new Error(`It has a blank to fill in (${p.blanks[0]}), so it would run as written.`);
    if (p.spaced && p.spaced.length) throw new Error(`A path with a space is not quoted (${p.spaced[0]}), so it would fail.`);
    // hand: this is the user's own click, so the run carries a one-time hand-run token (handrun.js); a proposal's run never does.
    const run = await deps.runner.start({ key: p.key, lane: deps.nameOf(p.key), cwd: p.cwd, command: p.command, ...(p.steps ? { steps: p.steps } : {}), hand: true,
      ...(deps.paneOf ? { pane: deps.paneOf(p.key) } : {}), ...(deps.sessionOf ? { session: deps.sessionOf(p.key) } : {}),
      ...(deps.envOf ? { env: deps.envOf(p.key) } : {}) });
    if (deps.notes) deps.notes.begin(run);
    return withNote(run);
  };
  // Each run as the card reads it carries its note's state (lib/runcard.js noteView words it).
  const withNote = (run) => {
    const n = deps.notes && run && deps.notes.get(run.id);
    return n ? { ...run, note: { phase: n.phase, why: n.why, sentAt: n.sentAt } } : run;
  };
  const auth = () => (deps.phoneAuth && deps.phoneAuth()) || null;

  const api = {
    runPrepare: wrap(async (key, text) => prepare(key, text, "mac")),
    runCancel: wrap(async (token) => { pending.delete(String(token)); return {}; }),
    // The Mac's Run click.
    runStart: wrap(async (token) => ({ run: await start(take(token, "mac")) })),
    // The phone's: the same confirm, plus a Face ID check made for this token only.
    phoneRunPrepare: wrap(async (key, text) => {
      const a = auth();
      if (!a) throw new Error("Phone access is off.");
      const p = prepare(key, text, "phone");
      try { return { ...p, webauthn: await a.runOptions(p.token) }; } catch (e) { pending.delete(p.token); throw e; }
    }),
    phoneRunStart: wrap(async (token, assertion) => {
      const p = take(token, "phone"), a = auth();
      const ok = !!a && !!assertion && typeof assertion === "object" && (await a.runVerify(String(token), assertion));
      if (!ok) throw new Error("Face ID did not confirm this run, so nothing ran. Press Run on the block again.");
      return { run: await start(p) };
    }),
    // A linked Mac's (the link door only): the same prepare and start, as this Mac's own run.
    peerRunPrepare: wrap(async (key, text) => prepare(key, text, "link")),
    peerRunStart: wrap(async (token) => ({ run: await start(take(token, "link")) })),
    runs: wrap(async (key) => {
      if (!deps.validKey(key)) throw new Error("Unknown agent.");
      return { runs: (await deps.runner.list(key)).map(withNote) };
    }),
    runOutput: wrap(async (id) => ({ run: withNote(await deps.runner.output(String(id))) })),
    // The user sent this run's output themself ("Send full output", after the user's click there): its note would only repeat it.
    runSentFull: wrap(async (id) => { deps.runner.get(String(id)); if (deps.notes) deps.notes.superseded(String(id)); return {}; }),
    runStop: wrap(async (id) => deps.runner.stop(String(id))),
    runReply: wrap(async (id, text, secret) => deps.runner.reply(String(id), text, secret === true)),
    runOpen: wrap(async (id) => {
      deps.runner.get(String(id));
      const args = terminalScript(String(id), deps.tmuxBin);
      await osascript(args);
      return {};
    }),
    // A lane's own window in Terminal (a prompt Control Room can't read: its card's "Open in Terminal"). Mac only.
    // A Terminal already showing that lane comes to the front instead of a second one (SPEC "Menu bar icon" › Agents).
    laneOpen: wrap(async (key) => {
      if (!deps.validKey(key) || !deps.session) throw new Error("Unknown agent.");
      const tty = deps.tmux ? laneClientTty(await deps.tmux(["list-clients", "-F", LANE_CLIENTS_FMT]).catch(() => ""), deps.session, String(key)) : null;
      if (tty && String(await osascript(focusTtyScript(tty)).catch(() => "")).trim() === "found") return { reused: true };
      await osascript(laneTerminalScript(deps.session, String(key), deps.tmuxBin));
      return {};
    }),
    copy: wrap(async (text) => {
      const s = String(text ?? "");
      if (s.length > 4 << 20) throw new Error("Too long to copy.");
      await deps.clipboard.writeText(s); // Electron 45: the clipboard answers Promises
      return {};
    }),
  };

  // The app window's door: its own window only. The function is looked up at call time, so both doors run the one function.
  const IPC = { "cr:run-prepare": "runPrepare", "cr:run-cancel": "runCancel", "cr:run-start": "runStart", "cr:runs": "runs",
    "cr:run-output": "runOutput", "cr:run-stop": "runStop", "cr:run-reply": "runReply", "cr:run-open": "runOpen", "cr:copy": "copy", "cr:run-sent-full": "runSentFull", "cr:lane-open": "laneOpen" };
  for (const [ch, name] of Object.entries(IPC)) ipc.handle(ch, (e, ...a) => (deps.fromApp(e) ? api[name](...a) : { ...NOT_APP }));

  return { pending, api };
}

// main.js's Run setup: the runner on the app's own tmux server (runner.js adds -L crrun), the records of earlier launches
// read back, cleanup (finished windows after 15 min unattached, old files) now and every minute, never starting tmux,
// and both doors' calls. deps: registerRunActions's (without runner), plus { run (tmux), timers?, log(msg)?, dir?, now? }.
// note?: { send(key, text), lane(key), store } turns on the note to the lane when a run ends (runnotes.js).
// handRun?: handrun.js, the Run click's one-time token on fd 3.
function startRuns({ run, timers = globalThis, log = (m) => console.error("runs:", m), dir, now, note, marks, handRun, ...deps }) {
  const runner = new Runner({ run, marks, ...(handRun ? { handRun } : {}), ...(dir ? { dir } : {}), ...(now ? { now } : {}) });
  runner.load();
  const maintain = () => runner.maintain().catch((e) => log(e.message));
  maintain();
  const every = timers.setInterval(maintain, MAINTAIN_MS);
  const notes = note ? createRunNotes({ runner, ...note, timers, ...(now ? { now } : {}) }) : null;
  if (notes) notes.start();
  return { runner, notes, api: registerRunActions({ ...deps, tmux: run, runner, notes }).api, stop: () => { timers.clearInterval(every); if (notes) notes.stop(); } };
}

module.exports = { registerRunActions, startRuns, TOKEN_TTL, PHONE_TOKEN_TTL, MAINTAIN_MS };
