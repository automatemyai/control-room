"use strict";
// The Claude Code signals check, main's side (SPEC "Self-check", Claude Code signals). Runs signalcheck-run.mjs as a
// child process (never in main's thread: the UI never waits), 3-minute cap, one run at a time (an ask while one runs
// gets that run). When: the installed `claude --version` differs from the last tested one (checked LAUNCH_DELAY_MS
// after launch, then hourly), the Monday 3:30 AM self-check, and Settings › Self-check › Run. Store keys:
// `signalcheck` (the last result, lib/signalcheck.js combine, plus `codeId`) and `signalcheckVersion` (the version last
// tested). A result recorded by other signal-check code than this app runs (CODE_ID) is stale: it runs again at
// launch, hourly, and when the user opens Settings › Self-check (freshen), so a fail from before a fix never lingers.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn, execFile } = require("child_process");
const SG = require("../lib/signalcheck");

const CAP_MS = 3 * 60000;
const LAUNCH_DELAY_MS = 45000;   // after the self-check's own launch wait, never during startup
const HOURLY_MS = 60 * 60000;
const SCRIPT = path.join(__dirname, "signalcheck-run.mjs");
// The signal-check code this app runs: a hash of its four files, read once at load (an install replaces the app, and
// the next launch reads the new ones).
const CODE_FILES = [path.join(__dirname, "..", "lib", "signalcheck.js"), __filename, SCRIPT, path.join(__dirname, "selfcheck-mock.mjs")];
function codeIdOf(files = CODE_FILES) {
  const h = crypto.createHash("sha256");
  for (const f of files) { try { h.update(fs.readFileSync(f)); } catch { h.update("missing:" + path.basename(f)); } }
  return h.digest("hex").slice(0, 16);
}
const CODE_ID = codeIdOf();
const TMUX_BINS = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"];

// The real child: Electron as node (ELECTRON_RUN_AS_NODE). → Promise<facts | { error }>.
function spawnRun(version) {
  return new Promise((resolve) => {
    let out = "", done = false;
    const child = spawn(process.execPath, [SCRIPT, version || ""], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "pipe", "ignore"] });
    const finish = (v) => { if (!done) { done = true; clearTimeout(cap); resolve(v); } };
    const cap = setTimeout(() => {
      try { child.kill("SIGTERM"); } catch { /* gone */ }
      setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* gone */ }
        for (const t of new Set([...TMUX_BINS, SG.findBin([], "tmux", { env: process.env, isFile: (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } } }), require("../lib/bundled").bundledTmux(process.execPath)].filter((p) => p && fs.existsSync(p)))) execFile(t, ["-L", "cr-selfcheck", "kill-server"], () => {});
      }, 5000).unref();
      finish({ version, error: "took longer than 3 minutes" });
    }, CAP_MS);
    child.stdout.on("data", (c) => { out += c; });
    child.on("error", () => finish({ version, error: "could not start the check" }));
    child.on("close", () => {
      const line = out.trim().split("\n").pop();
      try { finish(JSON.parse(line)); } catch { finish({ version, error: "the check printed no result" }); }
    });
  });
}

// deps: { store, onChange(), version() → Promise<string|null> (claude --version), runner?(version) (tests), now?, log?,
//         codeId? (tests; default CODE_ID), signedIn?() → Promise<true | false | null> (account-io.js signedIn) }
// 🚨 No run starts while Claude Code says it is signed out: a throwaway session on a Mac that never signed in opens the
// sign-in page in the user's browser, and the hourly retry would open it again (measured 2026-12-02). Only a plain
// "false" holds a run back; no answer (null, a throw, no dep) runs as before.
function createSignalCheck(d) {
  const now = d.now || Date.now;
  const codeId = d.codeId || CODE_ID;
  const log = d.log || ((m) => console.log("signalcheck: " + m));
  const runner = d.runner || spawnRun;
  let inflight = null, timers = [], needsSignIn = false;
  // A run started while held for sign-in is only asking again: it is not "running" until Claude Code says it is
  // signed in. Without this the open panel, which asks to freshen on every read, sat on "Checking…" for good on a
  // Mac that never signed in (measured 2026-12-02).
  let asking = false;
  const busy = () => !!inflight && !asking;

  function run(trigger = "manual") {
    if (inflight) return inflight;
    asking = needsSignIn;
    inflight = (async () => {
      const version = await d.version();
      const signed = d.signedIn ? await Promise.resolve().then(() => d.signedIn()).catch(() => null) : null;
      if (signed === false) {
        if (!needsSignIn) log(`${trigger} run not started: Claude Code is not signed in`);
        needsSignIn = true;
        return d.store.get("signalcheck") || null;
      }
      needsSignIn = false;
      if (asking) { asking = false; d.onChange(); }
      const facts = await runner(version);
      const result = { ...SG.combine({ ...facts, version: facts.version || version }, now()), trigger, codeId };
      d.store.set("signalcheck", result);
      d.store.set("signalcheckVersion", result.version);
      log(`${trigger} run on ${result.version || "unknown"}: ${result.ok ? "pass" : "FAIL " + result.failures.length}`);
      return result;
    })().catch((e) => { log("run failed: " + (e && e.name ? e.name : "error")); return d.store.get("signalcheck") || null; })
      .finally(() => { inflight = null; asking = false; d.onChange(); });
    d.onChange();
    return inflight;
  }

  // At launch and hourly: a version not yet tested, or a result from other signal-check code, starts a run (skipped
  // while one is going).
  async function versionTick() {
    if (inflight) return false;
    const v = await d.version();
    const last = d.store.get("signalcheckVersion");
    if (!needsSignIn && !SG.staleResult(d.store.get("signalcheck") || null, codeId, last, v)) return false; // a held run asks again
    run(SG.versionDue(last, v) ? "version" : "stale");
    return true;
  }

  // The user opened Settings › Self-check: a stale result (other code, or `version`, the last installed version the
  // self-check saw, not yet tested) runs now, synchronously started, so the panel says "Checking…" at once.
  function freshen(version) {
    if (inflight) return false;
    const r = d.store.get("signalcheck") || null, last = d.store.get("signalcheckVersion");
    if (!SG.staleResult(r, codeId, last, version || null)) return false;
    run(SG.versionDue(last, version) ? "version" : "stale");
    return true;
  }

  return {
    run, versionTick, freshen, codeId,
    get running() { return busy(); },
    result: () => d.store.get("signalcheck") || null,
    get needsSignIn() { return needsSignIn; },
    check: () => SG.checkRow(d.store.get("signalcheck") || null, busy(), needsSignIn),
    robot: () => SG.robotRow(d.store.get("signalcheck") || null, busy(), needsSignIn),
    start() {
      timers.push(setTimeout(() => { versionTick().catch(() => {}); }, LAUNCH_DELAY_MS));
      timers.push(setInterval(() => { versionTick().catch(() => {}); }, HOURLY_MS));
    },
    stop() { for (const t of timers) { clearTimeout(t); clearInterval(t); } timers = []; },
  };
}

module.exports = { createSignalCheck, codeIdOf, CODE_ID };
