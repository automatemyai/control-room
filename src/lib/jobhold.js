"use strict";
// Holds the launchd jobs that run an app's own binary (the background restarter) while swapInstall replaces that app.
// Measured 2026-12-09 8:52 AM CST: the restarter's minute run started 12 s after an install swapped the bundle and
// macOS killed it at launch (SIGKILL, "Launch Constraint Violation"), showing "Electron quit unexpectedly".
// So: unload each such job before the renames, load it again after. A job mid-run is waited for, never killed;
// if it is still running when the wait ends, it is left loaded (the old behaviour) and logged.
// deps (tests pass fakes): { agentsDir, uid, list(dir) → names, read(p) → text, launchctl(args) → stdout (throws on
// non-zero), sleep(ms), now(), log(line), waitMs }

const path = require("path");

const WAIT_MS = 30000, POLL_MS = 500;

// The labels of the jobs whose first program argument is inside the bundle at dest.
function jobsFor(dest, plists) {
  const inside = dest.replace(/\/+$/, "") + "/Contents/";
  const out = [];
  for (const text of plists) {
    const args = /<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]*)<\/string>/.exec(text);
    const label = /<key>Label<\/key>\s*<string>([^<]*)<\/string>/.exec(text);
    if (args && label && args[1].startsWith(inside)) out.push(label[1]);
  }
  return out;
}

const runningIn = (printed) => /^\s*state = running\s*$/m.test(printed);

function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function realDeps() {
  const fs = require("fs"), os = require("os"), { execFileSync } = require("child_process");
  return {
    agentsDir: path.join(os.homedir(), "Library", "LaunchAgents"),
    uid: process.getuid(),
    list: (dir) => { try { return fs.readdirSync(dir).filter((n) => n.endsWith(".plist")); } catch { return []; } },
    read: (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } },
    launchctl: (args) => execFileSync("/bin/launchctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15000 }),
    sleep: sleepSync, now: Date.now, log: (line) => console.log(line), waitMs: WAIT_MS,
  };
}

// Unloads now. → { held: labels, release() }: release() loads back exactly what was unloaded.
function holdJobs(dest, deps) {
  const d = { ...realDeps(), ...(deps || {}) };
  const domain = `gui/${d.uid}`;
  const byLabel = new Map();
  for (const name of d.list(d.agentsDir)) {
    const file = path.join(d.agentsDir, name);
    for (const label of jobsFor(dest, [d.read(file)])) byLabel.set(label, file);
  }
  const held = [];
  for (const [label, plist] of byLabel) {
    let printed;
    try { printed = d.launchctl(["print", `${domain}/${label}`]); } catch { continue; } // not loaded: nothing to hold
    const until = d.now() + d.waitMs;
    while (runningIn(printed) && d.now() < until) {
      d.sleep(POLL_MS);
      try { printed = d.launchctl(["print", `${domain}/${label}`]); } catch { printed = ""; }
    }
    if (runningIn(printed)) { d.log(`${label} was still running; left loaded through the install.`); continue; }
    try { d.launchctl(["bootout", `${domain}/${label}`]); held.push({ label, plist }); }
    catch { d.log(`${label} couldn't be paused; left loaded through the install.`); }
  }
  return {
    held: held.map((h) => h.label),
    jobs: held.map((h) => ({ label: h.label, plist: h.plist })), // the move's ticket names them, for the shell that may have to start them again
    release() {
      for (const { label, plist } of held) {
        try { d.launchctl(["bootstrap", domain, plist]); }
        catch { d.log(`${label} couldn't be started again; opening Switchboard starts it.`); }
      }
    },
  };
}

module.exports = { holdJobs, jobsFor, runningIn, WAIT_MS, POLL_MS };
