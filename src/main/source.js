"use strict";
const { crHome } = require("../lib/home"); // the app's home folder (lib/home.js)
// The update source (SPEC "Updates" › Update available): a copy built
// from the shared repo knows where it came from (build.json `source: { dir, commit }`, written by
// scripts/build-app.mjs only when shared.private.json is absent, so his own app never has one). About a minute after
// start, then hourly, it fetches that repo; a newer upstream commit that descends from the built one shows "Update
// available". The user's click (Mac or phone) pulls (fast-forward only), runs npm install and rebuilds the app; the
// existing stamp watch (updates.js) then offers "New version ready". A failed step shows its last line and the
// button again. A failed CHECK (offline, signed out) shows nothing; it is only logged.
// Log: ~/.control-room/update-source.log.

const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const FIRST_MS = 60 * 1000;
const EVERY_MS = 60 * 60 * 1000;
const GIT_MS = 2 * 60 * 1000;
const BUILD_MS = 10 * 60 * 1000;
// launchd gives an app a bare PATH; git, node and npm live in these.
const BIN = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";

function defaultExec(cmd, args, { cwd, timeout }) {
  const env = { ...process.env, PATH: BIN + (process.env.PATH ? ":" + process.env.PATH : ""), GIT_TERMINAL_PROMPT: "0" };
  delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve, reject) => {
    cp.execFile(cmd, args, { cwd, timeout, env, maxBuffer: 1 << 24 }, (err, stdout, stderr) => {
      if (err) { err.stdout = String(stdout || ""); err.stderr = String(stderr || ""); reject(err); return; }
      resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

const LOG_FILE = path.join(crHome(os.homedir()), "update-source.log");
function defaultLog(line) {
  try { fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 }); } catch { /* not logged */ }
}

// The one line a failure shows: the last non-empty line of what the step printed, at most 160 characters.
function lastLine(e) {
  if (e && e.killed) return "it took too long";
  const text = [e && e.stderr, e && e.stdout, e && e.message].map((s) => String(s || "").trim()).find(Boolean) || "unknown error";
  const line = text.split("\n").map((s) => s.trim()).filter(Boolean).pop() || "unknown error";
  return line.length > 160 ? line.slice(0, 159) + "…" : line;
}

// A stamp's source, or null: an absolute dir and a full commit sha.
function parseSource(stamp) {
  const s = stamp && stamp.source;
  return s && typeof s.dir === "string" && path.isAbsolute(s.dir) && typeof s.commit === "string" && /^[0-9a-f]{40}$/.test(s.commit)
    ? { dir: s.dir, commit: s.commit } : null;
}

// state: "none" (nothing newer, or not checked yet) | "available" | "working" (pulling and building) | "failed" |
// "done" (built: the stamp watch takes over until the relaunch).
function createSource({ stamp, exec = defaultExec, log = defaultLog, onChange = () => {}, timers = globalThis,
  firstMs = FIRST_MS, everyMs = EVERY_MS }) {
  const source = parseSource(stamp);
  let state = "none", upstream = null, error = null, dismissed = null, first = null, every = null, checking = false;
  let step = null; // while working: "download" (the pull) | "build" (npm install and the build)
  const set = (s, e = null) => { state = s; error = e; if (s !== "working") step = null; onChange(); };
  const git = (args) => exec("git", ["-C", source.dir, ...args], { cwd: source.dir, timeout: GIT_MS });

  // manual: the user's "Check for updates" (a hidden update shows again). Answers what it found: { ok, state } or
  // { ok: false, error } (the hourly check ignores it).
  async function check(manual = false) {
    if (!source) return { ok: true, state: "none" };
    if (manual === true && dismissed) { dismissed = null; onChange(); }
    if (checking || state === "working" || state === "done") return { ok: true, state };
    checking = true;
    try {
      await git(["fetch", "--quiet"]);
      const up = (await git(["rev-parse", "@{u}"])).stdout.trim();
      let newer = false;
      if (/^[0-9a-f]{40}$/.test(up) && up !== source.commit) {
        try { await git(["merge-base", "--is-ancestor", source.commit, up]); newer = true; } catch { newer = false; }
      }
      if (state === "working" || state === "done") return { ok: true, state };
      if (newer && (state !== "available" || upstream !== up)) { upstream = up; set(state === "failed" ? "failed" : "available", error); }
      else if (!newer && state !== "none") { upstream = null; set("none"); }
      return { ok: true, state };
    } catch (e) {
      log("check failed: " + lastLine(e));
      return { ok: false, error: lastLine(e) };
    } finally { checking = false; }
  }

  async function run() {
    const steps = [
      ["git", ["-C", source.dir, "pull", "--ff-only", "--quiet"], GIT_MS, "download"],
      ["npm", ["install", "--no-audit", "--no-fund"], BUILD_MS, "build"],
      ["node", ["scripts/build-app.mjs"], BUILD_MS, "build"],
    ];
    for (const [cmd, args, timeout, st] of steps) {
      if (step !== st) { step = st; onChange(); }
      try { await exec(cmd, args, { cwd: source.dir, timeout }); log(`ok: ${cmd} ${args.join(" ")}`); }
      catch (e) { const why = lastLine(e); log(`failed: ${cmd} ${args.join(" ")}: ${why}`); set("failed", why); return; }
    }
    set("done");
  }

  return {
    on: !!source,
    start() {
      if (!source || first) return;
      first = timers.setTimeout(() => { check(); every = timers.setInterval(() => check(), everyMs); }, firstMs);
    },
    stop() { timers.clearTimeout(first); timers.clearInterval(every); first = every = null; },
    check,
    // updates.js view(): null without a source.
    view: () => (source ? { state, id: upstream, error, dismissed: state === "available" && dismissed === upstream, ...(state === "working" && step ? { step } : {}) } : null),
    dismiss(id) { if (typeof id === "string" && id === upstream) { dismissed = id; onChange(); } },
    // The user's click or tap: runs in the background; the bar follows the state. Single-flight.
    fetch() {
      if (!source) return { ok: false, error: "This copy has no update source." };
      if (state === "working") return { ok: true, already: true };
      if (state !== "available" && state !== "failed") return { ok: false, error: "Nothing new to get." };
      set("working");
      run().catch((e) => set("failed", lastLine(e)));
      return { ok: true };
    },
  };
}

module.exports = { createSource, parseSource, lastLine, BIN };
